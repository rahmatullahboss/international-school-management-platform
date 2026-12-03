-- BASIC-06: internal exam routine, approved candidate snapshot and versioned question paper.
-- Gradebook assessment represents scoring/reporting; no duplicate grade or student master.
INSERT INTO iam.permission(permission_key,description,required_assurance) VALUES
 ('academics.exam.manage','Manage internal exam routine and print approved admit cards','aal1'),
 ('academics.exam.approve','Approve exam candidates and finalize question papers','aal2'),
 ('academics.exam.question.write','Write questions for explicitly assigned examination subjects','aal1')
ON CONFLICT(permission_key) DO NOTHING;
ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept','admissions.application.applicant.convert',
 'finance.bank-line.reconcile','support.break-glass.request','sis.office.student.register','sis.office.student.correct',
 'finance.cash.collect','finance.cash.open','finance.cash.close','finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle',
 'finance.fee.item','finance.fee.schedule','finance.fee.generate','finance.fee.post','finance.fee.opening',
 'attendance.daily.save','attendance.daily.submit','attendance.daily.correct.request','attendance.daily.correct.approve','sis.office.student.photo',
 'academics.exam.create','academics.exam.subject','academics.exam.publish','academics.exam.question.save','academics.exam.question.finalize'
));
CREATE TABLE academics.basic_exam (
 tenant_id uuid NOT NULL, exam_id uuid NOT NULL DEFAULT gen_random_uuid(), section_id uuid NOT NULL,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 160), state text NOT NULL DEFAULT 'draft' CHECK(state IN('draft','published')),
 version bigint NOT NULL DEFAULT 1 CHECK(version>0), created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 approved_by uuid, approved_at timestamptz,
 PRIMARY KEY(tenant_id,exam_id), FOREIGN KEY(tenant_id,section_id) REFERENCES academics.class_section(tenant_id,section_id),
 CHECK((state='published')=(approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE UNIQUE INDEX basic_exam_unique_title ON academics.basic_exam(tenant_id,section_id,lower(btrim(title)));
CREATE TABLE academics.basic_exam_subject (
 tenant_id uuid NOT NULL, subject_id uuid NOT NULL DEFAULT gen_random_uuid(), exam_id uuid NOT NULL, course_version_id uuid NOT NULL,
 teacher_staff_id uuid NOT NULL, exam_date date NOT NULL, starts_at time NOT NULL, ends_at time NOT NULL,
 max_marks integer NOT NULL CHECK(max_marks BETWEEN 1 AND 1000),
 PRIMARY KEY(tenant_id,subject_id), UNIQUE(tenant_id,exam_id,course_version_id),
 FOREIGN KEY(tenant_id,exam_id) REFERENCES academics.basic_exam(tenant_id,exam_id),
 FOREIGN KEY(tenant_id,course_version_id) REFERENCES academics.course_version(tenant_id,course_version_id),
 FOREIGN KEY(tenant_id,teacher_staff_id) REFERENCES hr.staff_profile(tenant_id,staff_id), CHECK(ends_at>starts_at)
);
CREATE TABLE academics.basic_exam_candidate (
 tenant_id uuid NOT NULL, exam_id uuid NOT NULL, student_profile_id uuid NOT NULL, roster_entry_id uuid NOT NULL,
 student_number text NOT NULL, student_name text NOT NULL, roll integer NOT NULL,
 PRIMARY KEY(tenant_id,exam_id,student_profile_id), UNIQUE(tenant_id,exam_id,roll), UNIQUE(tenant_id,exam_id,student_number),
 FOREIGN KEY(tenant_id,exam_id) REFERENCES academics.basic_exam(tenant_id,exam_id),
 FOREIGN KEY(tenant_id,student_profile_id) REFERENCES student_lifecycle.student_profile(tenant_id,student_profile_id),
 FOREIGN KEY(tenant_id,roster_entry_id) REFERENCES academics.section_roster(tenant_id,roster_entry_id),
 CHECK(length(btrim(student_number))>0 AND length(btrim(student_name))>0 AND roll>0)
);
CREATE TABLE academics.basic_exam_question (
 tenant_id uuid NOT NULL, subject_id uuid NOT NULL, version bigint NOT NULL CHECK(version>0),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 24000), written_by uuid NOT NULL, written_at timestamptz NOT NULL DEFAULT now(),
 finalized_by uuid, finalized_at timestamptz, PRIMARY KEY(tenant_id,subject_id,version),
 FOREIGN KEY(tenant_id,subject_id) REFERENCES academics.basic_exam_subject(tenant_id,subject_id),
 CHECK((finalized_by IS NULL)=(finalized_at IS NULL)),CHECK(finalized_by IS NULL OR finalized_by<>written_by)
);
CREATE UNIQUE INDEX basic_exam_one_final_question ON academics.basic_exam_question(tenant_id,subject_id) WHERE finalized_by IS NOT NULL;
DO $private$ DECLARE n text; BEGIN
 FOREACH n IN ARRAY ARRAY['basic_exam','basic_exam_subject','basic_exam_candidate','basic_exam_question'] LOOP
  EXECUTE format('ALTER TABLE academics.%I ENABLE ROW LEVEL SECURITY',n);
  EXECUTE format('ALTER TABLE academics.%I FORCE ROW LEVEL SECURITY',n);
  EXECUTE format('CREATE POLICY basic_exam_tenant ON academics.%I USING(tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK(tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',n);
  EXECUTE format('REVOKE ALL ON academics.%I FROM PUBLIC,app_runtime,app_production_runtime',n);
 END LOOP;
END $private$;
CREATE FUNCTION platform.basic_exams(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,academics,student_lifecycle,people,hr,audit,pg_temp AS $fn$
DECLARE ctx record; actor uuid; staff uuid; school text; campus_name text; zone text; today date; can_manage boolean; can_approve boolean; can_write boolean;
 sec academics.class_section%ROWTYPE; exam academics.basic_exam%ROWTYPE; subject academics.basic_exam_subject%ROWTYPE; q academics.basic_exam_question%ROWTYPE;
 section_value uuid; exam_value uuid; subject_value uuid; course_value uuid; teacher_value uuid; title_value text; body_value text; exam_date_value date; start_value time; end_value time; marks integer; rev bigint; candidates jsonb; roster jsonb; cnt integer;
 cmd text; previous platform.operator_domain_command_receipt%ROWTYPE; digest_value text; corr uuid:=gen_random_uuid(); evidence uuid; result jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 actor:=ctx.account_id;
 SELECT t.display_name,c.name,c.time_zone INTO school,campus_name,zone FROM platform.tenant t JOIN tenancy.campus c USING(tenant_id) WHERE t.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id AND t.provisioning_status='active';
 IF school IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 can_manage:=COALESCE((iam.evaluate_browser_permission(p_session,'academics.exam.manage')->>'allowed')::boolean,false);
 can_approve:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'academics.exam.approve')->>'allowed')::boolean,false);
 can_write:=COALESCE((iam.evaluate_browser_permission(p_session,'academics.exam.question.write')->>'allowed')::boolean,false);
 IF can_write THEN
  SELECT CASE WHEN count(*)=1 THEN min(h.staff_id::text)::uuid END INTO staff FROM iam.person_link l JOIN people.person p USING(tenant_id,person_id) JOIN hr.staff_profile h ON h.tenant_id=l.tenant_id AND h.person_ref=l.person_id::text WHERE l.tenant_id=ctx.tenant_id AND l.account_id=actor AND p.status='active' AND h.campus_id=ctx.campus_id AND h.employment_status='active';
  can_write:=staff IS NOT NULL;
 END IF;
 IF NOT(can_manage OR can_approve OR can_write) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action='list' THEN
  RETURN jsonb_build_object('ok',true,'school',school,'campus',campus_name,'date',today,'canManage',can_manage,'canApprove',can_approve,'canWrite',can_write,
   'sections',CASE WHEN can_manage OR can_approve THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.section_id,'name',s.section_title) ORDER BY s.section_title) FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published'),'[]') ELSE '[]' END,
   'exams',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x."createdAt" DESC) FROM (SELECT e.exam_id AS id,e.title,s.section_title AS section,e.state,e.version,e.created_at AS "createdAt" FROM academics.basic_exam e JOIN academics.class_section s USING(tenant_id,section_id) WHERE e.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND (can_manage OR can_approve OR EXISTS(SELECT 1 FROM academics.basic_exam_subject b JOIN academics.staff_assignment a ON a.tenant_id=b.tenant_id AND a.section_id=e.section_id AND a.staff_profile_id=b.teacher_staff_id WHERE b.tenant_id=e.tenant_id AND b.exam_id=e.exam_id AND b.teacher_staff_id=staff AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today))) ORDER BY e.created_at DESC LIMIT 100) x),'[]'));
 END IF;
 IF p_action='create' THEN
  IF NOT can_manage THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  section_value:=(p_payload->>'sectionId')::uuid;
 ELSE
  exam_value:=(p_payload->>'examId')::uuid;
  SELECT e.* INTO exam FROM academics.basic_exam e JOIN academics.class_section s USING(tenant_id,section_id) WHERE e.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND e.exam_id=exam_value FOR UPDATE OF e;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  section_value:=exam.section_id;
  IF NOT(can_manage OR can_approve OR EXISTS(SELECT 1 FROM academics.basic_exam_subject b JOIN academics.staff_assignment a ON a.tenant_id=b.tenant_id AND a.section_id=section_value AND a.staff_profile_id=b.teacher_staff_id WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND b.teacher_staff_id=staff AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today))) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 END IF;
 SELECT * INTO sec FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF p_action IN('detail','publish') AND (can_manage OR can_approve) THEN
   SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.roll NULLS LAST,x."studentId"),'[]') INTO roster FROM (
    SELECT r.student_profile_id AS "studentId",r.roster_entry_id AS "rosterId",r.roll_number AS roll,concat_ws(' ',n.given_name,n.family_name) AS name,i.identifier_value::text AS "studentNumber"
    FROM academics.section_roster r JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id)
    JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id
    LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
    LEFT JOIN LATERAL(SELECT pi.identifier_value FROM student_lifecycle.profile_identifier pi WHERE pi.tenant_id=sp.tenant_id AND pi.profile_kind='student' AND pi.profile_id=sp.student_profile_id AND pi.effective_to IS NULL AND (pi.campus_id IS NULL OR pi.campus_id=ctx.campus_id) ORDER BY (pi.identifier_type='school-student-number') DESC,pi.effective_from DESC,pi.profile_identifier_id LIMIT 1) i ON true
    WHERE r.tenant_id=ctx.tenant_id AND r.section_id=section_value AND r.left_on IS NULL AND r.joined_on<=today AND sp.status='active' AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL AND e.effective_from<=today LIMIT 501
   ) x;
 END IF;
 IF p_action='detail' THEN
  RETURN jsonb_build_object('ok',true,'school',school,'campus',campus_name,'examId',exam_value,'title',exam.title,'section',sec.section_title,'state',exam.state,'version',exam.version,
   'subjects',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x."date",x."startsAt") FROM (SELECT b.subject_id AS id,b.course_version_id AS "courseId",c.course_title AS name,b.teacher_staff_id AS "teacherId",h.display_name AS teacher,b.exam_date AS date,b.starts_at AS "startsAt",b.ends_at AS "endsAt",b.max_marks AS "maxMarks",(b.teacher_staff_id=staff AND can_write) AS "canWrite",COALESCE((SELECT max(qq.version) FROM academics.basic_exam_question qq WHERE qq.tenant_id=b.tenant_id AND qq.subject_id=b.subject_id),0) AS "questionVersion",EXISTS(SELECT 1 FROM academics.basic_exam_question qq WHERE qq.tenant_id=b.tenant_id AND qq.subject_id=b.subject_id AND qq.finalized_by IS NOT NULL) AS "questionFinal" FROM academics.basic_exam_subject b JOIN academics.course_version c USING(tenant_id,course_version_id) JOIN hr.staff_profile h ON h.tenant_id=b.tenant_id AND h.staff_id=b.teacher_staff_id WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND (can_manage OR can_approve OR b.teacher_staff_id=staff)) x),'[]'),
   'courses',CASE WHEN can_manage AND exam.state='draft' THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.course_version_id,'name',c.course_title) ORDER BY c.course_title) FROM academics.course_version c JOIN academics.course_version base ON base.tenant_id=c.tenant_id AND base.curriculum_version_id=c.curriculum_version_id WHERE c.tenant_id=ctx.tenant_id AND base.course_version_id=sec.course_version_id AND c.publication_state='published'),'[]') ELSE '[]' END,
   'teachers',CASE WHEN can_manage AND exam.state='draft' THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',x.staff_id,'name',x.display_name) ORDER BY x.display_name) FROM (SELECT DISTINCT h.staff_id,h.display_name FROM academics.staff_assignment a JOIN hr.staff_profile h ON h.tenant_id=a.tenant_id AND h.staff_id=a.staff_profile_id WHERE a.tenant_id=ctx.tenant_id AND a.section_id=section_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today) AND h.campus_id=ctx.campus_id AND h.employment_status='active') x),'[]') ELSE '[]' END,
   'roster',CASE WHEN (can_manage OR can_approve) AND exam.state='draft' THEN COALESCE(roster,'[]') ELSE '[]' END,
   'candidates',CASE WHEN (can_manage OR can_approve) AND exam.state='published' THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('studentId',c.student_profile_id,'studentNumber',c.student_number,'name',c.student_name,'roll',c.roll) ORDER BY c.roll) FROM academics.basic_exam_candidate c WHERE c.tenant_id=ctx.tenant_id AND c.exam_id=exam_value),'[]') ELSE '[]' END);
 END IF;
 IF p_action IN('question','question-save','question-finalize') THEN
   subject_value:=(p_payload->>'subjectId')::uuid;
   SELECT * INTO subject FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND b.subject_id=subject_value;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF NOT(can_approve OR (can_write AND subject.teacher_staff_id=staff AND EXISTS(SELECT 1 FROM academics.staff_assignment a WHERE a.tenant_id=ctx.tenant_id AND a.section_id=section_value AND a.staff_profile_id=staff AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today)))) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
   SELECT * INTO q FROM academics.basic_exam_question a WHERE a.tenant_id=ctx.tenant_id AND a.subject_id=subject_value ORDER BY a.version DESC LIMIT 1;
   IF p_action='question' THEN RETURN jsonb_build_object('ok',true,'subjectId',subject_value,'version',COALESCE(q.version,0),'body',COALESCE(q.body,''),'final',q.finalized_by IS NOT NULL,'own',COALESCE(q.written_by=actor,false)); END IF;
 END IF;
 cmd:=CASE p_action WHEN 'create' THEN 'academics.exam.create' WHEN 'subject' THEN 'academics.exam.subject' WHEN 'publish' THEN 'academics.exam.publish' WHEN 'question-save' THEN 'academics.exam.question.save' WHEN 'question-finalize' THEN 'academics.exam.question.finalize' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF (p_action IN('create','subject') AND NOT can_manage) OR (p_action IN('publish','question-finalize') AND NOT can_approve) OR (p_action='question-save' AND NOT(can_write AND subject.teacher_staff_id=staff AND EXISTS(SELECT 1 FROM academics.staff_assignment a WHERE a.tenant_id=ctx.tenant_id AND a.section_id=section_value AND a.staff_profile_id=staff AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today)))) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|'||ctx.membership_id::text||'|'||ctx.campus_id::text||'|'||cmd||'|'||p_key,0));
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type=cmd AND r.idempotency_key=p_key;
 IF FOUND THEN IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF; RETURN previous.response_body||jsonb_build_object('replayed',true); END IF;
 IF p_action='create' THEN
   title_value:=btrim(p_payload->>'title');
   IF title_value IS NULL OR length(title_value) NOT BETWEEN 1 AND 160 OR sec.publication_state<>'published' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   INSERT INTO academics.basic_exam(tenant_id,section_id,title,created_by) VALUES(ctx.tenant_id,section_value,title_value,actor) RETURNING exam_id INTO exam_value;
   evidence:=exam_value;result:=jsonb_build_object('ok',true,'examId',exam_value,'version',1);
 ELSIF p_action='subject' THEN
   IF exam.state<>'draft' OR COALESCE(p_payload->>'version','') !~ '^[0-9]{1,12}$' OR (p_payload->>'version')::bigint<>exam.version THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   course_value:=(p_payload->>'courseId')::uuid;teacher_value:=(p_payload->>'teacherId')::uuid;exam_date_value:=(p_payload->>'date')::date;start_value:=(p_payload->>'startsAt')::time;end_value:=(p_payload->>'endsAt')::time;marks:=(p_payload->>'maxMarks')::integer;
   IF exam_date_value IS NULL OR start_value IS NULL OR end_value IS NULL OR end_value<=start_value OR marks IS NULL OR marks NOT BETWEEN 1 AND 1000 OR NOT EXISTS(SELECT 1 FROM academics.academic_term t WHERE t.tenant_id=ctx.tenant_id AND t.term_id=sec.term_id AND exam_date_value BETWEEN t.starts_on AND t.ends_on) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF NOT EXISTS(SELECT 1 FROM academics.course_version c JOIN academics.course_version base ON base.tenant_id=c.tenant_id AND base.curriculum_version_id=c.curriculum_version_id WHERE c.tenant_id=ctx.tenant_id AND c.course_version_id=course_value AND base.course_version_id=sec.course_version_id AND c.publication_state='published') OR NOT EXISTS(SELECT 1 FROM academics.staff_assignment a JOIN hr.staff_profile h ON h.tenant_id=a.tenant_id AND h.staff_id=a.staff_profile_id WHERE a.tenant_id=ctx.tenant_id AND a.section_id=section_value AND a.staff_profile_id=teacher_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today) AND h.campus_id=ctx.campus_id AND h.employment_status='active') THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF EXISTS(SELECT 1 FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND b.course_version_id<>course_value AND b.exam_date=exam_date_value AND b.starts_at<end_value AND b.ends_at>start_value) THEN RETURN jsonb_build_object('ok',false,'reason','schedule-conflict'); END IF;
   SELECT * INTO subject FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND b.course_version_id=course_value;
   IF FOUND AND EXISTS(SELECT 1 FROM academics.basic_exam_question qq WHERE qq.tenant_id=ctx.tenant_id AND qq.subject_id=subject.subject_id) THEN RETURN jsonb_build_object('ok',false,'reason','question-exists'); END IF;
   INSERT INTO academics.basic_exam_subject(tenant_id,exam_id,course_version_id,teacher_staff_id,exam_date,starts_at,ends_at,max_marks)
   VALUES(ctx.tenant_id,exam_value,course_value,teacher_value,exam_date_value,start_value,end_value,marks)
   ON CONFLICT(tenant_id,exam_id,course_version_id) DO UPDATE SET teacher_staff_id=EXCLUDED.teacher_staff_id,exam_date=EXCLUDED.exam_date,starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,max_marks=EXCLUDED.max_marks RETURNING subject_id INTO evidence;
   UPDATE academics.basic_exam SET version=version+1 WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value RETURNING version INTO rev;
   result:=jsonb_build_object('ok',true,'examId',exam_value,'subjectId',evidence,'version',rev);
 ELSIF p_action='publish' THEN
   IF exam.state<>'draft' OR COALESCE(p_payload->>'version','') !~ '^[0-9]{1,12}$' OR (p_payload->>'version')::bigint<>exam.version THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   candidates:=p_payload->'studentIds';
   IF jsonb_typeof(candidates) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF jsonb_array_length(candidates) NOT BETWEEN 1 AND 500 OR jsonb_array_length(roster)>500 OR NOT EXISTS(SELECT 1 FROM academics.basic_exam_subject WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value) OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(candidates))<>jsonb_array_length(candidates) THEN RETURN jsonb_build_object('ok',false,'reason','incomplete'); END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(candidates) v WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(roster) r WHERE r->>'studentId'=v.value AND COALESCE(r->>'studentNumber','')<>'' AND COALESCE(r->>'name','')<>'' AND (r->>'roll')::integer>0)) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   INSERT INTO academics.basic_exam_candidate(tenant_id,exam_id,student_profile_id,roster_entry_id,student_number,student_name,roll)
   SELECT ctx.tenant_id,exam_value,(r->>'studentId')::uuid,(r->>'rosterId')::uuid,r->>'studentNumber',r->>'name',(r->>'roll')::integer FROM jsonb_array_elements(roster) r WHERE candidates ? (r->>'studentId');
   UPDATE academics.basic_exam SET version=version+1,state='published',approved_by=actor,approved_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value RETURNING version INTO rev;
   evidence:=exam_value;result:=jsonb_build_object('ok',true,'examId',exam_value,'version',rev,'state','published','candidateCount',jsonb_array_length(candidates));
 ELSE
   IF COALESCE(p_payload->>'version','') !~ '^[0-9]{1,12}$' OR (p_payload->>'version')::bigint<>COALESCE(q.version,0) OR q.finalized_by IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
   IF p_action='question-save' THEN
     body_value:=p_payload->>'body';
     IF body_value IS NULL OR length(btrim(body_value)) NOT BETWEEN 1 AND 24000 OR length(body_value)>24000 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     rev:=COALESCE(q.version,0)+1;
     INSERT INTO academics.basic_exam_question(tenant_id,subject_id,version,body,written_by) VALUES(ctx.tenant_id,subject_value,rev,body_value,actor);
     evidence:=subject_value;result:=jsonb_build_object('ok',true,'subjectId',subject_value,'version',rev,'final',false);
   ELSE
     IF exam.state<>'published' OR q.version IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','incomplete'); END IF;
     IF q.written_by=actor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
     UPDATE academics.basic_exam_question SET finalized_by=actor,finalized_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND subject_id=subject_value AND version=q.version;
     evidence:=subject_value;result:=jsonb_build_object('ok',true,'subjectId',subject_value,'version',q.version,'final',true);
   END IF;
 END IF;
 result:=result||jsonb_build_object('replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,actor,cmd,p_key,digest_value,evidence,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,actor,cmd,'exam',exam_value::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'evidenceId',evidence,'version',result->'version'));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_exams(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_exams(uuid,text,jsonb,text) TO app_production_runtime;

CREATE OR REPLACE FUNCTION platform.production_runtime_credential_ready()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, platform
AS $function$
DECLARE
  login_role_name text := session_user;
  login_role pg_roles%ROWTYPE;
  executable_security_definer_count bigint;
BEGIN
  SELECT *
  INTO login_role
  FROM pg_roles
  WHERE rolname = login_role_name;

  IF NOT FOUND
     OR NOT login_role.rolcanlogin
     OR login_role.rolsuper
     OR login_role.rolcreatedb
     OR login_role.rolcreaterole
     OR login_role.rolreplication
     OR login_role.rolbypassrls THEN
    RETURN false;
  END IF;

  IF NOT pg_has_role(login_role_name, 'app_production_runtime', 'MEMBER')
     OR pg_has_role(login_role_name, 'app_runtime', 'MEMBER') THEN
    RETURN false;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'neon_superuser')
     AND pg_has_role(login_role_name, 'neon_superuser', 'MEMBER') THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class AS relation
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      AND namespace.nspname NOT LIKE 'pg_temp_%'
      AND namespace.nspname NOT LIKE 'pg_toast_temp_%'
      AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND (
        has_table_privilege(login_role_name, relation.oid, 'SELECT')
        OR has_table_privilege(login_role_name, relation.oid, 'INSERT')
        OR has_table_privilege(login_role_name, relation.oid, 'UPDATE')
        OR has_table_privilege(login_role_name, relation.oid, 'DELETE')
      )
  ) THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class AS sequence
    JOIN pg_namespace AS namespace ON namespace.oid = sequence.relnamespace
    WHERE namespace.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      AND namespace.nspname NOT LIKE 'pg_temp_%'
      AND namespace.nspname NOT LIKE 'pg_toast_temp_%'
      AND sequence.relkind = 'S'
      AND (
        has_sequence_privilege(login_role_name, sequence.oid, 'USAGE')
        OR has_sequence_privilege(login_role_name, sequence.oid, 'SELECT')
        OR has_sequence_privilege(login_role_name, sequence.oid, 'UPDATE')
      )
  ) THEN
    RETURN false;
  END IF;

  SELECT count(*)
  INTO executable_security_definer_count
  FROM pg_proc AS callable
  JOIN pg_namespace AS namespace ON namespace.oid = callable.pronamespace
  WHERE callable.prosecdef
    AND namespace.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'public')
    AND has_function_privilege(login_role_name, callable.oid, 'EXECUTE');

  IF executable_security_definer_count <> 26 THEN
    RETURN false;
  END IF;

  IF has_function_privilege(login_role_name, 'billing.allocate_document_number(uuid,text,text)', 'EXECUTE')
     OR has_function_privilege(login_role_name, 'ledger.close_period(uuid,text)', 'EXECUTE')
     OR has_function_privilege(login_role_name, 'ledger.post_journal_entry(uuid,text)', 'EXECUTE')
     OR has_function_privilege(login_role_name, 'ledger.reopen_period(uuid,text,text)', 'EXECUTE') THEN
    RETURN false;
  END IF;

  RETURN true;
END
$function$;

REVOKE ALL ON FUNCTION platform.production_runtime_credential_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.production_runtime_credential_ready()
  TO app_production_runtime;
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020006_BASIC-06_exams','BASIC-06','Internal exam routine approved candidates and versioned questions') ON CONFLICT(migration_id) DO NOTHING;
