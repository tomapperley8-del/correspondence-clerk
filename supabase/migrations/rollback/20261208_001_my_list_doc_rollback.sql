-- Undo 20261208_001_my_list_doc. Notes typed under Today's lines are lost; headings stay (they are pins).
DROP TABLE IF EXISTS public.today_notes;
ALTER TABLE public.today_pins DROP COLUMN IF EXISTS done_on;
