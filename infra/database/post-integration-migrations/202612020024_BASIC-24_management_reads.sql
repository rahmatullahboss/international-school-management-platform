-- BASIC-24: read-only management dashboard and exact student profile, canonical records only.
CREATE FUNCTION platform.basic_management_read(p_session uuid,p_student uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,platform,iam,tenancy,academics,student_lifecycle,attendance,billing,gradebook,pg_temp
AS $fn$
DECLARE
 ctx record; entity uuid; zone text; curr text; today date;
 office boolean; finance boolean; attendance_review boolean; marks_review boolean; lifecycle boolean; refunds boolean;
 result jsonb; person_value uuid; items jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT c.legal_entity_id,c.time_zone,l.default_currency INTO entity,zone,curr
 FROM tenancy.campus c JOIN tenancy.legal_entity l USING(tenant_id,legal_entity_id)
 WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL OR zone IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 office:=COALESCE((iam.evaluate_browser_permission(p_session,'sis.office.register')->>'allowed')::boolean,false);
 finance:=curr='BDT' AND COALESCE((iam.evaluate_browser_permission(p_session,'billing.payment.verify')->>'allowed')::boolean,false);
 attendance_review:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'attendance.daily.approve')->>'allowed')::boolean,false);
 marks_review:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'academics.marks.approve')->>'allowed')::boolean,false);
 lifecycle:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false);
 refunds:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'billing.refund.approve')->>'allowed')::boolean,false);
 result:=jsonb_build_object('ok',true,'date',today);
 IF p_student IS NULL THEN
   IF NOT(office OR finance OR attendance_review OR marks_review OR refunds) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
   IF office THEN
     result:=result||jsonb_build_object('activeStudents',(SELECT count(DISTINCT p.student_profile_id)
       FROM student_lifecycle.student_profile p JOIN student_lifecycle.enrollment e USING(tenant_id,student_profile_id)
       WHERE p.tenant_id=ctx.tenant_id AND p.status='active' AND e.campus_id=ctx.campus_id AND e.status='active'
       AND e.effective_from<=today AND e.effective_to IS NULL
       AND EXISTS(SELECT 1 FROM academics.section_roster r JOIN academics.class_section s USING(tenant_id,section_id)
         WHERE r.tenant_id=p.tenant_id AND r.student_profile_id=p.student_profile_id AND r.enrollment_id=e.enrollment_id AND s.campus_id=ctx.campus_id AND r.joined_on<=today AND r.left_on IS NULL)));
   END IF;
   IF finance THEN
     result:=result||jsonb_build_object('dueMinor',(SELECT COALESCE(sum(i.balance_minor),0)::text FROM billing.invoice i JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
       WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.currency='BDT' AND i.balance_minor>0 AND i.status IN('posted','partially-paid') AND b.status='active'
       AND EXISTS(SELECT 1 FROM student_lifecycle.student_profile p JOIN student_lifecycle.enrollment e USING(tenant_id,student_profile_id) WHERE p.tenant_id=b.tenant_id AND p.person_id::text=b.account_holder_ref AND e.campus_id=ctx.campus_id AND ((e.status='active' AND e.effective_to IS NULL) OR (e.status IN('withdrawn','completed','transferred') AND e.effective_to IS NOT NULL AND NOT EXISTS(SELECT 1 FROM tenancy.campus oc WHERE oc.tenant_id=ctx.tenant_id AND oc.legal_entity_id=entity AND oc.campus_id<>ctx.campus_id))))));
   END IF;
   IF attendance_review THEN
     result:=result||jsonb_build_object('attendance',(SELECT jsonb_build_object('present',count(*) FILTER(WHERE c.meaning='present'),'absent',count(*) FILTER(WHERE c.meaning='absent'),'excused',count(*) FILTER(WHERE c.meaning='excused'),'recorded',count(*))
       FROM attendance.attendance_session s JOIN attendance.attendance_record r USING(tenant_id,session_id)
       LEFT JOIN LATERAL(SELECT a.replacement_attendance_code_id FROM attendance.attendance_amendment a WHERE a.tenant_id=r.tenant_id AND a.attendance_record_id=r.attendance_record_id ORDER BY a.replacement_version DESC LIMIT 1) a ON true
       JOIN attendance.attendance_code c ON c.tenant_id=r.tenant_id AND c.attendance_code_id=COALESCE(a.replacement_attendance_code_id,r.attendance_code_id)
       WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.local_date=today AND s.daily_policy_version_id IS NOT NULL AND s.session_state='finalized'),
       'attendanceReview',(SELECT count(*) FROM platform.operator_domain_command_receipt r JOIN attendance.attendance_session s ON s.tenant_id=r.tenant_id AND s.session_id=r.domain_evidence_id
       WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND s.campus_id=ctx.campus_id AND r.command_type='attendance.daily.correct.request' AND r.actor_account_id<>ctx.account_id
       AND NOT EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt a WHERE a.tenant_id=r.tenant_id AND a.campus_id=ctx.campus_id AND a.command_type='attendance.daily.correct.approve' AND a.response_body->>'requestId'=r.command_id::text)));
   END IF;
   IF marks_review THEN
     result:=result||jsonb_build_object('marksReview',(SELECT count(*) FROM gradebook.grade_change_request g JOIN gradebook.assessment_result r USING(tenant_id,assessment_result_id)
       JOIN academics.basic_exam_subject b ON b.tenant_id=r.tenant_id AND b.assessment_id=r.assessment_id JOIN academics.basic_exam x ON x.tenant_id=b.tenant_id AND x.exam_id=b.exam_id JOIN academics.class_section s ON s.tenant_id=x.tenant_id AND s.section_id=x.section_id
       WHERE g.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND g.request_status='pending' AND g.requested_by<>ctx.account_id
       AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=g.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='academics.marks.correct.request' AND cr.domain_evidence_id=g.request_id)));
   END IF;
   IF refunds THEN
     result:=result||jsonb_build_object('refundReview',(SELECT count(*) FROM billing.refund f JOIN billing.payment_record p USING(tenant_id,legal_entity_id,payment_id)
       JOIN billing.billing_account b ON b.tenant_id=p.tenant_id AND b.legal_entity_id=p.legal_entity_id AND b.billing_account_id=p.billing_account_id
       WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.status='pending-approval' AND f.requested_by<>ctx.account_id::text AND p.provider='cash-counter'
       AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=f.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='finance.cash.collect' AND cr.domain_evidence_id=p.payment_id)
       AND EXISTS(SELECT 1 FROM student_lifecycle.student_profile sp JOIN student_lifecycle.enrollment e USING(tenant_id,student_profile_id) WHERE sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref AND e.campus_id=ctx.campus_id AND ((e.status='active' AND e.effective_to IS NULL) OR (e.status IN('withdrawn','completed','transferred') AND e.effective_to IS NOT NULL AND NOT EXISTS(SELECT 1 FROM tenancy.campus oc WHERE oc.tenant_id=ctx.tenant_id AND oc.legal_entity_id=entity AND oc.campus_id<>ctx.campus_id))))));
   END IF;
   RETURN result;
 END IF;
 IF NOT office THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 SELECT p.person_id INTO person_value FROM student_lifecycle.student_profile p
 WHERE p.tenant_id=ctx.tenant_id AND p.student_profile_id=p_student AND p.status='active'
 AND EXISTS(SELECT 1 FROM student_lifecycle.enrollment e JOIN academics.section_roster r USING(tenant_id,enrollment_id,student_profile_id)
   JOIN academics.class_section s USING(tenant_id,section_id) WHERE e.tenant_id=p.tenant_id AND e.student_profile_id=p_student AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL AND r.left_on IS NULL AND s.campus_id=ctx.campus_id);
 IF person_value IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 result:=result||jsonb_build_object('studentId',p_student);
 IF finance THEN
   -- Account-wide invoice history has no campus key; only expose it for the single-campus legal entity in V1.
   IF NOT EXISTS(SELECT 1 FROM tenancy.campus oc WHERE oc.tenant_id=ctx.tenant_id AND oc.legal_entity_id=entity AND oc.campus_id<>ctx.campus_id) THEN
   result:=result||jsonb_build_object('fees',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (
     SELECT i.invoice_number AS number,i.due_date AS date,i.total_minor::text AS total,i.balance_minor::text AS balance,i.status
     FROM billing.invoice i JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
     WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND b.account_holder_ref=person_value::text AND i.currency='BDT' AND i.status IN('posted','partially-paid','paid')
     ORDER BY i.due_date DESC,i.invoice_id LIMIT 100) q),'[]'));
   END IF;
 END IF;
 IF attendance_review THEN
   result:=result||jsonb_build_object('attendanceHistory',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (
     SELECT s.local_date AS date,sec.section_title AS section,c.meaning AS mark
     FROM attendance.attendance_session s JOIN attendance.attendance_record r USING(tenant_id,session_id)
     JOIN academics.class_section sec ON sec.tenant_id=s.tenant_id AND sec.section_id=s.section_id AND sec.campus_id=ctx.campus_id
     LEFT JOIN LATERAL(SELECT a.replacement_attendance_code_id FROM attendance.attendance_amendment a WHERE a.tenant_id=r.tenant_id AND a.attendance_record_id=r.attendance_record_id ORDER BY a.replacement_version DESC LIMIT 1) a ON true
     JOIN attendance.attendance_code c ON c.tenant_id=r.tenant_id AND c.attendance_code_id=COALESCE(a.replacement_attendance_code_id,r.attendance_code_id)
     WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND r.student_profile_id=p_student AND s.daily_policy_version_id IS NOT NULL AND s.session_state='finalized'
     ORDER BY s.local_date DESC,s.session_id LIMIT 100) q),'[]'));
 END IF;
 IF marks_review THEN
   result:=result||jsonb_build_object('results',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (
     SELECT x.title AS exam,c.course_title AS subject,b.exam_date AS date,b.max_marks AS maximum,r.raw_score AS score,r.result_state AS state
     FROM academics.basic_exam_candidate k JOIN academics.basic_exam x USING(tenant_id,exam_id) JOIN academics.class_section s USING(tenant_id,section_id)
     JOIN academics.basic_exam_subject b USING(tenant_id,exam_id) JOIN academics.course_version c ON c.tenant_id=b.tenant_id AND c.course_version_id=b.course_version_id
     LEFT JOIN gradebook.assessment_result r ON r.tenant_id=k.tenant_id AND r.assessment_id=b.assessment_id AND r.student_profile_id=k.student_profile_id
     WHERE k.tenant_id=ctx.tenant_id AND k.student_profile_id=p_student AND s.campus_id=ctx.campus_id AND x.state='published'
     AND EXISTS(SELECT 1 FROM gradebook.gradebook_lock l WHERE l.tenant_id=x.tenant_id AND l.section_id=x.section_id AND l.reporting_period_id=x.reporting_period_id AND l.lock_state='locked')
     ORDER BY b.exam_date DESC,x.exam_id,b.subject_id LIMIT 100) q),'[]'));
 END IF;
 IF lifecycle THEN
   result:=result||jsonb_build_object('history',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (
     SELECT s.section_title AS section,r.roll_number AS roll,r.joined_on AS joined,r.left_on AS "left",e.status
     FROM academics.section_roster r JOIN academics.class_section s USING(tenant_id,section_id)
     JOIN student_lifecycle.enrollment e USING(tenant_id,enrollment_id,student_profile_id)
     WHERE r.tenant_id=ctx.tenant_id AND r.student_profile_id=p_student AND s.campus_id=ctx.campus_id AND e.campus_id=ctx.campus_id
     ORDER BY r.joined_on DESC,r.roster_entry_id LIMIT 100) q),'[]'));
 END IF;
 RETURN result;
END
$fn$;
REVOKE ALL ON FUNCTION platform.basic_management_read(uuid,uuid) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_management_read(uuid,uuid) TO app_production_runtime;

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

  IF executable_security_definer_count <> 36 THEN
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
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020024_BASIC-24_management_reads','BASIC-24','Scoped management dashboard and student profile read-only projections') ON CONFLICT(migration_id) DO NOTHING;
