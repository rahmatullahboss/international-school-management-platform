\set ON_ERROR_STOP on
-- Read-only S07-03 source DB / both independent cold-restored DBs.
BEGIN READ ONLY;
DO $qa$
DECLARE
 t constant uuid:='95000000-0000-4000-8000-000000000001';
 e constant uuid:='95000000-0000-4000-8000-000000000002';
 n integer;
 a integer;
 j integer;
 p integer;
 seq bigint[];
BEGIN
 IF (SELECT count(*) FROM platform.schema_migration
   WHERE migration_id='202612100002_S07-03_atomic_release_guard'
     AND stream_id='S07-03')<>1
 THEN RAISE EXCEPTION 'S07-03 receipt absent'; END IF;
 IF platform.s07_tenant_release_admitted(t)
 THEN RAISE EXCEPTION 'S07-03 most recent tenant decision must be revoked'; END IF;
 SELECT array_agg(event_id ORDER BY event_id),count(*) INTO seq,n
 FROM platform.s07_tenant_release_event
 WHERE tenant_id=t
  AND event_token IN ('s07-qa-test-allow-001','s07-qa-test-deny-002',
  's07-qa-atomic-allow-003','s07-qa-atomic-deny-004');
 IF n<>4 OR seq[1]>=seq[2] OR seq[2]>=seq[3] OR seq[3]>=seq[4]
 THEN RAISE EXCEPTION 'S07-03 release-event ordering changed after restore'; END IF;
 SELECT count(*), count(DISTINCT split_part(l.basic_service_period,':',1))
 INTO n,a
 FROM billing.invoice i
 JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
 JOIN billing.fee_item f USING(tenant_id,legal_entity_id,fee_item_id)
 WHERE i.tenant_id=t AND i.legal_entity_id=e
  AND f.code IN('S07-GUARD-WEEKLY','S07-GUARD-QUARTERLY','S07-GUARD-ANNUALLY')
  AND i.status='partially-paid' AND i.total_minor=17500
  AND i.balance_minor=14500 AND i.allocated_minor=3000
  AND i.journal_entry_id IS NOT NULL
  AND l.basic_service_starts_on IS NOT NULL
  AND l.basic_service_ends_on>=l.basic_service_starts_on;
 IF n<>3 OR a<>3 THEN
   RAISE EXCEPTION 'S07-03 signed multi-frequency finance results not preserved'; END IF;
 SELECT count(*) INTO p
 FROM billing.payment_allocation pa
 JOIN billing.invoice i USING(tenant_id,legal_entity_id,invoice_id)
 JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
 JOIN billing.fee_item f USING(tenant_id,legal_entity_id,fee_item_id)
 WHERE pa.tenant_id=t AND pa.legal_entity_id=e
  AND f.code LIKE 'S07-GUARD-%' AND pa.amount_minor=3000;
 IF p<>3 THEN RAISE EXCEPTION 'S07-03 payment allocations not preserved'; END IF;
 SELECT count(*) INTO j FROM ledger.journal_line jl
 JOIN billing.invoice i ON i.tenant_id=jl.tenant_id AND
   i.legal_entity_id=jl.legal_entity_id AND i.journal_entry_id=jl.journal_entry_id
 JOIN billing.invoice_line l ON l.tenant_id=i.tenant_id
   AND l.legal_entity_id=i.legal_entity_id AND l.invoice_id=i.invoice_id
 JOIN billing.fee_item f ON f.tenant_id=l.tenant_id
   AND f.legal_entity_id=l.legal_entity_id AND f.fee_item_id=l.fee_item_id
 WHERE jl.tenant_id=t AND jl.legal_entity_id=e
 AND f.code LIKE 'S07-GUARD-%' AND jl.amount_minor=17500;
 IF j<>6 THEN RAISE EXCEPTION 'S07-03 posted journal parity not preserved'; END IF;
 IF has_function_privilege('app_production_runtime',
    'platform.s07_tenant_release_admitted(uuid)','EXECUTE')
 OR has_function_privilege('app_production_runtime',
    'platform.s07_event_lock_and_order()','EXECUTE')
 OR has_table_privilege('app_production_runtime',
    'platform.s07_tenant_release_event','INSERT')
 THEN RAISE EXCEPTION 'S07-03 runtime admission ACL leaked'; END IF;
END;
$qa$;
SELECT 'S07-03 guarded weekly/quarterly/annual invoice, posting, cash, lock-order revocation and private ACL PASS' AS assessment;
COMMIT;
