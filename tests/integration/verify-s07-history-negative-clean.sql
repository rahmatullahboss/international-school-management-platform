\set ON_ERROR_STOP on
-- Only a disposable Docker test cleanup. Explicit IDs and holder marker.
BEGIN;
DELETE FROM billing.invoice
WHERE tenant_id='95000000-0000-4000-8000-000000000001'
  AND legal_entity_id='95000000-0000-4000-8000-000000000002'
  AND invoice_id='98000000-0000-4000-8000-0000000000e3'
  AND idempotency_key='s07-negative-invoice';
DELETE FROM billing.billing_account
WHERE tenant_id='95000000-0000-4000-8000-000000000001'
  AND legal_entity_id='95000000-0000-4000-8000-000000000002'
  AND billing_account_id IN (
   '98000000-0000-4000-8000-0000000000e1',
   '98000000-0000-4000-8000-0000000000e2'
  )
  AND account_holder_ref='S07-NEGATIVE-HOLDER';
COMMIT;
