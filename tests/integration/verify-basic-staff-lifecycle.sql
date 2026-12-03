\set ON_ERROR_STOP on
DO $test$ BEGIN
 IF NOT iam.register_browser_session('99500000-0000-4000-8000-000000000008','99500000-0000-4000-8000-000000000004','99300000-0000-4000-8000-000000000001','99500000-0000-4000-8000-000000000006','99300000-0000-4000-8000-000000000003','staff-lifecycle-fixture',ARRAY['99300000-0000-4000-8000-000000000015'::uuid],'aal1',clock_timestamp(),clock_timestamp()+interval '10 minutes') THEN RAISE EXCEPTION 'fixture session';END IF;
END $test$;
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; low uuid:='99300000-0000-4000-8000-000000000009'; worker_session uuid:='99500000-0000-4000-8000-000000000008'; r jsonb; row_value jsonb; req jsonb; sid text;
BEGIN
 IF NOT iam.is_browser_session_active(worker_session) THEN RAISE EXCEPTION 'session before suspension';END IF;
 r:=platform.basic_staff(admin,'list','{}','');SELECT x INTO row_value FROM jsonb_array_elements(r->'staff') x WHERE x->>'number'='NEW-STAFF';sid:=row_value->>'id';
 req:=jsonb_build_object('staffId',sid,'version',(row_value->>'version')::bigint,'name','সংশোধিত শিক্ষক','email',row_value->>'email','status','active','reason','QA name correction');
 r:=platform.basic_staff(low,'update',req,'staff-low-update');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'low %',r;END IF;
 r:=platform.basic_staff(admin,'update',req||'{"email":"different@example.test"}','staff-linked-email');IF r->>'reason' IS DISTINCT FROM 'linked-email-review' THEN RAISE EXCEPTION 'linked email %',r;END IF;
 r:=platform.basic_staff(admin,'update',req,'staff-update-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'update %',r;END IF;
 r:=platform.basic_staff(admin,'update',req,'staff-update-001');IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replay %',r;END IF;
 r:=platform.basic_staff(admin,'update',req,'staff-stale-update');IF r->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale %',r;END IF;
 r:=platform.basic_staff(admin,'list','{}','');SELECT x INTO row_value FROM jsonb_array_elements(r->'staff') x WHERE x->>'id'=sid;IF row_value->>'name' IS DISTINCT FROM 'সংশোধিত শিক্ষক' THEN RAISE EXCEPTION 'name readback';END IF;
 req:=req||jsonb_build_object('version',(row_value->>'version')::bigint,'status','suspended','reason','QA staff suspension');
 r:=platform.basic_staff(admin,'update',req,'staff-suspend-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'suspension %',r;END IF;
 IF iam.is_browser_session_active(worker_session) THEN RAISE EXCEPTION 'suspended session remains active';END IF;
 r:=platform.basic_staff(admin,'list','{}','');SELECT x INTO row_value FROM jsonb_array_elements(r->'staff') x WHERE x->>'id'=sid;IF row_value->>'status' IS DISTINCT FROM 'suspended' THEN RAISE EXCEPTION 'status readback';END IF;
 req:=req||jsonb_build_object('version',(row_value->>'version')::bigint,'status','active','reason','QA profile reactivation');
 r:=platform.basic_staff(admin,'update',req,'staff-reactivate-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'reactivation %',r;END IF;
 IF iam.is_browser_session_active(worker_session) THEN RAISE EXCEPTION 'automatic credential reactivation';END IF;
 r:=platform.basic_staff(admin,'list','{}','');SELECT x INTO row_value FROM jsonb_array_elements(r->'staff') x WHERE x->>'id'=sid;
 req:=req||jsonb_build_object('version',(row_value->>'version')::bigint,'status','ended','reason','QA employment ended');
 r:=platform.basic_staff(admin,'update',req,'staff-end-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'end %',r;END IF;
 r:=platform.basic_staff(admin,'list','{}','');SELECT x INTO row_value FROM jsonb_array_elements(r->'staff') x WHERE x->>'id'=sid;
 r:=platform.basic_staff(admin,'update',req||jsonb_build_object('version',(row_value->>'version')::bigint,'status','active'),'staff-ended-reactivate');IF r->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'ended profile mutable %',r;END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM hr.staff_profile h JOIN people.person_name n ON n.tenant_id=h.tenant_id AND n.person_id::text=h.person_ref AND n.usage='legal' AND n.effective_to IS NULL WHERE h.staff_number='NEW-STAFF' AND h.employment_status='ended' AND n.given_name='সংশোধিত শিক্ষক') THEN RAISE EXCEPTION 'canonical profile mismatch';END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.membership WHERE membership_id='99500000-0000-4000-8000-000000000006' AND status='revoked') OR NOT EXISTS(SELECT 1 FROM iam.oidc_membership_binding WHERE binding_id='99500000-0000-4000-8000-000000000007' AND status='revoked') OR NOT EXISTS(SELECT 1 FROM iam.browser_session_registry WHERE session_id='99500000-0000-4000-8000-000000000008' AND revoked_at IS NOT NULL) THEN RAISE EXCEPTION 'identity revocation parity';END IF;
 IF EXISTS(SELECT 1 FROM iam.resolve_mobile_bootstrap_access('https://identity.school.test','staff-fixture')) THEN RAISE EXCEPTION 'ended staff mobile bootstrap';END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.account WHERE account_id='99500000-0000-4000-8000-000000000004' AND disabled_at IS NULL) THEN RAISE EXCEPTION 'global identity mutated';END IF;
 IF (SELECT count(*) FROM audit.audit_event WHERE action='school.basic.staff.update')<>4 THEN RAISE EXCEPTION 'audit parity';END IF;
END $test$;
SELECT 'Staff correction, optimistic version, suspension, session revocation, no automatic regrant, terminal employment and audit PASS' AS result;
