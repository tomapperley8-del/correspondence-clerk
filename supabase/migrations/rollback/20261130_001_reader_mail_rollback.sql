-- Rollback for 20261130_001_reader_mail: restores file_sent_mail from 20261105_002 and removes the reader objects.
-- reader_mail rows are lost; gin codes reserved by it stay reserved (release them first if wanted).
CREATE OR REPLACE FUNCTION public.file_sent_mail(p_org uuid, p_rows jsonb, p_mailbox text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r jsonb; rec jsonb; m record;
  v_mailbox text; v_mid text; v_sent timestamptz; v_subj text; v_body text; v_hash text;
  v_ext jsonb; v_team int; v_biz uuid; v_contact uuid; v_cc uuid[]; v_other uuid[];
  v_disp text; v_note text; v_key text; v_name text; v_dup uuid; v_corr uuid; v_scan bigint;
  v_addrs text[]; v_ccs text[]; v_dom text;
  res jsonb := jsonb_build_object('filed', 0, 'already_on_file', 0, 'skipped', 0, 'held', 0, 'already_scanned', 0, 'bad', 0);
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    v_mailbox := lower(btrim(r->>'mailbox')); v_mid := nullif(btrim(r->>'internet_message_id'), '');
    IF v_mailbox IS NULL OR v_mid IS NULL OR nullif(r->>'sent_at', '') IS NULL THEN
      res := jsonb_set(res, '{bad}', to_jsonb((res->>'bad')::int + 1)); CONTINUE;
    END IF;
    IF EXISTS (SELECT 1 FROM mail_scan s WHERE s.mailbox = v_mailbox AND s.internet_message_id = v_mid) THEN
      res := jsonb_set(res, '{already_scanned}', to_jsonb((res->>'already_scanned')::int + 1)); CONTINUE;
    END IF;
    v_sent := (r->>'sent_at')::timestamptz; v_subj := r->>'subject'; v_body := coalesce(r->>'body', '');
    v_hash := cc_sha256(v_body);
    v_disp := NULL; v_note := NULL; v_biz := NULL; v_contact := NULL; v_cc := '{}'; v_other := '{}'; v_key := NULL; v_name := NULL; v_team := 0;

    -- recipients that are not our own addresses, To before Cc
    SELECT coalesce(jsonb_agg(x ORDER BY k, ord), '[]') INTO v_ext FROM (
      SELECT jsonb_build_object('address', lower(btrim(e->>'address')), 'name', nullif(btrim(coalesce(e->>'name', '')), ''), 'kind', coalesce(nullif(e->>'kind', ''), 'to')) AS x,
             (coalesce(e->>'kind', 'to') = 'cc') AS k, ord
        FROM jsonb_array_elements(coalesce(r->'recipients', '[]')) WITH ORDINALITY AS t(e, ord)
       WHERE position('@' IN coalesce(e->>'address', '')) > 0 AND NOT cc_is_own_address(e->>'address')
    ) q;
    SELECT array_agg(a->>'address'), array_agg(a->>'address') FILTER (WHERE a->>'kind' = 'cc')
      INTO v_addrs, v_ccs FROM jsonb_array_elements(v_ext) a;

    IF coalesce(v_subj, '') ~* '^\s*(accepted|declined|tentative|canceled|cancelled|automatic reply)\s*:' THEN
      v_disp := 'ignored_noise'; v_note := 'calendar reply or automatic reply';
    ELSIF jsonb_array_length(v_ext) = 0 THEN
      v_disp := 'ignored_noise'; v_note := 'only our own addresses';
    ELSE
      -- contact match, To before Cc
      FOR rec IN SELECT * FROM jsonb_array_elements(v_ext) LOOP
        SELECT c.id AS contact_id, c.business_id, vb.is_commercial INTO m
          FROM contacts c JOIN v_businesses vb ON vb.id = c.business_id
         WHERE c.organization_id = p_org AND c.is_active AND vb.merged_into IS NULL AND vb.status IS DISTINCT FROM 'Not a business'
           AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(c.emails) em WHERE lower(em) = rec->>'address')
         ORDER BY c.is_primary DESC, c.created_at LIMIT 1;
        IF FOUND THEN
          IF NOT m.is_commercial THEN v_team := v_team + 1;
          ELSIF v_biz IS NULL THEN v_biz := m.business_id; v_contact := m.contact_id;
          ELSIF m.business_id = v_biz AND m.contact_id <> v_contact THEN v_cc := array_append(v_cc, m.contact_id);
          ELSIF m.business_id <> v_biz THEN v_other := array_append(v_other, m.business_id);
          END IF;
        END IF;
      END LOOP;
      -- company domain, when no contact matched
      IF v_biz IS NULL AND v_team = 0 THEN
        FOR rec IN SELECT * FROM jsonb_array_elements(v_ext) LOOP
          v_dom := split_part(rec->>'address', '@', 2);
          v_biz := cc_business_for_domain_readonly(p_org, v_dom);
          EXIT WHEN v_biz IS NOT NULL;
        END LOOP;
      END IF;
      IF v_biz IS NOT NULL THEN
        v_dup := cc_sent_mail_duplicate(v_biz, v_sent, v_subj, v_hash);
        IF v_dup IS NOT NULL THEN
          v_disp := 'linked'; v_corr := v_dup; v_note := 'already on file';
        ELSE
          v_disp := 'backfilled';
        END IF;
      ELSIF v_team > 0 THEN
        v_disp := 'ignored_noise'; v_note := 'sent to the team';
      ELSE
        rec := v_ext->0;
        v_key := rec->>'address'; v_name := rec->>'name';
        IF cc_is_personal_domain(split_part(v_key, '@', 2)) OR v_key ~* '^(no-?reply|donotreply|do-not-reply|mailer-daemon)@' THEN
          v_disp := 'ignored_noise'; v_note := 'personal or automatic address, no contact on file'; v_key := NULL; v_name := NULL;
        ELSE
          v_disp := 'unmatched'; v_note := 'no contact or business matches ' || v_key;
        END IF;
      END IF;
    END IF;

    INSERT INTO mail_scan (organization_id, mailbox, internet_message_id, graph_id, direction, from_email, to_emails, cc_emails,
                           subject, received_at, business_id, correspondence_id, disposition, note, body, web_link, held_key, held_name)
    VALUES (p_org, v_mailbox, v_mid, r->>'graph_id', 'sent', lower(coalesce(r->>'from', v_mailbox)), v_addrs, v_ccs,
            v_subj, v_sent, CASE WHEN v_disp IN ('backfilled', 'linked') THEN v_biz END, v_corr, v_disp, v_note,
            CASE WHEN v_disp IN ('backfilled', 'unmatched') THEN v_body END, r->>'web_link', v_key, v_name)
    RETURNING id INTO v_scan;

    IF v_disp = 'backfilled' THEN
      v_corr := cc_insert_sent_mail(v_scan, v_biz, v_contact, v_cc, v_other);
      UPDATE mail_scan SET correspondence_id = v_corr, body = NULL WHERE id = v_scan;
      res := jsonb_set(res, '{filed}', to_jsonb((res->>'filed')::int + 1));
    ELSIF v_disp = 'linked' THEN
      res := jsonb_set(res, '{already_on_file}', to_jsonb((res->>'already_on_file')::int + 1));
    ELSIF v_disp = 'unmatched' THEN
      res := jsonb_set(res, '{held}', to_jsonb((res->>'held')::int + 1));
    ELSE
      res := jsonb_set(res, '{skipped}', to_jsonb((res->>'skipped')::int + 1));
    END IF;
    v_corr := NULL;
  END LOOP;
  IF (res->>'filed')::int > 0 THEN PERFORM refresh_business_truth(NULL); END IF;
  -- the run record system_alarm() watches: written on every call, even with no messages
  INSERT INTO sent_mail_runs (organization_id, mailbox, rows_seen, result) VALUES (p_org, lower(p_mailbox), jsonb_array_length(p_rows), res);
  RETURN res;
END $function$
;

DROP FUNCTION IF EXISTS public.cc_reader_reply_seen(bigint, text);
DROP FUNCTION IF EXISTS public.reader_draft_made(uuid, text, text);
DROP FUNCTION IF EXISTS public.reader_drafts_to_make(uuid);
DROP FUNCTION IF EXISTS public.record_info_mail(uuid, jsonb);
DROP FUNCTION IF EXISTS public.cc_reserve_gin_code(uuid, text, text);
DROP FUNCTION IF EXISTS public.cc_text_to_html(text);
DROP FUNCTION IF EXISTS public.cc_fill_template(text, jsonb);
DROP FUNCTION IF EXISTS public.cc_reader_category(text, text);
DROP FUNCTION IF EXISTS public.cc_reader_first_name(text);
DROP TABLE IF EXISTS public.reader_mail;
DROP INDEX IF EXISTS public.resources_trigger_key_uniq;
ALTER TABLE public.resources DROP COLUMN IF EXISTS trigger_key;
ALTER TABLE public.resources DROP COLUMN IF EXISTS reply_from;
ALTER TABLE public.mail_scan DROP COLUMN IF EXISTS from_name;
