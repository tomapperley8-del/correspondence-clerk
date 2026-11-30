-- Undo 20261130_reader_runbook: restore the daily desk runbook as it was.
UPDATE system_runbook s
   SET body = b.before_row->>'body', note = b.before_row->>'note', updated_at = now()
  FROM cc_phase0_backup b
 WHERE b.reason = 'reader_runbook 2026-11-30' AND b.table_name = 'system_runbook' AND s.id = 'daily_desk';
DELETE FROM cc_phase0_backup WHERE reason = 'reader_runbook 2026-11-30';
