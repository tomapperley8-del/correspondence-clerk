-- 20261130_reader_runbook: daily desk routine sorts info@ reader emails through record_info_mail()
-- and makes the template replies as drafts in tom@'s Drafts (new STEP 1C). Never sends.
-- Needs migration 20261130_001_reader_mail and data script 20261130_reader_templates.
-- Undo: 20261130_reader_runbook_undo.sql (restores the body from cc_phase0_backup). Refuses a second run.
DO $$
DECLARE
  v_body text;
  a1 text := 'Skip anything already in mail_scan by internet_message_id.';
  a2 text := E'\nSTEP 2';
  ins1 text := E'Skip anything already in mail_scan by internet_message_id.\n'
    || E'READERS IN info@ (Club Card holders and other readers, not businesses): before matching info@ messages, pass that mailbox''s new search results, in batches of 25, to '
    || E'SELECT record_info_mail(''00000000-0000-0000-0000-000000000001'', $j$[{"mailbox": "info@thechiswickcalendar.co.uk", "internet_message_id": ..., "graph_id": <the message id>, "received_at": ..., "from": <sender address>, "from_name": <sender display name>, "subject": ..., "body": <the search summary>, "web_link": ...}]$j$::jsonb); '
    || E'It sorts the readers'' emails by fixed keyword rules and records them itself (gin tour codes, lost cards, cards not arrived, digital card problems, competition entries). Do not judge or reword any of it. '
    || E'It returns not_reader: the internet_message_ids that are not readers. Handle only those as below; the rest are already in mail_scan. Put its counts (readers, queued, needs_you, filed) in the heartbeat note.\n'
    || E'Whenever you record a received message in mail_scan yourself, fill from_email and from_name from the sender.';
  ins2 text := E'\nSTEP 1C - READER REPLY DRAFTS (after STEP 1B, so replies Tom has already sent are closed first).\n'
    || E'Run SELECT * FROM reader_drafts_to_make(''00000000-0000-0000-0000-000000000001''); For each row, call outlook_create_draft with to = [to_email], subject = subject, body = body_html exactly as given, bodyType ''html''. '
    || E'Then SELECT reader_draft_made(''<id>'', ''<the draft''''s message id>'', ''<its webLink>''); '
    || E'The text is Tom''s own template filled in by the database: never change a word, never add to it, never send. If a draft fails, skip it (it stays queued for tomorrow) and say so in the heartbeat note. Put the number of drafts made in the heartbeat note.\n';
BEGIN
  IF EXISTS (SELECT 1 FROM cc_phase0_backup WHERE reason = 'reader_runbook 2026-11-30') THEN RAISE EXCEPTION 'already run'; END IF;
  SELECT body INTO v_body FROM system_runbook WHERE id = 'daily_desk' FOR UPDATE;
  IF v_body IS NULL THEN RAISE EXCEPTION 'daily_desk runbook not found'; END IF;
  IF position('record_info_mail' IN v_body) > 0 THEN RAISE EXCEPTION 'runbook already mentions record_info_mail'; END IF;
  IF (length(v_body) - length(replace(v_body, a1, ''))) / length(a1) <> 1 THEN RAISE EXCEPTION 'anchor 1 not found exactly once'; END IF;
  IF (length(v_body) - length(replace(v_body, a2, ''))) / length(a2) <> 1 THEN RAISE EXCEPTION 'anchor 2 not found exactly once'; END IF;

  INSERT INTO cc_phase0_backup (table_name, row_id, before_row, reason)
  SELECT 'system_runbook', md5('system_runbook:daily_desk')::uuid, to_jsonb(s), 'reader_runbook 2026-11-30' FROM system_runbook s WHERE s.id = 'daily_desk';

  v_body := replace(v_body, a1, ins1);
  v_body := replace(v_body, a2, ins2 || a2);
  UPDATE system_runbook SET body = v_body, updated_at = now(),
         note = concat_ws(E'\n', note, '30 Nov 2026: info@ readers via record_info_mail; STEP 1C reader reply drafts (Tom''s decision 30 Nov).')
   WHERE id = 'daily_desk';
END $$;

SELECT length(body), position('record_info_mail' IN body) > 0 AS has_readers, position('STEP 1C' IN body) > 0 AS has_step_1c
  FROM system_runbook WHERE id = 'daily_desk';
