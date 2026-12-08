-- Undo 20261201_002: hide all Unreviewed businesses from "Waiting on you" again.
DO $$
DECLARE
  def text := pg_get_viewdef('public.v_business_attention'::regclass, true);
  old_s text := 'COALESCE(b_1.status, ''''::text) <> ''Unreviewed''::text';
  new_s text := '(COALESCE(b_1.status, ''''::text) <> ''Unreviewed''::text OR (r.intent = ANY (ARRAY[''reply_needed''::text, ''lead''::text, ''meeting''::text])))';
BEGIN
  IF position(new_s IN def) = 0 THEN
    RAISE EXCEPTION 'Change not found in v_business_attention';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.v_business_attention WITH (security_invoker = true) AS ' || replace(def, new_s, old_s);
END $$;
