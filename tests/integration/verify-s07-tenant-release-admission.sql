\set ON_ERROR_STOP on
-- Synthetic test fixture and negative security checks. Disposable PostgreSQL only.
BEGIN;
DO $test$
DECLARE
 tenant_one uuid:='95000000-0000-4000-8000-000000000001';
 tenant_two uuid:='95000000-0000-4000-8000-000000000011';
 pin constant text:='310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157';
BEGIN
 IF platform.s07_tenant_release_admitted(tenant_one)
  OR platform.s07_tenant_release_admitted(tenant_two)
 THEN RAISE EXCEPTION 'S07 release must start inactive'; END IF;
 IF has_table_privilege('app_production_runtime','platform.s07_tenant_release_event','SELECT')
  OR has_table_privilege('app_production_runtime','platform.s07_tenant_release_event','INSERT')
  OR has_table_privilege('app_runtime','platform.s07_tenant_release_event','SELECT')
  OR has_function_privilege('app_production_runtime',
   'platform.s07_tenant_release_admitted(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'S07 event private ACL violation'; END IF;
 INSERT INTO platform.s07_tenant_release_event
 (tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
 VALUES (tenant_one,'s07-qa-test-allow-001','allow',pin,
 'release-operator-A','independent-reviewer-B','Synthetic QA approval only');
 IF NOT platform.s07_tenant_release_admitted(tenant_one)
  OR platform.s07_tenant_release_admitted(tenant_two)
 THEN RAISE EXCEPTION 'S07 release tenant scope mismatch'; END IF;
 BEGIN
  INSERT INTO platform.s07_tenant_release_event
  (tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
  VALUES(tenant_two,'s07-qa-test-forged-001','allow',repeat('0',64),
   'release-operator-A','independent-reviewer-B','Forbidden wrong source hash');
  RAISE EXCEPTION 'S07 invalid source pin unexpectedly permitted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  INSERT INTO platform.s07_tenant_release_event
  (tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
  VALUES(tenant_two,'s07-qa-test-sod-001','allow',pin,
   'same-operator','same-operator','Forbidden same reviewer and operator');
  RAISE EXCEPTION 'S07 separation of duties unexpectedly permitted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  INSERT INTO platform.s07_tenant_release_event
  (tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
  VALUES(tenant_one,'s07-qa-test-allow-001','allow',pin,
   'release-operator-A','independent-reviewer-B','Forbidden duplicate approval');
  RAISE EXCEPTION 'S07 duplicate event token unexpectedly permitted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 BEGIN
  UPDATE platform.s07_tenant_release_event SET decision='deny'
  WHERE tenant_id=tenant_one;
  RAISE EXCEPTION 'S07 append-only UPDATE unexpectedly permitted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
 END;
 BEGIN
  DELETE FROM platform.s07_tenant_release_event
  WHERE tenant_id=tenant_one;
  RAISE EXCEPTION 'S07 append-only DELETE unexpectedly permitted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
 END;
 INSERT INTO platform.s07_tenant_release_event
 (tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
 VALUES (tenant_one,'s07-qa-test-deny-002','deny',pin,
 'release-operator-A','independent-reviewer-B','Synthetic QA revocation test');
 IF platform.s07_tenant_release_admitted(tenant_one)
   OR (SELECT count(*) FROM platform.s07_tenant_release_event WHERE tenant_id=tenant_one)<>2
 THEN RAISE EXCEPTION 'S07 deny event did not revoke or was not append-only'; END IF;
END;
$test$;
COMMIT;
SELECT 'S07-02 per-tenant independent approval/revocation, append-only history, runtime ACL and replay denial PASS' AS result;
