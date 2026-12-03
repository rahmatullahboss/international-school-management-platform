-- BASIC-20: canonical grade change request and independent approval; preserve raw result identity and lock.
ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept','admissions.application.applicant.convert',
 'finance.bank-line.reconcile','support.break-glass.request','sis.office.student.register','sis.office.student.correct',
 'finance.cash.collect','finance.cash.open','finance.cash.close','finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle',
 'finance.fee.item','finance.fee.schedule','finance.fee.generate','finance.fee.post','finance.fee.opening',
 'attendance.daily.save','attendance.daily.submit','attendance.daily.correct.request','attendance.daily.correct.approve','sis.office.student.photo',
 'academics.exam.create','academics.exam.subject','academics.exam.publish','academics.exam.question.save','academics.exam.question.finalize',
 'school.basic.profile','school.basic.year','school.basic.term','school.basic.curriculum','school.basic.program','school.basic.course','school.basic.section','school.basic.placement','school.basic.teacher','school.basic.policy','school.basic.policy.select','school.basic.permission','school.basic.branding','school.basic.finance.bootstrap','school.basic.staff.create','school.basic.staff.link','academics.marks.prepare','academics.marks.save','academics.marks.finalize','academics.timetable.publish','school.basic.staff.update','sis.office.lifecycle.move','sis.office.lifecycle.promote','sis.office.lifecycle.withdraw','finance.expense.account','finance.expense.request','finance.expense.review','finance.expense.pay','hr.basic.attendance.save','hr.basic.attendance.correct','finance.expense.cancel','finance.expense.reverse.request','finance.expense.reverse.approve','finance.expense.reverse.settle','academics.marks.correct.request','academics.marks.correct.decide'
));
CREATE OR REPLACE FUNCTION platform.basic_exam_marks(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,academics,gradebook,records,hr,people,tenancy,audit,pg_temp AS $fn$
DECLARE ctx record; staff_value uuid; can_write boolean; can_approve boolean; today date; zone text; e academics.basic_exam%ROWTYPE; sec academics.class_section%ROWTYPE; sub academics.basic_exam_subject%ROWTYPE; assessment gradebook.assessment%ROWTYPE; exam_value uuid; subject_value uuid; period_value uuid; policy_value uuid; category_value uuid; assessment_value uuid; cmd text; digest_value text; prev platform.operator_domain_command_receipt%ROWTYPE; corr uuid:=gen_random_uuid(); result jsonb; final boolean; n integer; line jsonb; marks numeric; student_value uuid; count_value integer; latest date; earliest date; old_result gradebook.assessment_result%ROWTYPE; change_row gradebook.grade_change_request%ROWTYPE; lock_row gradebook.gradebook_lock%ROWTYPE; request_id_value uuid; request_receipt platform.operator_domain_command_receipt%ROWTYPE; reason_value text; decision_value text; audit_data jsonb:='{}';
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive');END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT time_zone INTO zone FROM tenancy.campus WHERE tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id;IF zone IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 can_approve:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.approve')->>'allowed')::boolean,false);
 can_write:=COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.write')->>'allowed')::boolean,false);
 IF can_write THEN SELECT h.staff_id INTO staff_value FROM iam.person_link l JOIN hr.staff_profile h ON h.tenant_id=l.tenant_id AND h.person_ref=l.person_id::text JOIN people.person p ON p.tenant_id=l.tenant_id AND p.person_id=l.person_id WHERE l.tenant_id=ctx.tenant_id AND l.account_id=ctx.account_id AND h.campus_id=ctx.campus_id AND h.employment_status='active' AND p.status='active';END IF;
 can_write:=can_write AND staff_value IS NOT NULL;
 IF NOT(can_write OR can_approve) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 IF p_action='list' THEN RETURN jsonb_build_object('ok',true,'canApprove',can_approve,'exams',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',x.exam_id,'title',x.title,'section',x.section_title,'prepared',x.reporting_period_id IS NOT NULL) ORDER BY x.title) FROM (SELECT ex.exam_id,ex.title,s.section_title,ex.reporting_period_id FROM academics.basic_exam ex JOIN academics.class_section s USING(tenant_id,section_id) WHERE ex.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND ex.state='published' AND (can_approve OR EXISTS(SELECT 1 FROM academics.basic_exam_subject b JOIN academics.staff_assignment a ON a.tenant_id=b.tenant_id AND a.section_id=ex.section_id AND a.staff_profile_id=b.teacher_staff_id WHERE b.tenant_id=ex.tenant_id AND b.exam_id=ex.exam_id AND b.teacher_staff_id=staff_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today))) ORDER BY ex.created_at DESC LIMIT 100) x),'[]'));END IF;
 exam_value:=(p_payload->>'examId')::uuid;
 SELECT x.* INTO e FROM academics.basic_exam x JOIN academics.class_section s USING(tenant_id,section_id) WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value AND s.campus_id=ctx.campus_id AND x.state='published' FOR UPDATE OF x;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 SELECT * INTO sec FROM academics.class_section WHERE tenant_id=ctx.tenant_id AND section_id=e.section_id;
 IF NOT(can_approve OR EXISTS(SELECT 1 FROM academics.basic_exam_subject b JOIN academics.staff_assignment a ON a.tenant_id=b.tenant_id AND a.section_id=e.section_id AND a.staff_profile_id=b.teacher_staff_id WHERE b.tenant_id=e.tenant_id AND b.exam_id=e.exam_id AND b.teacher_staff_id=staff_value AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=today AND (a.effective_to IS NULL OR a.effective_to>=today))) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 final:=EXISTS(SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=ctx.tenant_id AND l.section_id=e.section_id AND l.reporting_period_id=e.reporting_period_id AND l.lock_state='locked');
 IF p_action='detail' THEN RETURN jsonb_build_object('ok',true,'examId',exam_value,'title',e.title,'section',sec.section_title,'prepared',e.reporting_period_id IS NOT NULL,'version',e.version,'final',final,'canApprove',can_approve,
 'corrections',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',g.request_id,'subjectId',b.subject_id,'studentId',r.student_profile_id,'student',x.student_name,'subject',c.course_title,'state',g.requested_state,'score',g.requested_raw_score,'reason',g.reason,'status',g.request_status,'own',g.requested_by=ctx.account_id) ORDER BY g.requested_at DESC) FROM gradebook.grade_change_request g JOIN gradebook.assessment_result r USING(tenant_id,assessment_result_id) JOIN academics.basic_exam_subject b USING(tenant_id,assessment_id) JOIN academics.basic_exam_candidate x ON x.tenant_id=b.tenant_id AND x.exam_id=b.exam_id AND x.student_profile_id=r.student_profile_id JOIN academics.course_version c ON c.tenant_id=b.tenant_id AND c.course_version_id=b.course_version_id WHERE g.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND (can_approve OR b.teacher_staff_id=staff_value) AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=g.tenant_id AND cr.command_type='academics.marks.correct.request' AND cr.domain_evidence_id=g.request_id)),'[]'),
 'subjects',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',b.subject_id,'name',c.course_title,'maxMarks',b.max_marks,'version',COALESCE(a.version,0),'canWrite',b.teacher_staff_id=staff_value AND can_write AND b.exam_date<=today,'rows',COALESCE((SELECT jsonb_agg(jsonb_build_object('studentId',x.student_profile_id,'name',x.student_name,'roll',x.roll,'number',x.student_number,'score',r.raw_score,'state',r.result_state,'resultVersion',r.version) ORDER BY x.roll) FROM academics.basic_exam_candidate x LEFT JOIN gradebook.assessment_result r ON r.tenant_id=x.tenant_id AND r.assessment_id=b.assessment_id AND r.student_profile_id=x.student_profile_id WHERE x.tenant_id=b.tenant_id AND x.exam_id=b.exam_id),'[]')) ORDER BY b.exam_date,b.starts_at) FROM academics.basic_exam_subject b JOIN academics.course_version c USING(tenant_id,course_version_id) LEFT JOIN gradebook.assessment a ON a.tenant_id=b.tenant_id AND a.assessment_id=b.assessment_id WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND (can_approve OR b.teacher_staff_id=staff_value)),'[]'));END IF;
 cmd:=CASE p_action WHEN 'prepare' THEN 'academics.marks.prepare' WHEN 'save' THEN 'academics.marks.save' WHEN 'finalize' THEN 'academics.marks.finalize' WHEN 'correct-request' THEN 'academics.marks.correct.request' WHEN 'correct-decide' THEN 'academics.marks.correct.decide' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF (p_action IN('prepare','finalize','correct-decide') AND NOT can_approve) OR (p_action IN('save','correct-request') AND NOT can_write) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO prev FROM platform.operator_domain_command_receipt WHERE tenant_id=ctx.tenant_id AND membership_id=ctx.membership_id AND campus_id=ctx.campus_id AND command_type=cmd AND idempotency_key=p_key;
 IF FOUND THEN IF prev.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;RETURN prev.response_body||jsonb_build_object('replayed',true);END IF;
 IF p_action IN('correct-request','correct-decide') THEN
 IF NOT final THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 -- Basic raw-mark sheets have no canonical calculated snapshot/publication to supersede. Do not silently change advanced published grades.
 IF EXISTS(SELECT 1 FROM gradebook.grade_calculation_snapshot z WHERE z.tenant_id=ctx.tenant_id AND z.section_id=e.section_id AND z.reporting_period_id=e.reporting_period_id) THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review');END IF;
 IF p_action='correct-request' THEN
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>7 OR NOT(p_payload ?& ARRAY['examId','subjectId','studentId','version','state','score','reason']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 subject_value:=(p_payload->>'subjectId')::uuid;student_value:=(p_payload->>'studentId')::uuid;reason_value:=btrim(p_payload->>'reason');
 SELECT * INTO sub FROM academics.basic_exam_subject WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value AND subject_id=subject_value AND teacher_staff_id=staff_value AND exam_date<=today;
 IF NOT FOUND OR sub.assessment_id IS NULL OR NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value AND x.student_profile_id=student_value) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 SELECT * INTO old_result FROM gradebook.assessment_result WHERE tenant_id=ctx.tenant_id AND assessment_id=sub.assessment_id AND student_profile_id=student_value FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF (p_payload->>'version')::bigint IS DISTINCT FROM old_result.version THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 IF COALESCE(length(reason_value),0) NOT BETWEEN 8 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF p_payload->>'state'='absent' AND jsonb_typeof(p_payload->'score')='null' THEN marks:=NULL;
 ELSIF p_payload->>'state'='scored' AND COALESCE(p_payload->>'score','') ~ '^[0-9]{1,4}(\.[0-9]{1,2})?$' AND (p_payload->>'score')::numeric BETWEEN 0 AND sub.max_marks THEN marks:=(p_payload->>'score')::numeric;
 ELSE RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF EXISTS(SELECT 1 FROM gradebook.grade_change_request g WHERE g.tenant_id=ctx.tenant_id AND g.assessment_result_id=old_result.assessment_result_id AND g.request_status='pending') THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 INSERT INTO gradebook.grade_change_request(tenant_id,assessment_result_id,requested_raw_score,requested_state,reason,requested_by) VALUES(ctx.tenant_id,old_result.assessment_result_id,marks,CASE WHEN marks IS NULL THEN 'missing' ELSE 'scored' END,reason_value,ctx.account_id) RETURNING request_id INTO request_id_value;
 ELSE
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>4 OR NOT(p_payload ?& ARRAY['examId','requestId','decision','reason']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 request_id_value:=(p_payload->>'requestId')::uuid;decision_value:=p_payload->>'decision';reason_value:=btrim(p_payload->>'reason');
 IF COALESCE(decision_value,'') NOT IN('approved','rejected') OR COALESCE(length(reason_value),0) NOT BETWEEN 8 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 SELECT g.* INTO change_row FROM gradebook.grade_change_request g JOIN gradebook.assessment_result r USING(tenant_id,assessment_result_id) JOIN academics.basic_exam_subject b USING(tenant_id,assessment_id) WHERE g.tenant_id=ctx.tenant_id AND g.request_id=request_id_value AND b.exam_id=exam_value FOR UPDATE OF g;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 SELECT * INTO request_receipt FROM platform.operator_domain_command_receipt WHERE tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id AND command_type='academics.marks.correct.request' AND domain_evidence_id=request_id_value;
 IF NOT FOUND OR change_row.request_status<>'pending' THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 IF change_row.requested_by=ctx.account_id THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required');END IF;
 SELECT * INTO old_result FROM gradebook.assessment_result WHERE tenant_id=ctx.tenant_id AND assessment_result_id=change_row.assessment_result_id FOR UPDATE;
 IF old_result.version IS DISTINCT FROM (request_receipt.response_body->>'baseVersion')::bigint THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 SELECT * INTO sub FROM academics.basic_exam_subject WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value AND assessment_id=old_result.assessment_id;
 subject_value:=sub.subject_id;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM gradebook.outcome_result z WHERE z.tenant_id=ctx.tenant_id AND z.assessment_result_id=old_result.assessment_result_id) OR NOT ((change_row.requested_state='missing' AND change_row.requested_raw_score IS NULL) OR (change_row.requested_state='scored' AND change_row.requested_raw_score BETWEEN 0 AND sub.max_marks)) THEN RETURN jsonb_build_object('ok',false,'reason','grade-publication-review');END IF;
 IF decision_value='approved' THEN
 SELECT * INTO lock_row FROM gradebook.gradebook_lock WHERE tenant_id=ctx.tenant_id AND section_id=e.section_id AND reporting_period_id=e.reporting_period_id AND lock_state='locked' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 -- Open/relock only inside one atomic transaction; no other session observes an unlocked gradebook.
 UPDATE gradebook.gradebook_lock SET lock_state='open',locked_by=NULL,locked_at=NULL,version=version+1 WHERE tenant_id=ctx.tenant_id AND lock_id=lock_row.lock_id;
 UPDATE gradebook.assessment_result SET result_state=change_row.requested_state,raw_score=change_row.requested_raw_score,comment=CASE WHEN change_row.requested_state='missing' THEN 'Absent in examination' END,entered_by=change_row.requested_by,entered_at=clock_timestamp(),version=version+1 WHERE tenant_id=ctx.tenant_id AND assessment_result_id=old_result.assessment_result_id;
 UPDATE gradebook.gradebook_lock SET lock_state='locked',locked_by=ctx.account_id,locked_at=clock_timestamp(),version=version+1 WHERE tenant_id=ctx.tenant_id AND lock_id=lock_row.lock_id;
 UPDATE gradebook.assessment SET version=version+1 WHERE tenant_id=ctx.tenant_id AND assessment_id=old_result.assessment_id;
 END IF;
 UPDATE gradebook.grade_change_request SET request_status=decision_value WHERE tenant_id=ctx.tenant_id AND request_id=request_id_value;
 INSERT INTO gradebook.grade_change_decision(tenant_id,request_id,decision,decision_note,decided_by) VALUES(ctx.tenant_id,request_id_value,decision_value,reason_value,ctx.account_id);
 END IF;
 audit_data:=jsonb_build_object('requestId',request_id_value,'resultId',old_result.assessment_result_id,'previousScore',old_result.raw_score,'previousState',old_result.result_state,'previousVersion',old_result.version,'reason',reason_value,'decision',decision_value,'requestedScore',COALESCE(change_row.requested_raw_score,marks),'requestedState',COALESCE(change_row.requested_state,p_payload->>'state'));
 ELSE
 IF final THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 IF p_action='prepare' THEN
 IF e.reporting_period_id IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 SELECT min(exam_date),max(exam_date) INTO earliest,latest FROM academics.basic_exam_subject WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value;
 IF earliest IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','incomplete');END IF;
 INSERT INTO records.reporting_period(tenant_id,academic_year_id,term_id,period_code,period_name,starts_on,ends_on) VALUES(ctx.tenant_id,sec.academic_year_id,sec.term_id,'BASIC-EXAM-'||exam_value::text,e.title,earliest,latest) RETURNING reporting_period_id INTO period_value;
 INSERT INTO gradebook.grading_policy_version(tenant_id,policy_key,version_label,calculation_mode,missing_score_treatment,rounding_decimals,publication_state) VALUES(ctx.tenant_id,'basic-raw-'||exam_value::text,'1','traditional','exclude',2,'draft') RETURNING policy_version_id INTO policy_value;
 INSERT INTO gradebook.assessment_category(tenant_id,policy_version_id,category_code,category_label,weight_percent) VALUES(ctx.tenant_id,policy_value,'EXAM','Exam raw marks',100) RETURNING category_id INTO category_value;
 UPDATE gradebook.grading_policy_version SET publication_state='published' WHERE tenant_id=ctx.tenant_id AND policy_version_id=policy_value;
 FOR sub IN SELECT * FROM academics.basic_exam_subject WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value LOOP
 INSERT INTO gradebook.assessment(tenant_id,section_id,reporting_period_id,policy_version_id,category_id,assessment_title,maximum_points,due_at,assessment_state) VALUES(ctx.tenant_id,e.section_id,period_value,policy_value,category_value,e.title||' · '||(SELECT course_title FROM academics.course_version WHERE tenant_id=ctx.tenant_id AND course_version_id=sub.course_version_id),sub.max_marks,(sub.exam_date+sub.ends_at) AT TIME ZONE zone,'published') RETURNING assessment_id INTO assessment_value;
 UPDATE academics.basic_exam_subject SET assessment_id=assessment_value WHERE tenant_id=ctx.tenant_id AND subject_id=sub.subject_id;
 END LOOP;
 UPDATE academics.basic_exam SET reporting_period_id=period_value WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value;
 ELSIF p_action='save' THEN
 subject_value:=(p_payload->>'subjectId')::uuid;
 SELECT * INTO sub FROM academics.basic_exam_subject WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value AND subject_id=subject_value AND teacher_staff_id=staff_value AND exam_date<=today;
 IF NOT FOUND OR sub.assessment_id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 SELECT * INTO assessment FROM gradebook.assessment WHERE tenant_id=ctx.tenant_id AND assessment_id=sub.assessment_id FOR UPDATE;
 IF assessment.assessment_state<>'published' OR (p_payload->>'version')::bigint IS DISTINCT FROM assessment.version THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 IF jsonb_typeof(p_payload->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'lines') NOT BETWEEN 1 AND 500 OR (SELECT count(DISTINCT v->>'studentId') FROM jsonb_array_elements(p_payload->'lines') v)<>jsonb_array_length(p_payload->'lines') THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(p_payload->'lines') LOOP
 student_value:=(line->>'studentId')::uuid;
 IF NOT EXISTS(SELECT 1 FROM academics.basic_exam_candidate x WHERE x.tenant_id=ctx.tenant_id AND x.exam_id=exam_value AND x.student_profile_id=student_value) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF line->>'state'='absent' AND jsonb_typeof(line->'score')='null' THEN NULL;
 ELSIF line->>'state'='scored' AND COALESCE(line->>'score','') ~ '^[0-9]{1,4}(\.[0-9]{1,2})?$' AND (line->>'score')::numeric BETWEEN 0 AND sub.max_marks THEN NULL;
 ELSE RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 END LOOP;
 FOR line IN SELECT value FROM jsonb_array_elements(p_payload->'lines') LOOP
 INSERT INTO gradebook.assessment_result(tenant_id,assessment_id,student_profile_id,result_state,raw_score,comment,entered_by) VALUES(ctx.tenant_id,sub.assessment_id,(line->>'studentId')::uuid,CASE WHEN line->>'state'='absent' THEN 'missing' ELSE 'scored' END,(line->>'score')::numeric,CASE WHEN line->>'state'='absent' THEN 'Absent in examination' END,ctx.account_id)
 ON CONFLICT(tenant_id,assessment_id,student_profile_id) DO UPDATE SET result_state=EXCLUDED.result_state,raw_score=EXCLUDED.raw_score,comment=EXCLUDED.comment,entered_by=EXCLUDED.entered_by,entered_at=clock_timestamp(),version=gradebook.assessment_result.version+1;
 END LOOP;
 UPDATE gradebook.assessment SET version=version+1 WHERE tenant_id=ctx.tenant_id AND assessment_id=sub.assessment_id;
 ELSE
 IF (p_payload->>'version')::bigint IS DISTINCT FROM e.version THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 IF e.reporting_period_id IS NULL OR EXISTS(SELECT 1 FROM academics.basic_exam_subject b CROSS JOIN academics.basic_exam_candidate x LEFT JOIN gradebook.assessment_result r ON r.tenant_id=b.tenant_id AND r.assessment_id=b.assessment_id AND r.student_profile_id=x.student_profile_id WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND x.tenant_id=b.tenant_id AND x.exam_id=b.exam_id AND (r.assessment_result_id IS NULL OR b.exam_date>today)) THEN RETURN jsonb_build_object('ok',false,'reason','incomplete');END IF;
 IF EXISTS(SELECT 1 FROM gradebook.assessment_result r JOIN academics.basic_exam_subject b ON b.tenant_id=r.tenant_id AND b.assessment_id=r.assessment_id WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value AND r.entered_by=ctx.account_id) THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required');END IF;
 INSERT INTO gradebook.gradebook_lock(tenant_id,section_id,reporting_period_id,lock_state,locked_by,locked_at) VALUES(ctx.tenant_id,e.section_id,e.reporting_period_id,'locked',ctx.account_id,clock_timestamp());
 UPDATE gradebook.assessment SET assessment_state='closed',moderated_by=ctx.account_id,moderated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND reporting_period_id=e.reporting_period_id AND section_id=e.section_id;
 UPDATE records.reporting_period SET period_state='closed',version=version+1 WHERE tenant_id=ctx.tenant_id AND reporting_period_id=e.reporting_period_id;
 END IF;
 END IF;
 UPDATE academics.basic_exam SET version=version+1 WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value;
 result:=jsonb_build_object('ok',true,'examId',exam_value,'replayed',false,'requestId',request_id_value,'baseVersion',old_result.version);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,cmd,p_key,digest_value,COALESCE(request_id_value,exam_value),result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,cmd,'exam',exam_value::text,corr::text,jsonb_build_object('subjectId',subject_value)||audit_data);
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_exam_marks(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_exam_marks(uuid,text,jsonb,text) TO app_production_runtime;
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020020_BASIC-20_marks_correction','BASIC-20','Approved correction of finalized basic marks') ON CONFLICT(migration_id) DO NOTHING;
