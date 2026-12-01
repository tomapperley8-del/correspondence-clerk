-- 20261201_002_today_hidden: "Not relevant" on Today (Tom, 1 Dec 2026: "I should be able to delete
-- things, or mark them not relevant, so they don't become overcrowded").
-- For lines with no record of their own to change (money owed, renewals, lapsed cards, card pages),
-- Tom can hide the line until it changes: `fingerprint` is the line's date and detail when he hid it
-- (lib/today.ts hideFingerprint). A new invoice, a new end date or a different problem changes the
-- fingerprint and the line comes back. Emails use "No reply needed" (reply_dismissed_at) and to-dos
-- and newsletter items are deleted, so they never come here. Hidden lines leave Today, the nav badge
-- and the desk email alike (lib/today-source.ts).
-- Rollback: rollback/20261201_002_today_hidden_rollback.sql

CREATE TABLE IF NOT EXISTS public.today_hidden (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  fingerprint text NOT NULL,
  label text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, item_key)
);

ALTER TABLE public.today_hidden ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can read own organization hidden lines" ON public.today_hidden;
CREATE POLICY "Users can read own organization hidden lines" ON public.today_hidden
  FOR SELECT USING (organization_id = get_user_organization_id());
DROP POLICY IF EXISTS "Users can add own organization hidden lines" ON public.today_hidden;
CREATE POLICY "Users can add own organization hidden lines" ON public.today_hidden
  FOR INSERT WITH CHECK (organization_id = get_user_organization_id());
DROP POLICY IF EXISTS "Users can update own organization hidden lines" ON public.today_hidden;
CREATE POLICY "Users can update own organization hidden lines" ON public.today_hidden
  FOR UPDATE USING (organization_id = get_user_organization_id()) WITH CHECK (organization_id = get_user_organization_id());
DROP POLICY IF EXISTS "Users can delete own organization hidden lines" ON public.today_hidden;
CREATE POLICY "Users can delete own organization hidden lines" ON public.today_hidden
  FOR DELETE USING (organization_id = get_user_organization_id());

REVOKE ALL ON public.today_hidden FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.today_hidden TO authenticated;
GRANT ALL ON public.today_hidden TO service_role;
