-- 20261130_001_reader_mail
-- Reader emails to info@ (Club Card holders and other readers, not businesses).
-- The daily desk routine passes each info@ inbox message to record_info_mail(); keyword rules (no AI)
-- sort the readers' ones: gin_voucher and lost_card get Tom's own template text filled in (queued),
-- card_not_arrived, card_digital and reader_other go to Tom (needs_you), competition and Freebie entries
-- are kept quietly (filed). The routine then makes each queued reply as a draft in tom@'s Drafts
-- (reader_drafts_to_make / reader_draft_made); nothing is ever sent automatically.
-- When file_sent_mail sees Tom's reply go out, the reader row closes and a gin code it carries is issued.
-- Decision 30 Nov 2026 (docs/ui-overhaul-plan.md). Rollback: migrations/rollback/20261130_001_reader_mail_rollback.sql

-- 1. Templates: a trigger key and the mailbox the reply is meant to come from
ALTER TABLE public.resources ADD COLUMN IF NOT EXISTS trigger_key text;
ALTER TABLE public.resources ADD COLUMN IF NOT EXISTS reply_from text;
CREATE UNIQUE INDEX IF NOT EXISTS resources_trigger_key_uniq
  ON public.resources (organization_id, trigger_key) WHERE trigger_key IS NOT NULL;

-- 2. The sender's display name (for {{first_name}})
ALTER TABLE public.mail_scan ADD COLUMN IF NOT EXISTS from_name text;

-- 3. Reader emails
CREATE TABLE IF NOT EXISTS public.reader_mail (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL,
  mail_scan_id        bigint UNIQUE REFERENCES public.mail_scan(id) ON DELETE SET NULL,
  mailbox             text NOT NULL,
  internet_message_id text,
  graph_id            text,
  web_link            text,
  from_email          text,
  from_name           text,
  first_name          text,
  subject             text,
  preview             text,
  received_at         timestamptz,
  category            text NOT NULL CHECK (category IN ('gin_voucher', 'lost_card', 'card_not_arrived', 'card_digital', 'freebie_entry', 'reader_other')),
  template_id         uuid REFERENCES public.resources(id) ON DELETE SET NULL,
  voucher_code        text REFERENCES public.gin_vouchers(code),
  reply_subject       text,
  reply_text          text,
  status              text NOT NULL CHECK (status IN ('queued', 'drafted', 'sent', 'needs_you', 'done', 'dismissed', 'filed')),
  draft_id            text,
  draft_web_link      text,
  note                text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  drafted_at          timestamptz,
  sent_at             timestamptz,
  closed_at           timestamptz,
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reader_mail_status_idx ON public.reader_mail (organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS reader_mail_from_idx ON public.reader_mail (lower(from_email));

ALTER TABLE public.reader_mail ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can read own organization reader mail" ON public.reader_mail;
CREATE POLICY "Users can read own organization reader mail" ON public.reader_mail
  FOR SELECT USING (organization_id = get_user_organization_id());
DROP POLICY IF EXISTS "Users can update own organization reader mail" ON public.reader_mail;
CREATE POLICY "Users can update own organization reader mail" ON public.reader_mail
  FOR UPDATE USING (organization_id = get_user_organization_id()) WITH CHECK (organization_id = get_user_organization_id());
REVOKE ALL ON public.reader_mail FROM anon;
GRANT SELECT, UPDATE ON public.reader_mail TO authenticated;
GRANT ALL ON public.reader_mail TO service_role;

-- 4. Helpers

-- First name from a display name, only when it is clearly a first name; otherwise NULL (greeting becomes "Hi,")
CREATE OR REPLACE FUNCTION public.cc_reader_first_name(p_name text)
 RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE t text;
BEGIN
  IF p_name IS NULL OR position('@' IN p_name) > 0 THEN RETURN NULL; END IF;
  t := split_part(btrim(regexp_replace(p_name, '["“”]', '', 'g')), ' ', 1);
  IF t !~ '^[A-Za-z][A-Za-z''’-]+$' THEN RETURN NULL; END IF;
  IF lower(t) IN ('info', 'admin', 'hello', 'the', 'mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'team', 'office', 'contact',
                  'enquiries', 'sales', 'support', 'customer', 'dear', 'chiswick', 'mailer', 'no', 'noreply') THEN RETURN NULL; END IF;
  IF t = upper(t) OR t = lower(t) THEN t := initcap(lower(t)); END IF;
  RETURN t;
END $$;

-- Keyword rules, first match wins. Tom-only categories come first so they are never answered by a template.
CREATE OR REPLACE FUNCTION public.cc_reader_category(p_subject text, p_preview text)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT CASE
    WHEN t ~ '(apple|google) ?wallet|\mdigital\M.{0,40}\mcard|\mcard\M.{0,40}\mdigital\M|\mthe app\M|\minstall' THEN 'card_digital'
    WHEN t ~ '(not|never|hasn.?t|haven.?t|has not|have not|didn.?t|did not) (yet )?(arrived|received|receive|come|turned up)|not received|lost in the post|still waiting' THEN 'card_not_arrived'
    WHEN t ~ '\mcompetition|\mquiz\M|\mfreebie|\mwreath|\mcomp\M|\manswer\M|\mentry\M|^\s*(re:\s*)?win\M' THEN 'freebie_entry'
    WHEN t ~ '\mgin\M|sipsmith|distillery|\mtour\M|\mvoucher' THEN 'gin_voucher'
    WHEN t ~ '\mlost\M|\mstolen\M|\mwallet\M|\mreplace|\mmisplaced\M' AND t ~ '\mcard' THEN 'lost_card'
    ELSE 'reader_other' END
  FROM (SELECT lower(coalesce(p_subject, '') || ' ' || coalesce(p_preview, '')) AS t) x
$$;

-- Fill {{placeholders}} from a jsonb of values. A missing first name drops it ("Hi {{first_name}}," -> "Hi,").
CREATE OR REPLACE FUNCTION public.cc_fill_template(p_text text, p_values jsonb)
 RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE v text := p_text; k text; val text;
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF nullif(btrim(coalesce(p_values->>'first_name', '')), '') IS NULL THEN
    v := regexp_replace(v, '[ \t]*\{\{first_name\}\}', '', 'g');
  END IF;
  FOR k, val IN SELECT key, value FROM jsonb_each_text(coalesce(p_values, '{}'::jsonb)) LOOP
    IF val IS NOT NULL THEN v := replace(v, '{{' || k || '}}', val); END IF;
  END LOOP;
  RETURN v;
END $$;

-- Plain template text to the simple HTML the Outlook connector accepts (p, br, a)
CREATE OR REPLACE FUNCTION public.cc_text_to_html(p_text text)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT string_agg('<p>' || regexp_replace(
           regexp_replace(replace(replace(replace(para, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'),
                          '(https?://[^\s<]+)', '<a href="\1">\1</a>', 'g'),
           '\n', '<br>', 'g') || '</p>', '' ORDER BY n)
  FROM regexp_split_to_table(btrim(replace(coalesce(p_text, ''), E'\r', '')), E'\n\\s*\n') WITH ORDINALITY AS s(para, n)
  WHERE btrim(para) <> ''
$$;

-- Take the next gin code, atomically. Codes from sheet row 1025 first, the blank-row ones (below 1025) last.
CREATE OR REPLACE FUNCTION public.cc_reserve_gin_code(p_org uuid, p_email text, p_name text DEFAULT NULL)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE v_code text;
BEGIN
  UPDATE gin_vouchers g
     SET status = 'reserved', email = lower(btrim(p_email)), member_name = coalesce(p_name, g.member_name),
         requested_on = cc_today(), reserved_at = now(), updated_at = now()
   WHERE g.code = (SELECT x.code FROM gin_vouchers x
                    WHERE x.organization_id = p_org AND x.status = 'unused'
                    ORDER BY (x.sheet_row < 1025), x.sheet_row
                    LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING g.code INTO v_code;
  RETURN v_code;
END $$;

-- 5. The routine's call for info@ inbox messages.
-- p_rows: [{mailbox, internet_message_id, graph_id, received_at, from, from_name, subject, body (the search summary), web_link}]
-- Records the readers' messages (mail_scan disposition 'reader' + a reader_mail row) and returns the
-- internet_message_ids that are NOT readers, for the routine to handle as before.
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

-- 6. The routine's drafting step: what to draft, then record each draft made
CREATE OR REPLACE FUNCTION public.reader_drafts_to_make(p_org uuid)
 RETURNS TABLE (id uuid, to_email text, subject text, body_html text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT rm.id, rm.from_email, rm.reply_subject, cc_text_to_html(rm.reply_text)
    FROM reader_mail rm
   WHERE rm.organization_id = p_org AND rm.status = 'queued' AND rm.from_email IS NOT NULL AND rm.reply_text IS NOT NULL
   ORDER BY rm.received_at
$$;

CREATE OR REPLACE FUNCTION public.reader_draft_made(p_id uuid, p_draft_id text, p_web_link text DEFAULT NULL)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  UPDATE reader_mail SET status = 'drafted', draft_id = p_draft_id, draft_web_link = p_web_link,
         drafted_at = now(), updated_at = now()
   WHERE id = p_id AND status = 'queued';
  RETURN FOUND;
END $$;

-- 7. Called by file_sent_mail for a sent message to a reader: close their open rows, issue a code seen in the text
CREATE OR REPLACE FUNCTION public.cc_reader_reply_seen(p_scan_id bigint, p_body text)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE s record; rm record; n int := 0;
BEGIN
  SELECT * INTO s FROM mail_scan WHERE id = p_scan_id;
  IF NOT FOUND THEN RETURN 0; END IF;
  FOR rm IN SELECT * FROM reader_mail
             WHERE organization_id = s.organization_id AND lower(from_email) = ANY (s.to_emails)
               AND status IN ('queued', 'drafted', 'needs_you') AND received_at <= s.received_at
             ORDER BY received_at LOOP
    IF rm.voucher_code IS NOT NULL AND position(rm.voucher_code IN coalesce(p_body, '') || ' ' || coalesce(s.subject, '')) > 0 THEN
      UPDATE gin_vouchers SET status = 'issued', issued_on = (s.received_at AT TIME ZONE 'Europe/London')::date, updated_at = now()
       WHERE code = rm.voucher_code AND status = 'reserved';
    END IF;
    UPDATE reader_mail
       SET status = CASE WHEN rm.status = 'needs_you' THEN 'done' ELSE 'sent' END,
           sent_at = s.received_at, closed_at = now(), updated_at = now(),
           note = CASE WHEN rm.voucher_code IS NOT NULL AND position(rm.voucher_code IN coalesce(p_body, '') || ' ' || coalesce(s.subject, '')) = 0
                       THEN concat_ws('; ', rm.note, 'reply sent but the code was not seen in it: settle on the Gin vouchers page') ELSE rm.note END
     WHERE id = rm.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.record_info_mail(uuid, jsonb), public.reader_drafts_to_make(uuid), public.reader_draft_made(uuid, text, text),
  public.cc_reader_reply_seen(bigint, text), public.cc_reserve_gin_code(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_info_mail(uuid, jsonb), public.reader_drafts_to_make(uuid), public.reader_draft_made(uuid, text, text),
  public.cc_reader_reply_seen(bigint, text), public.cc_reserve_gin_code(uuid, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cc_reader_first_name(text), public.cc_reader_category(text, text), public.cc_fill_template(text, jsonb),
  public.cc_text_to_html(text) TO authenticated, service_role;

-- 8. file_sent_mail: a sent message to a reader with an open reader_mail row is 'reader_reply' (body kept,
--    so the gin code can be seen), and cc_reader_reply_seen closes the reader's row. Otherwise unchanged
--    from 20261105_002_audit_rules.sql.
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
  res jsonb := jsonb_build_object('filed', 0, 'already_on_file', 0, 'skipped', 0, 'held', 0, 'already_scanned', 0, 'bad', 0, 'reader_replies', 0);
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
        IF EXISTS (SELECT 1 FROM reader_mail rm WHERE rm.organization_id = p_org AND lower(rm.from_email) = ANY (v_addrs)
                     AND rm.status IN ('queued', 'drafted', 'needs_you')) THEN
          v_disp := 'reader_reply'; v_note := 'reply to a reader'; v_key := NULL; v_name := NULL;
        ELSIF cc_is_personal_domain(split_part(v_key, '@', 2)) OR v_key ~* '^(no-?reply|donotreply|do-not-reply|mailer-daemon)@' THEN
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
            CASE WHEN v_disp IN ('backfilled', 'unmatched', 'reader_reply') THEN v_body END, r->>'web_link', v_key, v_name)
    RETURNING id INTO v_scan;

    IF v_disp = 'backfilled' THEN
      v_corr := cc_insert_sent_mail(v_scan, v_biz, v_contact, v_cc, v_other);
      UPDATE mail_scan SET correspondence_id = v_corr, body = NULL WHERE id = v_scan;
      res := jsonb_set(res, '{filed}', to_jsonb((res->>'filed')::int + 1));
    ELSIF v_disp = 'linked' THEN
      res := jsonb_set(res, '{already_on_file}', to_jsonb((res->>'already_on_file')::int + 1));
    ELSIF v_disp = 'reader_reply' THEN
      PERFORM cc_reader_reply_seen(v_scan, v_body);
      res := jsonb_set(res, '{reader_replies}', to_jsonb((res->>'reader_replies')::int + 1));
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
