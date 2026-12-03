\set ON_ERROR_STOP on
-- Synthetic fixtures in disposable PostgreSQL only.
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('95000000-0000-4000-8000-000000000001','95100000-0000-4000-8000-000000000005','sis.office.register');
DO $test$
BEGIN
 IF NOT iam.register_browser_session('96000000-0000-4000-8000-000000000001','95100000-0000-4000-8000-000000000004','95000000-0000-4000-8000-000000000001','95100000-0000-4000-8000-000000000006','95000000-0000-4000-8000-000000000003','office-registration-test',ARRAY['95100000-0000-4000-8000-000000000005'::uuid],'aal1',clock_timestamp(),clock_timestamp()+interval '10 minutes') THEN RAISE EXCEPTION 'fixture session failed'; END IF;
 IF NOT iam.register_browser_session('96000000-0000-4000-8000-000000000002','95200000-0000-4000-8000-000000000004','95000000-0000-4000-8000-000000000001','95200000-0000-4000-8000-000000000006','95000000-0000-4000-8000-000000000003','office-denial-test',ARRAY['95200000-0000-4000-8000-000000000005'::uuid],'aal1',clock_timestamp(),clock_timestamp()+interval '10 minutes') THEN RAISE EXCEPTION 'denial fixture session failed'; END IF;
END $test$;
INSERT INTO academics.academic_year(tenant_id,academic_year_id,year_code,year_name,starts_on,ends_on,publication_state)
VALUES('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000010','BASIC-QA','QA Year',current_date-30,current_date+330,'published');
INSERT INTO academics.academic_term(tenant_id,term_id,academic_year_id,term_code,term_name,starts_on,ends_on,sequence_no)
VALUES('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000011','96000000-0000-4000-8000-000000000010','QA','QA Term',current_date-30,current_date+330,1);
INSERT INTO academics.curriculum_version(tenant_id,curriculum_version_id,curriculum_key,version_label,curriculum_name,effective_from,publication_state)
VALUES('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000012','basic-qa','1','QA Curriculum',current_date-30,'published');
INSERT INTO academics.program_version(tenant_id,program_version_id,program_key,version_label,curriculum_version_id,program_name,grade_levels,publication_state)
VALUES('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000013','basic-qa','1','96000000-0000-4000-8000-000000000012','QA Program','["6"]','published');
INSERT INTO academics.course_version(tenant_id,course_version_id,course_key,version_label,curriculum_version_id,course_code,course_title,publication_state)
VALUES('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000014','basic-qa','1','96000000-0000-4000-8000-000000000012','QA','QA Course','published');
INSERT INTO academics.class_section(tenant_id,section_id,course_version_id,academic_year_id,term_id,campus_id,section_code,section_title,capacity,publication_state)
VALUES
('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000015','96000000-0000-4000-8000-000000000014','96000000-0000-4000-8000-000000000010','96000000-0000-4000-8000-000000000011','95000000-0000-4000-8000-000000000003','QA-A','QA Grade 6 A',3,'published'),
('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000016','96000000-0000-4000-8000-000000000014','96000000-0000-4000-8000-000000000010','96000000-0000-4000-8000-000000000011','95000000-0000-4000-8000-000000000009','QA-B','Other Campus',3,'published');
INSERT INTO student_lifecycle.basic_section_placement
SELECT '95000000-0000-4000-8000-000000000001',s.section_id,g.program_version_id,g.grade_level_id
FROM academics.class_section s CROSS JOIN academics.program_grade_level_identity g
WHERE s.tenant_id='95000000-0000-4000-8000-000000000001'
AND s.section_id IN ('96000000-0000-4000-8000-000000000015','96000000-0000-4000-8000-000000000016')
AND g.tenant_id=s.tenant_id AND g.program_version_id='96000000-0000-4000-8000-000000000013';
-- Existing canonical student from an earlier workflow; no office receipt.
INSERT INTO people.person(tenant_id,person_id) VALUES('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000020');
INSERT INTO people.person_name(tenant_id,person_id,usage,given_name,family_name,effective_from) VALUES('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000020','legal','Existing Student','',current_date-1);
INSERT INTO student_lifecycle.student_profile(tenant_id,student_profile_id,person_id,status) VALUES('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000021','96000000-0000-4000-8000-000000000020','active');
INSERT INTO student_lifecycle.profile_identifier(tenant_id,profile_kind,profile_id,identifier_type,identifier_value,campus_id,effective_from) VALUES('95000000-0000-4000-8000-000000000001','student','96000000-0000-4000-8000-000000000021','legacy-school-id','EXISTING-001','95000000-0000-4000-8000-000000000003',current_date-1);
INSERT INTO student_lifecycle.enrollment(tenant_id,enrollment_id,student_profile_id,campus_id,program_id,academic_year_id,grade_level_id,status,effective_from,idempotency_key)
SELECT tenant_id,'96000000-0000-4000-8000-000000000022','96000000-0000-4000-8000-000000000021','95000000-0000-4000-8000-000000000003',program_version_id,'96000000-0000-4000-8000-000000000010',grade_level_id,'active',current_date-1,'existing-student-enrollment' FROM student_lifecycle.basic_section_placement WHERE tenant_id='95000000-0000-4000-8000-000000000001' AND section_id='96000000-0000-4000-8000-000000000015';
INSERT INTO academics.section_roster(tenant_id,section_id,student_profile_id,enrollment_id,joined_on,roll_number)
VALUES('95000000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000015','96000000-0000-4000-8000-000000000021','96000000-0000-4000-8000-000000000022',current_date-1,3);
SET ROLE app_production_runtime;
DO $test$
DECLARE
 session_id uuid:='96000000-0000-4000-8000-000000000001';
 payload jsonb:=jsonb_build_object('sectionId','96000000-0000-4000-8000-000000000015','admissionDate',current_date::text,'birthDate','','roll',1,'studentNumber','QA-001','givenName','Test Student','familyName','','guardianName','Test Guardian','phone','01700000000');
 result jsonb;
 first_id uuid;
 edit_payload jsonb;
 import_payload jsonb;
 import_key text:='office-import:qa-002';
BEGIN
 result:=platform.basic_office_students(session_id,'list','{}','');
 IF jsonb_array_length(result->'sections')<>1 THEN RAISE EXCEPTION 'campus list scope: %',result; END IF;
 result:=platform.basic_office_students(session_id,'list','{"search":"EXISTING-001"}','');
 IF jsonb_array_length(result->'students')<>1 OR result->'students'->0->>'id' IS DISTINCT FROM '96000000-0000-4000-8000-000000000021' THEN RAISE EXCEPTION 'existing canonical student not listed: %',result; END IF;
 result:=platform.basic_office_students(session_id,'register',payload||'{"studentNumber":"existing-001"}','office-test-existing');
 IF result->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'existing student duplicate: %',result; END IF;
 result:=platform.basic_office_students(session_id,'register',payload,'office-test-0001');
 IF result->>'ok' IS DISTINCT FROM 'true' OR result->>'replayed' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'registration failed: %',result; END IF;
 first_id:=(result->>'id')::uuid;
 result:=platform.basic_office_students(session_id,'register',payload,'office-test-0001');
 IF result->>'replayed' IS DISTINCT FROM 'true' OR (result->>'id')::uuid IS DISTINCT FROM first_id THEN RAISE EXCEPTION 'replay failed: %',result; END IF;
 result:=platform.basic_office_students(session_id,'register',payload||'{"roll":2}','office-test-0001');
 IF result->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'changed replay: %',result; END IF;
 result:=platform.basic_office_students(session_id,'register',payload||'{"studentNumber":"QA-002"}','office-test-0002');
 IF result->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'duplicate roll: %',result; END IF;
 result:=platform.basic_office_students(session_id,'register',payload||'{"roll":2}','office-test-0003');
 IF result->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'duplicate student number: %',result; END IF;
 result:=platform.basic_office_students(session_id,'register',payload||'{"sectionId":"96000000-0000-4000-8000-000000000016","studentNumber":"QA-003"}','office-test-0004');
 IF result->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'other campus: %',result; END IF;
 result:=platform.basic_office_students('96000000-0000-4000-8000-000000000002','list','{}','');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'wrong role: %',result; END IF;
 result:=platform.basic_office_students(session_id,'list','{"search":"QA-001"}','');
 IF jsonb_array_length(result->'students')<>1 OR result->'students'->0->>'studentNumber' IS DISTINCT FROM 'QA-001' THEN RAISE EXCEPTION 'search: %',result; END IF;
 edit_payload:=jsonb_build_object('studentId',first_id,'rosterId',result->'students'->0->>'rosterId','expectedVersion','1','givenName','Corrected Student','familyName','','guardianName','Corrected Guardian','phone','01700000001','birthDate','2015-01-01','roll',1);
 result:=platform.basic_office_students(session_id,'edit',edit_payload,'office-edit-0001');
 IF result->>'ok' IS DISTINCT FROM 'true' OR result->>'version' IS DISTINCT FROM '2' OR result->>'replayed' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'edit: %',result; END IF;
 result:=platform.basic_office_students(session_id,'edit',edit_payload,'office-edit-0001');
 IF result->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'edit replay: %',result; END IF;
 result:=platform.basic_office_students(session_id,'edit',edit_payload||'{"givenName":"Changed"}','office-edit-0001');
 IF result->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'edit changed replay: %',result; END IF;
 result:=platform.basic_office_students(session_id,'edit',edit_payload,'office-edit-0002');
 IF result->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale edit: %',result; END IF;
 result:=platform.basic_office_students(session_id,'list','{"search":"QA-001"}','');
 IF result->'students'->0->>'givenName' IS DISTINCT FROM 'Corrected Student' OR result->'students'->0->>'phone' IS DISTINCT FROM '01700000001' OR result->'students'->0->>'birthDate' IS DISTINCT FROM '2015-01-01' THEN RAISE EXCEPTION 'edit readback: %',result; END IF;
 import_payload:=payload||'{"studentNumber":"QA-002","roll":2}';
 result:=platform.basic_office_students(session_id,'register',import_payload,import_key);
 IF result->>'ok' IS DISTINCT FROM 'true' OR result->>'replayed' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'import: %',result; END IF;
 result:=platform.basic_office_students(session_id,'register',import_payload,import_key);
 IF result->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'import replay: %',result; END IF;
 result:=platform.basic_office_students(session_id,'edit',edit_payload||'{"expectedVersion":"2","roll":2}','office-edit-0003');
 IF result->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'edit duplicate roll: %',result; END IF;
 IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='platform' AND c.relname='operator_domain_command_receipt' AND has_table_privilege(current_user,c.oid,'SELECT')) THEN RAISE EXCEPTION 'direct read granted'; END IF;
END $test$;
RESET ROLE;
DO $test$
BEGIN
 IF to_regclass('student_lifecycle.basic_office_registration') IS NOT NULL OR to_regclass('student_lifecycle.basic_office_edit_receipt') IS NOT NULL THEN RAISE EXCEPTION 'parallel storage created'; END IF;
 IF (SELECT count(*) FROM platform.operator_domain_command_receipt WHERE command_type='sis.office.student.register')<>2 THEN RAISE EXCEPTION 'duplicate registration'; END IF;
 IF (SELECT count(*) FROM academics.section_roster WHERE section_id='96000000-0000-4000-8000-000000000015')<>3 THEN RAISE EXCEPTION 'roster mismatch'; END IF;
 IF (SELECT count(*) FROM audit.audit_event WHERE action='sis.office.student.registered')<>2 THEN RAISE EXCEPTION 'audit mismatch'; END IF;
 IF (SELECT count(*) FROM platform.operator_domain_command_receipt WHERE command_type='sis.office.student.correct')<>1 OR (SELECT count(*) FROM audit.audit_event WHERE action='sis.office.student.corrected')<>1 THEN RAISE EXCEPTION 'correction audit mismatch'; END IF;
END $test$;
SELECT 'Office registration, correction, import replay, canonical roster, conflicts, scope, permission and audit PASS' AS result;
