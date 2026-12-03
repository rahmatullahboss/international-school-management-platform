\set ON_ERROR_STOP on
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('95000000-0000-4000-8000-000000000001','95100000-0000-4000-8000-000000000005','academics.exam.manage'),
('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000005','academics.exam.approve'),
('95000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000003','academics.exam.question.write') ON CONFLICT DO NOTHING;
INSERT INTO academics.course_version(tenant_id,course_version_id,course_key,version_label,curriculum_version_id,course_code,course_title,publication_state)
VALUES('95000000-0000-4000-8000-000000000001','99100000-0000-4000-8000-000000000001','basic-bangla','1','96000000-0000-4000-8000-000000000012','BN','বাংলা','published');
SET ROLE app_production_runtime;
DO $test$
DECLARE manager uuid:='96000000-0000-4000-8000-000000000001'; teacher uuid:='99000000-0000-4000-8000-000000000008'; approver uuid:='97000000-0000-4000-8000-000000000099'; denied uuid:='96000000-0000-4000-8000-000000000002'; result jsonb; scope jsonb; subject_scope jsonb; request jsonb; exam_value text; subject_value text; rev bigint; candidates jsonb; day_value date:=(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date; paper text:=E'১। বাংলা ভাষার গুরুত্ব লিখ।\n২। একটি অনুচ্ছেদ লিখ।'; final_paper text:=E'১। বাংলা ভাষার গুরুত্ব ব্যাখ্যা কর।\n২। একটি অনুচ্ছেদ লিখ।';
BEGIN
 result:=platform.basic_exams(denied,'list','{}','');IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'wrong role: %',result; END IF;
 result:=platform.basic_exams(manager,'create','{"sectionId":"96000000-0000-4000-8000-000000000016","title":"Other campus"}','exam-other-campus');IF result->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'wrong campus: %',result; END IF;
 request:='{"sectionId":"96000000-0000-4000-8000-000000000015","title":"বার্ষিক পরীক্ষা"}';
 result:=platform.basic_exams(manager,'create',request,'exam-create-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'create: %',result; END IF;
 exam_value:=result->>'examId';scope:=jsonb_build_object('examId',exam_value);
 result:=platform.basic_exams(manager,'create',request,'exam-create-001');IF result->>'replayed' IS DISTINCT FROM 'true' OR result->>'examId'<>exam_value THEN RAISE EXCEPTION 'create replay'; END IF;
 result:=platform.basic_exams(manager,'detail',scope,'');IF jsonb_array_length(result->'roster')<>3 OR jsonb_array_length(result->'teachers')<>1 THEN RAISE EXCEPTION 'canonical roster/teacher: %',result; END IF;
 SELECT jsonb_agg(q->>'studentId') INTO candidates FROM jsonb_array_elements(result->'roster') q;
 request:=scope||jsonb_build_object('version',1,'courseId','99100000-0000-4000-8000-000000000001','teacherId','99000000-0000-4000-8000-000000000006','date',day_value,'startsAt','09:00','endsAt','10:00','maxMarks',100);
 result:=platform.basic_exams(manager,'subject',request,'exam-subject-001');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'subject: %',result; END IF;
 subject_value:=result->>'subjectId';rev:=(result->>'version')::bigint;subject_scope:=scope||jsonb_build_object('subjectId',subject_value);
 result:=platform.basic_exams(manager,'subject',request||jsonb_build_object('version',rev,'courseId','96000000-0000-4000-8000-000000000014'),'exam-overlap-001');IF result->>'reason' IS DISTINCT FROM 'schedule-conflict' THEN RAISE EXCEPTION 'overlap: %',result; END IF;
 result:=platform.basic_exams(manager,'subject',request||jsonb_build_object('version',rev,'courseId','96000000-0000-4000-8000-000000000014','startsAt','10:30','endsAt','11:30'),'exam-subject-002');IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'second subject: %',result; END IF;
 rev:=(result->>'version')::bigint;
 result:=platform.basic_exams(teacher,'list','{}','');IF jsonb_array_length(result->'exams')<>1 THEN RAISE EXCEPTION 'teacher scope: %',result; END IF;
 result:=platform.basic_exams(teacher,'detail',scope,'');IF jsonb_array_length(result->'roster')<>0 OR jsonb_array_length(result->'subjects')<>2 THEN RAISE EXCEPTION 'teacher privacy: %',result; END IF;
 result:=platform.basic_exams(teacher,'question-save',subject_scope||jsonb_build_object('version',0,'body',paper),'exam-paper-001');IF result->>'version' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'paper draft: %',result; END IF;
 result:=platform.basic_exams(manager,'question',subject_scope,'');IF result->>'reason' IS DISTINCT FROM 'permission-denied' OR result ? 'body' THEN RAISE EXCEPTION 'manager question privacy: %',result; END IF;
 result:=platform.basic_exams(teacher,'question-save',subject_scope||jsonb_build_object('version',1,'body',final_paper),'exam-paper-002');IF result->>'version' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'paper revision: %',result; END IF;
 result:=platform.basic_exams(teacher,'question-save',subject_scope||jsonb_build_object('version',1,'body',paper),'exam-paper-stale');IF result->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale paper: %',result; END IF;
 result:=platform.basic_exams(approver,'question-finalize',subject_scope||'{"version":2}','exam-early-final');IF result->>'reason' IS DISTINCT FROM 'incomplete' THEN RAISE EXCEPTION 'finalization before approved routine: %',result; END IF;
 result:=platform.basic_exams(manager,'publish',scope||jsonb_build_object('version',rev,'studentIds',candidates),'exam-manager-publish');IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'publication permission: %',result; END IF;
 result:=platform.basic_exams(approver,'publish',scope||jsonb_build_object('version',rev,'studentIds',candidates||'["99100000-0000-4000-8000-000000000099"]'::jsonb),'exam-invalid-candidates');IF result->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'candidate scope: %',result; END IF;
 result:=platform.basic_exams(approver,'publish',scope||jsonb_build_object('version',rev,'studentIds',candidates),'exam-publish-001');IF result->>'candidateCount' IS DISTINCT FROM '3' OR result->>'state' IS DISTINCT FROM 'published' THEN RAISE EXCEPTION 'publish: %',result; END IF;
 result:=platform.basic_exams(manager,'detail',scope,'');IF jsonb_array_length(result->'candidates')<>3 OR jsonb_array_length(result->'subjects')<>2 THEN RAISE EXCEPTION 'admit roster/routine: %',result; END IF;
 result:=platform.basic_exams(teacher,'question-finalize',subject_scope||'{"version":2}','exam-teacher-final');IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'teacher finalization denied: %',result; END IF;
 result:=platform.basic_exams(approver,'question-finalize',subject_scope||'{"version":2}','exam-final-001');IF result->>'final' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'finalize: %',result; END IF;
 result:=platform.basic_exams(approver,'question-finalize',subject_scope||'{"version":2}','exam-final-001');IF result->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'final replay: %',result; END IF;
 result:=platform.basic_exams(teacher,'question',subject_scope,'');IF result->>'final' IS DISTINCT FROM 'true' OR result->>'body' IS DISTINCT FROM final_paper THEN RAISE EXCEPTION 'final paper readback'; END IF;
 result:=platform.basic_exams(teacher,'question-save',subject_scope||jsonb_build_object('version',2,'body',paper),'exam-final-immutable');IF result->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'final mutation: %',result; END IF;
 result:=platform.basic_exams(manager,'subject',request||jsonb_build_object('version',rev+1),'exam-published-routine');IF result->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'published routine immutable: %',result; END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM academics.basic_exam_candidate)<>3 OR (SELECT count(*) FROM academics.basic_exam_question)<>2 OR (SELECT count(*) FROM academics.basic_exam_question WHERE finalized_by IS NOT NULL)<>1 THEN RAISE EXCEPTION 'exam history parity'; END IF;
 IF EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt WHERE command_type LIKE 'academics.exam.%' AND response_body ? 'body') OR EXISTS(SELECT 1 FROM audit.audit_event WHERE action LIKE 'academics.exam.%' AND metadata ? 'body') THEN RAISE EXCEPTION 'question in command/audit log'; END IF;
 IF has_table_privilege('app_production_runtime','academics.basic_exam_question','SELECT') OR has_table_privilege('app_runtime','academics.basic_exam_question','SELECT') THEN RAISE EXCEPTION 'direct question table access'; END IF;
END $test$;
SELECT 'Canonical examination routine, overlap rejection, candidate approval, admit snapshot, teacher-only draft, immutable final Bengali question and privacy PASS' AS result;
