-- Password reset requires both the verified mailbox and the existing authenticator.
CREATE TABLE iam.school_native_password_reset (
 account_id uuid PRIMARY KEY REFERENCES iam.account(account_id),
 token_digest text NOT NULL UNIQUE CHECK(token_digest ~ '^[0-9a-f]{64}$'),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count>=0)
);
REVOKE ALL ON iam.school_native_password_reset FROM PUBLIC,app_runtime,app_production_runtime;

CREATE FUNCTION iam.school_native_reset_begin(p_email text,p_digest text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
DECLARE aid uuid;
BEGIN
 IF p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
 SELECT c.account_id INTO aid FROM iam.school_native_credential c JOIN iam.account a USING(account_id) WHERE c.email=p_email AND a.disabled_at IS NULL;
 IF aid IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('school-reset:'||aid::text,0));
 IF EXISTS(SELECT 1 FROM iam.school_native_password_reset WHERE account_id=aid AND requested_at>clock_timestamp()-interval '2 minutes') THEN RETURN false; END IF;
 INSERT INTO iam.school_native_password_reset(account_id,token_digest,expires_at) VALUES(aid,p_digest,clock_timestamp()+interval '30 minutes')
 ON CONFLICT(account_id) DO UPDATE SET token_digest=excluded.token_digest,requested_at=clock_timestamp(),expires_at=excluded.expires_at,attempt_count=0;
 RETURN true;
END $fn$;

CREATE FUNCTION iam.school_native_reset_read(p_digest text)
RETURNS TABLE(email text,mfa_envelope text,last_mfa_counter bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
 WITH admitted AS (
 UPDATE iam.school_native_password_reset r SET attempt_count=r.attempt_count+1
 WHERE r.token_digest=p_digest AND r.expires_at>clock_timestamp() AND r.attempt_count<10 RETURNING r.account_id)
 SELECT c.email,c.mfa_envelope,c.last_mfa_counter FROM admitted r JOIN iam.school_native_credential c USING(account_id)
 JOIN iam.account a USING(account_id) WHERE a.disabled_at IS NULL;
$fn$;

CREATE FUNCTION iam.school_native_reset_complete(p_digest text,p_hash text,p_envelope text,p_counter bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,iam,pg_temp AS $fn$
DECLARE aid uuid;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^scrypt:32768:8:3:[0-9a-f]{32}:[0-9a-f]{64}$' OR p_counter IS NULL OR abs(p_counter-floor(extract(epoch from clock_timestamp())/30))>1 THEN RETURN false; END IF;
 SELECT account_id INTO aid FROM iam.school_native_password_reset WHERE token_digest=p_digest AND expires_at>clock_timestamp() FOR UPDATE;
 IF aid IS NULL THEN RETURN false; END IF;
 UPDATE iam.school_native_credential c SET password_hash=p_hash,last_mfa_counter=p_counter,attempt_count=0,attempt_window=clock_timestamp()
 FROM iam.account a WHERE c.account_id=aid AND a.account_id=aid AND a.disabled_at IS NULL AND c.mfa_envelope=p_envelope AND c.last_mfa_counter<p_counter;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM iam.revoke_account_browser_sessions(aid,'native password reset');
 INSERT INTO iam.school_native_event(account_id,event_key) VALUES(aid,'password-reset');
 DELETE FROM iam.school_native_password_reset WHERE account_id=aid;
 RETURN true;
END $fn$;

REVOKE ALL ON FUNCTION iam.school_native_reset_begin(text,text),iam.school_native_reset_read(text),iam.school_native_reset_complete(text,text,text,bigint) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION iam.school_native_reset_begin(text,text),iam.school_native_reset_read(text),iam.school_native_reset_complete(text,text,text,bigint) TO app_production_runtime;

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

  IF executable_security_definer_count <> 49 THEN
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



INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612030003_AUTH-11_native_password_reset','AUTH-11','Mailbox and authenticator password reset, durable session revocation') ON CONFLICT(migration_id) DO NOTHING;
