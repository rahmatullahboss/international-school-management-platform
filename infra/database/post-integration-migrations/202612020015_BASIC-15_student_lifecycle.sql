-- BASIC-15 student lifecycle. Single-campus scope; preserve canonical identity and financial history.
ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept','admissions.application.applicant.convert',
 'finance.bank-line.reconcile','support.break-glass.request','sis.office.student.register','sis.office.student.correct',
 'finance.cash.collect','finance.cash.open','finance.cash.close','finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle',
 'finance.fee.item','finance.fee.schedule','finance.fee.generate','finance.fee.post','finance.fee.opening',
 'attendance.daily.save','attendance.daily.submit','attendance.daily.correct.request','attendance.daily.correct.approve','sis.office.student.photo',
 'academics.exam.create','academics.exam.subject','academics.exam.publish','academics.exam.question.save','academics.exam.question.finalize',
 'school.basic.profile','school.basic.year','school.basic.term','school.basic.curriculum','school.basic.program','school.basic.course','school.basic.section','school.basic.placement','school.basic.teacher','school.basic.policy','school.basic.policy.select','school.basic.permission','school.basic.branding','school.basic.finance.bootstrap','school.basic.staff.create','school.basic.staff.link','academics.marks.prepare','academics.marks.save','academics.marks.finalize','academics.timetable.publish','school.basic.staff.update','sis.office.lifecycle.move','sis.office.lifecycle.promote','sis.office.lifecycle.withdraw'
));
CREATE FUNCTION platform.basic_student_lifecycle(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,academics,student_lifecycle,people,billing,attendance,audit,pg_temp AS $fn$
DECLARE ctx record; entity uuid; today date; profile student_lifecycle.student_profile%ROWTYPE; old_enrollment student_lifecycle.enrollment%ROWTYPE; roster academics.section_roster%ROWTYPE; target record; sid uuid; rid uuid; target_id uuid; new_enrollment uuid; new_roster uuid; lock_section uuid; roll_value integer; reason_value text; cmd text; digest_value text; prior platform.operator_domain_command_receipt%ROWTYPE; corr uuid:=gen_random_uuid(); result jsonb; due bigint; search_value text;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive');END IF;
 IF ctx.assurance_level<>'aal2' OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT c.legal_entity_id,(clock_timestamp() AT TIME ZONE c.time_zone)::date INTO entity,today FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF (SELECT count(*) FROM tenancy.campus WHERE tenant_id=ctx.tenant_id)<>1 THEN RETURN jsonb_build_object('ok',false,'reason','tenant-admin-required');END IF;
 IF p_action='list' THEN
 search_value:=COALESCE(p_payload->>'search','');
 IF length(search_value)>120 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 RETURN jsonb_build_object('ok',true,'date',today,'sections',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.section_id,'name',s.section_title,'year',y.year_name,'yearId',s.academic_year_id,'programId',m.program_version_id,'gradeId',m.grade_level_id) ORDER BY y.starts_on,s.section_title) FROM academics.class_section s JOIN student_lifecycle.basic_section_placement m USING(tenant_id,section_id) JOIN academics.academic_year y USING(tenant_id,academic_year_id) JOIN academics.academic_term t USING(tenant_id,term_id) WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published' AND y.publication_state='published' AND today BETWEEN y.starts_on AND y.ends_on AND today BETWEEN t.starts_on AND t.ends_on),'[]'),
 'students',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT p.student_profile_id AS id,r.roster_entry_id AS "rosterId",p.version::text AS version,concat_ws(' ',n.given_name,n.family_name) AS name,i.identifier_value::text AS number,s.section_title AS section,s.section_id AS "sectionId",e.academic_year_id AS "yearId",e.program_id AS "programId",e.grade_level_id AS "gradeId",r.roll_number AS roll,p.status,e.status AS "enrollmentStatus",r.joined_on AS "joinedOn",r.left_on AS "leftOn",(COALESCE((SELECT sum(inv.balance_minor) FROM billing.invoice inv JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id) WHERE b.tenant_id=p.tenant_id AND b.legal_entity_id=entity AND b.account_holder_ref=p.person_id::text AND inv.status IN('posted','partially-paid')),0))::text AS "dueMinor"
 FROM student_lifecycle.student_profile p JOIN LATERAL(SELECT rr.* FROM academics.section_roster rr JOIN academics.class_section ss USING(tenant_id,section_id) WHERE rr.tenant_id=p.tenant_id AND rr.student_profile_id=p.student_profile_id AND ss.campus_id=ctx.campus_id ORDER BY (rr.left_on IS NULL) DESC,rr.joined_on DESC,rr.created_at DESC LIMIT 1) r ON true JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.campus_id=ctx.campus_id JOIN academics.class_section s ON s.tenant_id=r.tenant_id AND s.section_id=r.section_id LEFT JOIN people.person_name n ON n.tenant_id=p.tenant_id AND n.person_id=p.person_id AND n.usage='legal' AND n.effective_to IS NULL LEFT JOIN LATERAL(SELECT identifier_value FROM student_lifecycle.profile_identifier ii WHERE ii.tenant_id=p.tenant_id AND ii.profile_kind='student' AND ii.profile_id=p.student_profile_id AND ii.effective_to IS NULL ORDER BY (ii.identifier_type='school-student-number') DESC,ii.effective_from DESC LIMIT 1) i ON true WHERE p.tenant_id=ctx.tenant_id AND (search_value='' OR strpos(lower(concat_ws(' ',n.given_name,n.family_name)),lower(search_value))>0 OR strpos(lower(i.identifier_value::text),lower(search_value))>0) ORDER BY i.identifier_value,p.student_profile_id LIMIT 100) q),'[]'));
 END IF;
 cmd:=CASE p_action WHEN 'move' THEN 'sis.office.lifecycle.move' WHEN 'promote' THEN 'sis.office.lifecycle.promote' WHEN 'withdraw' THEN 'sis.office.lifecycle.withdraw' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF NOT(p_payload ?& ARRAY['studentId','rosterId','version','reason']) OR (p_action='withdraw' AND (SELECT count(*) FROM jsonb_object_keys(p_payload))<>4) OR (p_action<>'withdraw' AND ((SELECT count(*) FROM jsonb_object_keys(p_payload))<>6 OR NOT(p_payload ?& ARRAY['targetSectionId','roll']))) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 sid:=(p_payload->>'studentId')::uuid;rid:=(p_payload->>'rosterId')::uuid;reason_value:=btrim(p_payload->>'reason');
 IF sid IS NULL OR rid IS NULL OR COALESCE(length(reason_value),0) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|basic-lifecycle',0));
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO prior FROM platform.operator_domain_command_receipt WHERE tenant_id=ctx.tenant_id AND membership_id=ctx.membership_id AND campus_id=ctx.campus_id AND command_type=cmd AND idempotency_key=p_key;
 IF FOUND THEN IF prior.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;RETURN prior.response_body||jsonb_build_object('replayed',true);END IF;
 SELECT * INTO profile FROM student_lifecycle.student_profile p WHERE p.tenant_id=ctx.tenant_id AND p.student_profile_id=sid AND p.status='active' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF (p_payload->>'version')::bigint IS DISTINCT FROM profile.version THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict');END IF;
 SELECT r.* INTO roster FROM academics.section_roster r JOIN academics.class_section s USING(tenant_id,section_id) WHERE r.tenant_id=ctx.tenant_id AND r.student_profile_id=sid AND r.roster_entry_id=rid AND s.campus_id=ctx.campus_id AND r.left_on IS NULL FOR UPDATE OF r;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 SELECT * INTO old_enrollment FROM student_lifecycle.enrollment e WHERE e.tenant_id=ctx.tenant_id AND e.enrollment_id=roster.enrollment_id AND e.student_profile_id=sid AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL FOR UPDATE;
 IF NOT FOUND OR roster.joined_on>=today OR old_enrollment.effective_from>=today OR (SELECT count(*) FROM academics.section_roster WHERE tenant_id=ctx.tenant_id AND student_profile_id=sid AND left_on IS NULL)<>1 OR (SELECT count(*) FROM student_lifecycle.enrollment WHERE tenant_id=ctx.tenant_id AND student_profile_id=sid AND effective_to IS NULL AND status IN('active','pending'))<>1 THEN RETURN jsonb_build_object('ok',false,'reason','lifecycle-review-required');END IF;
 -- No change to a day already snapshotted by attendance. Changes effective today only.
 IF p_action<>'withdraw' THEN
 target_id:=(p_payload->>'targetSectionId')::uuid;roll_value:=(p_payload->>'roll')::integer;
 IF target_id IS NULL OR target_id=roster.section_id OR roll_value IS NULL OR roll_value<1 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 SELECT s.section_id,s.academic_year_id,s.capacity,m.program_version_id,m.grade_level_id INTO target FROM academics.class_section s JOIN student_lifecycle.basic_section_placement m USING(tenant_id,section_id) JOIN academics.academic_year y USING(tenant_id,academic_year_id) JOIN academics.academic_term t USING(tenant_id,term_id) JOIN academics.program_version pr ON pr.tenant_id=m.tenant_id AND pr.program_version_id=m.program_version_id JOIN academics.program_grade_level_identity g ON g.tenant_id=m.tenant_id AND g.grade_level_id=m.grade_level_id AND g.program_version_id=m.program_version_id JOIN academics.course_version c ON c.tenant_id=s.tenant_id AND c.course_version_id=s.course_version_id AND c.curriculum_version_id=pr.curriculum_version_id WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=target_id AND s.publication_state='published' AND y.publication_state='published' AND pr.publication_state='published' AND today BETWEEN y.starts_on AND y.ends_on AND today BETWEEN t.starts_on AND t.ends_on FOR UPDATE OF s;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF (SELECT count(*) FROM academics.section_roster WHERE tenant_id=ctx.tenant_id AND section_id=target_id AND left_on IS NULL)>=target.capacity OR EXISTS(SELECT 1 FROM academics.section_roster WHERE tenant_id=ctx.tenant_id AND section_id=target_id AND roll_number=roll_value AND left_on IS NULL) THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 IF p_action='move' AND (target.academic_year_id<>old_enrollment.academic_year_id OR target.program_version_id<>old_enrollment.program_id OR target.grade_level_id IS DISTINCT FROM old_enrollment.grade_level_id) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF p_action='promote' AND (target.program_version_id<>old_enrollment.program_id OR target.grade_level_id IS NOT DISTINCT FROM old_enrollment.grade_level_id) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 END IF;
 FOR lock_section IN SELECT DISTINCT x FROM unnest(ARRAY[roster.section_id,target_id]) x WHERE x IS NOT NULL ORDER BY x LOOP
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|daily-attendance|'||lock_section::text||'|'||today::text,0));
 END LOOP;
 IF EXISTS(SELECT 1 FROM attendance.attendance_session a WHERE a.tenant_id=ctx.tenant_id AND a.section_id IN(roster.section_id,target_id) AND a.local_date>=today) THEN RETURN jsonb_build_object('ok',false,'reason','attendance-exists');END IF;
 -- Existing draft fee demand must be resolved before exit/move, not silently voided or stranded.
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|billing-student|'||entity::text||'|'||profile.person_id::text,0));
 IF EXISTS(SELECT 1 FROM billing.invoice i JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id) WHERE b.tenant_id=ctx.tenant_id AND b.legal_entity_id=entity AND b.account_holder_ref=profile.person_id::text AND i.status='draft') THEN RETURN jsonb_build_object('ok',false,'reason','draft-fees-review');END IF;
 SELECT COALESCE(sum(i.balance_minor),0) INTO due FROM billing.invoice i JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id) WHERE b.tenant_id=ctx.tenant_id AND b.legal_entity_id=entity AND b.account_holder_ref=profile.person_id::text AND i.status IN('posted','partially-paid');
 UPDATE academics.section_roster SET left_on=today-1 WHERE tenant_id=ctx.tenant_id AND roster_entry_id=rid;
 IF p_action='move' THEN
 new_enrollment:=old_enrollment.enrollment_id;
 ELSE
 UPDATE student_lifecycle.enrollment_status_history SET effective_to=today-1 WHERE tenant_id=ctx.tenant_id AND enrollment_id=old_enrollment.enrollment_id AND effective_to IS NULL AND effective_from<today;
 UPDATE student_lifecycle.placement_history SET effective_to=today-1 WHERE tenant_id=ctx.tenant_id AND enrollment_id=old_enrollment.enrollment_id AND effective_to IS NULL AND effective_from<today;
 UPDATE student_lifecycle.enrollment SET status=CASE WHEN p_action='withdraw' THEN 'withdrawn' ELSE 'completed' END,effective_to=today-1,version=version+1,updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND enrollment_id=old_enrollment.enrollment_id;
 INSERT INTO student_lifecycle.enrollment_status_history(tenant_id,enrollment_id,status,effective_from,reason_code) VALUES(ctx.tenant_id,old_enrollment.enrollment_id,CASE WHEN p_action='withdraw' THEN 'withdrawn' ELSE 'completed' END,today,'basic-'||p_action);
 IF p_action='withdraw' THEN
 UPDATE student_lifecycle.student_status_history SET effective_to=today-1 WHERE tenant_id=ctx.tenant_id AND student_profile_id=sid AND effective_to IS NULL AND effective_from<today;
 INSERT INTO student_lifecycle.student_status_history(tenant_id,student_profile_id,status,reason_code,effective_from) VALUES(ctx.tenant_id,sid,'withdrawn','basic-withdraw',today);
 INSERT INTO student_lifecycle.withdrawal_record(tenant_id,enrollment_id,withdrawal_date,reason_code,notes) VALUES(ctx.tenant_id,old_enrollment.enrollment_id,today,'basic-withdraw',reason_value);
 ELSE
 INSERT INTO student_lifecycle.enrollment(tenant_id,student_profile_id,campus_id,program_id,academic_year_id,grade_level_id,status,effective_from,idempotency_key) VALUES(ctx.tenant_id,sid,ctx.campus_id,target.program_version_id,target.academic_year_id,target.grade_level_id,'active',today,'basic-promotion:'||corr::text) RETURNING enrollment_id INTO new_enrollment;
 INSERT INTO student_lifecycle.enrollment_status_history(tenant_id,enrollment_id,status,effective_from,reason_code) VALUES(ctx.tenant_id,new_enrollment,'active',today,'basic-promotion');
 INSERT INTO student_lifecycle.placement_history(tenant_id,enrollment_id,campus_id,program_id,academic_year_id,grade_level_id,effective_from,reason_code) VALUES(ctx.tenant_id,new_enrollment,ctx.campus_id,target.program_version_id,target.academic_year_id,target.grade_level_id,today,'basic-promotion');
 INSERT INTO student_lifecycle.promotion_record(tenant_id,source_enrollment_id,destination_enrollment_id,promoted_at,outcome) VALUES(ctx.tenant_id,old_enrollment.enrollment_id,new_enrollment,today,'promoted');
 END IF;
 END IF;
 IF p_action<>'withdraw' THEN INSERT INTO academics.section_roster(tenant_id,section_id,student_profile_id,enrollment_id,joined_on,roll_number) VALUES(ctx.tenant_id,target_id,sid,new_enrollment,today,roll_value) RETURNING roster_entry_id INTO new_roster;END IF;
 UPDATE student_lifecycle.student_profile SET status=CASE WHEN p_action='withdraw' THEN 'withdrawn' ELSE status END,version=version+1,updated_at=clock_timestamp() WHERE tenant_id=ctx.tenant_id AND student_profile_id=sid;
 result:=jsonb_build_object('ok',true,'id',sid,'rosterId',new_roster,'dueMinor',due::text,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,cmd,p_key,digest_value,sid,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,cmd,'student_profile',sid::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'sourceRoster',rid,'targetRoster',new_roster,'sourceEnrollment',old_enrollment.enrollment_id,'targetEnrollment',new_enrollment,'reason',reason_value,'dueMinor',due::text));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_student_lifecycle(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_student_lifecycle(uuid,text,jsonb,text) TO app_production_runtime;
CREATE OR REPLACE FUNCTION platform.basic_cash_counter(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,billing,ledger,student_lifecycle,people,audit,pg_temp AS $fn$
DECLARE
 ctx record; entity uuid; local_day date; currency_code text; tz text;
 actor text; permission_key text; command_name text; payload_hash text;
 previous platform.operator_domain_command_receipt%ROWTYPE;
 cash_session billing.cashier_session%ROWTYPE; invoice_row billing.invoice%ROWTYPE;
 payment_row billing.payment_record%ROWTYPE;
 invoice_id_value uuid; session_id_value uuid; amount_value bigint;
 payment_id_value uuid:=gen_random_uuid(); intent_id_value uuid:=gen_random_uuid();
 allocation_id_value uuid:=gen_random_uuid(); corr uuid:=gen_random_uuid();
 book_id_value uuid; period_id_value uuid; cash_account uuid; unapplied_account uuid; receivable_account uuid;
 receipt_journal uuid; allocation_journal uuid; receipt_no text; result jsonb;
 can_cash boolean; can_review boolean;
 config jsonb; rule_count integer; valid_account_count integer; period_count integer;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 SELECT c.legal_entity_id,c.time_zone,l.default_currency INTO entity,tz,currency_code
 FROM tenancy.campus c JOIN tenancy.legal_entity l USING(tenant_id,legal_entity_id)
 WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL OR currency_code<>'BDT' THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 actor:=ctx.account_id::text; local_day:=(clock_timestamp() AT TIME ZONE tz)::date;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 IF p_action='list' OR p_action='receipt' THEN
   can_cash:=COALESCE((iam.evaluate_browser_permission(p_session,'billing.payment.verify')->>'allowed')::boolean,false);
   can_review:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'billing.refund.approve')->>'allowed')::boolean,false);
   IF NOT can_cash AND (p_action='receipt' OR NOT can_review) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
   IF p_action='receipt' THEN
     BEGIN payment_id_value:=(p_payload->>'paymentId')::uuid;
     EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END;
     SELECT jsonb_build_object('ok',true,'paymentId',p.payment_id,'receiptNumber',p.receipt_number,'amountMinor',p.amount_minor::text,'currency',p.currency,'receivedAt',p.received_at,'status',p.status,
       'invoiceNumber',i.invoice_number,'studentName',concat_ws(' ',n.given_name,n.family_name),'schoolName',l.legal_name)
     INTO result FROM billing.payment_record p
     JOIN billing.payment_allocation a USING(tenant_id,legal_entity_id,payment_id)
     JOIN billing.invoice i USING(tenant_id,legal_entity_id,invoice_id)
     JOIN billing.billing_account b ON b.tenant_id=p.tenant_id AND b.legal_entity_id=p.legal_entity_id AND b.billing_account_id=p.billing_account_id
     JOIN student_lifecycle.student_profile sp ON sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref
     JOIN tenancy.legal_entity l ON l.tenant_id=p.tenant_id AND l.legal_entity_id=p.legal_entity_id
     LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
     WHERE p.tenant_id=ctx.tenant_id AND p.legal_entity_id=entity AND p.payment_id=payment_id_value AND p.provider='cash-counter'
       AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='finance.cash.collect' AND cr.domain_evidence_id=p.payment_id)
       AND EXISTS(SELECT 1 FROM student_lifecycle.enrollment e WHERE e.tenant_id=sp.tenant_id AND e.student_profile_id=sp.student_profile_id AND e.campus_id=ctx.campus_id);
     RETURN COALESCE(result,jsonb_build_object('ok',false,'reason','scope-not-found'));
   END IF;
   SELECT jsonb_build_object('ok',true,'date',local_day,'cashierSession',(
      SELECT jsonb_build_object('id',c.cashier_session_id,'expectedMinor',c.expected_cash_minor::text,'openingMinor',c.opening_float_minor::text)
      FROM billing.cashier_session c WHERE can_cash AND c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_id=actor AND c.status='open'
      AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='finance.cash.open' AND cr.domain_evidence_id=c.cashier_session_id)
    ),'invoices',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (
      SELECT i.invoice_id AS "invoiceId", i.invoice_number AS "invoiceNumber", i.balance_minor::text AS "balanceMinor",
       i.total_minor::text AS "totalMinor", i.due_date AS "dueDate", concat_ws(' ',n.given_name,n.family_name) AS "studentName"
      FROM billing.invoice i JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
      JOIN student_lifecycle.student_profile sp ON sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref
      LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
      WHERE can_cash AND i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.currency='BDT' AND i.balance_minor>0 AND i.status IN('posted','partially-paid') AND b.status='active'
      AND EXISTS(SELECT 1 FROM student_lifecycle.enrollment e WHERE e.tenant_id=sp.tenant_id AND e.student_profile_id=sp.student_profile_id AND e.campus_id=ctx.campus_id AND ((e.status='active' AND e.effective_to IS NULL) OR (e.status IN('withdrawn','completed','transferred') AND e.effective_to IS NOT NULL AND NOT EXISTS(SELECT 1 FROM tenancy.campus oc WHERE oc.tenant_id=ctx.tenant_id AND oc.legal_entity_id=entity AND oc.campus_id<>ctx.campus_id))))
      AND (COALESCE(p_payload->>'search','')='' OR strpos(lower(i.invoice_number),lower(p_payload->>'search'))>0 OR strpos(lower(concat_ws(' ',n.given_name,n.family_name)),lower(p_payload->>'search'))>0 OR EXISTS(SELECT 1 FROM student_lifecycle.profile_identifier pi WHERE pi.tenant_id=sp.tenant_id AND pi.profile_id=sp.student_profile_id AND pi.profile_kind='student' AND pi.effective_to IS NULL AND (pi.campus_id IS NULL OR pi.campus_id=ctx.campus_id) AND strpos(lower(pi.identifier_value::text),lower(p_payload->>'search'))>0))
      ORDER BY i.due_date,i.invoice_id LIMIT 100
    ) q),'[]'::jsonb),'receipts',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (
      SELECT p.payment_id AS "paymentId",p.receipt_number AS "receiptNumber",p.amount_minor::text AS "amountMinor",p.status
      FROM billing.payment_record p JOIN billing.cashier_session c USING(tenant_id,legal_entity_id,cashier_session_id)
      JOIN billing.billing_account b ON b.tenant_id=p.tenant_id AND b.legal_entity_id=p.legal_entity_id AND b.billing_account_id=p.billing_account_id
      JOIN student_lifecycle.student_profile sp ON sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref
      WHERE can_cash AND p.tenant_id=ctx.tenant_id AND p.legal_entity_id=entity AND p.provider='cash-counter' AND c.cashier_id=actor
      AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='finance.cash.collect' AND cr.domain_evidence_id=p.payment_id)
      AND EXISTS(SELECT 1 FROM student_lifecycle.enrollment e WHERE e.tenant_id=sp.tenant_id AND e.student_profile_id=sp.student_profile_id AND e.campus_id=ctx.campus_id)
      ORDER BY p.received_at DESC LIMIT 100
    ) q),'[]'::jsonb),'refunds',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (
      SELECT f.refund_id AS "refundId",f.refund_number AS "refundNumber",p.receipt_number AS "receiptNumber",f.payment_id AS "paymentId",f.amount_minor::text AS "amountMinor",f.reason,f.status,(f.requested_by=actor) AS own
      FROM billing.refund f JOIN billing.payment_record p USING(tenant_id,legal_entity_id,payment_id)
      JOIN billing.billing_account b ON b.tenant_id=p.tenant_id AND b.legal_entity_id=p.legal_entity_id AND b.billing_account_id=p.billing_account_id
      JOIN student_lifecycle.student_profile sp ON sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref
      WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND p.provider='cash-counter'
      AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='finance.cash.collect' AND cr.domain_evidence_id=p.payment_id)
      AND (f.requested_by=actor OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.refund.approve')->>'allowed')::boolean,false))
      AND EXISTS(SELECT 1 FROM student_lifecycle.enrollment e WHERE e.tenant_id=sp.tenant_id AND e.student_profile_id=sp.student_profile_id AND e.campus_id=ctx.campus_id AND ((e.status='active' AND e.effective_to IS NULL) OR (e.status IN('withdrawn','completed','transferred') AND e.effective_to IS NOT NULL AND NOT EXISTS(SELECT 1 FROM tenancy.campus oc WHERE oc.tenant_id=ctx.tenant_id AND oc.legal_entity_id=entity AND oc.campus_id<>ctx.campus_id))))
      ORDER BY f.requested_at DESC LIMIT 100
    ) q),'[]'::jsonb)) INTO result;
   RETURN result;
 END IF;
 permission_key:=CASE p_action WHEN 'collect' THEN 'billing.payment.verify' WHEN 'open' THEN 'cashier.session.open' WHEN 'close' THEN 'cashier.session.close' WHEN 'reverse-request' THEN 'billing.refund.request' WHEN 'reverse-approve' THEN 'billing.refund.approve' WHEN 'reverse-settle' THEN 'billing.refund.settle' END;
 command_name:=CASE p_action WHEN 'collect' THEN 'finance.cash.collect' WHEN 'open' THEN 'finance.cash.open' WHEN 'close' THEN 'finance.cash.close' WHEN 'reverse-request' THEN 'finance.cash.reverse.request' WHEN 'reverse-approve' THEN 'finance.cash.reverse.approve' WHEN 'reverse-settle' THEN 'finance.cash.reverse.settle' END;
 IF permission_key IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF NOT COALESCE((iam.evaluate_browser_permission(p_session,permission_key)->>'allowed')::boolean,false)
 OR (p_action='collect' AND NOT COALESCE((iam.evaluate_browser_permission(p_session,'billing.allocation.write')->>'allowed')::boolean,false))
 OR (p_action='reverse-approve' AND ctx.assurance_level<>'aal2') THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action NOT IN('reverse-request','reverse-approve','reverse-settle') THEN
 BEGIN
   IF p_action<>'open' THEN session_id_value:=(p_payload->>'cashierSessionId')::uuid; END IF;
   IF p_action='collect' THEN invoice_id_value:=(p_payload->>'invoiceId')::uuid; END IF;
   IF COALESCE(p_payload->>'amountMinor','') !~ '^[0-9]{1,12}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   amount_value:=(p_payload->>'amountMinor')::bigint;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END;
 IF amount_value<0 OR (p_action='collect' AND (amount_value=0 OR invoice_id_value IS NULL)) OR (p_action<>'open' AND session_id_value IS NULL) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 END IF;
 payload_hash:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|'||ctx.membership_id::text||'|'||ctx.campus_id::text||'|'||command_name||'|'||p_key,0));
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type=command_name AND r.idempotency_key=p_key;
 IF FOUND THEN
   IF previous.request_hash<>payload_hash THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   RETURN previous.response_body||jsonb_build_object('replayed',true);
 END IF;
 IF p_action IN('reverse-request','reverse-approve','reverse-settle') THEN
   result:=billing.basic_cash_reversal(ctx.tenant_id,entity,ctx.campus_id,actor,local_day,tz,p_action,p_payload,corr);
   IF result->>'ok' IS DISTINCT FROM 'true' THEN RETURN result; END IF;
   amount_value:=(result->>'amountMinor')::bigint;
 ELSIF p_action='open' THEN
   PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|cashier|'||entity::text||'|'||actor,0));
   IF EXISTS(SELECT 1 FROM billing.cashier_session c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_id=actor AND c.status='open') THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   INSERT INTO billing.cashier_session(tenant_id,legal_entity_id,cashier_id,opened_by,opening_float_minor,currency,expected_cash_minor)
   VALUES(ctx.tenant_id,entity,actor,actor,amount_value,'BDT',amount_value) RETURNING cashier_session_id INTO session_id_value;
   result:=jsonb_build_object('ok',true,'cashierSessionId',session_id_value,'expectedMinor',amount_value::text,'replayed',false);
 ELSE
   SELECT * INTO cash_session FROM billing.cashier_session c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_session_id=session_id_value AND c.cashier_id=actor AND c.currency='BDT'
   AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='finance.cash.open' AND cr.domain_evidence_id=c.cashier_session_id) FOR UPDATE;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF cash_session.status<>'open' THEN RETURN jsonb_build_object('ok',false,'reason','cashier-closed'); END IF;
   IF p_action='close' THEN
     UPDATE billing.cashier_session SET status='closed',counted_cash_minor=amount_value,variance_minor=amount_value-expected_cash_minor,closed_by=actor,closed_at=clock_timestamp()
     WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND cashier_session_id=session_id_value;
     result:=jsonb_build_object('ok',true,'cashierSessionId',session_id_value,'expectedMinor',cash_session.expected_cash_minor::text,'varianceMinor',(amount_value-cash_session.expected_cash_minor)::text,'replayed',false);
   ELSE
     IF (cash_session.opened_at AT TIME ZONE tz)::date<>local_day THEN RETURN jsonb_build_object('ok',false,'reason','cashier-close-required'); END IF;
     SELECT i.* INTO invoice_row FROM billing.invoice i JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
     WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.invoice_id=invoice_id_value AND i.currency='BDT' AND b.currency='BDT' AND b.status='active'
     AND EXISTS(SELECT 1 FROM student_lifecycle.student_profile sp JOIN student_lifecycle.enrollment e USING(tenant_id,student_profile_id)
       WHERE sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref AND e.campus_id=ctx.campus_id AND ((e.status='active' AND e.effective_to IS NULL) OR (e.status IN('withdrawn','completed','transferred') AND e.effective_to IS NOT NULL AND NOT EXISTS(SELECT 1 FROM tenancy.campus oc WHERE oc.tenant_id=ctx.tenant_id AND oc.legal_entity_id=entity AND oc.campus_id<>ctx.campus_id))))
     FOR UPDATE OF i;
     IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
     IF invoice_row.status NOT IN('posted','partially-paid') OR amount_value>invoice_row.balance_minor THEN RETURN jsonb_build_object('ok',false,'reason','balance-conflict'); END IF;
     -- Instalment allocation is not supported by this basic counter; fail closed.
     IF EXISTS(SELECT 1 FROM billing.invoice_instalment WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND invoice_id=invoice_id_value) THEN RETURN jsonb_build_object('ok',false,'reason','unsupported-instalments'); END IF;
     SELECT count(*),(array_agg(r.rule_document))[1] INTO rule_count,config FROM ledger.posting_rule_version r
     WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp());
     IF rule_count<>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
     BEGIN
       book_id_value:=(config->>'bookId')::uuid; cash_account:=(config->>'cashAccountId')::uuid;
       unapplied_account:=(config->>'unappliedCashAccountId')::uuid; receivable_account:=(config->>'receivableAccountId')::uuid;
     EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END;
     SELECT count(*) INTO valid_account_count FROM ledger.account a JOIN ledger.book b USING(tenant_id,legal_entity_id,book_id)
     WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.book_id=book_id_value AND a.active AND b.active AND b.base_currency='BDT'
       AND ((a.account_id IN(cash_account,receivable_account) AND a.account_type='asset') OR (a.account_id=unapplied_account AND a.account_type='liability'));
     IF valid_account_count<>3 THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
     IF NOT EXISTS(SELECT 1 FROM ledger.journal_entry j JOIN ledger.journal_line l USING(tenant_id,legal_entity_id,journal_entry_id)
        WHERE j.tenant_id=ctx.tenant_id AND j.legal_entity_id=entity AND j.journal_entry_id=invoice_row.journal_entry_id AND j.status='posted' AND j.book_id=book_id_value
        AND l.account_id=receivable_account AND l.side='debit' AND l.currency='BDT' AND l.amount_minor=invoice_row.total_minor) THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
     SELECT count(*),(array_agg(f.fiscal_period_id))[1] INTO period_count,period_id_value FROM ledger.fiscal_period f
     WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.book_id=book_id_value AND f.status='open' AND local_day BETWEEN f.starts_on AND f.ends_on;
     IF period_count<>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-period-required'); END IF;
     IF NOT EXISTS(SELECT 1 FROM billing.document_sequence WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND document_type='receipt') THEN RETURN jsonb_build_object('ok',false,'reason','receipt-config-required'); END IF;
     receipt_no:=billing.allocate_document_number(entity,'receipt','cash:'||payment_id_value::text);
     receipt_journal:=billing.basic_cash_journal(ctx.tenant_id,entity,book_id_value,period_id_value,local_day,'payment',payment_id_value::text,corr,actor,cash_account,unapplied_account,amount_value,'BDT');
     allocation_journal:=billing.basic_cash_journal(ctx.tenant_id,entity,book_id_value,period_id_value,local_day,'payment-allocation',allocation_id_value::text,corr,actor,unapplied_account,receivable_account,amount_value,'BDT');
     INSERT INTO billing.payment_intent(tenant_id,legal_entity_id,payment_intent_id,billing_account_id,amount_minor,currency,provider,provider_intent_id,status,created_by,expires_at,idempotency_key)
     VALUES(ctx.tenant_id,entity,intent_id_value,invoice_row.billing_account_id,amount_value,'BDT','cash-counter',intent_id_value::text,'authorized',actor,clock_timestamp()+interval '1 day','cash:'||payment_id_value::text);
     INSERT INTO billing.payment_record(tenant_id,legal_entity_id,payment_id,billing_account_id,payment_intent_id,provider,provider_payment_id,provider_event_id,receipt_number,amount_minor,currency,status,allocated_minor,unapplied_minor,received_at,verified_by,journal_entry_id,cashier_session_id)
     VALUES(ctx.tenant_id,entity,payment_id_value,invoice_row.billing_account_id,intent_id_value,'cash-counter',payment_id_value::text,corr::text,receipt_no,amount_value,'BDT','settled',amount_value,0,clock_timestamp(),actor,receipt_journal,session_id_value);
     INSERT INTO billing.payment_allocation(tenant_id,legal_entity_id,allocation_id,payment_id,invoice_id,amount_minor,allocated_by,journal_entry_id,idempotency_key)
     VALUES(ctx.tenant_id,entity,allocation_id_value,payment_id_value,invoice_id_value,amount_value,actor,allocation_journal,'cash:'||payment_id_value::text);
     UPDATE billing.invoice SET allocated_minor=allocated_minor+amount_value,balance_minor=balance_minor-amount_value,status=CASE WHEN balance_minor=amount_value THEN 'paid' ELSE 'partially-paid' END
     WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND invoice_id=invoice_id_value;
     UPDATE billing.cashier_session SET expected_cash_minor=expected_cash_minor+amount_value WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND cashier_session_id=session_id_value;
     result:=jsonb_build_object('ok',true,'paymentId',payment_id_value,'receiptNumber',receipt_no,'amountMinor',amount_value::text,'balanceMinor',(invoice_row.balance_minor-amount_value)::text,'replayed',false);
   END IF;
 END IF;
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,command_name,p_key,payload_hash,CASE WHEN p_action='collect' THEN payment_id_value WHEN p_action LIKE 'reverse-%' THEN (result->>'refundId')::uuid ELSE session_id_value END,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,command_name,CASE WHEN p_action='collect' THEN 'payment_record' WHEN p_action LIKE 'reverse-%' THEN 'refund' ELSE 'cashier_session' END,
 CASE WHEN p_action='collect' THEN payment_id_value::text WHEN p_action LIKE 'reverse-%' THEN result->>'refundId' ELSE session_id_value::text END,corr::text,jsonb_build_object('amountMinor',amount_value::text,'campusId',ctx.campus_id));
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_cash_counter(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_cash_counter(uuid,text,jsonb,text) TO app_production_runtime;
CREATE OR REPLACE FUNCTION billing.basic_cash_reversal(p_tenant uuid,p_entity uuid,p_campus uuid,p_actor text,p_day date,p_zone text,p_action text,p_payload jsonb,p_corr uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,billing,ledger,student_lifecycle,pg_temp AS $fn$
DECLARE pay billing.payment_record%ROWTYPE; alloc billing.payment_allocation%ROWTYPE; inv billing.invoice%ROWTYPE; cs billing.cashier_session%ROWTYPE; ref billing.refund%ROWTYPE;
 pay_id uuid; ref_id uuid; reason_value text; alloc_reverse uuid; pay_reverse uuid; allocation_count integer; amount_value bigint;
BEGIN
 BEGIN
  IF p_action='reverse-request' THEN pay_id:=(p_payload->>'paymentId')::uuid;
  ELSE ref_id:=(p_payload->>'refundId')::uuid; END IF;
 EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END;
 IF p_action='reverse-request' THEN
  reason_value:=btrim(p_payload->>'reason');
  IF pay_id IS NULL OR reason_value IS NULL OR length(reason_value) NOT BETWEEN 8 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 ELSE
  IF ref_id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  SELECT * INTO ref FROM billing.refund WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND refund_id=ref_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  pay_id:=ref.payment_id;
 END IF;
 SELECT p.* INTO pay FROM billing.payment_record p JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
 WHERE p.tenant_id=p_tenant AND p.legal_entity_id=p_entity AND p.payment_id=pay_id AND p.provider='cash-counter' AND p.currency='BDT'
 AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=p_tenant AND cr.campus_id=p_campus AND cr.command_type='finance.cash.collect' AND cr.domain_evidence_id=p.payment_id)
 AND EXISTS(SELECT 1 FROM student_lifecycle.student_profile sp JOIN student_lifecycle.enrollment e USING(tenant_id,student_profile_id) WHERE sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref AND e.campus_id=p_campus AND ((e.status='active' AND e.effective_to IS NULL) OR (e.status IN('withdrawn','completed','transferred') AND e.effective_to IS NOT NULL AND NOT EXISTS(SELECT 1 FROM tenancy.campus oc WHERE oc.tenant_id=p_tenant AND oc.legal_entity_id=p_entity AND oc.campus_id<>p_campus))));
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 -- All cash mutations lock cashier first, then invoice and payment. Approval only locks its refund.
 IF p_action='reverse-approve' THEN
   SELECT * INTO ref FROM billing.refund WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND refund_id=ref_id FOR UPDATE;
   IF ref.status<>'pending-approval' OR pay.status<>'settled' THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   IF ref.requested_by=p_actor OR pay.verified_by=p_actor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
   UPDATE billing.refund SET status='approved',approved_by=p_actor,approved_at=clock_timestamp() WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND refund_id=ref_id;
   RETURN jsonb_build_object('ok',true,'refundId',ref_id,'paymentId',pay_id,'status','approved','amountMinor',ref.amount_minor::text,'replayed',false);
 END IF;
 SELECT * INTO cs FROM billing.cashier_session WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND cashier_session_id=pay.cashier_session_id AND cashier_id=p_actor
 AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=p_tenant AND cr.campus_id=p_campus AND cr.command_type='finance.cash.open' AND cr.domain_evidence_id=pay.cashier_session_id) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF cs.status<>'open' OR (cs.opened_at AT TIME ZONE p_zone)::date<>p_day THEN RETURN jsonb_build_object('ok',false,'reason','cashier-closed'); END IF;
 SELECT count(*) INTO allocation_count FROM billing.payment_allocation WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND payment_id=pay_id AND reversed_at IS NULL;
 IF allocation_count<>1 THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
 SELECT * INTO alloc FROM billing.payment_allocation WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND payment_id=pay_id AND reversed_at IS NULL;
 SELECT * INTO inv FROM billing.invoice WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND invoice_id=alloc.invoice_id FOR UPDATE;
 SELECT * INTO pay FROM billing.payment_record WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND payment_id=pay_id FOR UPDATE;
 IF pay.status<>'settled' OR pay.allocated_minor<>pay.amount_minor OR pay.unapplied_minor<>0 OR pay.refunded_minor<>0 OR alloc.amount_minor<>pay.amount_minor OR inv.allocated_minor<alloc.amount_minor OR cs.expected_cash_minor<pay.amount_minor THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
 IF p_action='reverse-request' THEN
   IF EXISTS(SELECT 1 FROM billing.refund WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND payment_id=pay_id AND status IN('pending-approval','approved','settled')) THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   IF NOT EXISTS(SELECT 1 FROM billing.document_sequence WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND document_type='refund') THEN RETURN jsonb_build_object('ok',false,'reason','receipt-config-required'); END IF;
   ref_id:=gen_random_uuid();
   INSERT INTO billing.refund(tenant_id,legal_entity_id,refund_id,refund_number,payment_id,amount_minor,currency,reason,requested_by,idempotency_key)
   VALUES(p_tenant,p_entity,ref_id,billing.allocate_document_number(p_entity,'refund','cash-reversal:'||ref_id::text),pay_id,pay.amount_minor,'BDT',reason_value,p_actor,'cash-reversal:'||ref_id::text);
   RETURN jsonb_build_object('ok',true,'refundId',ref_id,'paymentId',pay_id,'status','pending-approval','amountMinor',pay.amount_minor::text,'replayed',false);
 END IF;
 SELECT * INTO ref FROM billing.refund WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND refund_id=ref_id FOR UPDATE;
 IF ref.status<>'approved' OR ref.requested_by<>p_actor OR ref.approved_by=p_actor OR ref.amount_minor<>pay.amount_minor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
 IF p_payload->>'confirmedCashReturn' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 alloc_reverse:=billing.basic_cash_reverse_journal(p_tenant,p_entity,alloc.journal_entry_id,p_day,'payment-allocation-reversal',alloc.allocation_id::text,ref.reason,p_corr,p_actor);
 pay_reverse:=billing.basic_cash_reverse_journal(p_tenant,p_entity,pay.journal_entry_id,p_day,'payment-reversal',pay_id::text,ref.reason,p_corr,p_actor);
 UPDATE billing.payment_allocation SET reversed_at=clock_timestamp(),reversed_by=p_actor,reversal_reason=ref.reason,reversal_journal_entry_id=alloc_reverse WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND allocation_id=alloc.allocation_id;
 UPDATE billing.payment_record SET status='reversed',allocated_minor=0,refunded_minor=amount_minor,unapplied_minor=0 WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND payment_id=pay_id;
 UPDATE billing.invoice SET allocated_minor=allocated_minor-alloc.amount_minor,balance_minor=balance_minor+alloc.amount_minor,
 status=CASE WHEN allocated_minor-alloc.amount_minor=0 THEN 'posted' ELSE 'partially-paid' END WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND invoice_id=alloc.invoice_id;
 UPDATE billing.cashier_session SET expected_cash_minor=expected_cash_minor-pay.amount_minor WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND cashier_session_id=cs.cashier_session_id;
 UPDATE billing.refund SET status='settled',settled_at=clock_timestamp(),journal_entry_id=pay_reverse WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND refund_id=ref_id;
 RETURN jsonb_build_object('ok',true,'refundId',ref_id,'paymentId',pay_id,'status','settled','amountMinor',pay.amount_minor::text,'balanceMinor',(inv.balance_minor+alloc.amount_minor)::text,'replayed',false);
END $fn$;
REVOKE ALL ON FUNCTION billing.basic_cash_reversal(uuid,uuid,uuid,text,date,text,text,jsonb,uuid) FROM PUBLIC,app_runtime,app_production_runtime;
CREATE OR REPLACE FUNCTION platform.basic_fee_demands(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,billing,ledger,student_lifecycle,academics,people,audit,pg_temp AS $fn$
DECLARE
 ctx record; entity uuid; zone text; cur text; today date; actor text; permission_name text; cmd text; digest_value text;
 previous platform.operator_domain_command_receipt%ROWTYPE; corr uuid:=gen_random_uuid(); result jsonb; evidence uuid;
 config jsonb; rules integer; book_value uuid; ar_value uuid; period_value uuid; periods integer;
 item billing.fee_item%ROWTYPE; sched billing.fee_schedule%ROWTYPE; assign billing.fee_assignment%ROWTYPE; acct billing.billing_account%ROWTYPE; inv billing.invoice%ROWTYPE; line billing.invoice_line%ROWTYPE;
 section_value uuid; item_value uuid; sched_value uuid; student_value uuid; invoice_value uuid; account_value uuid; income_value uuid; guardian uuid;
 fee_code text; fee_name text; frequency_value text; amount_value bigint; start_value date; end_value date; due_days_value integer; service_date date; period_key text; business_key text;
 opening_cutover date; original_due date; opening_reference text; opening_account uuid; opening_mode boolean:=p_action='fee-opening';
 sec academics.class_section%ROWTYPE; pupil record; cnt integer; created_count integer:=0; existing_count integer:=0; selected_count integer:=0; invoices jsonb:='[]'; journal_value uuid; invoice_no text;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 SELECT c.legal_entity_id,c.time_zone,l.default_currency INTO entity,zone,cur FROM tenancy.campus c JOIN tenancy.legal_entity l USING(tenant_id,legal_entity_id) WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL OR cur<>'BDT' THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 actor:=ctx.account_id::text; today:=(clock_timestamp() AT TIME ZONE zone)::date;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 IF p_action='list' THEN
   IF NOT (COALESCE((iam.evaluate_browser_permission(p_session,'billing.fee.write')->>'allowed')::boolean,false) OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.invoice.write')->>'allowed')::boolean,false) OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.invoice.post')->>'allowed')::boolean,false) OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.opening-balance.write')->>'allowed')::boolean,false)) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
   RETURN jsonb_build_object('ok',true,'date',today,
    'openingCutover',(SELECT CASE WHEN count(*)=1 THEN (array_agg(r.rule_document->>'openingCutoverDate'))[1] END FROM ledger.posting_rule_version r WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp())),
    'students',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT sp.student_profile_id AS id,r.section_id AS "sectionId",concat_ws(' ',n.given_name,n.family_name) AS name,r.roll_number AS roll FROM academics.section_roster r JOIN academics.class_section s USING(tenant_id,section_id) JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id) JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL WHERE r.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published' AND r.left_on IS NULL AND sp.status='active' AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL ORDER BY s.section_id,r.roll_number,sp.student_profile_id LIMIT 2000) q),'[]'),
    'sections',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.section_id,'name',s.section_title) ORDER BY s.section_title) FROM academics.class_section s JOIN student_lifecycle.basic_section_placement m USING(tenant_id,section_id) WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published'),'[]'),
    'items',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',f.fee_item_id,'name',f.name,'code',f.code,'amountMinor',f.amount_minor::text) ORDER BY f.name) FROM billing.fee_item f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.active AND f.currency='BDT' AND f.tax_basis_points=0),'[]'),
    'accounts',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.account_id,'name',a.account_name,'code',a.account_code) ORDER BY a.account_code) FROM ledger.account a JOIN ledger.book b USING(tenant_id,legal_entity_id,book_id) WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.active AND b.active AND b.base_currency='BDT' AND a.account_type='income'),'[]'),
    'schedules',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',f.fee_schedule_id,'name',i.name,'sectionId',s.section_id,'sectionName',s.section_title,'frequency',f.frequency,'startsOn',f.starts_on,'endsOn',f.ends_on,'amountMinor',i.amount_minor::text) ORDER BY i.name,s.section_title) FROM billing.fee_schedule f JOIN billing.fee_item i USING(tenant_id,legal_entity_id,fee_item_id) JOIN academics.class_section s ON s.tenant_id=f.tenant_id AND s.section_id=f.basic_section_id WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND s.campus_id=ctx.campus_id AND f.active AND i.active),'[]'),
    'drafts',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT i.invoice_id AS "invoiceId",i.invoice_number AS "invoiceNumber",i.total_minor::text AS "totalMinor",i.due_date AS "dueDate",l.description AS "description",i.created_by=actor AS own,concat_ws(' ',n.given_name,n.family_name) AS "studentName"
      FROM billing.invoice i JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id) JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
      JOIN student_lifecycle.student_profile sp ON sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref
      LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
      WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.status='draft' AND l.basic_assignment_id IS NOT NULL
      AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type IN('finance.fee.generate','finance.fee.opening') AND r.response_body->'invoiceIds' ? i.invoice_id::text)
      AND EXISTS(SELECT 1 FROM student_lifecycle.enrollment e WHERE e.tenant_id=sp.tenant_id AND e.student_profile_id=sp.student_profile_id AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL)
      ORDER BY i.created_at,i.invoice_id LIMIT 200) q),'[]'));
 END IF;
 permission_name:=CASE p_action WHEN 'fee-item' THEN 'billing.fee.write' WHEN 'fee-schedule' THEN 'billing.fee.write' WHEN 'fee-generate' THEN 'billing.invoice.write' WHEN 'fee-opening' THEN 'billing.opening-balance.write' WHEN 'fee-post' THEN 'billing.invoice.post' END;
 cmd:=CASE p_action WHEN 'fee-item' THEN 'finance.fee.item' WHEN 'fee-schedule' THEN 'finance.fee.schedule' WHEN 'fee-generate' THEN 'finance.fee.generate' WHEN 'fee-opening' THEN 'finance.fee.opening' WHEN 'fee-post' THEN 'finance.fee.post' END;
 IF permission_name IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF NOT COALESCE((iam.evaluate_browser_permission(p_session,permission_name)->>'allowed')::boolean,false) OR (p_action='fee-post' AND ctx.assurance_level<>'aal2') THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|'||ctx.membership_id::text||'|'||ctx.campus_id::text||'|'||cmd||'|'||p_key,0));
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type=cmd AND r.idempotency_key=p_key;
 IF FOUND THEN IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF; RETURN previous.response_body||jsonb_build_object('replayed',true); END IF;
 BEGIN
 IF p_action='fee-item' THEN
   fee_code:=upper(btrim(p_payload->>'code')); fee_name:=btrim(p_payload->>'name');
   income_value:=(p_payload->>'incomeAccountId')::uuid;
   IF fee_code IS NULL OR fee_code !~ '^[A-Z0-9][A-Z0-9._-]{0,39}$' OR fee_name IS NULL OR length(fee_name) NOT BETWEEN 1 AND 120 OR COALESCE(p_payload->>'amountMinor','') !~ '^[0-9]{1,12}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   amount_value:=(p_payload->>'amountMinor')::bigint;
   IF amount_value<=0 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF NOT EXISTS(SELECT 1 FROM ledger.account a JOIN ledger.book b USING(tenant_id,legal_entity_id,book_id) WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.account_id=income_value AND a.active AND a.account_type='income' AND b.active AND b.base_currency='BDT') THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|fee-item|'||entity::text||'|'||fee_code,0));
   SELECT * INTO item FROM billing.fee_item WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND upper(code::text)=fee_code;
   IF FOUND THEN
     IF item.amount_minor<>amount_value OR item.name<>fee_name OR item.income_account_id<>income_value OR item.currency<>'BDT' OR NOT item.active OR item.tax_basis_points<>0 THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
     evidence:=item.fee_item_id; result:=jsonb_build_object('ok',true,'id',evidence,'reused',true);
   ELSE
     INSERT INTO billing.fee_item(tenant_id,legal_entity_id,code,name,amount_minor,currency,income_account_id) VALUES(ctx.tenant_id,entity,fee_code,fee_name,amount_value,'BDT',income_value) RETURNING fee_item_id INTO evidence;
     result:=jsonb_build_object('ok',true,'id',evidence,'reused',false);
   END IF;
 ELSIF p_action='fee-schedule' THEN
   item_value:=(p_payload->>'feeItemId')::uuid; section_value:=(p_payload->>'sectionId')::uuid;
   frequency_value:=p_payload->>'frequency'; start_value:=(p_payload->>'startsOn')::date; end_value:=NULLIF(p_payload->>'endsOn','')::date; due_days_value:=(p_payload->>'dueDays')::integer;
   IF frequency_value IS NULL OR frequency_value NOT IN('monthly','one-time') OR start_value IS NULL OR (end_value IS NOT NULL AND end_value<start_value) OR due_days_value IS NULL OR due_days_value NOT BETWEEN 0 AND 365 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   SELECT * INTO sec FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.publication_state='published' AND EXISTS(SELECT 1 FROM student_lifecycle.basic_section_placement m WHERE m.tenant_id=s.tenant_id AND m.section_id=s.section_id);
   IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM billing.fee_item f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.fee_item_id=item_value AND f.active AND f.currency='BDT' AND f.tax_basis_points=0) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|fee-schedule|'||section_value::text||'|'||item_value::text,0));
   SELECT * INTO sched FROM billing.fee_schedule f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.basic_section_id=section_value AND f.fee_item_id=item_value AND f.active AND daterange(f.starts_on,f.ends_on,'[]') && daterange(start_value,end_value,'[]') LIMIT 1;
   IF FOUND THEN
     IF sched.starts_on<>start_value OR sched.ends_on IS DISTINCT FROM end_value OR sched.frequency<>frequency_value OR sched.due_days<>due_days_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
     evidence:=sched.fee_schedule_id;
   ELSE INSERT INTO billing.fee_schedule(tenant_id,legal_entity_id,fee_item_id,frequency,starts_on,ends_on,due_days,basic_section_id) VALUES(ctx.tenant_id,entity,item_value,frequency_value,start_value,end_value,due_days_value,section_value) RETURNING fee_schedule_id INTO evidence; END IF;
   result:=jsonb_build_object('ok',true,'id',evidence);
 ELSIF p_action IN('fee-generate','fee-opening') THEN
   sched_value:=(p_payload->>'scheduleId')::uuid; student_value:=NULLIF(p_payload->>'studentId','')::uuid;
   IF COALESCE(p_payload->>'month','') !~ '^[0-9]{4}-[0-9]{2}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   start_value:=((p_payload->>'month')||'-01')::date;
   IF start_value>today THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   SELECT f.* INTO sched FROM billing.fee_schedule f JOIN academics.class_section s ON s.tenant_id=f.tenant_id AND s.section_id=f.basic_section_id
   WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.fee_schedule_id=sched_value AND f.active AND s.campus_id=ctx.campus_id AND s.publication_state='published' FOR UPDATE OF f;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   SELECT * INTO sec FROM academics.class_section WHERE tenant_id=ctx.tenant_id AND section_id=sched.basic_section_id;
   SELECT * INTO item FROM billing.fee_item WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND fee_item_id=sched.fee_item_id AND active AND currency='BDT' AND tax_basis_points=0;
   IF NOT FOUND OR sched.frequency NOT IN('monthly','one-time') THEN RETURN jsonb_build_object('ok',false,'reason','unsupported-fee'); END IF;
   -- Opening balances use a reviewed cutover and equity account, not current income.
   SELECT count(*),(array_agg(r.rule_document))[1] INTO rules,config FROM ledger.posting_rule_version r WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp());
   IF rules=1 AND config->>'openingCutoverDate' IS NOT NULL THEN opening_cutover:=(config->>'openingCutoverDate')::date; END IF;
   IF opening_mode THEN
     opening_account:=(config->>'openingEquityAccountId')::uuid; book_value:=(config->>'bookId')::uuid;
     original_due:=(p_payload->>'originalDueDate')::date; opening_reference:=btrim(p_payload->>'reference');
     IF rules<>1 OR opening_cutover IS NULL OR opening_cutover<>date_trunc('month',opening_cutover)::date OR opening_cutover>today OR opening_account IS NULL OR NOT EXISTS(SELECT 1 FROM ledger.account a WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.book_id=book_value AND a.account_id=opening_account AND a.account_type='equity' AND a.active) THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
     IF student_value IS NULL OR start_value>=date_trunc('month',opening_cutover)::date OR original_due IS NULL OR original_due>opening_cutover OR original_due<start_value OR opening_reference IS NULL OR length(opening_reference) NOT BETWEEN 3 AND 160 OR COALESCE(p_payload->>'amountMinor','') !~ '^[0-9]{1,12}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     amount_value:=(p_payload->>'amountMinor')::bigint;
     IF amount_value<=0 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     service_date:=today;
   ELSE
     IF opening_cutover IS NOT NULL AND start_value<date_trunc('month',opening_cutover)::date THEN RETURN jsonb_build_object('ok',false,'reason','opening-period-required'); END IF;
     service_date:=least(today,(start_value+interval '1 month -1 day')::date,COALESCE(sched.ends_on,today));
     IF service_date<greatest(start_value,sched.starts_on) OR (sched.frequency='one-time' AND date_trunc('month',sched.starts_on)::date<>start_value) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     amount_value:=item.amount_minor;
   END IF;
   IF NOT EXISTS(SELECT 1 FROM billing.document_sequence WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND document_type='invoice') THEN RETURN jsonb_build_object('ok',false,'reason','receipt-config-required'); END IF;
   period_key:=CASE WHEN sched.frequency='monthly' THEN to_char(start_value,'YYYY-MM') ELSE 'once:'||sec.academic_year_id::text END;
   -- One transaction for the class; stable person order prevents deadlocks on overlapping roster generation.
   FOR pupil IN SELECT DISTINCT sp.student_profile_id,sp.person_id FROM academics.section_roster r JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id)
      JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id
      WHERE r.tenant_id=ctx.tenant_id AND r.section_id=sched.basic_section_id AND r.joined_on<=service_date AND r.left_on IS NULL AND sp.status='active' AND e.status='active' AND e.effective_to IS NULL AND e.campus_id=ctx.campus_id AND e.effective_from<=service_date AND (student_value IS NULL OR sp.student_profile_id=student_value) ORDER BY sp.person_id
   LOOP
      selected_count:=selected_count+1; IF selected_count>500 THEN RAISE EXCEPTION 'BASIC_FEE_BATCH_LIMIT'; END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|billing-student|'||entity::text||'|'||pupil.person_id::text,0));
       IF NOT EXISTS(SELECT 1 FROM academics.section_roster r JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id) JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id WHERE r.tenant_id=ctx.tenant_id AND r.student_profile_id=pupil.student_profile_id AND r.section_id=sched.basic_section_id AND r.joined_on<=service_date AND r.left_on IS NULL AND sp.status='active' AND e.status='active' AND e.effective_to IS NULL AND e.campus_id=ctx.campus_id AND e.effective_from<=service_date) THEN selected_count:=selected_count-1;CONTINUE;END IF;
      business_key:='basic-fee:'||pupil.person_id::text||':'||item.fee_item_id::text||':'||period_key;
      SELECT * INTO inv FROM billing.invoice WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND idempotency_key=business_key;
      IF FOUND THEN
        IF inv.status='voided' THEN RAISE EXCEPTION 'BASIC_FEE_VOIDED_REVIEW'; END IF;
        IF opening_mode AND NOT EXISTS(SELECT 1 FROM billing.invoice_line l WHERE l.tenant_id=ctx.tenant_id AND l.legal_entity_id=entity AND l.invoice_id=inv.invoice_id AND l.basic_opening_reference=opening_reference AND l.basic_original_due_date=original_due AND l.basic_opening_cutover=opening_cutover AND l.total_minor=amount_value) THEN RAISE EXCEPTION 'BASIC_FEE_OPENING_CONFLICT'; END IF;
        existing_count:=existing_count+1; invoices:=invoices||jsonb_build_array(inv.invoice_id); CONTINUE;
      END IF;
      SELECT count(*) INTO cnt FROM billing.billing_account b WHERE b.tenant_id=ctx.tenant_id AND b.legal_entity_id=entity AND b.account_holder_ref=pupil.person_id::text;
      IF cnt>1 THEN RAISE EXCEPTION 'BASIC_FEE_AMBIGUOUS_ACCOUNT'; END IF;
      IF cnt=0 THEN
        IF NOT COALESCE((iam.evaluate_browser_permission(p_session,'billing.account.write')->>'allowed')::boolean,false) THEN RAISE EXCEPTION 'BASIC_FEE_ACCOUNT_PERMISSION'; END IF;
        SELECT rel.related_person_id INTO guardian FROM people.person_relationship rel WHERE rel.tenant_id=ctx.tenant_id AND rel.subject_person_id=pupil.person_id AND rel.relationship_type='guardian' AND rel.effective_to IS NULL ORDER BY rel.relationship_id LIMIT 1;
        IF guardian IS NULL THEN RAISE EXCEPTION 'BASIC_FEE_GUARDIAN_REQUIRED'; END IF;
        INSERT INTO billing.billing_account(tenant_id,legal_entity_id,account_holder_ref,currency) VALUES(ctx.tenant_id,entity,pupil.person_id::text,'BDT') RETURNING billing_account_id INTO account_value;
        INSERT INTO billing.responsible_party(tenant_id,legal_entity_id,billing_account_id,person_ref,responsibility_basis_points,priority) VALUES(ctx.tenant_id,entity,account_value,guardian::text,10000,1);
      ELSE
        SELECT * INTO acct FROM billing.billing_account b WHERE b.tenant_id=ctx.tenant_id AND b.legal_entity_id=entity AND b.account_holder_ref=pupil.person_id::text FOR UPDATE;
        IF acct.status<>'active' OR acct.currency<>'BDT' THEN RAISE EXCEPTION 'BASIC_FEE_ACCOUNT_INACTIVE'; END IF; account_value:=acct.billing_account_id;
      END IF;
      -- Existing unclassified lines cannot safely prove their service period. Fail closed rather than double bill.
      IF EXISTS(SELECT 1 FROM billing.invoice i JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id) WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.billing_account_id=account_value AND i.status<>'voided' AND l.fee_item_id=item.fee_item_id AND l.basic_service_period IS NULL) THEN RAISE EXCEPTION 'BASIC_FEE_LEGACY_RECONCILE'; END IF;
      SELECT count(*) INTO cnt FROM billing.fee_assignment a WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.billing_account_id=account_value AND a.fee_schedule_id=sched.fee_schedule_id;
      IF cnt>1 THEN RAISE EXCEPTION 'BASIC_FEE_AMBIGUOUS_ASSIGNMENT'; END IF;
      IF cnt=0 THEN INSERT INTO billing.fee_assignment(tenant_id,legal_entity_id,billing_account_id,fee_schedule_id,starts_on,ends_on) VALUES(ctx.tenant_id,entity,account_value,sched.fee_schedule_id,greatest(sched.starts_on,start_value),sched.ends_on) RETURNING * INTO assign;
      ELSE SELECT * INTO assign FROM billing.fee_assignment WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND billing_account_id=account_value AND fee_schedule_id=sched.fee_schedule_id; END IF;
      IF NOT assign.active OR assign.starts_on>service_date OR (assign.ends_on IS NOT NULL AND assign.ends_on<service_date) OR assign.quantity<>1 OR EXISTS(SELECT 1 FROM billing.fee_assignment_adjustment a WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.fee_assignment_id=assign.fee_assignment_id) THEN RAISE EXCEPTION 'BASIC_FEE_ASSIGNMENT_REVIEW'; END IF;
      invoice_value:=gen_random_uuid(); invoice_no:=billing.allocate_document_number(entity,'invoice',business_key);
      INSERT INTO billing.invoice(tenant_id,legal_entity_id,invoice_id,billing_account_id,invoice_number,issue_date,due_date,currency,subtotal_minor,total_minor,balance_minor,created_by,idempotency_key)
      VALUES(ctx.tenant_id,entity,invoice_value,account_value,invoice_no,today,CASE WHEN opening_mode THEN today ELSE greatest(today,start_value+ sched.due_days) END,'BDT',amount_value,amount_value,amount_value,actor,business_key);
      INSERT INTO billing.invoice_line(tenant_id,legal_entity_id,invoice_id,line_number,fee_item_id,description,quantity,unit_amount_minor,gross_minor,taxable_minor,total_minor,income_account_id,basic_service_period,basic_assignment_id,basic_opening_reference,basic_opening_cutover,basic_original_due_date)
      VALUES(ctx.tenant_id,entity,invoice_value,1,item.fee_item_id,CASE WHEN opening_mode THEN 'Opening due · ' ELSE '' END||item.name||' · '||CASE WHEN sched.frequency='monthly' THEN period_key ELSE 'one-time' END,1,amount_value,amount_value,amount_value,amount_value,CASE WHEN opening_mode THEN opening_account ELSE item.income_account_id END,period_key,assign.fee_assignment_id,opening_reference,CASE WHEN opening_mode THEN opening_cutover END,original_due);
      created_count:=created_count+1; invoices:=invoices||jsonb_build_array(invoice_value);
   END LOOP;
   IF selected_count=0 THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   evidence:=sched.fee_schedule_id;
   result:=jsonb_build_object('ok',true,'id',evidence,'created',created_count,'existing',existing_count,'invoiceIds',invoices);
 ELSE
   invoice_value:=(p_payload->>'invoiceId')::uuid;
   SELECT i.* INTO inv FROM billing.invoice i JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
   WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.invoice_id=invoice_value AND b.currency='BDT' AND b.status='active'
   AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type IN('finance.fee.generate','finance.fee.opening') AND r.response_body->'invoiceIds' ? i.invoice_id::text)
   AND EXISTS(SELECT 1 FROM student_lifecycle.student_profile sp JOIN student_lifecycle.enrollment e USING(tenant_id,student_profile_id) WHERE sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL) FOR UPDATE OF i;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF inv.created_by=actor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
   IF inv.status<>'draft' THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   SELECT count(*) INTO cnt FROM billing.invoice_line WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND invoice_id=invoice_value;
   SELECT * INTO line FROM billing.invoice_line WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND invoice_id=invoice_value AND basic_assignment_id IS NOT NULL;
   IF cnt<>1 OR line.invoice_line_id IS NULL OR inv.total_minor<>line.total_minor OR line.tax_minor<>0 OR inv.adjustment_minor<>0 OR inv.allocated_minor<>0 OR inv.credited_minor<>0 THEN RETURN jsonb_build_object('ok',false,'reason','unsupported-fee'); END IF;
   SELECT count(*),(array_agg(r.rule_document))[1] INTO rules,config FROM ledger.posting_rule_version r WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp());
   IF rules<>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
   book_value:=(config->>'bookId')::uuid; ar_value:=(config->>'receivableAccountId')::uuid;
   SELECT count(*) INTO cnt FROM ledger.account a JOIN ledger.book b USING(tenant_id,legal_entity_id,book_id) WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.book_id=book_value AND a.active AND b.active AND b.base_currency='BDT'
   AND ((a.account_id=ar_value AND a.account_type='asset') OR (a.account_id=line.income_account_id AND ((line.basic_opening_reference IS NULL AND a.account_type='income') OR (line.basic_opening_reference IS NOT NULL AND a.account_type='equity' AND a.account_id=(config->>'openingEquityAccountId')::uuid AND line.basic_opening_cutover=(config->>'openingCutoverDate')::date))));
   IF cnt<>2 THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
   SELECT count(*),(array_agg(fiscal_period_id))[1] INTO periods,period_value FROM ledger.fiscal_period WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND book_id=book_value AND status='open' AND today BETWEEN starts_on AND ends_on;
   IF periods<>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-period-required'); END IF;
   journal_value:=gen_random_uuid();
   INSERT INTO ledger.journal_entry(tenant_id,legal_entity_id,book_id,fiscal_period_id,journal_entry_id,entry_date,description,source_document_type,source_document_id,correlation_id,idempotency_key,created_by)
   VALUES(ctx.tenant_id,entity,book_value,period_value,journal_value,today,'Invoice '||inv.invoice_number,'invoice',invoice_value::text,corr::text,'invoice:'||invoice_value::text,inv.created_by);
   INSERT INTO ledger.journal_line(tenant_id,legal_entity_id,journal_entry_id,line_number,account_id,side,amount_minor,currency)
   VALUES(ctx.tenant_id,entity,journal_value,1,ar_value,'debit',inv.total_minor,'BDT'),(ctx.tenant_id,entity,journal_value,2,line.income_account_id,'credit',inv.total_minor,'BDT');
   PERFORM ledger.post_journal_entry(journal_value,actor);
   UPDATE billing.invoice SET status='posted',posted_by=actor,posted_at=clock_timestamp(),journal_entry_id=journal_value WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND invoice_id=invoice_value;
   evidence:=invoice_value; result:=jsonb_build_object('ok',true,'id',evidence,'status','posted','invoiceNumber',inv.invoice_number,'amountMinor',inv.total_minor::text);
 END IF;
 result:=result||jsonb_build_object('replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,cmd,p_key,digest_value,evidence,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,cmd,CASE p_action WHEN 'fee-item' THEN 'fee_item' WHEN 'fee-schedule' THEN 'fee_schedule' WHEN 'fee-generate' THEN 'fee_schedule' WHEN 'fee-opening' THEN 'fee_schedule' ELSE 'invoice' END,evidence::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'result',result));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
 WHEN raise_exception THEN
   IF SQLERRM IN('BASIC_FEE_BATCH_LIMIT','BASIC_FEE_VOIDED_REVIEW','BASIC_FEE_AMBIGUOUS_ACCOUNT','BASIC_FEE_ACCOUNT_PERMISSION','BASIC_FEE_ACCOUNT_INACTIVE','BASIC_FEE_GUARDIAN_REQUIRED','BASIC_FEE_OPENING_CONFLICT','BASIC_FEE_LEGACY_RECONCILE','BASIC_FEE_AMBIGUOUS_ASSIGNMENT','BASIC_FEE_ASSIGNMENT_REVIEW') THEN RETURN jsonb_build_object('ok',false,'reason',lower(replace(SQLERRM,'_','-'))); END IF;
   RAISE;
 END;
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_fee_demands(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_fee_demands(uuid,text,jsonb,text) TO app_production_runtime;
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

  IF executable_security_definer_count <> 33 THEN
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
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020015_BASIC-15_student_lifecycle','BASIC-15','Student move, promotion, withdrawal and retained historical cash dues') ON CONFLICT(migration_id) DO NOTHING;
