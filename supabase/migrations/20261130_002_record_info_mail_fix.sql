-- 20261130_002_record_info_mail_fix: record_info_mail used a record variable for the template, which fails
-- when no template matched (found by the rolled-back live test). Same function with plain variables.
-- 20261130_001 holds the fixed text too, so a fresh database gets it either way.
CREATE OR REPLACE FUNCTION public.record_info_mail(p_org uuid, p_rows jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  r jsonb; v_mailbox text; v_mid text; v_from text; v_name text; v_subj text; v_body text;
  v_reply_to text; v_first text; v_cat text; v_status text; v_note text; v_tpl_id uuid; v_tpl_text text; v_code text;
  v_text text; v_scan bigint; v_is_reader boolean; v_form boolean;
  res jsonb := jsonb_build_object('readers', 0, 'queued', 0, 'needs_you', 0, 'filed', 0, 'already_scanned', 0, 'bad', 0, 'not_reader', '[]'::jsonb);
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    v_mailbox := lower(btrim(coalesce(r->>'mailbox', 'info@thechiswickcalendar.co.uk')));
    v_mid := nullif(btrim(r->>'internet_message_id'), '');
    IF v_mid IS NULL OR nullif(r->>'received_at', '') IS NULL THEN
      res := jsonb_set(res, '{bad}', to_jsonb((res->>'bad')::int + 1)); CONTINUE;
    END IF;
    IF EXISTS (SELECT 1 FROM mail_scan s WHERE s.mailbox = v_mailbox AND s.internet_message_id = v_mid) THEN
      res := jsonb_set(res, '{already_scanned}', to_jsonb((res->>'already_scanned')::int + 1)); CONTINUE;
    END IF;
    v_from := lower(nullif(btrim(r->>'from'), ''));
    v_name := nullif(btrim(r->>'from_name'), '');
    v_subj := r->>'subject';
    v_body := left(coalesce(r->>'body', ''), 1000);
    v_reply_to := v_from; v_first := cc_reader_first_name(v_name); v_note := NULL;
    v_form := v_from IS NOT NULL AND cc_is_own_address(v_from)
              AND coalesce(v_subj, '') ~* '(contact us|enquiry from website|website contact)';

    IF v_form THEN
      -- website contact form: the reader's address and name are in the form text
      v_reply_to := (SELECT lower(m[1]) FROM regexp_matches(v_body, '([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})', 'g') AS m
                      WHERE NOT cc_is_own_address(m[1]) LIMIT 1);
      v_first := cc_reader_first_name(coalesce(substring(v_body FROM '(?i)name:\s*([A-Za-z''’-]+)'),
                                               substring(coalesce(v_subj, '') FROM '\(([A-Za-z''’-]+)[ ,)]')));
      v_is_reader := v_reply_to IS NULL OR NOT EXISTS (
        SELECT 1 FROM contacts c WHERE c.organization_id = p_org AND c.emails @> to_jsonb(ARRAY[v_reply_to]));
      IF v_reply_to IS NULL THEN v_note := 'website form: the reader''s address is not in the preview'; END IF;
    ELSE
      v_is_reader := v_from IS NOT NULL
        AND NOT cc_is_own_address(v_from)
        AND cc_is_personal_domain(split_part(v_from, '@', 2))
        AND v_from !~* '^(no-?reply|donotreply|do-not-reply|mailer-daemon|notifications?)[^@]*@'
        AND coalesce(v_subj, '') !~* 'promote my event'
        AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.organization_id = p_org AND c.emails @> to_jsonb(ARRAY[v_from]));
    END IF;

    IF NOT v_is_reader THEN
      res := jsonb_set(res, '{not_reader}', (res->'not_reader') || to_jsonb(v_mid)); CONTINUE;
    END IF;

    v_cat := cc_reader_category(v_subj, v_body);
    v_status := 'needs_you'; v_code := NULL; v_text := NULL; v_tpl_id := NULL; v_tpl_text := NULL;

    IF v_cat = 'freebie_entry' THEN
      v_status := 'filed';
    ELSIF v_cat IN ('gin_voucher', 'lost_card') THEN
      IF v_reply_to IS NULL THEN
        v_note := coalesce(v_note, 'no sender address');
      ELSIF coalesce(v_subj, '') ~* '^\s*(re|fw|fwd)\s*:' AND EXISTS (
              SELECT 1 FROM mail_scan s WHERE s.direction = 'sent' AND v_reply_to = ANY (s.to_emails)
                 AND s.received_at > now() - interval '60 days') THEN
        v_note := 'a reply in a conversation you have already answered';
      ELSE
        SELECT t.id, t.content_text INTO v_tpl_id, v_tpl_text FROM resources t
         WHERE t.organization_id = p_org AND t.trigger_key = v_cat LIMIT 1;
        IF v_tpl_id IS NULL THEN
          v_note := 'no template has trigger key ' || v_cat;
        ELSE
          IF v_cat = 'gin_voucher' THEN
            v_code := cc_reserve_gin_code(p_org, v_reply_to, v_name);
            IF v_code IS NULL THEN v_note := 'no gin codes left'; END IF;
          END IF;
          IF v_cat = 'lost_card' OR v_code IS NOT NULL THEN
            v_text := cc_fill_template(v_tpl_text, jsonb_build_object('first_name', v_first, 'voucher_code', v_code));
            IF v_text ~ '\{\{[a-z_]+\}\}' THEN
              v_note := 'the template has a placeholder that could not be filled';
              IF v_code IS NOT NULL THEN
                UPDATE gin_vouchers SET status = 'unused', email = NULL, reserved_at = NULL, requested_on = NULL, updated_at = now() WHERE code = v_code;
                v_code := NULL;
              END IF;
            ELSE
              v_status := 'queued';
              IF v_first IS NULL THEN v_note := 'no clear first name, greeting is "Hi,"'; END IF;
            END IF;
          END IF;
        END IF;
      END IF;
    END IF;

    INSERT INTO mail_scan (organization_id, mailbox, internet_message_id, graph_id, direction, from_email, from_name, subject,
                           received_at, disposition, note, web_link)
    VALUES (p_org, v_mailbox, v_mid, r->>'graph_id', 'received', v_from, v_name, v_subj,
            (r->>'received_at')::timestamptz, 'reader', 'reader: ' || v_cat, r->>'web_link')
    RETURNING id INTO v_scan;

    INSERT INTO reader_mail (organization_id, mail_scan_id, mailbox, internet_message_id, graph_id, web_link, from_email, from_name,
                             first_name, subject, preview, received_at, category, template_id, voucher_code, reply_subject, reply_text,
                             status, note)
    VALUES (p_org, v_scan, v_mailbox, v_mid, r->>'graph_id', r->>'web_link', v_reply_to, v_name,
            v_first, v_subj, nullif(v_body, ''), (r->>'received_at')::timestamptz, v_cat,
            CASE WHEN v_status = 'queued' THEN v_tpl_id END, v_code,
            CASE WHEN v_status = 'queued' THEN CASE WHEN coalesce(v_subj, '') ~* '^\s*re\s*:' THEN v_subj ELSE 'Re: ' || coalesce(v_subj, '') END END,
            v_text, v_status, v_note);

    res := jsonb_set(res, '{readers}', to_jsonb((res->>'readers')::int + 1));
    res := jsonb_set(res, ARRAY[CASE v_status WHEN 'queued' THEN 'queued' WHEN 'filed' THEN 'filed' ELSE 'needs_you' END],
                     to_jsonb((res->>CASE v_status WHEN 'queued' THEN 'queued' WHEN 'filed' THEN 'filed' ELSE 'needs_you' END)::int + 1));
  END LOOP;
  RETURN res;
END $$;
