-- 18 Nov 2026 (speed / auto-update audit). Since 13 Nov the 02:10 task refresh and the 06:50 morning pipeline
-- failed every day: duplicate key on tasks_signal_key_open_uniq (stats:<contract>:2026-11). Cause: v_contract_status
-- LEFT JOINed v_business_financials, which has one row per QuickBooks customer, so a business linked to two
-- QuickBooks customers gave its contracts two rows, and the "send stats" rule made the same task twice. Because
-- run_morning_pipeline() is one transaction, that one failure also rolled back the QuickBooks terms, one-offs,
-- QuickBooks copy and QuickBooks email re-homing every day.
-- Fix 1: v_contract_status takes one financials row per business (the one with the most owing). Same columns.
-- Fix 2: run_morning_pipeline() runs each step on its own, so one failing step no longer undoes the others; a failed
-- step is recorded in system_task_runs.error and returned under "errors".
CREATE OR REPLACE VIEW public.v_contract_status WITH (security_invoker = true) AS
 SELECT c.id AS contract_id,
    c.business_id,
    b.name AS business_name,
    c.membership_type,
    c.contract_start,
    c.contract_end,
    c.contract_amount,
    c.billing_frequency,
    c.deal_terms,
    c.is_current,
    c.is_current AND c.contract_end >= CURRENT_DATE AS in_force,
    c.is_current AND c.contract_end < CURRENT_DATE AS lapsed,
        CASE
            WHEN c.contract_end IS NOT NULL THEN c.contract_end - CURRENT_DATE
            ELSE NULL::integer
        END AS days_to_renewal,
    f.qbo_customer_id,
    f.open_balance,
    f.days_overdue,
    f.payment_status
   FROM contracts c
     JOIN v_businesses b ON b.id = c.business_id
     LEFT JOIN LATERAL (
       SELECT x.qbo_customer_id, x.open_balance, x.days_overdue, x.payment_status
         FROM v_business_financials x
        WHERE x.business_id = c.business_id
        ORDER BY x.open_balance DESC NULLS LAST, x.qbo_customer_id
        LIMIT 1
     ) f ON true
  WHERE c.is_current;

CREATE OR REPLACE FUNCTION public.run_morning_pipeline()
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_terms integer; v_one_offs integer; v_qbo jsonb; v_engine jsonb; v_matched integer; v_qbo_emails integer;
        v_errors jsonb := '[]'::jsonb;
BEGIN
  BEGIN SELECT count(*) INTO v_terms FROM record_qbo_terms(false);
  EXCEPTION WHEN OTHERS THEN v_errors := v_errors || to_jsonb('record_qbo_terms: ' || SQLERRM); END;
  BEGIN v_one_offs := record_qbo_one_offs();
  EXCEPTION WHEN OTHERS THEN v_errors := v_errors || to_jsonb('record_qbo_one_offs: ' || SQLERRM); END;
  BEGIN SELECT jsonb_object_agg(action, affected) INTO v_qbo FROM sync_qbo_to_crm(false);
  EXCEPTION WHEN OTHERS THEN v_errors := v_errors || to_jsonb('sync_qbo_to_crm: ' || SQLERRM); END;
  BEGIN v_qbo_emails := rehome_quickbooks_emails();
  EXCEPTION WHEN OTHERS THEN v_errors := v_errors || to_jsonb('rehome_quickbooks_emails: ' || SQLERRM); END;
  BEGIN v_engine := refresh_system_tasks(false);
  EXCEPTION WHEN OTHERS THEN v_errors := v_errors || to_jsonb('refresh_system_tasks: ' || SQLERRM); END;
  BEGIN v_matched := match_prospect_leads();
  EXCEPTION WHEN OTHERS THEN v_errors := v_errors || to_jsonb('match_prospect_leads: ' || SQLERRM); END;
  IF jsonb_array_length(v_errors) > 0 THEN
    INSERT INTO system_task_runs (ran_at, dry_run, error) VALUES (now(), false, left('morning pipeline: ' || v_errors::text, 2000));
  END IF;
  RETURN jsonb_build_object('ran_at', now(), 'contracts_from_quickbooks', v_terms,
    'one_off_sales_recorded', v_one_offs, 'qbo', v_qbo, 'quickbooks_emails_rehomed', v_qbo_emails,
    'engine', v_engine, 'prospects_matched', v_matched, 'errors', v_errors);
END $function$;
