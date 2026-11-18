-- Restores the 18 Nov live definitions (before 20261118_002).
CREATE OR REPLACE VIEW public.v_contract_status WITH (security_invoker = true) AS
 SELECT c.id AS contract_id, c.business_id, b.name AS business_name, c.membership_type, c.contract_start, c.contract_end,
    c.contract_amount, c.billing_frequency, c.deal_terms, c.is_current,
    c.is_current AND c.contract_end >= CURRENT_DATE AS in_force,
    c.is_current AND c.contract_end < CURRENT_DATE AS lapsed,
    CASE WHEN c.contract_end IS NOT NULL THEN c.contract_end - CURRENT_DATE ELSE NULL::integer END AS days_to_renewal,
    f.qbo_customer_id, f.open_balance, f.days_overdue, f.payment_status
   FROM contracts c
     JOIN v_businesses b ON b.id = c.business_id
     LEFT JOIN v_business_financials f ON f.business_id = c.business_id
  WHERE c.is_current;

CREATE OR REPLACE FUNCTION public.run_morning_pipeline()
 RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_terms integer; v_one_offs integer; v_qbo jsonb; v_engine jsonb; v_matched integer; v_qbo_emails integer;
BEGIN
  SELECT count(*) INTO v_terms FROM record_qbo_terms(false);
  v_one_offs := record_qbo_one_offs();
  SELECT jsonb_object_agg(action, affected) INTO v_qbo FROM sync_qbo_to_crm(false);
  v_qbo_emails := rehome_quickbooks_emails();
  v_engine  := refresh_system_tasks(false);
  v_matched := match_prospect_leads();
  RETURN jsonb_build_object('ran_at', now(), 'contracts_from_quickbooks', v_terms,
    'one_off_sales_recorded', v_one_offs, 'qbo', v_qbo, 'quickbooks_emails_rehomed', v_qbo_emails,
    'engine', v_engine, 'prospects_matched', v_matched);
END $function$;
