\set ON_ERROR_STOP on
-- ONLY for the disposable Docker Basic V1 test runner; never a migration.
BEGIN;
INSERT INTO billing.billing_account(
 tenant_id,legal_entity_id,billing_account_id,account_holder_ref,currency
) VALUES
 ('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002',
  '98000000-0000-4000-8000-0000000000e1','S07-NEGATIVE-HOLDER','BDT'),
 ('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002',
  '98000000-0000-4000-8000-0000000000e2','S07-NEGATIVE-HOLDER','BDT');
INSERT INTO billing.invoice(
 tenant_id,legal_entity_id,invoice_id,billing_account_id,invoice_number,
 issue_date,due_date,currency,subtotal_minor,total_minor,balance_minor,
 created_by,idempotency_key
) VALUES (
 '95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002',
 '98000000-0000-4000-8000-0000000000e3','98000000-0000-4000-8000-0000000000e1',
 'S07-HISTORY-NEGATIVE','2026-12-01','2026-12-01','BDT',100,100,100,
 'isolated-s07-negative','s07-negative-invoice'
);
INSERT INTO billing.invoice_line(
 tenant_id,legal_entity_id,invoice_id,line_number,fee_item_id,description,
 quantity,unit_amount_minor,gross_minor,taxable_minor,total_minor,income_account_id
)
SELECT f.tenant_id,f.legal_entity_id,
 '98000000-0000-4000-8000-0000000000e3',1,f.fee_item_id,
 'S07 disposable unclassified line',1,100,100,100,100,f.income_account_id
FROM billing.fee_item f
WHERE f.tenant_id='95000000-0000-4000-8000-000000000001'
 AND f.legal_entity_id='95000000-0000-4000-8000-000000000002'
 AND f.code='TUITION-BASIC';
DO $test$
BEGIN
 IF (SELECT count(*) FROM billing.invoice_line
   WHERE tenant_id='95000000-0000-4000-8000-000000000001'
     AND invoice_id='98000000-0000-4000-8000-0000000000e3')<>1 THEN
  RAISE EXCEPTION 'S07 synthetic negative fee source missing';
 END IF;
END;
$test$;
COMMIT;
