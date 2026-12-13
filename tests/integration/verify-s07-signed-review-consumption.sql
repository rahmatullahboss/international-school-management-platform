\set ON_ERROR_STOP on
-- Roll back all S07-07 candidate DDL and synthetic approvals; the previous
-- S07-05 HTTP fixtures and recovery checks must remain untouched.
BEGIN;
-- Establish a historical unbound allow before installing the new guard.
INSERT INTO platform.s07_tenant_release_event(tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
VALUES('95000000-0000-4000-8000-000000000001','s07-07-old-unbound-allow','allow',
 '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
 'old-operator','old-reviewer','Synthetic legacy allow to prove fail closed');
\ir ../../infra/database/verification/s07-signed-review-consumption-candidate.sql
DO $qa$
DECLARE
 t constant uuid:='a1700000-0000-4000-8000-000000000001';
 other_t constant uuid:='95000000-0000-4000-8000-000000000001';
 campus constant uuid:='a1700000-0000-4000-8000-000000000003';
 aal1 constant uuid:='a1700000-0000-4000-8000-000000000021';
 op_s constant uuid:='a1700000-0000-4000-8000-000000000022';
 rev_s constant uuid:='a1700000-0000-4000-8000-000000000023';
 op constant uuid:='a1700000-0000-4000-8000-000000000004';
 rev constant uuid:='a1700000-0000-4000-8000-000000000014';
 op_role constant uuid:='a1700000-0000-4000-8000-000000000005';
 rev_role constant uuid:='a1700000-0000-4000-8000-000000000015';
 r jsonb;
 review_id uuid:=gen_random_uuid();
 issued timestamptz;
 expires timestamptz;
 pin constant text:='f75de80eac686dc923140bba2abbf75eae419d839a7bfbfb3268dbcdc30e4968';
 ledger_pin constant text:='310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157';
 packet constant text:=repeat('d',64);
 fn constant text:='platform.s07_consume_verified_review(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,timestamptz,timestamptz)';
 role_name text;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['app_runtime','app_production_runtime'] LOOP
  IF has_function_privilege(role_name,fn,'EXECUTE')
   OR has_function_privilege(role_name,'platform.s07_tenant_release_admitted(uuid)','EXECUTE')
   OR has_table_privilege(role_name,'platform.s07_verified_review','SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'S07-07 runtime privilege violation'; END IF;
 END LOOP;
 IF platform.s07_tenant_release_admitted(other_t) THEN
  RAISE EXCEPTION 'S07-07 existing unverified approvals must not admit'; END IF;
 INSERT INTO platform.tenant(tenant_id,slug,display_name,home_region,deployment_profile,database_binding,provisioning_status)
 VALUES(t,'s07-consumption-qa','S07 review QA','ap-south','regional-pooled','qa','active');
 INSERT INTO tenancy.legal_entity(tenant_id,legal_entity_id,legal_name,country_code,default_currency)
 VALUES(t,'a1700000-0000-4000-8000-000000000002','S07 review QA','BD','BDT');
 INSERT INTO tenancy.campus(tenant_id,campus_id,legal_entity_id,code,name,time_zone)
 VALUES(t,campus,'a1700000-0000-4000-8000-000000000002','MAIN','S07 review QA campus','Asia/Dhaka');
 INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level) VALUES
 (op,'https://identity.school.test','s07-operator','s07-operator@example.test','aal2'),
 (rev,'https://identity.school.test','s07-reviewer','s07-reviewer@example.test','aal2');
 INSERT INTO iam.membership(tenant_id,membership_id,account_id,campus_id,status) VALUES
 (t,'a1700000-0000-4000-8000-000000000006',op,campus,'active'),
 (t,'a1700000-0000-4000-8000-000000000016',rev,campus,'active');
 INSERT INTO iam.role(tenant_id,role_id,role_key,display_name,system_role) VALUES
 (t,op_role,'s07-operator','S07 QA operator',false),
 (t,rev_role,'s07-reviewer','S07 QA reviewer',false);
 INSERT INTO iam.membership_role(tenant_id,membership_id,role_id) VALUES
 (t,'a1700000-0000-4000-8000-000000000006',op_role),
 (t,'a1700000-0000-4000-8000-000000000016',rev_role);
 INSERT INTO iam.oidc_membership_binding(binding_id,provider_issuer,provider_subject,account_id,tenant_id,membership_id,campus_id,status) VALUES
 ('a1700000-0000-4000-8000-000000000007','https://identity.school.test','s07-operator',op,t,'a1700000-0000-4000-8000-000000000006',campus,'active'),
 ('a1700000-0000-4000-8000-000000000017','https://identity.school.test','s07-reviewer',rev,t,'a1700000-0000-4000-8000-000000000016',campus,'active');
 INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id) VALUES
 (t,'a1700000-0000-4000-8000-000000000007',op_role),
 (t,'a1700000-0000-4000-8000-000000000017',rev_role);
 BEGIN
  INSERT INTO platform.s07_tenant_release_event(tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason)
   VALUES(t,'s07-07-forged-direct-allow','allow',ledger_pin,'fake-operator','fake-reviewer','Synthetic bypass must fail');
  RAISE EXCEPTION 'S07-07 accepted direct allow';
 EXCEPTION WHEN check_violation THEN NULL;
 END;

 IF NOT iam.register_browser_session(op_s,op,t,'a1700000-0000-4000-8000-000000000006',campus,
  's07-consumption-operator-qa',ARRAY[op_role],'aal2',clock_timestamp(),clock_timestamp()+interval '10 minutes')
 OR NOT iam.register_browser_session(rev_s,rev,t,'a1700000-0000-4000-8000-000000000016',campus,
  's07-consumption-reviewer-qa',ARRAY[rev_role],'aal2',clock_timestamp(),clock_timestamp()+interval '10 minutes')
 OR NOT iam.register_browser_session(aal1,op,t,'a1700000-0000-4000-8000-000000000006',campus,
  's07-consumption-aal1-qa',ARRAY[op_role],'aal1',clock_timestamp(),clock_timestamp()+interval '10 minutes')
 THEN RAISE EXCEPTION 'S07-07 session fixture failed'; END IF;
 issued:=clock_timestamp(); expires:=issued+interval '5 minutes';

 r:=platform.s07_consume_verified_review(review_id,t,op,rev,op_s,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),packet,issued,expires);
 IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN
  RAISE EXCEPTION 'S07-07 ungranted roles: %',r; END IF;
 INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
 (t,op_role,'school.s07.release.operate'),
 (t,rev_role,'school.s07.release.review');
 r:=platform.s07_consume_verified_review(review_id,t,op,rev,aal1,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),packet,issued,expires);
 IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN
  RAISE EXCEPTION 'S07-07 AAL1 accepted: %',r; END IF;
 r:=platform.s07_consume_verified_review(review_id,other_t,op,rev,op_s,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),packet,issued,expires);
 IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN
  RAISE EXCEPTION 'S07-07 cross-tenant accepted: %',r; END IF;
 r:=platform.s07_consume_verified_review(review_id,t,op,op,op_s,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),packet,issued,expires);
 IF r->>'reason' IS DISTINCT FROM 'invalid-review' THEN
  RAISE EXCEPTION 'S07-07 same-account accepted: %',r; END IF;
 r:=platform.s07_consume_verified_review(review_id,t,op,rev,op_s,rev_s,
 repeat('a',40),repeat('0',64),repeat('b',64),repeat('c',64),packet,issued,expires);
 IF r->>'reason' IS DISTINCT FROM 'invalid-review' THEN
  RAISE EXCEPTION 'S07-07 wrong source accepted: %',r; END IF;
 r:=platform.s07_consume_verified_review(review_id,t,op,rev,op_s,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),packet,issued-interval '1 hour',issued-interval '1 minute');
 IF r->>'reason' IS DISTINCT FROM 'invalid-review' THEN
  RAISE EXCEPTION 'S07-07 expired packet accepted: %',r; END IF;
 INSERT INTO tenancy.campus(tenant_id,campus_id,legal_entity_id,code,name,time_zone)
 VALUES(t,'a1700000-0000-4000-8000-000000000009','a1700000-0000-4000-8000-000000000002','OTHER','QA second campus','Asia/Dhaka');
 r:=platform.s07_consume_verified_review(review_id,t,op,rev,op_s,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),packet,issued,expires);
 IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN
  RAISE EXCEPTION 'S07-07 multi-campus shortcut accepted: %',r; END IF;
 DELETE FROM tenancy.campus WHERE tenant_id=t AND campus_id='a1700000-0000-4000-8000-000000000009';
 IF EXISTS(SELECT 1 FROM platform.s07_verified_review) THEN
  RAISE EXCEPTION 'S07-07 rejected reviews were persisted'; END IF;

 r:=platform.s07_consume_verified_review(review_id,t,op,rev,op_s,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),packet,issued,expires);
 IF r->>'ok' IS DISTINCT FROM 'true' OR NOT platform.s07_tenant_release_admitted(t)
 OR platform.s07_tenant_release_admitted(other_t) THEN
  RAISE EXCEPTION 'S07-07 valid independent approval failed: %',r; END IF;
 r:=platform.s07_consume_verified_review(review_id,t,op,rev,op_s,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),repeat('e',64),issued,expires);
 IF r->>'reason' IS DISTINCT FROM 'review-consumed' THEN
  RAISE EXCEPTION 'S07-07 reused review ID: %',r; END IF;
 r:=platform.s07_consume_verified_review(gen_random_uuid(),t,op,rev,op_s,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),packet,issued,expires);
 IF r->>'reason' IS DISTINCT FROM 'review-consumed' THEN
  RAISE EXCEPTION 'S07-07 reused packet hash: %',r; END IF;
 BEGIN
  UPDATE platform.s07_verified_review SET release_commit=repeat('0',40);
  RAISE EXCEPTION 'S07-07 approval history rewrite accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
 END;
 INSERT INTO platform.s07_tenant_release_event(tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason,created_at)
 VALUES(t,'s07-07-synthetic-revocation','deny',ledger_pin,op::text,rev::text,
 'Synthetic revocation of verified release',issued-interval '1 day');
 IF platform.s07_tenant_release_admitted(t) THEN
  RAISE EXCEPTION 'S07-07 revocation failed'; END IF;
 r:=platform.s07_consume_verified_review(gen_random_uuid(),t,op,rev,op_s,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),repeat('f',64),issued,expires);
 IF r->>'reason' IS DISTINCT FROM 'review-revoked' THEN
  RAISE EXCEPTION 'S07-07 old unused packet revived release: %',r; END IF;
 issued:=clock_timestamp(); expires:=issued+interval '5 minutes';
 DELETE FROM iam.role_permission WHERE tenant_id=t
 AND role_id=rev_role AND permission_key='school.s07.release.review';
 r:=platform.s07_consume_verified_review(gen_random_uuid(),t,op,rev,op_s,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),repeat('f',64),issued,expires);
 IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN
  RAISE EXCEPTION 'S07-07 removed permission accepted: %',r; END IF;
 INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
 VALUES(t,rev_role,'school.s07.release.review');
 IF NOT iam.revoke_browser_session(rev_s,'s07-consumption-reviewer-qa') THEN
  RAISE EXCEPTION 'S07-07 reviewer revocation fixture failed'; END IF;
 r:=platform.s07_consume_verified_review(gen_random_uuid(),t,op,rev,op_s,rev_s,
 repeat('a',40),pin,repeat('b',64),repeat('c',64),repeat('f',64),issued,expires);
 IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN
  RAISE EXCEPTION 'S07-07 revoked session accepted: %',r; END IF;
 IF (SELECT count(*) FROM platform.s07_verified_review)<>1
 OR platform.s07_tenant_release_admitted(t) THEN
  RAISE EXCEPTION 'S07-07 unexpected approval evidence or activation'; END IF;
END;
$qa$;
-- Keep the already-tested committed review and revoked decision for a second
-- disposable recovery run, only when the dedicated harness requests it.
\if :{?s07_commit_recovery}
COMMIT;
\else
ROLLBACK;
\endif
SELECT 'S07-07 independent AAL2 identity, replay, stale approval revocation and private ACL PASS' AS result;
