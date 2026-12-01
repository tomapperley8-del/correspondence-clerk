-- 1 Dec 2026: "Waiting on you" includes Unreviewed businesses when the email is a lead,
-- needs a reply or is about a meeting.
-- Why: new inbound businesses are created as Unreviewed, so leads were hidden from Today
-- and the desk email (ML Interior Design's Christmas event, 23-25 Nov, went unanswered).
-- Untagged email from Unreviewed businesses stays hidden (mostly noise).
-- Applied to live on 1 Dec 2026 with Tom's go-ahead. Rollback: rollback/20261201_002_attention_unreviewed_leads_rollback.sql
DO $$
DECLARE
  def text := pg_get_viewdef('public.v_business_attention'::regclass, true);
  old_s text := 'COALESCE(b_1.status, ''''::text) <> ''Unreviewed''::text';
  new_s text := '(COALESCE(b_1.status, ''''::text) <> ''Unreviewed''::text OR (r.intent = ANY (ARRAY[''reply_needed''::text, ''lead''::text, ''meeting''::text])))';
  n int;
BEGIN
  IF position(new_s IN def) > 0 THEN
    RAISE NOTICE 'Already applied';
    RETURN;
  END IF;
  n := (length(def) - length(replace(def, old_s, ''))) / length(old_s);
  IF n <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one Unreviewed filter, found %', n;
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.v_business_attention WITH (security_invoker = true) AS ' || replace(def, old_s, new_s);
END $$;
