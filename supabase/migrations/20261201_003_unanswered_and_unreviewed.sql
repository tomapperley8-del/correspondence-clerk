-- 1 Dec 2026: two safety nets after ML Interior Design's emails went unanswered.
-- 1. v_business_attention: Unreviewed businesses now follow the same "waiting on you" rule as
--    everyone else (untagged email counts too). 20261201_002 only let in emails tagged
--    lead / reply_needed / meeting, which missed Good Form Pilates' untagged advertising enquiry.
-- 2. v_unanswered_recent: every business that wrote in the last 14 days and has had nothing back,
--    whatever its status or how the email was tagged (noise and editorial left out: editorial has
--    its own desk section). The desk email lists it on Mondays, for what Today's rules miss.
-- Not applied to live until Tom says go. Rollback: rollback/20261201_003_unanswered_and_unreviewed_rollback.sql

DO $$
DECLARE
  def text := pg_get_viewdef('public.v_business_attention'::regclass, true);
  clause text := ' AND (COALESCE(b_1.status, ''''::text) <> ''Unreviewed''::text OR (r.intent = ANY (ARRAY[''reply_needed''::text, ''lead''::text, ''meeting''::text])))';
BEGIN
  IF position(clause IN def) = 0 THEN
    IF position('''Unreviewed''::text' IN substring(def FROM position('waiting AS' IN def) FOR 2000)) = 0 THEN
      RAISE NOTICE 'Already applied';
      RETURN;
    END IF;
    RAISE EXCEPTION 'Unreviewed clause in v_business_attention is not the 20261201_002 one';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.v_business_attention WITH (security_invoker = true) AS ' || replace(def, clause, '');
END $$;

CREATE OR REPLACE VIEW public.v_unanswered_recent
WITH (security_invoker = true) AS
WITH latest AS (
  SELECT DISTINCT ON (c.business_id)
         c.business_id, c.id AS entry_id, c.entry_date, c.subject, c.intent
  FROM public.correspondence c
  WHERE c.direction = 'received'
    AND c.type::text LIKE 'Email%'
    AND c.entry_date >= now() - interval '14 days'
    AND coalesce(c.ai_metadata->>'source', '') <> 'quickbooks_notice'
    AND c.reply_dismissed_at IS NULL
    AND coalesce(c.action_needed::text, 'none') <> 'waiting_on_them'
    AND (c.intent IS NULL OR c.intent NOT IN ('noise', 'editorial'))
    AND public.email_needs_reply(c.subject, c.formatted_text_current)
  ORDER BY c.business_id, c.entry_date DESC
)
SELECT b.organization_id, b.id AS business_id, b.name AS business_name, b.status,
       l.entry_id, l.entry_date, l.subject, l.intent,
       (public.cc_today() - (l.entry_date AT TIME ZONE 'Europe/London')::date) AS days_waiting,
       EXISTS (SELECT 1 FROM public.v_business_attention a
               WHERE a.business_id = b.id AND 'waiting_on_you' = ANY (a.reasons)) AS on_today
FROM latest l
JOIN public.v_businesses b ON b.id = l.business_id
WHERE b.merged_into IS NULL
  AND coalesce(b.status, '') <> 'Not a business'
  AND coalesce(b.business_type, '') <> 'internal'
  AND NOT coalesce(b.mute_replies, false)
  AND NOT EXISTS (
    SELECT 1 FROM public.correspondence o
    WHERE (o.business_id = l.business_id OR l.business_id = ANY (coalesce(o.linked_business_ids, '{}')))
      AND o.direction = 'sent' AND o.entry_date > l.entry_date);

COMMENT ON VIEW public.v_unanswered_recent IS
  '1 Dec 2026: businesses that wrote in the last 14 days and have had nothing back, whatever their status or tag (noise and editorial left out). on_today = already on Today as waiting on you. Read by the Monday desk email.';
REVOKE ALL ON public.v_unanswered_recent FROM PUBLIC, anon;
GRANT SELECT ON public.v_unanswered_recent TO authenticated, service_role;
