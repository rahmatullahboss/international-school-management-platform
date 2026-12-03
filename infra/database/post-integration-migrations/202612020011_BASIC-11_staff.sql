-- BASIC-11: campus staff registry and binding to previously approved identity. No identity/role creation here.
ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept','admissions.application.applicant.convert',
 'finance.bank-line.reconcile','support.break-glass.request','sis.office.student.register','sis.office.student.correct',
 'finance.cash.collect','finance.cash.open','finance.cash.close','finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle',
 'finance.fee.item','finance.fee.schedule','finance.fee.generate','finance.fee.post','finance.fee.opening',
 'attendance.daily.save','attendance.daily.submit','attendance.daily.correct.request','attendance.daily.correct.approve','sis.office.student.photo',
 'academics.exam.create','academics.exam.subject','academics.exam.publish','academics.exam.question.save','academics.exam.question.finalize',
 'school.basic.profile','school.basic.year','school.basic.term','school.basic.curriculum','school.basic.program','school.basic.course','school.basic.section','school.basic.placement','school.basic.teacher','school.basic.policy','school.basic.policy.select','school.basic.permission','school.basic.branding','school.basic.finance.bootstrap','school.basic.staff.create','school.basic.staff.link'
));
CREATE FUNCTION platform.basic_staff(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,people,hr,audit,pg_temp AS $fn$
DECLARE ctx record; entity uuid; today date; staff hr.staff_profile%ROWTYPE; sid uuid; aid uuid; person_value uuid; name_value text; number_value text; email_value text; join_day date; cmd text; digest_value text; prior platform.operator_domain_command_receipt%ROWTYPE; result jsonb; corr uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF ctx.assurance_level<>'aal2' OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT c.legal_entity_id,(clock_timestamp() AT TIME ZONE c.time_zone)::date INTO entity,today FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF p_action='list' THEN
 RETURN jsonb_build_object('ok',true,'date',today,'staff',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.staff_id,'name',h.display_name,'number',h.staff_number,'email',h.work_email,'status',h.employment_status,'joinedOn',h.joined_on,'linked',EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref)) ORDER BY h.display_name) FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id),'[]'),'identities',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.account_id,'email',a.email,'role',r.role_key) ORDER BY a.email) FROM iam.account a JOIN iam.membership m ON m.account_id=a.account_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=a.account_id AND b.campus_id=m.campus_id JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=b.tenant_id AND rb.binding_id=b.binding_id JOIN iam.role r ON r.tenant_id=rb.tenant_id AND r.role_id=rb.role_id WHERE m.tenant_id=ctx.tenant_id AND m.campus_id=ctx.campus_id AND m.status='active' AND b.status='active' AND a.disabled_at IS NULL AND a.email IS NOT NULL AND r.role_key IN('teacher','admissions','finance') AND (SELECT count(*) FROM iam.oidc_membership_role_binding x WHERE x.binding_id=b.binding_id)=1 AND NOT EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=ctx.tenant_id AND l.account_id=a.account_id)),'[]'));
 END IF;
 cmd:=CASE p_action WHEN 'create' THEN 'school.basic.staff.create' WHEN 'link' THEN 'school.basic.staff.link' END;
 IF cmd IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|basic-staff',0));
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO prior FROM platform.operator_domain_command_receipt WHERE tenant_id=ctx.tenant_id AND membership_id=ctx.membership_id AND campus_id=ctx.campus_id AND command_type=cmd AND idempotency_key=p_key;
 IF FOUND THEN IF prior.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;RETURN prior.response_body||jsonb_build_object('replayed',true);END IF;
 IF p_action='create' THEN
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>4 OR NOT(p_payload ?& ARRAY['number','name','email','joinedOn']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 number_value:=upper(btrim(p_payload->>'number'));name_value:=btrim(p_payload->>'name');email_value:=lower(btrim(p_payload->>'email'));join_day:=(p_payload->>'joinedOn')::date;
 IF COALESCE(number_value,'') !~ '^[A-Z0-9][A-Z0-9._-]{0,39}$' OR COALESCE(length(name_value),0) NOT BETWEEN 1 AND 180 OR COALESCE(length(email_value),0) NOT BETWEEN 3 AND 254 OR email_value !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR join_day IS NULL OR join_day>today THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF EXISTS(SELECT 1 FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND (h.staff_number=number_value OR h.work_email=email_value)) THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 INSERT INTO people.person(tenant_id,status) VALUES(ctx.tenant_id,'active') RETURNING person_id INTO person_value;
 INSERT INTO people.person_name(tenant_id,person_id,usage,given_name,family_name,effective_from) VALUES(ctx.tenant_id,person_value,'legal',name_value,'',join_day);
 INSERT INTO hr.staff_profile(tenant_id,legal_entity_id,campus_id,person_ref,staff_number,display_name,work_email,employment_status,joined_on) VALUES(ctx.tenant_id,entity,ctx.campus_id,person_value::text,number_value,name_value,email_value,'active',join_day) RETURNING staff_id INTO sid;
 ELSE
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR NOT(p_payload ?& ARRAY['staffId','accountId']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 sid:=(p_payload->>'staffId')::uuid;aid:=(p_payload->>'accountId')::uuid;
 SELECT * INTO staff FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.staff_id=sid AND h.employment_status='active' FOR UPDATE;
 IF NOT FOUND OR aid=ctx.account_id THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 person_value:=staff.person_ref::uuid;
 IF NOT EXISTS(SELECT 1 FROM people.person p WHERE p.tenant_id=ctx.tenant_id AND p.person_id=person_value AND p.status='active') OR EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=ctx.tenant_id AND (l.account_id=aid OR l.person_id=person_value)) THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 IF NOT EXISTS(SELECT 1 FROM iam.account a JOIN iam.membership m ON m.account_id=a.account_id JOIN iam.oidc_membership_binding b ON b.tenant_id=m.tenant_id AND b.membership_id=m.membership_id AND b.account_id=a.account_id AND b.campus_id=m.campus_id JOIN iam.oidc_membership_role_binding rb ON rb.tenant_id=b.tenant_id AND rb.binding_id=b.binding_id JOIN iam.role r ON r.tenant_id=rb.tenant_id AND r.role_id=rb.role_id WHERE a.account_id=aid AND lower(a.email::text)=lower(staff.work_email::text) AND a.disabled_at IS NULL AND m.tenant_id=ctx.tenant_id AND m.campus_id=ctx.campus_id AND m.status='active' AND b.status='active' AND r.role_key IN('teacher','admissions','finance') AND (SELECT count(*) FROM iam.oidc_membership_role_binding x WHERE x.binding_id=b.binding_id)=1) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 INSERT INTO iam.person_link(tenant_id,account_id,person_id) VALUES(ctx.tenant_id,aid,person_value);
 END IF;
 result:=jsonb_build_object('ok',true,'id',sid,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,cmd,p_key,digest_value,sid,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,cmd,'staff',sid::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'accountId',aid));
 RETURN result;
 EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
 WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_staff(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_staff(uuid,text,jsonb,text) TO app_production_runtime;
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

  IF executable_security_definer_count <> 30 THEN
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
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020011_BASIC-11_staff','BASIC-11','School staff registration and approved identity linkage') ON CONFLICT(migration_id) DO NOTHING;
