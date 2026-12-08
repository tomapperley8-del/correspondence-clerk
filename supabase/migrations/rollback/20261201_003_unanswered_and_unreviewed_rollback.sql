-- Undo 20261201_003: drop v_unanswered_recent and put back 20261201_002's Unreviewed rule.
DROP VIEW IF EXISTS public.v_unanswered_recent;
DO $$
DECLARE
  def text := pg_get_viewdef('public.v_business_attention'::regclass, true);
  anchor text := 'NOT COALESCE(b_1.mute_replies, false)';
  clause text := '(COALESCE(b_1.status, ''''::text) <> ''Unreviewed''::text OR (r.intent = ANY (ARRAY[''reply_needed''::text, ''lead''::text, ''meeting''::text]))) AND ';
BEGIN
  IF position(clause IN def) > 0 THEN RETURN; END IF;
  IF (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 THEN
    RAISE EXCEPTION 'Could not find where the Unreviewed rule went';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.v_business_attention WITH (security_invoker = true) AS ' || replace(def, anchor, clause || anchor);
END $$;
