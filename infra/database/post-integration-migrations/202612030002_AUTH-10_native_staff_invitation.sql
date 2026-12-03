-- Staff invitations bind to an existing, active staff record and a tenant-local role.
CREATE TABLE iam.school_native_invitation (
 invitation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES platform.tenant(tenant_id),
 campus_id uuid NOT NULL,
 staff_id uuid NOT NULL,
 email text NOT NULL,
 role_key text NOT NULL CHECK(role_key IN('teacher','admissions','finance')),
 token_digest text NOT NULL UNIQUE CHECK(token_digest ~ '^[0-9a-f]{64}$'),
 mfa_envelope text CHECK(mfa_envelope ~ '^[0-9a-f]{24}:[0-9a-f]{64}:[0-9a-f]{32}$'),
 issued_by uuid NOT NULL REFERENCES iam.account(account_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 delivery text NOT NULL DEFAULT 'pending' CHECK(delivery IN('pending','sent','failed')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','revoked','accepted')),
 attempt_count integer NOT NULL DEFAULT 0,
 FOREIGN KEY(tenant_id,campus_id) REFERENCES tenancy.campus(tenant_id,campus_id),
 FOREIGN KEY(tenant_id,staff_id) REFERENCES hr.staff_profile(tenant_id,staff_id)
);
CREATE UNIQUE INDEX school_native_invitation_active_staff ON iam.school_native_invitation(tenant_id,staff_id) WHERE status='pending';
REVOKE ALL ON iam.school_native_invitation FROM PUBLIC,app_runtime,app_production_runtime;

CREATE FUNCTION iam.school_native_invitation_admin(p_session uuid,p_action text,p_staff uuid,p_role text,p_digest text,p_invite uuid,p_delivery text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,platform,hr,audit,pg_temp AS $fn$
DECLARE ctx record; staff hr.staff_profile%ROWTYPE; inv iam.school_native_invitation%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND OR ctx.assurance_level<>'aal2' OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 IF p_action='list' THEN
 RETURN jsonb_build_object('ok',true,
 'staff',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.staff_id,'name',h.display_name,'email',h.work_email) ORDER BY h.display_name)
 FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.employment_status='active'
 AND NOT EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=h.tenant_id AND l.person_id::text=h.person_ref)),'[]'),
 'invitations',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',i.invitation_id,'staffId',i.staff_id,'email',i.email,'role',i.role_key,
 'status',CASE WHEN i.status='pending' AND i.expires_at<=clock_timestamp() THEN 'expired' ELSE i.status END,'delivery',i.delivery,'expiresAt',i.expires_at) ORDER BY i.created_at DESC)
 FROM (SELECT * FROM iam.school_native_invitation WHERE tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id ORDER BY created_at DESC LIMIT 200) i),'[]'));
 END IF;
 IF p_action='delivery' THEN
 IF p_delivery NOT IN('sent','failed') THEN RETURN jsonb_build_object('ok',false); END IF;
 UPDATE iam.school_native_invitation SET delivery=p_delivery WHERE invitation_id=p_invite AND tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id AND status='pending' AND delivery='pending';
 RETURN jsonb_build_object('ok',FOUND);
 END IF;
 IF p_action='revoke' THEN
 UPDATE iam.school_native_invitation SET status='revoked',mfa_envelope=NULL WHERE invitation_id=p_invite AND tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id AND status='pending';
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,'school.invitation.revoke','invitation',p_invite::text,gen_random_uuid()::text,'{}');
 RETURN jsonb_build_object('ok',true);
 END IF;
 IF p_action<>'issue' OR p_role NOT IN('teacher','admissions','finance') OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO staff FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.staff_id=p_staff AND h.employment_status='active' FOR UPDATE;
 IF NOT FOUND OR staff.work_email IS NULL OR EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=ctx.tenant_id AND l.person_id::text=staff.person_ref) THEN RETURN jsonb_build_object('ok',false); END IF;
 IF EXISTS(SELECT 1 FROM iam.school_native_invitation i WHERE i.tenant_id=ctx.tenant_id AND i.staff_id=p_staff AND i.status='pending' AND i.created_at>clock_timestamp()-interval '2 minutes') THEN RETURN jsonb_build_object('ok',false); END IF;
 UPDATE iam.school_native_invitation SET status='revoked',mfa_envelope=NULL WHERE tenant_id=ctx.tenant_id AND staff_id=p_staff AND status='pending';
 INSERT INTO iam.school_native_invitation(tenant_id,campus_id,staff_id,email,role_key,token_digest,issued_by,expires_at)
 VALUES(ctx.tenant_id,ctx.campus_id,p_staff,lower(staff.work_email::text),p_role,p_digest,ctx.account_id,clock_timestamp()+interval '7 days') RETURNING * INTO inv;
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,'school.invitation.issue','invitation',inv.invitation_id::text,gen_random_uuid()::text,jsonb_build_object('role',p_role,'staffId',p_staff));
 RETURN jsonb_build_object('ok',true,'id',inv.invitation_id,'email',inv.email);
END $fn$;

CREATE FUNCTION iam.school_native_invitation_read(p_digest text)
RETURNS TABLE(email text,mfa_envelope text,existing_account boolean) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
 WITH admitted AS (
 UPDATE iam.school_native_invitation i SET attempt_count=i.attempt_count+1
 WHERE i.token_digest=p_digest AND i.status='pending' AND i.expires_at>clock_timestamp() AND i.attempt_count<30
 RETURNING i.email,i.mfa_envelope
 )
 SELECT a.email,a.mfa_envelope,EXISTS(SELECT 1 FROM iam.school_native_credential c WHERE c.email=a.email)
 FROM admitted a WHERE NOT EXISTS(SELECT 1 FROM iam.account ac WHERE lower(ac.email::text)=a.email AND ac.provider<>'urn:ozzyl:school:identity');
$fn$;

CREATE FUNCTION iam.school_native_invitation_mfa(p_digest text,p_envelope text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
BEGIN
 IF p_envelope IS NULL OR p_envelope !~ '^[0-9a-f]{24}:[0-9a-f]{64}:[0-9a-f]{32}$' THEN RETURN false; END IF;
 UPDATE iam.school_native_invitation i SET mfa_envelope=p_envelope
 WHERE i.token_digest=p_digest AND i.status='pending' AND i.expires_at>clock_timestamp() AND i.mfa_envelope IS NULL
 AND NOT EXISTS(SELECT 1 FROM iam.account a WHERE lower(a.email::text)=i.email);
 RETURN FOUND;
END $fn$;

CREATE FUNCTION iam.school_native_invitation_accept(p_digest text,p_hash text,p_envelope text,p_counter bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,platform,hr,people,pg_temp AS $fn$
DECLARE inv iam.school_native_invitation%ROWTYPE; staff hr.staff_profile%ROWTYPE; cred iam.school_native_credential%ROWTYPE;
 aid uuid; mid uuid:=gen_random_uuid(); rid uuid; bid uuid:=gen_random_uuid(); new_role boolean;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^scrypt:32768:8:3:[0-9a-f]{32}:[0-9a-f]{64}$' OR p_counter IS NULL OR abs(p_counter-floor(extract(epoch from clock_timestamp())/30))>1 OR p_envelope IS NULL THEN RETURN false; END IF;
 SELECT * INTO inv FROM iam.school_native_invitation WHERE token_digest=p_digest AND status='pending' AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('school-native:'||inv.email,0));
 -- Use the same lock order as issuance: staff then invitation.
 PERFORM set_config('app.tenant_id',inv.tenant_id::text,true);
 SELECT * INTO staff FROM hr.staff_profile h WHERE h.tenant_id=inv.tenant_id AND h.campus_id=inv.campus_id AND h.staff_id=inv.staff_id AND h.employment_status='active' FOR UPDATE;
 IF NOT FOUND OR lower(staff.work_email::text)<>inv.email OR EXISTS(SELECT 1 FROM iam.person_link l WHERE l.tenant_id=inv.tenant_id AND l.person_id::text=staff.person_ref) THEN RETURN false; END IF;
 SELECT * INTO inv FROM iam.school_native_invitation WHERE token_digest=p_digest AND status='pending' AND expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM platform.tenant WHERE tenant_id=inv.tenant_id AND provisioning_status='active') THEN RETURN false; END IF;
 SELECT * INTO cred FROM iam.school_native_credential WHERE email=inv.email FOR UPDATE;
 IF FOUND THEN
  aid:=cred.account_id;
  IF cred.password_hash<>p_hash OR cred.mfa_envelope<>p_envelope OR cred.last_mfa_counter>=p_counter OR EXISTS(SELECT 1 FROM iam.account WHERE account_id=aid AND disabled_at IS NOT NULL)
  OR EXISTS(SELECT 1 FROM iam.membership WHERE tenant_id=inv.tenant_id AND account_id=aid) THEN RETURN false; END IF;
  UPDATE iam.school_native_credential SET last_mfa_counter=p_counter,attempt_count=0,attempt_window=clock_timestamp() WHERE account_id=aid;
 ELSE
  IF inv.mfa_envelope IS DISTINCT FROM p_envelope OR EXISTS(SELECT 1 FROM iam.account WHERE lower(email::text)=inv.email) THEN RETURN false; END IF;
  aid:=gen_random_uuid();
  INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level) VALUES(aid,'urn:ozzyl:school:identity',aid::text,inv.email,'aal2');
  INSERT INTO iam.school_native_credential(account_id,email,owner_name,password_hash,mfa_envelope,last_mfa_counter) VALUES(aid,inv.email,left(staff.display_name,160),p_hash,p_envelope,p_counter);
 END IF;
 INSERT INTO iam.role(tenant_id,role_key,display_name,system_role) VALUES(inv.tenant_id,inv.role_key,initcap(inv.role_key),true)
 ON CONFLICT(tenant_id,role_key) DO NOTHING RETURNING role_id INTO rid;
 new_role:=FOUND;
 IF NOT new_role THEN SELECT role_id INTO rid FROM iam.role WHERE tenant_id=inv.tenant_id AND role_key=inv.role_key; END IF;
 IF EXISTS(SELECT 1 FROM iam.role_permission rp WHERE rp.tenant_id=inv.tenant_id AND rp.role_id=rid AND rp.permission_key NOT IN('sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','academics.marks.write','academics.marks.approve','billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write','billing.opening-balance.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve','billing.refund.settle','billing.expense.write','billing.expense.approve','hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve')) THEN RAISE EXCEPTION 'INVITATION_ROLE_NOT_DELEGABLE'; END IF;
 IF new_role THEN
 INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
 SELECT inv.tenant_id,rid,p.permission_key FROM iam.permission p WHERE p.permission_key=ANY(CASE inv.role_key
 WHEN 'teacher' THEN ARRAY['attendance.take','academics.exam.question.write','academics.marks.write']
 WHEN 'admissions' THEN ARRAY['sis.office.register','academics.exam.manage']
 ELSE ARRAY['billing.fee.write','billing.invoice.write','billing.account.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.expense.write','hr.salary.write'] END);
 END IF;
 INSERT INTO iam.membership(tenant_id,membership_id,account_id,campus_id,status) VALUES(inv.tenant_id,mid,aid,inv.campus_id,'active');
 INSERT INTO iam.membership_role(tenant_id,membership_id,role_id) VALUES(inv.tenant_id,mid,rid);
 INSERT INTO iam.oidc_membership_binding(binding_id,provider_issuer,provider_subject,account_id,tenant_id,membership_id,campus_id)
 VALUES(bid,'urn:ozzyl:school:identity',aid::text,aid,inv.tenant_id,mid,inv.campus_id);
 INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id) VALUES(inv.tenant_id,bid,rid);
 INSERT INTO iam.person_link(tenant_id,account_id,person_id) VALUES(inv.tenant_id,aid,staff.person_ref::uuid);
 UPDATE iam.school_native_invitation SET status='accepted',mfa_envelope=NULL WHERE invitation_id=inv.invitation_id;
 INSERT INTO iam.school_native_event(account_id,tenant_id,event_key) VALUES(aid,inv.tenant_id,'staff-invitation-accepted');
 RETURN true;
END $fn$;

REVOKE ALL ON FUNCTION iam.school_native_invitation_admin(uuid,text,uuid,text,text,uuid,text),
 iam.school_native_invitation_read(text),iam.school_native_invitation_mfa(text,text),iam.school_native_invitation_accept(text,text,text,bigint) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION iam.school_native_invitation_admin(uuid,text,uuid,text,text,uuid,text),
 iam.school_native_invitation_read(text),iam.school_native_invitation_mfa(text,text),iam.school_native_invitation_accept(text,text,text,bigint) TO app_production_runtime;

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

  IF executable_security_definer_count <> 46 THEN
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


INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612030002_AUTH-10_native_staff_invitation','AUTH-10','Tenant scoped native staff invitations') ON CONFLICT(migration_id) DO NOTHING;
