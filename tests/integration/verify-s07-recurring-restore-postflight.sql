\set ON_ERROR_STOP on
-- Read-only postflight used before backup and on BOTH independent cold restores.
-- No data mutation and no source-level PII in the output.
BEGIN READ ONLY;
DO $s07$
DECLARE
  t constant uuid := '95000000-0000-4000-8000-000000000001';
  e constant uuid := '95000000-0000-4000-8000-000000000002';
  inv record;
  count_lines bigint;
  payment_count bigint;
  allocations bigint;
  journal_lines bigint;
  trig_count bigint;
  occurrence record;
  release_shape boolean;
BEGIN
  SELECT EXISTS(SELECT 1 FROM platform.schema_migration
    WHERE migration_id='202612080001_S07-01_recurring_fee' AND stream_id='S07-01')
    INTO release_shape;
  SELECT i.invoice_id,i.billing_account_id,i.issue_date,i.due_date,
         i.total_minor,i.balance_minor,i.allocated_minor,i.status,
         i.journal_entry_id,l.basic_service_period,l.basic_service_starts_on,
         l.basic_service_ends_on,l.basic_assignment_id,l.fee_item_id,
         l.total_minor AS line_total
  INTO STRICT inv
  FROM billing.invoice i
  JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
  JOIN billing.fee_item f USING(tenant_id,legal_entity_id,fee_item_id)
  WHERE i.tenant_id=t AND i.legal_entity_id=e
    AND f.code='S07-COLD-RESTORE-QA';

  IF inv.status IS DISTINCT FROM 'partially-paid'
     OR inv.total_minor<>17500 OR inv.balance_minor<>10000
     OR inv.allocated_minor<>7500 OR inv.journal_entry_id IS NULL
     OR inv.basic_assignment_id IS NULL
     OR inv.line_total<>17500
     OR inv.basic_service_starts_on IS DISTINCT FROM inv.issue_date
     OR inv.basic_service_period IS DISTINCT FROM
          'quarterly:'||to_char(inv.issue_date,'YYYY-MM-DD')
     OR inv.due_date IS DISTINCT FROM inv.issue_date+4
  THEN RAISE EXCEPTION 'S07 restored invoice provenance and payment mismatch'; END IF;

  IF release_shape THEN
    SELECT * INTO STRICT occurrence
    FROM billing.basic_fee_occurrence(
      'quarterly', inv.issue_date, NULL, inv.issue_date,
      inv.issue_date, 4, NULL);
  ELSE
    SELECT * INTO STRICT occurrence
    FROM billing.basic_fee_occurrence_candidate(
      'quarterly', inv.issue_date, NULL, inv.issue_date,
      inv.issue_date, 4, NULL);
  END IF;
  IF inv.basic_service_ends_on IS DISTINCT FROM occurrence.service_ends_on
  THEN RAISE EXCEPTION 'S07 restored quarterly service anchor drift'; END IF;

  SELECT count(*) INTO count_lines FROM billing.invoice_line l
  WHERE l.tenant_id=t AND l.legal_entity_id=e AND l.invoice_id=inv.invoice_id;
  SELECT count(*) INTO payment_count
  FROM billing.payment_record p
  JOIN billing.payment_allocation a USING(tenant_id,legal_entity_id,payment_id)
  WHERE a.tenant_id=t AND a.legal_entity_id=e
    AND a.invoice_id=inv.invoice_id
    AND p.amount_minor=7500 AND a.amount_minor=7500;
  SELECT count(*) INTO allocations FROM billing.payment_allocation
  WHERE tenant_id=t AND legal_entity_id=e AND invoice_id=inv.invoice_id;
  SELECT count(*) INTO journal_lines FROM ledger.journal_line
  WHERE tenant_id=t AND legal_entity_id=e
    AND journal_entry_id=inv.journal_entry_id
    AND amount_minor=17500;
  IF count_lines<>1 OR payment_count<>1 OR allocations<>1
     OR journal_lines<>2
  THEN RAISE EXCEPTION 'S07 restored invoice/payment/journal cardinality mismatch'; END IF;

  SELECT count(*) INTO trig_count FROM pg_trigger g
  JOIN pg_class c ON c.oid=g.tgrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='billing' AND NOT g.tgisinternal AND g.tgenabled='O'
    AND g.tgname IN (
      CASE WHEN release_shape THEN 's07_keep_service_range' ELSE 's07_candidate_keep_service_range' END,
      CASE WHEN release_shape THEN 's07_validate_advanced_line' ELSE 's07_candidate_validate_advanced_line' END,
      CASE WHEN release_shape THEN 's07_keep_invoice_source' ELSE 's07_candidate_keep_invoice_source' END,
      CASE WHEN release_shape THEN 's07_keep_assignment_source' ELSE 's07_candidate_keep_assignment_source' END,
      CASE WHEN release_shape THEN 's07_keep_schedule_source' ELSE 's07_candidate_keep_schedule_source' END,
      CASE WHEN release_shape THEN 's07_keep_account_holder' ELSE 's07_candidate_keep_account_holder' END
    );
  IF trig_count<>6 THEN RAISE EXCEPTION 'S07 restored provenance trigger drift'; END IF;
  IF has_function_privilege('app_production_runtime',
     CASE WHEN release_shape
       THEN 'billing.s07_history_guard(uuid,uuid,uuid,uuid,date,date)'
       ELSE 'billing.s07_candidate_history_guard(uuid,uuid,uuid,uuid,date,date)' END, 'EXECUTE')
     OR has_function_privilege('app_production_runtime',
       CASE WHEN release_shape THEN 'billing.s07_validate_advanced_line()'
       ELSE 'billing.s07_candidate_validate_advanced_line()' END, 'EXECUTE')
     OR NOT has_function_privilege('app_production_runtime',
     'platform.basic_fee_demands(uuid,text,jsonb,text)','EXECUTE')
  THEN RAISE EXCEPTION 'S07 restored runtime ACL drift'; END IF;
END;
$s07$;
SELECT 'S07 posted quarterly invoice, partial cash, canonical journal, service range, 6 triggers and private ACL PASS'
  AS assessment;
COMMIT;
