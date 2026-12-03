\set ON_ERROR_STOP on
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE teacher uuid:='99000000-0000-4000-8000-000000000008'; approver uuid:='97000000-0000-4000-8000-000000000099'; denied uuid:='96000000-0000-4000-8000-000000000001'; r jsonb; exam_id text; sub jsonb; pupil jsonb; req jsonb; rid text; decision jsonb; previous_score numeric;
BEGIN
 r:=platform.basic_exam_marks(teacher,'list','{}','');exam_id:=r->'exams'->0->>'id';
 r:=platform.basic_exam_marks(teacher,'detail',jsonb_build_object('examId',exam_id),'');IF r->>'final' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'not final %',r;END IF;
 sub:=r->'subjects'->0;pupil:=sub->'rows'->1;previous_score:=(pupil->>'score')::numeric;
 req:=jsonb_build_object('examId',exam_id,'subjectId',sub->>'id','studentId',pupil->>'studentId','version',(pupil->>'resultVersion')::bigint,'state','scored','score','80.25','reason','Verified corrected mark');
 r:=platform.basic_exam_marks(denied,'correct-request',req,'marks-correct-denied');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'denial %',r;END IF;
 r:=platform.basic_exam_marks(teacher,'correct-request',req||'{"score":"101"}','marks-correct-bounds');IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'bounds %',r;END IF;
 r:=platform.basic_exam_marks(teacher,'correct-request',req||'{"version":999}','marks-correct-stale');IF r->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale %',r;END IF;
 r:=platform.basic_exam_marks(teacher,'correct-request',req,'marks-correct-request');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'request %',r;END IF;rid:=r->>'requestId';
 r:=platform.basic_exam_marks(teacher,'correct-request',req,'marks-correct-request');IF r->>'replayed' IS DISTINCT FROM 'true' OR r->>'requestId'<>rid THEN RAISE EXCEPTION 'request replay %',r;END IF;
 r:=platform.basic_exam_marks(teacher,'correct-request',req,'marks-correct-duplicate');IF r->>'reason' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'duplicate %',r;END IF;
 r:=platform.basic_exam_marks(approver,'detail',jsonb_build_object('examId',exam_id),'');IF (r->'subjects'->0->'rows'->1->>'score')::numeric IS DISTINCT FROM previous_score OR r->'corrections'->0->>'status'<>'pending' THEN RAISE EXCEPTION 'pending changed result %',r;END IF;
 decision:=jsonb_build_object('examId',exam_id,'requestId',rid,'decision','approved','reason','Checked original answer sheet');
 r:=platform.basic_exam_marks(teacher,'correct-decide',decision,'marks-correct-no-approve');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'teacher approval %',r;END IF;
 r:=platform.basic_exam_marks(approver,'correct-decide',decision,'marks-correct-approve');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'approval %',r;END IF;
 r:=platform.basic_exam_marks(approver,'correct-decide',decision,'marks-correct-approve');IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'approval replay %',r;END IF;
 r:=platform.basic_exam_marks(approver,'detail',jsonb_build_object('examId',exam_id),'');IF r->>'final'<>'true' OR (r->'subjects'->0->'rows'->1->>'score')::numeric<>80.25 OR r->'corrections'->0->>'status'<>'approved' THEN RAISE EXCEPTION 'corrected readback %',r;END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM gradebook.grade_change_decision WHERE decision='approved')<>1 OR NOT EXISTS(SELECT 1 FROM audit.audit_event WHERE action='academics.marks.correct.decide' AND metadata->>'previousScore' IS NOT NULL) THEN RAISE EXCEPTION 'decision history';END IF;
 IF NOT EXISTS(SELECT 1 FROM gradebook.gradebook_lock WHERE lock_state='locked') THEN RAISE EXCEPTION 'lock state';END IF;
END $test$;
ROLLBACK;
SELECT 'Final marks correction, independent approval, score bounds, prior version, replay, relock and audit PASS' AS result;
