-- 20261201_001_today_pins: "My list" on Today (Tom, 1 Dec 2026).
-- Tom copies lines from Today's dropdowns into his own list, in his own order. A pin holds the
-- line's key as Today builds it (`money_owed:<business id>`, `task:<task id>`, `flag:<email id>`,
-- `nl:<newsletter key>`); the line itself is worked out live as before. When the thing behind it
-- is sorted the key no longer appears and the pin drops off (the page deletes stale pins).
-- Typed lines are ordinary hand-written to-dos (tasks, source 'manual'), pinned as `task:<id>`.
-- Nothing here generates wording: `label` is the line's own title, kept only to name a pin that
-- has dropped off.
-- Rollback: rollback/20261201_001_today_pins_rollback.sql

CREATE TABLE IF NOT EXISTS public.today_pins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  position double precision NOT NULL DEFAULT 0,
  label text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, item_key)
);

CREATE INDEX IF NOT EXISTS today_pins_org_position ON public.today_pins (organization_id, position);

ALTER TABLE public.today_pins ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can read own organization pins" ON public.today_pins;
CREATE POLICY "Users can read own organization pins" ON public.today_pins
  FOR SELECT USING (organization_id = get_user_organization_id());
DROP POLICY IF EXISTS "Users can add own organization pins" ON public.today_pins;
CREATE POLICY "Users can add own organization pins" ON public.today_pins
  FOR INSERT WITH CHECK (organization_id = get_user_organization_id());
DROP POLICY IF EXISTS "Users can update own organization pins" ON public.today_pins;
CREATE POLICY "Users can update own organization pins" ON public.today_pins
  FOR UPDATE USING (organization_id = get_user_organization_id()) WITH CHECK (organization_id = get_user_organization_id());
DROP POLICY IF EXISTS "Users can delete own organization pins" ON public.today_pins;
CREATE POLICY "Users can delete own organization pins" ON public.today_pins
  FOR DELETE USING (organization_id = get_user_organization_id());

REVOKE ALL ON public.today_pins FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.today_pins TO authenticated;
GRANT ALL ON public.today_pins TO service_role;
