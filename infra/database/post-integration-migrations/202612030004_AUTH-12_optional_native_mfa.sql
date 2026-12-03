-- Optional MFA for new native credentials. Existing enrolled credentials remain protected.
ALTER TABLE iam.school_native_credential ALTER COLUMN mfa_envelope DROP NOT NULL, ALTER COLUMN last_mfa_counter DROP NOT NULL;
ALTER TABLE iam.school_native_credential ADD CONSTRAINT school_native_mfa_pair CHECK ((mfa_envelope IS NULL) = (last_mfa_counter IS NULL));
CREATE OR REPLACE FUNCTION iam.school_native_complete(p_digest text,p_hash text,p_envelope text,p_counter bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,platform,tenancy,pg_temp AS $fn$
DECLARE e iam.school_native_enrollment%ROWTYPE; tid uuid:=gen_random_uuid(); aid uuid:=gen_random_uuid();
 eid uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid(); mid uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); bid uuid:=gen_random_uuid();
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^scrypt:32768:8:3:[0-9a-f]{32}:[0-9a-f]{64}$' OR (p_envelope IS NULL) <> (p_counter IS NULL)
 OR (p_counter IS NOT NULL AND abs(p_counter-floor(extract(epoch from clock_timestamp())/30))>1) THEN RETURN false; END IF;
 SELECT * INTO e FROM iam.school_native_enrollment WHERE token_digest=p_digest AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('school-native:'||e.email,0));
 SELECT * INTO e FROM iam.school_native_enrollment WHERE token_digest=p_digest AND expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND OR (p_envelope IS NOT NULL AND e.mfa_envelope IS DISTINCT FROM p_envelope) OR EXISTS(SELECT 1 FROM iam.account WHERE lower(email::text)=e.email) THEN RETURN false; END IF;
 INSERT INTO platform.tenant(tenant_id,slug,display_name,home_region,deployment_profile,database_binding,provisioning_status)
 VALUES(tid,'school-'||tid::text,e.school_name,'ap-southeast','regional-pooled','school-production','active');
 PERFORM set_config('app.tenant_id',tid::text,true);
 INSERT INTO tenancy.legal_entity(tenant_id,legal_entity_id,legal_name,country_code,default_currency)
 VALUES(tid,eid,e.school_name,'BD','BDT');
 INSERT INTO tenancy.campus(tenant_id,campus_id,legal_entity_id,code,name,time_zone)
 VALUES(tid,cid,eid,'MAIN','Main Campus','Asia/Dhaka');
 INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level)
 VALUES(aid,'urn:ozzyl:school:identity',aid::text,e.email,CASE WHEN p_envelope IS NULL THEN 'aal1' ELSE 'aal2' END);
 INSERT INTO iam.school_native_credential(account_id,email,owner_name,password_hash,mfa_envelope,last_mfa_counter)
 VALUES(aid,e.email,e.owner_name,p_hash,p_envelope,p_counter);
 INSERT INTO iam.membership(tenant_id,membership_id,account_id,campus_id,status) VALUES(tid,mid,aid,cid,'active');
 INSERT INTO iam.role(tenant_id,role_id,role_key,display_name,system_role) VALUES(tid,rid,'admin','School Owner',true);
 INSERT INTO iam.membership_role(tenant_id,membership_id,role_id) VALUES(tid,mid,rid);
 INSERT INTO iam.oidc_membership_binding(binding_id,provider_issuer,provider_subject,account_id,tenant_id,membership_id,campus_id)
 VALUES(bid,'urn:ozzyl:school:identity',aid::text,aid,tid,mid,cid);
 INSERT INTO iam.oidc_membership_role_binding(tenant_id,binding_id,role_id) VALUES(tid,bid,rid);
 -- Explicit own-school permissions only. No platform support/break-glass access.
 INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
 SELECT tid,rid,p.permission_key FROM iam.permission p WHERE p.permission_key=ANY(ARRAY[
 'school.basic.setup','school.basic.roles.manage','school.basic.finance.setup','sis.office.register',
 'attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve',
 'academics.exam.question.write','academics.marks.write','academics.marks.approve',
 'billing.fee.write','billing.invoice.write','billing.invoice.post','billing.account.write',
 'billing.opening-balance.write','billing.payment.verify','billing.allocation.write',
 'cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.approve',
 'billing.refund.settle','billing.expense.write','billing.expense.approve',
 'hr.attendance.manage','hr.attendance.correct','hr.salary.write','hr.salary.approve'
 ]);
 INSERT INTO iam.school_native_event(account_id,tenant_id,event_key) VALUES(aid,tid,'school-owner-enrolled');
 DELETE FROM iam.school_native_enrollment WHERE email=e.email;
 RETURN true;
END $fn$;
CREATE OR REPLACE FUNCTION iam.school_native_admit_session(p_subject text,p_hash text,p_envelope text,p_counter bigint,
 p_session uuid,p_account uuid,p_tenant uuid,p_membership uuid,p_campus uuid,p_roles uuid[],p_issued timestamptz,p_expires timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,platform,pg_temp AS $fn$
BEGIN
 IF (p_envelope IS NULL) <> (p_counter IS NULL) OR (p_counter IS NOT NULL AND abs(p_counter-floor(extract(epoch from clock_timestamp())/30))>1) THEN RETURN false; END IF;
 -- Hold the credential row lock until durable session registration commits.
 -- Password reset cannot race a login using the previous hash.
 UPDATE iam.school_native_credential c SET last_mfa_counter=p_counter,attempt_count=0,attempt_window=clock_timestamp()
 FROM iam.account a WHERE a.account_id=c.account_id AND a.account_id=p_account
 AND a.provider='urn:ozzyl:school:identity' AND a.provider_subject=p_subject AND a.disabled_at IS NULL
 AND c.password_hash=p_hash AND c.mfa_envelope IS NOT DISTINCT FROM p_envelope AND (p_envelope IS NULL OR c.last_mfa_counter<p_counter)
 AND EXISTS(SELECT 1 FROM platform.tenant t WHERE t.tenant_id=p_tenant AND t.provisioning_status='active');
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN iam.register_browser_session(p_session,p_account,p_tenant,p_membership,p_campus,NULL,p_roles,CASE WHEN p_envelope IS NULL THEN 'aal1' ELSE 'aal2' END,p_issued,p_expires);
END $fn$;
CREATE OR REPLACE FUNCTION iam.school_native_invitation_accept(p_digest text,p_hash text,p_envelope text,p_counter bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,platform,hr,people,pg_temp AS $fn$
DECLARE inv iam.school_native_invitation%ROWTYPE; staff hr.staff_profile%ROWTYPE; cred iam.school_native_credential%ROWTYPE;
 aid uuid; mid uuid:=gen_random_uuid(); rid uuid; bid uuid:=gen_random_uuid(); new_role boolean;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^scrypt:32768:8:3:[0-9a-f]{32}:[0-9a-f]{64}$' OR (p_envelope IS NULL) <> (p_counter IS NULL) OR (p_counter IS NOT NULL AND abs(p_counter-floor(extract(epoch from clock_timestamp())/30))>1) THEN RETURN false; END IF;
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
  IF cred.password_hash<>p_hash OR cred.mfa_envelope IS DISTINCT FROM p_envelope OR (p_envelope IS NOT NULL AND cred.last_mfa_counter>=p_counter) OR EXISTS(SELECT 1 FROM iam.account WHERE account_id=aid AND disabled_at IS NOT NULL)
  OR EXISTS(SELECT 1 FROM iam.membership WHERE tenant_id=inv.tenant_id AND account_id=aid) THEN RETURN false; END IF;
  UPDATE iam.school_native_credential SET last_mfa_counter=p_counter,attempt_count=0,attempt_window=clock_timestamp() WHERE account_id=aid;
 ELSE
  IF (p_envelope IS NOT NULL AND inv.mfa_envelope IS DISTINCT FROM p_envelope) OR EXISTS(SELECT 1 FROM iam.account WHERE lower(email::text)=inv.email) THEN RETURN false; END IF;
  aid:=gen_random_uuid();
  INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level) VALUES(aid,'urn:ozzyl:school:identity',aid::text,inv.email,CASE WHEN p_envelope IS NULL THEN 'aal1' ELSE 'aal2' END);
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
CREATE OR REPLACE FUNCTION iam.school_native_reset_complete(p_digest text,p_hash text,p_envelope text,p_counter bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
DECLARE aid uuid;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^scrypt:32768:8:3:[0-9a-f]{32}:[0-9a-f]{64}$' OR (p_envelope IS NULL) <> (p_counter IS NULL) OR (p_counter IS NOT NULL AND abs(p_counter-floor(extract(epoch from clock_timestamp())/30))>1) THEN RETURN false; END IF;
 SELECT account_id INTO aid FROM iam.school_native_password_reset WHERE token_digest=p_digest AND expires_at>clock_timestamp() FOR UPDATE;
 IF aid IS NULL THEN RETURN false; END IF;
 UPDATE iam.school_native_credential c SET password_hash=p_hash,last_mfa_counter=p_counter,attempt_count=0,attempt_window=clock_timestamp()
 FROM iam.account a WHERE c.account_id=aid AND a.account_id=aid AND a.disabled_at IS NULL AND c.mfa_envelope IS NOT DISTINCT FROM p_envelope AND (p_envelope IS NULL OR c.last_mfa_counter<p_counter);
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM iam.revoke_account_browser_sessions(aid,'native password reset');
 INSERT INTO iam.school_native_event(account_id,event_key) VALUES(aid,'password-reset');
 DELETE FROM iam.school_native_password_reset WHERE account_id=aid;
 RETURN true;
END $fn$;
CREATE FUNCTION iam.school_native_security_credential(p_session uuid)
RETURNS TABLE(email text,password_hash text,mfa_envelope text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
 SELECT c.email,c.password_hash,c.mfa_envelope FROM iam.browser_session_registry s JOIN iam.school_native_credential c USING(account_id)
 JOIN iam.account a USING(account_id) WHERE s.session_id=p_session AND a.disabled_at IS NULL AND iam.is_browser_session_active(p_session);
$fn$;
CREATE FUNCTION iam.school_native_enable_mfa(p_session uuid,p_hash text,p_envelope text,p_counter bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
DECLARE aid uuid;
BEGIN
 IF p_envelope IS NULL OR p_envelope !~ '^[0-9a-f]{24}:[0-9a-f]{64}:[0-9a-f]{32}$' OR p_counter IS NULL OR abs(p_counter-floor(extract(epoch from clock_timestamp())/30))>1 THEN RETURN false; END IF;
 SELECT s.account_id INTO aid FROM iam.browser_session_registry s WHERE s.session_id=p_session AND iam.is_browser_session_active(p_session);
 IF aid IS NULL THEN RETURN false; END IF;
 UPDATE iam.school_native_credential c SET mfa_envelope=p_envelope,last_mfa_counter=p_counter
 FROM iam.account a WHERE c.account_id=aid AND a.account_id=aid AND a.disabled_at IS NULL AND c.password_hash=p_hash AND c.mfa_envelope IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE iam.account SET assurance_level='aal2' WHERE account_id=aid;
 PERFORM iam.revoke_account_browser_sessions(aid,'native MFA enabled');
 INSERT INTO iam.school_native_event(account_id,event_key) VALUES(aid,'mfa-enabled');
 RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION iam.school_native_security_credential(uuid),iam.school_native_enable_mfa(uuid,text,text,bigint) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION iam.school_native_security_credential(uuid),iam.school_native_enable_mfa(uuid,text,text,bigint) TO app_production_runtime;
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

  IF executable_security_definer_count <> 51 THEN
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




INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612030004_AUTH-12_optional_native_mfa','AUTH-12','Optional native MFA with explicit account security enrollment') ON CONFLICT(migration_id) DO NOTHING;
