\set ON_ERROR_STOP on
-- Runs only after the existing signed BASIC-03 fee fixtures in isolated PG18.
BEGIN;
\ir ../../infra/database/verification/s07-fee-service-range-candidate.sql
DO $$
DECLARE
  t constant uuid := '95000000-0000-4000-8000-000000000001';
  e constant uuid := '95000000-0000-4000-8000-000000000002';
  a uuid; other_a uuid; f uuid; once_item uuid; draft_id uuid; line_id uuid;
  sample billing.invoice_line%ROWTYPE;
  m date := date_trunc('month',clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
  next_month date := (m + interval '1 month')::date;
  far_on date := (m + interval '3 months')::date;
  new_id uuid := gen_random_uuid();
  before_count bigint;
BEGIN
  PERFORM set_config('app.tenant_id',t::text,true);
  SELECT fee_item_id INTO STRICT f FROM billing.fee_item
    WHERE tenant_id=t AND legal_entity_id=e AND code='TUITION-BASIC';
  SELECT fee_item_id INTO STRICT once_item FROM billing.fee_item
    WHERE tenant_id=t AND legal_entity_id=e AND code='EXAM-BASIC';
  SELECT i.billing_account_id, i.invoice_id INTO STRICT a,draft_id
    FROM billing.invoice i JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
    WHERE i.tenant_id=t AND i.legal_entity_id=e AND l.fee_item_id=f
      AND i.status='partially-paid';
  IF billing.s07_candidate_history_guard(t,e,a,f,m,m+6) <> 'overlap'
    OR billing.s07_candidate_history_guard(t,e,a,f,m-1,m) <> 'overlap'
    OR billing.s07_candidate_history_guard(t,e,a,f,next_month,next_month+6) <> 'clear'
    OR billing.s07_candidate_history_guard(t,e,a,f,m-1,m-1) <> 'overlap'
    OR billing.s07_candidate_history_guard(t,e,a,once_item,far_on,far_on+6) <> 'review'
  THEN RAISE EXCEPTION 'legacy monthly/opening/once history failed'; END IF;

  BEGIN
    PERFORM billing.s07_candidate_history_guard(t,e,a,f,far_on+1,far_on);
    RAISE EXCEPTION 'reversed range accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM billing.s07_candidate_history_guard(gen_random_uuid(),e,a,f,m,m);
    RAISE EXCEPTION 'foreign tenant accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM billing.s07_candidate_history_guard(t,e,gen_random_uuid(),f,m,m);
    RAISE EXCEPTION 'unknown account accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  SELECT * INTO STRICT sample FROM billing.invoice_line
    WHERE tenant_id=t AND legal_entity_id=e AND invoice_id=draft_id;
  SELECT count(*) INTO before_count FROM billing.invoice_line WHERE tenant_id=t AND legal_entity_id=e;
  -- Synthetic advanced draft, using existing canonical account/item/assignment.
  INSERT INTO billing.invoice(tenant_id,legal_entity_id,invoice_id,billing_account_id,
    invoice_number,issue_date,due_date,currency,subtotal_minor,total_minor,balance_minor,created_by,idempotency_key)
  VALUES(t,e,new_id,a,'S07-QA-ADVANCED',m,far_on,'BDT',sample.total_minor,sample.total_minor,
    sample.total_minor,'s07-isolated-fixture','s07-isolated-fixture');
  INSERT INTO billing.invoice_line(tenant_id,legal_entity_id,invoice_id,line_number,fee_item_id,
    description,quantity,unit_amount_minor,gross_minor,taxable_minor,total_minor,income_account_id,
    basic_service_period,basic_assignment_id,basic_service_starts_on,basic_service_ends_on)
  VALUES(t,e,new_id,1,f,'Synthetic weekly service',1,sample.total_minor,sample.total_minor,
    sample.total_minor,sample.total_minor,sample.income_account_id,
    'weekly:'||to_char(far_on,'YYYY-MM-DD'),sample.basic_assignment_id,far_on,far_on+6)
  RETURNING invoice_line_id INTO line_id;

  SELECT i.billing_account_id INTO other_a FROM billing.invoice i
    JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
    WHERE i.tenant_id=t AND i.legal_entity_id=e AND l.fee_item_id=f
      AND i.billing_account_id<>a LIMIT 1;
  IF other_a IS NULL OR billing.s07_candidate_history_guard(t,e,other_a,f,far_on,far_on+6) <> 'clear'
    THEN RAISE EXCEPTION 'unrelated account collision'; END IF;
  IF billing.s07_candidate_history_guard(t,e,a,f,far_on+6,far_on+12) <> 'overlap'
    OR billing.s07_candidate_history_guard(t,e,a,f,far_on-6,far_on-1) <> 'clear'
    OR billing.s07_candidate_history_guard(t,e,a,f,far_on+7,far_on+13) <> 'clear'
    OR billing.s07_candidate_history_guard(t,e,a,f,far_on-10,far_on+90) <> 'overlap'
  THEN RAISE EXCEPTION 'advanced overlap/adjacency failed'; END IF;
  BEGIN
    UPDATE billing.invoice_line SET basic_service_ends_on=far_on+7
      WHERE tenant_id=t AND legal_entity_id=e AND invoice_line_id=line_id;
    RAISE EXCEPTION 'advanced history mutable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    DELETE FROM billing.invoice_line
      WHERE tenant_id=t AND legal_entity_id=e AND invoice_line_id=line_id;
    RAISE EXCEPTION 'advanced history deletable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE billing.invoice_line SET basic_service_starts_on=far_on,basic_service_ends_on=far_on+6
      WHERE tenant_id=t AND legal_entity_id=e AND invoice_line_id=sample.invoice_line_id;
    RAISE EXCEPTION 'legacy reinterpretation accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE billing.invoice SET status='voided'
    WHERE tenant_id=t AND legal_entity_id=e AND invoice_id=new_id;
  IF billing.s07_candidate_history_guard(t,e,a,f,far_on,far_on+6) <> 'review'
    THEN RAISE EXCEPTION 'voided occurrence silently reusable'; END IF;
  IF (SELECT count(*) FROM billing.invoice_line WHERE tenant_id=t AND legal_entity_id=e)
      <> before_count+1 THEN RAISE EXCEPTION 'unexpected invoice mutation'; END IF;
  IF has_function_privilege('app_production_runtime',
    'billing.s07_candidate_history_guard(uuid,uuid,uuid,uuid,date,date)','EXECUTE')
    OR has_function_privilege('app_production_runtime',
    'billing.s07_candidate_keep_service_range()','EXECUTE')
  THEN RAISE EXCEPTION 'unexpected runtime grant'; END IF;
END;
$$;
ROLLBACK;
\echo 'S07 canonical service range: legacy, advanced, adjacency, scope, immutability and privilege checks PASS'
