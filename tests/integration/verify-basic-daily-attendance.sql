\set ON_ERROR_STOP on
INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level) VALUES('99000000-0000-4000-8000-000000000001','https://identity.school.test','basic-teacher','teacher-basic@example.test','aal1');
INSERT INTO iam.membership(tenant_id,membership_id,account_id,campus_id,status) VALUES('95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000002','99000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000003','active');
INSERT INTO iam.role(tenant_id,role_id,role_key,display_name,system_role) VALUES('95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000003','teacher','Basic QA Teacher',true);
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000003','attendance.take'),
('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000005','attendance.daily.approve') ON CONFLICT DO NOTHING;
INSERT INTO iam.oidc_membership_binding(binding_id,provider_issuer,provider_subject,account_id,tenant_id,membership_id,campus_id,status) VALUES('99000000-0000-4000-8000-000000000004','https://identity.school.test','basic-teacher','99000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000002','95000000-0000-4000-8000-000000000003','active');
INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id) VALUES('95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000004','99000000-0000-4000-8000-000000000003');
INSERT INTO people.person(tenant_id,person_id,status) VALUES('95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000005','active');
INSERT INTO iam.person_link(tenant_id,account_id,person_id) VALUES('95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000005');
INSERT INTO hr.staff_profile(tenant_id,legal_entity_id,campus_id,staff_id,person_ref,staff_number,display_name,work_email,employment_status,joined_on) VALUES('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002','95000000-0000-4000-8000-000000000003','99000000-0000-4000-8000-000000000006','99000000-0000-4000-8000-000000000005','T-BASIC-01','Teacher QA','basic-teacher-work@example.test','active',current_date-60);
INSERT INTO academics.staff_assignment(tenant_id,section_id,staff_profile_id,assignment_role,effective_from) VALUES('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000015','99000000-0000-4000-8000-000000000006','teacher',current_date-60);
INSERT INTO attendance.attendance_policy_version(tenant_id,policy_version_id,policy_key,version_label,late_after_minutes,chronic_absence_threshold_percent,publication_state) VALUES('95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000007','school-existing','QA-1',0,10,'published');
INSERT INTO attendance.attendance_code(tenant_id,policy_version_id,code,label,meaning,counts_as_present) SELECT '95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000007',c,c,c,c='present' FROM unnest(ARRAY['present','absent','excused']) c;
DO $test$ BEGIN
 IF NOT iam.register_browser_session('99000000-0000-4000-8000-000000000008','99000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000002','95000000-0000-4000-8000-000000000003','basic-teacher-browser',ARRAY['99000000-0000-4000-8000-000000000003'::uuid],'aal1',clock_timestamp(),clock_timestamp()+interval '10 minutes') THEN RAISE EXCEPTION 'teacher session'; END IF;
END $test$;
SET ROLE app_production_runtime;
DO $test$
DECLARE teacher uuid:='99000000-0000-4000-8000-000000000008'; approver uuid:='97000000-0000-4000-8000-000000000099'; wrong uuid:='96000000-0000-4000-8000-000000000002'; day_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date; scope jsonb:=jsonb_build_object('sectionId','96000000-0000-4000-8000-000000000015','date',day_value); result jsonb; full_lines jsonb; draft_lines jsonb; student text; request jsonb; req_id text; session_value uuid; rev bigint;
BEGIN
 result:=platform.basic_daily_attendance(wrong,'sections','{}',''); IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'wrong role: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'sections','{}',''); IF jsonb_array_length(result->'sections')<>1 THEN RAISE EXCEPTION 'scope: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'register',scope||'{"sectionId":"96000000-0000-4000-8000-000000000016"}',''); IF result->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'other campus: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'register',scope,'');
 IF result->>'ok' IS DISTINCT FROM 'true' OR jsonb_array_length(result->'students')<>3 OR result->>'version'<>'0' THEN RAISE EXCEPTION 'roster: %',result; END IF;
 SELECT jsonb_agg(jsonb_build_object('studentId',q->>'studentId','mark','present')) INTO full_lines FROM jsonb_array_elements(result->'students') q;
 student:=full_lines->0->>'studentId'; draft_lines:=jsonb_build_array(full_lines->0);
 request:=scope||jsonb_build_object('version',0,'lines',draft_lines);
 result:=platform.basic_daily_attendance(teacher,'submit',request,'daily-incomplete'); IF result->>'reason' IS DISTINCT FROM 'incomplete' THEN RAISE EXCEPTION 'incomplete: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'save',request,'daily-save-001'); IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'save: %',result; END IF;
 session_value:=(result->>'sessionId')::uuid;rev:=(result->>'version')::bigint;
 result:=platform.basic_daily_attendance(teacher,'save',request,'daily-save-001'); IF result->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replay: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'save',request,'daily-stale-001'); IF result->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'register',scope,'');
 IF (SELECT count(*) FROM jsonb_array_elements(result->'students') q WHERE q->>'mark'='present')<>1 OR (SELECT count(*) FROM jsonb_array_elements(result->'students') q WHERE q->>'mark' IS NULL)<>2 THEN RAISE EXCEPTION 'draft marks: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'submit',scope||jsonb_build_object('version',rev,'lines',full_lines),'daily-submit-001'); IF result->>'state' IS DISTINCT FROM 'finalized' THEN RAISE EXCEPTION 'submit: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'register',scope,'');
 SELECT (q->>'version')::bigint INTO rev FROM jsonb_array_elements(result->'students') q WHERE q->>'studentId'=student;
 request:=scope||jsonb_build_object('studentId',student,'mark','excused','reason','Approved leave evidence','version',rev);
 result:=platform.basic_daily_attendance(teacher,'correct-request',request,'daily-request-001'); IF result->>'state' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'request: %',result; END IF;
 req_id:=result->>'id';
 result:=platform.basic_daily_attendance(teacher,'correct-approve',scope||jsonb_build_object('requestId',req_id),'daily-self-approve'); IF result->>'reason' NOT IN('permission-denied','independent-approval-required') THEN RAISE EXCEPTION 'self approval: %',result; END IF;
 result:=platform.basic_daily_attendance(approver,'correct-approve',scope||jsonb_build_object('requestId',req_id),'daily-approve-001'); IF result->>'state' IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'approve: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'register',scope,''); IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'students') q WHERE q->>'studentId'=student AND q->>'mark'='excused') THEN RAISE EXCEPTION 'corrected readback: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'monthly',jsonb_build_object('sectionId',scope->>'sectionId','month',to_char(day_value,'YYYY-MM')),'');
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'rows') q WHERE q->>'studentId'=student AND q->>'excused'='1' AND q->>'present'='0' AND q->>'days'='1') THEN RAISE EXCEPTION 'monthly: %',result; END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM attendance.attendance_session WHERE daily_policy_version_id IS NOT NULL)<>1 THEN RAISE EXCEPTION 'duplicate daily session'; END IF;
 IF (SELECT count(*) FROM attendance.attendance_amendment)<>1 THEN RAISE EXCEPTION 'amendment history'; END IF;
 IF (SELECT count(*) FROM attendance.attendance_finalization f JOIN attendance.attendance_session s USING(tenant_id,session_id) WHERE s.daily_policy_version_id IS NOT NULL)<>1 THEN RAISE EXCEPTION 'finalization'; END IF;
END $test$;
SELECT 'Canonical daily roster, draft, submit, revision, independent correction, monthly summary and campus scope PASS' AS result;
