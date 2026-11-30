-- 20261130_reader_templates: standard placeholders and trigger keys on the resources templates.
-- Needs migration 20261130_001_reader_mail. Undo: 20261130_reader_templates_undo.sql.
-- Before-images go to cc_phase0_backup (reason 'reader_templates 2026-11-30'). Refuses a second run.
-- Not touched: the password rows ("Word press login", raffle rows) and "Late Club Card delivery Template"'s
-- unfinished sentence (Tom to finish it; it gets no trigger key: card_not_arrived always goes to Tom).
DO $$
DECLARE n int;
BEGIN
  IF EXISTS (SELECT 1 FROM cc_phase0_backup WHERE reason = 'reader_templates 2026-11-30') THEN
    RAISE EXCEPTION 'already run';
  END IF;

  INSERT INTO cc_phase0_backup (table_name, row_id, before_row, reason)
  SELECT 'resources', r.id, to_jsonb(r), 'reader_templates 2026-11-30'
    FROM resources r WHERE r.category = 'template' AND r.title <> 'Word press login';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 12 THEN RAISE EXCEPTION 'expected 12 templates, found %', n; END IF;

  UPDATE resources r
     SET content_text = replace(replace(replace(replace(replace(r.content_text,
                          'XXXXXXXXX', '{{voucher_code}}'),
                          'XXX', '{{first_name}}'),
                          'XXx', '{{first_name}}'),
                          '[Business Name]', '{{business_name}}'),
                          '[Name]', '{{first_name}}'),
         updated_at = now()
   WHERE r.category = 'template' AND r.title <> 'Word press login';

  UPDATE resources SET trigger_key = 'gin_voucher', reply_from = 'info@thechiswickcalendar.co.uk'
   WHERE category = 'template' AND title = 'Gin Voucher Email Template';
  GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN RAISE EXCEPTION 'gin template not found'; END IF;

  UPDATE resources SET trigger_key = 'lost_card', reply_from = 'info@thechiswickcalendar.co.uk'
   WHERE category = 'template' AND title = 'Replacement Club Card template';
  GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN RAISE EXCEPTION 'replacement card template not found'; END IF;

  UPDATE resources SET reply_from = 'info@thechiswickcalendar.co.uk'
   WHERE category = 'template' AND title = 'Late Club Card delivery Template';
END $$;

-- check: no old placeholders left, two trigger keys
SELECT title, trigger_key, (content_text ~ 'XXX|XXx|\[Name\]') AS old_placeholder_left
  FROM resources WHERE category = 'template' ORDER BY trigger_key NULLS LAST, title;
