\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $qa$
DECLARE
 t constant uuid:='95000000-0000-4000-8000-000000000001';
 e constant uuid:='95000000-0000-4000-8000-000000000002';
 a integer;
 term uuid:='96000000-0000-4000-8000-000000000011';
BEGIN
 IF (SELECT count(*) FROM platform.schema_migration
  WHERE migration_id='202612110001_S07-05_authoritative_academic_term'
    AND stream_id='S07-05')<>1
  OR platform.s07_tenant_release_admitted(t)
 THEN RAISE EXCEPTION 'S07-05 receipt or effective revocation missing'; END IF;
 SELECT count(*) INTO a
 FROM billing.invoice i
 JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
 JOIN billing.fee_item f USING(tenant_id,legal_entity_id,fee_item_id)
 JOIN academics.academic_term at ON at.tenant_id=i.tenant_id AND at.term_id=term
 WHERE i.tenant_id=t AND i.legal_entity_id=e
   AND f.code='S07-AUTH-TERM'
   AND l.basic_service_period='term:'||term::text
   AND l.basic_service_starts_on=at.starts_on
   AND l.basic_service_ends_on=at.ends_on
   AND i.status='partially-paid'
   AND i.total_minor=17500 AND i.balance_minor=14500 AND i.allocated_minor=3000
   AND i.journal_entry_id IS NOT NULL;
 IF a<>1 THEN RAISE EXCEPTION 'S07-05 published-term signed financial evidence missing'; END IF;
 IF NOT EXISTS (
  SELECT 1 FROM pg_trigger
  WHERE tgname='s07_protect_billed_term' AND tgenabled='O'
 ) OR NOT EXISTS (
  SELECT 1 FROM pg_trigger
  WHERE tgname='s07_protect_billed_section_term' AND tgenabled='O'
 ) OR has_function_privilege('app_production_runtime',
  'billing.s07_term_occurrence(uuid,uuid,date,date,date,date,integer,date)','EXECUTE')
 THEN RAISE EXCEPTION 'S07-05 provenance trigger/private helper drift'; END IF;
END;
$qa$;
SELECT 'S07-05 signed term-ID, published-year/calendar range, account/journal/collection and source freeze PASS' AS assessment;
COMMIT;
