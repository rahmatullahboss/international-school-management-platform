\set ON_ERROR_STOP on
-- Synthetic, disposable only: authorized student and verified guardian
-- must see ONLY their own published revised S05 exam results.
DO $family_positive$
DECLARE
 tid uuid:='95000000-0000-4000-8000-000000000001';
 campus uuid:='95000000-0000-4000-8000-000000000003';
 actor_person uuid; student_value uuid; other_student uuid;
 exam_value uuid; guardian_person uuid:='97200000-0000-4000-8000-000000000009';
 student_account uuid:='97200000-0000-4000-8000-000000000001';
 guardian_account uuid:='97200000-0000-4000-8000-000000000002';
 student_member uuid:='97200000-0000-4000-8000-000000000003';
 guardian_member uuid:='97200000-0000-4000-8000-000000000004';
 student_binding uuid:='97200000-0000-4000-8000-000000000005';
 guardian_binding uuid:='97200000-0000-4000-8000-000000000006';
 student_role uuid; guardian_role uuid; result jsonb; report jsonb;
 issuer text:='https://s05-family.synthetic.test';
BEGIN
 SELECT exam.exam_id INTO exam_value
 FROM academics.basic_exam exam
 WHERE exam.tenant_id=tid AND exam.title='S05 atomic publication E2E QA';
 SELECT candidate.student_profile_id,profile.person_id
 INTO student_value,actor_person
 FROM academics.basic_exam_candidate candidate
 JOIN student_lifecycle.student_profile profile ON profile.tenant_id=candidate.tenant_id
  AND profile.student_profile_id=candidate.student_profile_id
 WHERE candidate.tenant_id=tid AND candidate.exam_id=exam_value AND candidate.roll=2;
 SELECT student_profile_id INTO other_student FROM academics.basic_exam_candidate
 WHERE tenant_id=tid AND exam_id=exam_value AND roll=3;
 IF exam_value IS NULL OR student_value IS NULL OR actor_person IS NULL
 OR other_student IS NULL THEN RAISE EXCEPTION 'signed released student fixture missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM student_lifecycle.enrollment enrollment
  WHERE enrollment.tenant_id=tid AND enrollment.student_profile_id=student_value
   AND enrollment.campus_id=campus AND enrollment.status='active'
   AND enrollment.effective_from<=current_date
   AND (enrollment.effective_to IS NULL OR enrollment.effective_to>=current_date))
 THEN RAISE EXCEPTION 'student lacks current campus enrollment'; END IF;
 IF NOT EXISTS(SELECT 1 FROM people.person_name name
  WHERE name.tenant_id=tid AND name.person_id=actor_person
   AND name.effective_from<=current_date
   AND (name.effective_to IS NULL OR name.effective_to>=current_date))
 THEN RAISE EXCEPTION 'student lacks current legal display name'; END IF;

 INSERT INTO iam.role(tenant_id,role_id,role_key,display_name,system_role)
 VALUES(tid,'97200000-0000-4000-8000-000000000020','student','Student',true)
 ON CONFLICT(tenant_id,role_key) DO NOTHING;
 INSERT INTO iam.role(tenant_id,role_id,role_key,display_name,system_role)
 VALUES(tid,'97200000-0000-4000-8000-000000000021','guardian','Guardian',true)
 ON CONFLICT(tenant_id,role_key) DO NOTHING;
 SELECT role_id INTO student_role FROM iam.role WHERE tenant_id=tid AND role_key='student';
 SELECT role_id INTO guardian_role FROM iam.role WHERE tenant_id=tid AND role_key='guardian';
 IF student_role IS NULL OR guardian_role IS NULL THEN
  RAISE EXCEPTION 'mobile student and guardian roles unavailable'; END IF;
 INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
 VALUES(tid,student_role,'grades.read.published'),(tid,guardian_role,'grades.read.published')
 ON CONFLICT DO NOTHING;

 INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level)
 VALUES(student_account,issuer,'s05-signed-student','s05-synthetic-student@example.test','aal1'),
       (guardian_account,issuer,'s05-signed-guardian','s05-synthetic-guardian@example.test','aal1');
 INSERT INTO iam.membership(tenant_id,membership_id,account_id,campus_id,status)
 VALUES(tid,student_member,student_account,campus,'active'),
       (tid,guardian_member,guardian_account,campus,'active');
 INSERT INTO iam.oidc_membership_binding
 (binding_id,provider_issuer,provider_subject,account_id,tenant_id,membership_id,campus_id,status)
 VALUES(student_binding,issuer,'s05-signed-student',student_account,tid,student_member,campus,'active'),
       (guardian_binding,issuer,'s05-signed-guardian',guardian_account,tid,guardian_member,campus,'active');
 INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id)
 VALUES(tid,student_binding,student_role),(tid,guardian_binding,guardian_role);

 INSERT INTO iam.person_link(tenant_id,account_id,person_id)
 VALUES(tid,student_account,actor_person);
 INSERT INTO people.person(tenant_id,person_id,status)
 VALUES(tid,guardian_person,'active');
 INSERT INTO people.person_name(tenant_id,person_id,usage,given_name,family_name,effective_from)
 VALUES(tid,guardian_person,'legal','Synthetic','Guardian',current_date-10);
 INSERT INTO iam.person_link(tenant_id,account_id,person_id)
 VALUES(tid,guardian_account,guardian_person);
 INSERT INTO people.guardian_student_authority(
 tenant_id,guardian_person_id,student_person_id,education_authority,
 portal_access,verification_status,effective_from)
 VALUES(tid,guardian_person,actor_person,true,true,'verified',current_date-10);

 result:=platform.resolve_mobile_family_dashboard(issuer,'s05-signed-student',tid,campus,'student',student_value);
 IF result IS NULL THEN RAISE EXCEPTION 'signed enrolled student denied published result'; END IF;
 IF jsonb_array_length(result->'publishedExamReports')<>1
 THEN RAISE EXCEPTION 'signed student report count invalid %',result; END IF;
 report:=result->'publishedExamReports'->0;
 IF report->>'examId'<>exam_value::text OR (report->>'revision')::int<>1
  OR length(report->>'originalHash')<>64 OR length(report->>'revisionHash')<>64
  OR (report->'gpa'->>'gpa')::numeric<>5
  OR NOT EXISTS(
   SELECT 1 FROM jsonb_array_elements(report->'subjects') subject
   JOIN LATERAL jsonb_array_elements(subject->'components') component ON true
   WHERE component->>'code'='WRITTEN' AND (component->>'score')::numeric=66
  )
 THEN RAISE EXCEPTION 'signed student revised result incorrect %',report; END IF;
 IF report ? 'requestedBy' OR report ? 'decisionNote' OR report ? 'audit'
 THEN RAISE EXCEPTION 'private correction metadata exposed'; END IF;

 result:=platform.resolve_mobile_family_dashboard(issuer,'s05-signed-guardian',tid,campus,'guardian',student_value);
 IF result IS NULL OR result->'publishedExamReports'->0->>'examId'<>exam_value::text
 THEN RAISE EXCEPTION 'verified guardian result missing'; END IF;
 IF result->'publishedExamReports'->0 ? 'requestedBy'
 OR result->'publishedExamReports'->0 ? 'decisionNote'
 OR result->'publishedExamReports'->0 ? 'audit'
 THEN RAISE EXCEPTION 'guardian received private correction metadata'; END IF;
 IF platform.resolve_mobile_family_dashboard(issuer,'s05-signed-student',tid,campus,'student',other_student)
 IS NOT NULL THEN RAISE EXCEPTION 'student read another student'; END IF;
 IF platform.resolve_mobile_family_dashboard(issuer,'s05-signed-guardian',tid,campus,'guardian',other_student)
 IS NOT NULL THEN RAISE EXCEPTION 'guardian read unlinked student'; END IF;
 IF platform.resolve_mobile_family_dashboard(issuer,'s05-signed-guardian',tid,
 '95000000-0000-4000-8000-000000000009'::uuid,'guardian',student_value)
 IS NOT NULL THEN RAISE EXCEPTION 'cross-campus guardian read'; END IF;

 UPDATE people.guardian_student_authority SET portal_access=false
 WHERE tenant_id=tid AND guardian_person_id=guardian_person AND student_person_id=actor_person;
 IF platform.resolve_mobile_family_dashboard(issuer,'s05-signed-guardian',tid,campus,'guardian',student_value)
 IS NOT NULL THEN RAISE EXCEPTION 'revoked guardian read existing publication'; END IF;
 UPDATE people.guardian_student_authority SET portal_access=true
 WHERE tenant_id=tid AND guardian_person_id=guardian_person AND student_person_id=actor_person;
 IF platform.resolve_mobile_family_dashboard(issuer,'s05-signed-guardian',tid,campus,'guardian',student_value)
 IS NULL THEN RAISE EXCEPTION 'restored verified guardian cannot read publication'; END IF;

 -- A pending, no-longer-verified guardian must lose access immediately.
 UPDATE people.guardian_student_authority SET verification_status='pending'
 WHERE tenant_id=tid AND guardian_person_id=guardian_person AND student_person_id=actor_person;
 IF platform.resolve_mobile_family_dashboard(issuer,'s05-signed-guardian',tid,campus,'guardian',student_value)
 IS NOT NULL THEN RAISE EXCEPTION 'pending guardian regained verified publication'; END IF;
 UPDATE people.guardian_student_authority SET verification_status='rejected'
 WHERE tenant_id=tid AND guardian_person_id=guardian_person AND student_person_id=actor_person;
 IF platform.resolve_mobile_family_dashboard(issuer,'s05-signed-guardian',tid,campus,'guardian',student_value)
 IS NOT NULL THEN RAISE EXCEPTION 'rejected guardian retained publication'; END IF;
 UPDATE people.guardian_student_authority SET verification_status='verified'
 WHERE tenant_id=tid AND guardian_person_id=guardian_person AND student_person_id=actor_person;

 -- Expired authority must be denied even if portal_access and verified remain.
 UPDATE people.guardian_student_authority SET effective_to=current_date-1
 WHERE tenant_id=tid AND guardian_person_id=guardian_person AND student_person_id=actor_person;
 IF platform.resolve_mobile_family_dashboard(issuer,'s05-signed-guardian',tid,campus,'guardian',student_value)
 IS NOT NULL THEN RAISE EXCEPTION 'expired guardian authority disclosed publication'; END IF;
 UPDATE people.guardian_student_authority SET effective_to=NULL
 WHERE tenant_id=tid AND guardian_person_id=guardian_person AND student_person_id=actor_person;

 -- Unlinking the guardian must invalidate every existing family dashboard read.
 DELETE FROM iam.person_link WHERE tenant_id=tid AND account_id=guardian_account
 AND person_id=guardian_person;
 IF platform.resolve_mobile_family_dashboard(issuer,'s05-signed-guardian',tid,campus,'guardian',student_value)
 IS NOT NULL THEN RAISE EXCEPTION 'unlinked guardian retained publication access'; END IF;
 INSERT INTO iam.person_link(tenant_id,account_id,person_id)
 VALUES(tid,guardian_account,guardian_person);

 -- Role capability removal must suppress grades, not accidentally reveal them
 -- via another already-authorized timetable/attendance dashboard component.
 DELETE FROM iam.role_permission WHERE tenant_id=tid AND role_id=guardian_role
 AND permission_key='grades.read.published';
 result:=platform.resolve_mobile_family_dashboard(issuer,'s05-signed-guardian',tid,campus,'guardian',student_value);
 IF result IS NULL OR result->'publishedExamReports'<>'[]'::jsonb
 OR result->'publishedResults'<>'[]'::jsonb
 THEN RAISE EXCEPTION 'guardian with revoked grades capability received results %',result; END IF;
 INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
 VALUES(tid,guardian_role,'grades.read.published') ON CONFLICT DO NOTHING;

 -- A guardian's temporary revocation must never revoke the student's own
 -- person-linked published result or disclose the unrelated student's data.
 result:=platform.resolve_mobile_family_dashboard(issuer,'s05-signed-student',tid,campus,'student',student_value);
 IF result IS NULL OR result->'publishedExamReports'->0->>'examId'<>exam_value::text
 THEN RAISE EXCEPTION 'guardian changes improperly revoked student own result'; END IF;
 IF platform.resolve_mobile_family_dashboard(issuer,'s05-signed-guardian',tid,campus,'guardian',other_student)
 IS NOT NULL THEN RAISE EXCEPTION 'restored guardian gained unrelated student access'; END IF;
END $family_positive$;
SELECT 'S05 BASIC-36 signed student / verified guardian / revised GPA / portal, expiry, unlink, capability revocation / cross-scope PASS' AS result;
