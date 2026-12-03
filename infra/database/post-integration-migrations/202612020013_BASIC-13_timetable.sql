-- BASIC-13: publish a simple recurring classroom timetable for a bounded term interval.
ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept','admissions.application.applicant.convert',
 'finance.bank-line.reconcile','support.break-glass.request','sis.office.student.register','sis.office.student.correct',
 'finance.cash.collect','finance.cash.open','finance.cash.close','finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle',
 'finance.fee.item','finance.fee.schedule','finance.fee.generate','finance.fee.post','finance.fee.opening',
 'attendance.daily.save','attendance.daily.submit','attendance.daily.correct.request','attendance.daily.correct.approve','sis.office.student.photo',
 'academics.exam.create','academics.exam.subject','academics.exam.publish','academics.exam.question.save','academics.exam.question.finalize',
 'school.basic.profile','school.basic.year','school.basic.term','school.basic.curriculum','school.basic.program','school.basic.course','school.basic.section','school.basic.placement','school.basic.teacher','school.basic.policy','school.basic.policy.select','school.basic.permission','school.basic.branding','school.basic.finance.bootstrap','school.basic.staff.create','school.basic.staff.link','academics.marks.prepare','academics.marks.save','academics.marks.finalize','academics.timetable.publish'
));
ALTER TABLE scheduling.class_meeting_pattern ADD COLUMN basic_course_version_id uuid,
 ADD FOREIGN KEY(tenant_id,basic_course_version_id) REFERENCES academics.course_version(tenant_id,course_version_id);
CREATE FUNCTION platform.basic_timetable(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,academics,scheduling,hr,people,audit,pg_temp AS $fn$
DECLARE ctx record; zone text; today date; can_manage boolean; staff uuid; term_value uuid; term_row academics.academic_term%ROWTYPE; start_day date; end_day date; line jsonb; lines jsonb; tv uuid; pattern uuid; section_value uuid; course_value uuid; teacher_value uuid; day_no integer; start_time time; end_time time; title_value text; digest_value text; previous platform.operator_domain_command_receipt%ROWTYPE; result jsonb; corr uuid:=gen_random_uuid(); rows_json jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive');END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT time_zone INTO zone FROM tenancy.campus WHERE tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id;
 IF zone IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 can_manage:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false);
 IF COALESCE((iam.evaluate_browser_permission(p_session,'attendance.take')->>'allowed')::boolean,false) THEN
 SELECT h.staff_id INTO staff FROM iam.person_link l JOIN hr.staff_profile h ON h.tenant_id=l.tenant_id AND h.person_ref=l.person_id::text JOIN people.person p ON p.tenant_id=l.tenant_id AND p.person_id=l.person_id WHERE l.tenant_id=ctx.tenant_id AND l.account_id=ctx.account_id AND h.campus_id=ctx.campus_id AND h.employment_status='active' AND p.status='active';
 END IF;
 IF NOT can_manage AND staff IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 IF p_action='list' THEN RETURN jsonb_build_object('ok',true,'date',today,'canManage',can_manage,
 'terms',CASE WHEN can_manage THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t.term_id,'name',t.term_name,'startsOn',t.starts_on,'endsOn',t.ends_on) ORDER BY t.starts_on) FROM academics.academic_term t WHERE t.tenant_id=ctx.tenant_id AND t.ends_on>=today AND EXISTS(SELECT 1 FROM academics.class_section s WHERE s.tenant_id=t.tenant_id AND s.term_id=t.term_id AND s.campus_id=ctx.campus_id AND s.publication_state='published')),'[]') ELSE '[]' END,
 'sections',CASE WHEN can_manage THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.section_id,'name',s.section_title,'termId',s.term_id,'courses',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.course_version_id,'name',c.course_title) ORDER BY c.course_title) FROM academics.course_version c JOIN academics.course_version base ON base.tenant_id=c.tenant_id AND base.curriculum_version_id=c.curriculum_version_id WHERE base.tenant_id=s.tenant_id AND base.course_version_id=s.course_version_id AND c.publication_state='published'),'[]'),'teachers',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.staff_id,'name',h.display_name,'from',a.effective_from,'to',a.effective_to) ORDER BY h.display_name) FROM academics.staff_assignment a JOIN hr.staff_profile h ON h.tenant_id=a.tenant_id AND h.staff_id=a.staff_profile_id WHERE a.tenant_id=s.tenant_id AND a.section_id=s.section_id AND h.campus_id=ctx.campus_id AND h.employment_status='active' AND a.assignment_role IN('teacher','co-teacher')),'[]')) ORDER BY s.section_title) FROM academics.class_section s JOIN academics.academic_term t USING(tenant_id,term_id) WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published' AND t.ends_on>=today),'[]') ELSE '[]' END,
 'versions',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x."startsOn" DESC) FROM (SELECT v.timetable_version_id AS id,v.timetable_name AS name,v.effective_from AS "startsOn",v.effective_to AS "endsOn" FROM scheduling.timetable_version v WHERE v.tenant_id=ctx.tenant_id AND v.campus_id=ctx.campus_id AND v.publication_state='published' AND EXISTS(SELECT 1 FROM scheduling.class_meeting_pattern m WHERE m.tenant_id=v.tenant_id AND m.timetable_version_id=v.timetable_version_id AND m.basic_course_version_id IS NOT NULL AND (can_manage OR m.teacher_ids ? staff::text)) ORDER BY v.effective_from DESC LIMIT 100) x),'[]'));
 END IF;
 IF p_action='detail' THEN
 tv:=(p_payload->>'versionId')::uuid;
 SELECT jsonb_agg(jsonb_build_object('section',s.section_title,'course',c.course_title,'teacher',h.display_name,'weekday',m.weekday,'startsAt',to_char(m.starts_at,'HH24:MI'),'endsAt',to_char(m.ends_at,'HH24:MI')) ORDER BY m.weekday,m.starts_at,s.section_title) INTO rows_json FROM scheduling.class_meeting_pattern m JOIN scheduling.timetable_version v USING(tenant_id,timetable_version_id) JOIN academics.class_section s USING(tenant_id,section_id) JOIN academics.course_version c ON c.tenant_id=m.tenant_id AND c.course_version_id=m.basic_course_version_id JOIN hr.staff_profile h ON h.tenant_id=m.tenant_id AND m.teacher_ids ? h.staff_id::text WHERE v.tenant_id=ctx.tenant_id AND v.campus_id=ctx.campus_id AND v.timetable_version_id=tv AND v.publication_state='published' AND (can_manage OR h.staff_id=staff);
 IF rows_json IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 RETURN jsonb_build_object('ok',true,'versionId',tv,'rows',rows_json);
 END IF;
 IF p_action<>'publish' OR NOT can_manage THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>5 OR NOT(p_payload ?& ARRAY['termId','name','startsOn','endsOn','lines']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|basic-timetable',0));
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt WHERE tenant_id=ctx.tenant_id AND membership_id=ctx.membership_id AND campus_id=ctx.campus_id AND command_type='academics.timetable.publish' AND idempotency_key=p_key;
 IF FOUND THEN IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;RETURN previous.response_body||jsonb_build_object('replayed',true);END IF;
 term_value:=(p_payload->>'termId')::uuid;start_day:=(p_payload->>'startsOn')::date;end_day:=(p_payload->>'endsOn')::date;title_value:=btrim(p_payload->>'name');lines:=p_payload->'lines';
 SELECT * INTO term_row FROM academics.academic_term WHERE tenant_id=ctx.tenant_id AND term_id=term_value;
 IF NOT FOUND OR start_day IS NULL OR end_day IS NULL OR start_day<today OR start_day<term_row.starts_on OR end_day>term_row.ends_on OR end_day<start_day OR end_day-start_day>365 OR COALESCE(length(title_value),0) NOT BETWEEN 1 AND 160 OR jsonb_typeof(lines) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF jsonb_array_length(lines) NOT BETWEEN 1 AND 120 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
 IF jsonb_typeof(line) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(line))<>6 OR NOT(line ?& ARRAY['sectionId','courseId','teacherId','weekday','startsAt','endsAt']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 section_value:=(line->>'sectionId')::uuid;course_value:=(line->>'courseId')::uuid;teacher_value:=(line->>'teacherId')::uuid;day_no:=(line->>'weekday')::integer;start_time:=(line->>'startsAt')::time;end_time:=(line->>'endsAt')::time;
 IF day_no IS NULL OR day_no NOT BETWEEN 0 AND 6 OR start_time IS NULL OR end_time IS NULL OR end_time<=start_time OR NOT EXISTS(SELECT 1 FROM generate_series(0,end_day-start_day) n WHERE extract(dow FROM start_day+n)=day_no) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF NOT EXISTS(SELECT 1 FROM academics.class_section s JOIN academics.course_version base ON base.tenant_id=s.tenant_id AND base.course_version_id=s.course_version_id JOIN academics.course_version c ON c.tenant_id=base.tenant_id AND c.curriculum_version_id=base.curriculum_version_id WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.term_id=term_value AND s.publication_state='published' AND c.course_version_id=course_value AND c.publication_state='published') OR NOT EXISTS(SELECT 1 FROM academics.staff_assignment a JOIN hr.staff_profile h ON h.tenant_id=a.tenant_id AND h.staff_id=a.staff_profile_id WHERE a.tenant_id=ctx.tenant_id AND a.section_id=section_value AND h.staff_id=teacher_value AND h.campus_id=ctx.campus_id AND h.employment_status='active' AND a.assignment_role IN('teacher','co-teacher') AND a.effective_from<=start_day AND (a.effective_to IS NULL OR a.effective_to>=end_day)) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 -- Existing published pattern or concrete meeting conflict, including older canonical schedules.
 IF EXISTS(SELECT 1 FROM scheduling.class_meeting_pattern m JOIN scheduling.timetable_version v USING(tenant_id,timetable_version_id) WHERE m.tenant_id=ctx.tenant_id AND v.publication_state='published' AND m.weekday=day_no AND m.valid_from<=end_day AND COALESCE(m.valid_to,'infinity'::date)>=start_day AND v.effective_from<=end_day AND COALESCE(v.effective_to,'infinity'::date)>=start_day AND m.starts_at<end_time AND m.ends_at>start_time AND (m.section_id=section_value OR m.teacher_ids ? teacher_value::text)) OR EXISTS(SELECT 1 FROM scheduling.scheduled_class_meeting m JOIN scheduling.timetable_version v USING(tenant_id,timetable_version_id) WHERE m.tenant_id=ctx.tenant_id AND v.publication_state='published' AND m.meeting_status='scheduled' AND m.local_date BETWEEN start_day AND end_day AND extract(dow FROM m.local_date)=day_no AND m.starts_at<end_time AND m.ends_at>start_time AND (m.section_id=section_value OR m.teacher_ids ? teacher_value::text)) THEN RETURN jsonb_build_object('ok',false,'reason','schedule-conflict');END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(lines) WITH ORDINALITY a(x,i) JOIN jsonb_array_elements(lines) WITH ORDINALITY b(y,j) ON i<j WHERE (x->>'weekday')::integer=(y->>'weekday')::integer AND (x->>'startsAt')::time<(y->>'endsAt')::time AND (x->>'endsAt')::time>(y->>'startsAt')::time AND ((x->>'sectionId')::uuid=(y->>'sectionId')::uuid OR (x->>'teacherId')::uuid=(y->>'teacherId')::uuid)) THEN RETURN jsonb_build_object('ok',false,'reason','schedule-conflict');END IF;
 INSERT INTO scheduling.timetable_version(tenant_id,academic_year_id,term_id,campus_id,timetable_name,effective_from,effective_to,idempotency_key) VALUES(ctx.tenant_id,term_row.academic_year_id,term_value,ctx.campus_id,title_value,start_day,end_day,'basic:'||corr::text) RETURNING timetable_version_id INTO tv;
 FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
 INSERT INTO scheduling.class_meeting_pattern(tenant_id,timetable_version_id,section_id,weekday,starts_at,ends_at,timezone,teacher_ids,valid_from,valid_to,basic_course_version_id) VALUES(ctx.tenant_id,tv,(line->>'sectionId')::uuid,(line->>'weekday')::integer,(line->>'startsAt')::time,(line->>'endsAt')::time,zone,jsonb_build_array((line->>'teacherId')::uuid),start_day,end_day,(line->>'courseId')::uuid);
 END LOOP;
 -- The basic daily attendance workflow is section/day-based. No fabricated lesson rosters.
 UPDATE scheduling.timetable_version SET publication_state='published',updated_at=clock_timestamp(),version=version+1 WHERE tenant_id=ctx.tenant_id AND timetable_version_id=tv;
 result:=jsonb_build_object('ok',true,'id',tv,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,'academics.timetable.publish',p_key,digest_value,tv,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,'academics.timetable.publish','timetable',tv::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'startsOn',start_day,'endsOn',end_day,'patternCount',jsonb_array_length(lines)));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_timetable(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_timetable(uuid,text,jsonb,text) TO app_production_runtime;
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

  IF executable_security_definer_count <> 32 THEN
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
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020013_BASIC-13_timetable','BASIC-13','Simple recurring class timetable with conflict guard') ON CONFLICT(migration_id) DO NOTHING;
