-- 20261208_001_my_list_doc: My list as a document (Tom, 8 Dec 2026: "those lists should operate
-- almost like a word doc ... click in and type and edit immediately").
-- 1. today_pins.done_on: a ticked line stays on My list, struck through, until the next day
--    (Tom's choice). Pins done before today are cleared when the list is read.
-- 2. Headings need no change: a heading is a pin with item_key 'heading:<uuid>' and its text in
--    label (Tom's own words, untouched).
-- 3. today_notes: a note Tom types under a line the app made (money owed, renewals, emails),
--    e.g. "rang, paying Fri". Tom's words only; nothing is generated.
-- The app works without this migration: ticked lines then drop off at once, and notes don't save.
-- Rollback: rollback/20261208_001_my_list_doc_rollback.sql

ALTER TABLE public.today_pins ADD COLUMN IF NOT EXISTS done_on date;

CREATE TABLE IF NOT EXISTS public.today_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  note text NOT NULL,
  updated_by uuid DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, item_key)
);

ALTER TABLE public.today_notes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can read own organization notes" ON public.today_notes;
CREATE POLICY "Users can read own organization notes" ON public.today_notes
  FOR SELECT USING (organization_id = get_user_organization_id());
DROP POLICY IF EXISTS "Users can add own organization notes" ON public.today_notes;
CREATE POLICY "Users can add own organization notes" ON public.today_notes
  FOR INSERT WITH CHECK (organization_id = get_user_organization_id());
DROP POLICY IF EXISTS "Users can update own organization notes" ON public.today_notes;
CREATE POLICY "Users can update own organization notes" ON public.today_notes
  FOR UPDATE USING (organization_id = get_user_organization_id()) WITH CHECK (organization_id = get_user_organization_id());
DROP POLICY IF EXISTS "Users can delete own organization notes" ON public.today_notes;
CREATE POLICY "Users can delete own organization notes" ON public.today_notes
  FOR DELETE USING (organization_id = get_user_organization_id());

REVOKE ALL ON public.today_notes FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.today_notes TO authenticated;
GRANT ALL ON public.today_notes TO service_role;
