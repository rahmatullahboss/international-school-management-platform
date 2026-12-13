\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $qa$
DECLARE
 t constant uuid:='a1700000-0000-4000-8000-000000000001';
 fn constant text:='platform.s07_consume_verified_review(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,timestamptz,timestamptz)';
 role_name text;
BEGIN
 IF (SELECT count(*) FROM platform.s07_verified_review WHERE tenant_id=t)<>2
 OR (SELECT count(*) FROM platform.s07_verified_review v JOIN platform.s07_tenant_release_event e
 ON e.tenant_id=v.tenant_id AND e.event_token='s07-review:'||v.review_id::text
 WHERE v.tenant_id=t AND e.decision='allow' AND e.operator_key=v.operator_account_id::text AND e.reviewer_key=v.reviewer_account_id::text)<>2
 OR (SELECT decision FROM platform.s07_tenant_release_event WHERE tenant_id=t ORDER BY event_id DESC LIMIT 1) IS DISTINCT FROM 'deny'
 OR platform.s07_tenant_release_admitted(t)
 OR platform.s07_tenant_release_admitted('95000000-0000-4000-8000-000000000001')
 THEN RAISE EXCEPTION 'S07-07 restored review/denial evidence mismatch'; END IF;
 FOREACH role_name IN ARRAY ARRAY['app_runtime','app_production_runtime'] LOOP
 IF has_function_privilege(role_name,fn,'EXECUTE')
 OR has_function_privilege(role_name,'platform.s07_tenant_release_admitted(uuid)','EXECUTE')
 OR has_table_privilege(role_name,'platform.s07_verified_review','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'S07-07 restored private ACL violation'; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='platform.s07_verified_review'::regclass
 AND tgname='s07_verified_review_immutable' AND tgenabled='O')
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='platform.s07_tenant_release_event'::regclass
 AND tgname='s07_allow_requires_verified_review' AND tgenabled='O')
 THEN RAISE EXCEPTION 'S07-07 restored guard trigger missing'; END IF;
END;
$qa$;
COMMIT;
SELECT 'S07-07 committed consumption history, private ACL, triggers and effective denial restored PASS' AS assessment;
