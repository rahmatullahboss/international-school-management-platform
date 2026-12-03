\set ON_ERROR_STOP on
-- Disposable separate school with exactly one campus; existing two-campus school
-- is used to verify rejection of tenant-wide administration from a campus.
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000005','school.basic.setup'),
('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000005','school.basic.roles.manage') ON CONFLICT DO NOTHING;
INSERT INTO platform.tenant(tenant_id,slug,display_name,home_region,deployment_profile,database_binding,provisioning_status)
VALUES('99300000-0000-4000-8000-000000000001','basic-setup-fixture','Setup QA School','ap-south','regional-pooled','qa','active');
INSERT INTO tenancy.legal_entity(tenant_id,legal_entity_id,legal_name,country_code,default_currency)
VALUES('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000002','Setup QA School','BD','BDT');
INSERT INTO tenancy.campus(tenant_id,campus_id,legal_entity_id,code,name,time_zone)
VALUES('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000003','99300000-0000-4000-8000-000000000002','MAIN','Setup QA Campus','Asia/Dhaka');
INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level) VALUES
('99300000-0000-4000-8000-000000000004','https://identity.school.test','setup-admin','setup-admin@example.test','aal2'),
('99300000-0000-4000-8000-000000000014','https://identity.school.test','setup-teacher','setup-teacher@example.test','aal1');
INSERT INTO iam.membership(tenant_id,membership_id,account_id,campus_id,status) VALUES
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000006','99300000-0000-4000-8000-000000000004','99300000-0000-4000-8000-000000000003','active'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000016','99300000-0000-4000-8000-000000000014','99300000-0000-4000-8000-000000000003','active');
INSERT INTO iam.role(tenant_id,role_id,role_key,display_name,system_role) VALUES
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','admin','QA Admin',true),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000015','teacher','QA Teacher',true);
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','school.basic.setup'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','school.basic.roles.manage');
INSERT INTO iam.oidc_membership_binding(binding_id,provider_issuer,provider_subject,account_id,tenant_id,membership_id,campus_id,status) VALUES
('99300000-0000-4000-8000-000000000007','https://identity.school.test','setup-admin','99300000-0000-4000-8000-000000000004','99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000006','99300000-0000-4000-8000-000000000003','active'),
('99300000-0000-4000-8000-000000000017','https://identity.school.test','setup-teacher','99300000-0000-4000-8000-000000000014','99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000016','99300000-0000-4000-8000-000000000003','active');
INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id) VALUES
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000007','99300000-0000-4000-8000-000000000005'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000017','99300000-0000-4000-8000-000000000015');
INSERT INTO people.person(tenant_id,person_id,status) VALUES('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000018','active');
INSERT INTO iam.person_link(tenant_id,account_id,person_id) VALUES('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000014','99300000-0000-4000-8000-000000000018');
INSERT INTO hr.staff_profile(tenant_id,legal_entity_id,campus_id,staff_id,person_ref,staff_number,display_name,work_email,employment_status,joined_on)
VALUES('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000002','99300000-0000-4000-8000-000000000003','99300000-0000-4000-8000-000000000019','99300000-0000-4000-8000-000000000018','QA-TEACHER','QA Teacher','setup-teacher-work@example.test','active',current_date-60);
DO $test$ BEGIN
 IF NOT iam.register_browser_session('99300000-0000-4000-8000-000000000008','99300000-0000-4000-8000-000000000004','99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000006','99300000-0000-4000-8000-000000000003','basic-setup-admin',ARRAY['99300000-0000-4000-8000-000000000005'::uuid],'aal2',clock_timestamp(),clock_timestamp()+interval '10 minutes') THEN RAISE EXCEPTION 'setup session'; END IF;
 IF NOT iam.register_browser_session('99300000-0000-4000-8000-000000000009','99300000-0000-4000-8000-000000000004','99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000006','99300000-0000-4000-8000-000000000003','basic-setup-low',ARRAY['99300000-0000-4000-8000-000000000005'::uuid],'aal1',clock_timestamp(),clock_timestamp()+interval '10 minutes') THEN RAISE EXCEPTION 'low session'; END IF;
 IF NOT iam.register_browser_session('99300000-0000-4000-8000-000000000020','99300000-0000-4000-8000-000000000014','99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000016','99300000-0000-4000-8000-000000000003','basic-setup-teacher',ARRAY['99300000-0000-4000-8000-000000000015'::uuid],'aal1',clock_timestamp(),clock_timestamp()+interval '10 minutes') THEN RAISE EXCEPTION 'teacher session'; END IF;
END $test$;
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; low uuid:='99300000-0000-4000-8000-000000000009'; teacher uuid:='99300000-0000-4000-8000-000000000020'; multicampus uuid:='97000000-0000-4000-8000-000000000099'; day_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date; result jsonb; request jsonb; year_id text; term_id text; curriculum_id text; program_id text; grade_id text; course_id text; section_id text; policy_id text; second_policy text;
BEGIN
 result:=platform.basic_school_setup(low,'list','{}','');IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'aal1 denial: %',result; END IF;
 result:=platform.basic_school_setup(teacher,'list','{}','');IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'teacher denial: %',result; END IF;
 result:=platform.basic_school_setup(multicampus,'year',jsonb_build_object('code','X','name','Wrong','startsOn',day_value,'endsOn',day_value+365),'setup-cross-campus');IF result->>'reason' IS DISTINCT FROM 'tenant-admin-required' THEN RAISE EXCEPTION 'multi-campus denial: %',result; END IF;
 result:=platform.basic_school_setup(admin,'list','{}','');IF result->>'singleCampus' IS DISTINCT FROM 'true' OR result->>'canRoles' IS DISTINCT FROM 'true' OR jsonb_array_length(result->'years')<>0 OR result->>'financeReady'<>'false' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'staff') s WHERE s->>'loginLinked'='true') THEN RAISE EXCEPTION 'setup initial: %',result; END IF;
 request:='{"name":"QA নতুন স্কুল","campusName":"প্রধান ক্যাম্পাস","expectedSchool":"Setup QA School","expectedCampus":"Setup QA Campus"}';
 result:=platform.basic_school_setup(admin,'profile',request,'setup-profile-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'profile: %',result; END IF;
 result:=platform.basic_school_setup(admin,'profile',request,'setup-profile-002');IF result->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale profile: %',result; END IF;
 request:=jsonb_build_object('code','QA2026','name','শিক্ষাবর্ষ','startsOn',day_value-10,'endsOn',day_value+350);
 result:=platform.basic_school_setup(admin,'year',request,'setup-year-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'year: %',result; END IF;year_id:=result->>'id';
 result:=platform.basic_school_setup(admin,'year',request,'setup-year-001');IF result->>'replayed' IS DISTINCT FROM 'true' OR result->>'id'<>year_id THEN RAISE EXCEPTION 'year replay'; END IF;
 result:=platform.basic_school_setup(admin,'year',request||'{"code":"OVERLAP"}','setup-year-overlap');IF result->>'reason' IS DISTINCT FROM 'schedule-conflict' THEN RAISE EXCEPTION 'year overlap: %',result; END IF;
 result:=platform.basic_school_setup(admin,'term',jsonb_build_object('code','T1','name','প্রথম টার্ম','yearId',year_id,'startsOn',day_value-10,'endsOn',day_value+150,'sequence',1),'setup-term-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'term: %',result; END IF;term_id:=result->>'id';
 result:=platform.basic_school_setup(admin,'curriculum',jsonb_build_object('code','BD','name','পাঠ্যক্রম','startsOn',day_value-10),'setup-curr-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'curriculum: %',result; END IF;curriculum_id:=result->>'id';
 result:=platform.basic_school_setup(admin,'program',jsonb_build_object('code','SEC','name','মাধ্যমিক','curriculumId',curriculum_id,'grades',jsonb_build_array('6','7')),'setup-program-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'program: %',result; END IF;program_id:=result->>'id';
 result:=platform.basic_school_setup(admin,'list','{}','');SELECT g->>'id' INTO grade_id FROM jsonb_array_elements(result->'programs') p CROSS JOIN LATERAL jsonb_array_elements(p->'grades') g WHERE p->>'id'=program_id AND g->>'name'='6';IF grade_id IS NULL THEN RAISE EXCEPTION 'canonical grade identity'; END IF;
 result:=platform.basic_school_setup(admin,'course',jsonb_build_object('code','BN','name','বাংলা','curriculumId',curriculum_id),'setup-course-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'course: %',result; END IF;course_id:=result->>'id';
 result:=platform.basic_school_setup(admin,'section',jsonb_build_object('code','6A','name','ষষ্ঠ ক','courseId',course_id,'termId',term_id,'programId',program_id,'gradeId',grade_id,'capacity',40),'setup-section-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'section: %',result; END IF;section_id:=result->>'id';
 result:=platform.basic_school_setup(admin,'teacher',jsonb_build_object('sectionId',section_id,'staffId','99300000-0000-4000-8000-000000000019','startsOn',day_value,'role','teacher'),'setup-teacher-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'teacher: %',result; END IF;
 result:=platform.basic_school_setup(admin,'policy','{"code":"DAILY","name":"1"}','setup-policy-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'policy: %',result; END IF;policy_id:=result->>'id';
 result:=platform.basic_school_setup(admin,'policy','{"code":"DAILY","name":"2"}','setup-policy-002');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'second policy: %',result; END IF;second_policy:=result->>'id';
 result:=platform.basic_school_setup(admin,'policy-select',jsonb_build_object('policyId',policy_id),'setup-policy-select');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'policy select: %',result; END IF;
 request:='{"roleId":"99300000-0000-4000-8000-000000000015","permission":"attendance.take","enabled":true,"expectedEnabled":false}';
 result:=platform.basic_school_setup(admin,'permission',request||'{"permission":"school.basic.roles.manage"}','setup-no-escalation');IF result->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'forbidden permission: %',result; END IF;
 result:=platform.basic_school_setup(admin,'permission',request||'{"roleId":"99300000-0000-4000-8000-000000000005"}','setup-no-self');IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'self role: %',result; END IF;
 result:=platform.basic_school_setup(admin,'permission',request||'{"roleId":"99000000-0000-4000-8000-000000000003"}','setup-other-tenant');IF result->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'other tenant role: %',result; END IF;
 result:=platform.basic_school_setup(admin,'permission',request,'setup-grant-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'grant: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'sections','{}','');IF result->>'ok' IS DISTINCT FROM 'true' OR jsonb_array_length(result->'sections')<>1 THEN RAISE EXCEPTION 'configured attendance access: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'register',jsonb_build_object('sectionId',section_id,'date',day_value),'');IF result->>'policyReady' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'explicit policy selection among two: %',result; END IF;
 result:=platform.basic_school_setup(admin,'permission',request,'setup-grant-stale');IF result->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale grant: %',result; END IF;
 result:=platform.basic_school_setup(admin,'permission',request||'{"enabled":false,"expectedEnabled":true}','setup-revoke-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'revoke: %',result; END IF;
 result:=platform.basic_daily_attendance(teacher,'sections','{}','');IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'live permission revoke: %',result; END IF;
 result:=platform.basic_school_setup(admin,'list','{}','');IF result->>'school'<>'QA নতুন স্কুল' OR result->>'dailyPolicyId'<>policy_id OR jsonb_array_length(result->'sections')<>1 OR jsonb_array_length(result->'assignments')<>1 THEN RAISE EXCEPTION 'settings reload: %',result; END IF;
END $test$;
RESET ROLE;
SELECT 'Governed school profile, year, term, curriculum, program, subject, section, teacher, policy, scoped permission grant/revoke and replay PASS' AS result;
