-- First-party identities coexist with existing external-provider bindings.
-- No direct credential table access is granted to the application runtime.
CREATE TABLE iam.school_native_credential (
  account_id uuid PRIMARY KEY REFERENCES iam.account(account_id),
  email text NOT NULL UNIQUE CHECK(email=lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  owner_name text NOT NULL CHECK(length(owner_name) BETWEEN 1 AND 160),
  password_hash text NOT NULL CHECK(password_hash ~ '^scrypt:32768:8:3:[0-9a-f]{32}:[0-9a-f]{64}$'),
  mfa_envelope text NOT NULL CHECK(mfa_envelope ~ '^[0-9a-f]{24}:[0-9a-f]{64}:[0-9a-f]{32}$'),
  last_mfa_counter bigint NOT NULL CHECK(last_mfa_counter>=0),
  email_verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempt_window timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count>=0)
);
CREATE TABLE iam.school_native_enrollment (
  email text PRIMARY KEY CHECK(email=lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  school_name text NOT NULL CHECK(length(school_name) BETWEEN 1 AND 160),
  owner_name text NOT NULL CHECK(length(owner_name) BETWEEN 1 AND 160),
  token_digest text NOT NULL UNIQUE CHECK(token_digest ~ '^[0-9a-f]{64}$'),
  mfa_envelope text CHECK(mfa_envelope ~ '^[0-9a-f]{24}:[0-9a-f]{64}:[0-9a-f]{32}$'),
  attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL
);
CREATE TABLE iam.school_native_event (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES iam.account(account_id),
  tenant_id uuid REFERENCES platform.tenant(tenant_id),
  event_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON iam.school_native_credential,iam.school_native_enrollment,iam.school_native_event FROM PUBLIC,app_runtime,app_production_runtime;

CREATE FUNCTION iam.school_native_begin(p_email text,p_school text,p_owner text,p_digest text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
BEGIN
 IF p_email IS NULL OR p_email<>lower(btrim(p_email)) OR length(p_email) NOT BETWEEN 3 AND 254
 OR p_school IS NULL OR length(btrim(p_school)) NOT BETWEEN 1 AND 160
 OR p_owner IS NULL OR length(btrim(p_owner)) NOT BETWEEN 1 AND 160
 OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('school-native:'||p_email,0));
 IF EXISTS(SELECT 1 FROM iam.account WHERE lower(email::text)=p_email) THEN RETURN false; END IF;
 -- Rate-limit mail to an address, including requests from different clients.
 IF EXISTS(SELECT 1 FROM iam.school_native_enrollment WHERE email=p_email AND requested_at>clock_timestamp()-interval '2 minutes') THEN RETURN false; END IF;
 INSERT INTO iam.school_native_enrollment(email,school_name,owner_name,token_digest,expires_at)
 VALUES(p_email,btrim(p_school),btrim(p_owner),p_digest,clock_timestamp()+interval '30 minutes')
 ON CONFLICT(email) DO UPDATE SET school_name=excluded.school_name,owner_name=excluded.owner_name,
 token_digest=excluded.token_digest,mfa_envelope=NULL,attempt_count=0,requested_at=clock_timestamp(),expires_at=excluded.expires_at;
 RETURN true;
END $fn$;

CREATE FUNCTION iam.school_native_enrollment_read(p_digest text)
RETURNS TABLE(email text,mfa_envelope text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
 UPDATE iam.school_native_enrollment e SET attempt_count=e.attempt_count+1
 WHERE e.token_digest=p_digest AND e.expires_at>clock_timestamp() AND e.attempt_count<30
 RETURNING e.email,e.mfa_envelope;
$fn$;

CREATE FUNCTION iam.school_native_enrollment_mfa(p_digest text,p_envelope text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
BEGIN
 IF p_envelope IS NULL OR p_envelope !~ '^[0-9a-f]{24}:[0-9a-f]{64}:[0-9a-f]{32}$' THEN RETURN false; END IF;
 UPDATE iam.school_native_enrollment SET mfa_envelope=p_envelope
 WHERE token_digest=p_digest AND expires_at>clock_timestamp() AND mfa_envelope IS NULL;
 RETURN FOUND;
END $fn$;

CREATE FUNCTION iam.school_native_complete(p_digest text,p_hash text,p_envelope text,p_counter bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,platform,tenancy,pg_temp AS $fn$
DECLARE e iam.school_native_enrollment%ROWTYPE; tid uuid:=gen_random_uuid(); aid uuid:=gen_random_uuid();
 eid uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid(); mid uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); bid uuid:=gen_random_uuid();
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^scrypt:32768:8:3:[0-9a-f]{32}:[0-9a-f]{64}$' OR p_counter IS NULL
 OR abs(p_counter-floor(extract(epoch from clock_timestamp())/30))>1 OR p_envelope IS NULL THEN RETURN false; END IF;
 SELECT * INTO e FROM iam.school_native_enrollment WHERE token_digest=p_digest AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('school-native:'||e.email,0));
 SELECT * INTO e FROM iam.school_native_enrollment WHERE token_digest=p_digest AND expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND OR e.mfa_envelope IS DISTINCT FROM p_envelope OR EXISTS(SELECT 1 FROM iam.account WHERE lower(email::text)=e.email) THEN RETURN false; END IF;
 INSERT INTO platform.tenant(tenant_id,slug,display_name,home_region,deployment_profile,database_binding,provisioning_status)
 VALUES(tid,'school-'||tid::text,e.school_name,'ap-southeast','regional-pooled','school-production','active');
 PERFORM set_config('app.tenant_id',tid::text,true);
 INSERT INTO tenancy.legal_entity(tenant_id,legal_entity_id,legal_name,country_code,default_currency)
 VALUES(tid,eid,e.school_name,'BD','BDT');
 INSERT INTO tenancy.campus(tenant_id,campus_id,legal_entity_id,code,name,time_zone)
 VALUES(tid,cid,eid,'MAIN','Main Campus','Asia/Dhaka');
 INSERT INTO iam.account(account_id,provider,provider_subject,email,assurance_level)
 VALUES(aid,'urn:ozzyl:school:identity',aid::text,e.email,'aal2');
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

CREATE FUNCTION iam.school_native_lookup(p_email text)
RETURNS TABLE(subject text,password_hash text,mfa_envelope text,email_verified boolean,disabled boolean,last_mfa_counter bigint,schools jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,iam,platform,tenancy,pg_temp AS $fn$
 WITH admitted AS (
 UPDATE iam.school_native_credential c SET
 attempt_count=CASE WHEN c.attempt_window<clock_timestamp()-interval '10 minutes' THEN 1 ELSE c.attempt_count+1 END,
 attempt_window=CASE WHEN c.attempt_window<clock_timestamp()-interval '10 minutes' THEN clock_timestamp() ELSE c.attempt_window END
 WHERE c.email=p_email AND (c.attempt_count<10 OR c.attempt_window<clock_timestamp()-interval '10 minutes')
 RETURNING c.account_id,c.password_hash,c.mfa_envelope,c.last_mfa_counter
 )
 SELECT a.provider_subject,c.password_hash,c.mfa_envelope,true,a.disabled_at IS NOT NULL,c.last_mfa_counter,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('tenantId',m.tenant_id,'campusId',m.campus_id,'name',t.display_name,'campus',camp.name))
 FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',a.provider_subject) m JOIN platform.tenant t USING(tenant_id)
 LEFT JOIN tenancy.campus camp ON camp.tenant_id=m.tenant_id AND camp.campus_id=m.campus_id WHERE t.provisioning_status='active'),'[]'::jsonb)
 FROM admitted c JOIN iam.account a USING(account_id)
 WHERE a.provider='urn:ozzyl:school:identity';
$fn$;

CREATE FUNCTION iam.school_native_admit_session(p_subject text,p_hash text,p_envelope text,p_counter bigint,
 p_session uuid,p_account uuid,p_tenant uuid,p_membership uuid,p_campus uuid,p_roles uuid[],p_issued timestamptz,p_expires timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,platform,pg_temp AS $fn$
BEGIN
 IF p_counter IS NULL OR abs(p_counter-floor(extract(epoch from clock_timestamp())/30))>1 THEN RETURN false; END IF;
 -- Hold the credential row lock until durable session registration commits.
 -- Password reset cannot race a login using the previous hash.
 UPDATE iam.school_native_credential c SET last_mfa_counter=p_counter,attempt_count=0,attempt_window=clock_timestamp()
 FROM iam.account a WHERE a.account_id=c.account_id AND a.account_id=p_account
 AND a.provider='urn:ozzyl:school:identity' AND a.provider_subject=p_subject AND a.disabled_at IS NULL
 AND c.password_hash=p_hash AND c.mfa_envelope=p_envelope AND c.last_mfa_counter<p_counter
 AND EXISTS(SELECT 1 FROM platform.tenant t WHERE t.tenant_id=p_tenant AND t.provisioning_status='active');
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN iam.register_browser_session(p_session,p_account,p_tenant,p_membership,p_campus,NULL,p_roles,'aal2',p_issued,p_expires);
END $fn$;

REVOKE ALL ON FUNCTION iam.school_native_begin(text,text,text,text),iam.school_native_enrollment_read(text),
 iam.school_native_enrollment_mfa(text,text),iam.school_native_complete(text,text,text,bigint),
 iam.school_native_lookup(text),iam.school_native_admit_session(text,text,text,bigint,uuid,uuid,uuid,uuid,uuid,uuid[],timestamptz,timestamptz) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION iam.school_native_begin(text,text,text,text),iam.school_native_enrollment_read(text),
 iam.school_native_enrollment_mfa(text,text),iam.school_native_complete(text,text,text,bigint),
 iam.school_native_lookup(text),iam.school_native_admit_session(text,text,text,bigint,uuid,uuid,uuid,uuid,uuid,uuid[],timestamptz,timestamptz) TO app_production_runtime;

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

  IF executable_security_definer_count <> 42 THEN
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

INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612030001_AUTH-09_native_school_owner','AUTH-09','Verified native owner provisioning and restricted credential admission') ON CONFLICT(migration_id) DO NOTHING;
