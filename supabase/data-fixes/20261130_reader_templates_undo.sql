-- Undo 20261130_reader_templates: put the template text back and clear the trigger keys.
UPDATE resources r
   SET content_text = b.before_row->>'content_text', trigger_key = NULL, reply_from = NULL, updated_at = now()
  FROM cc_phase0_backup b
 WHERE b.reason = 'reader_templates 2026-11-30' AND b.table_name = 'resources' AND b.row_id = r.id;
DELETE FROM cc_phase0_backup WHERE reason = 'reader_templates 2026-11-30';
