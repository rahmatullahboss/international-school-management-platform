-- BASIC-29: explicit, version-checked S05 exam grading-policy *selection only*.
-- No grades, marks, assessments or published exam rows are rewritten. Until a
-- future calculated-marks release, selection is planning metadata, not active grading.
CREATE TABLE academics.basic_exam_grading_policy_selection (
  tenant_id uuid NOT NULL,
  exam_id uuid NOT NULL,
  policy_version_id uuid NOT NULL,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 999999999999),
  selected_by uuid NOT NULL,
  selected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id,exam_id),
  FOREIGN KEY (tenant_id,exam_id)
    REFERENCES academics.basic_exam(tenant_id,exam_id),
  FOREIGN KEY (tenant_id,policy_version_id)
    REFERENCES gradebook.grading_policy_version(tenant_id,policy_version_id)
);
CREATE TABLE academics.basic_exam_grading_policy_history (
  tenant_id uuid NOT NULL,
  exam_id uuid NOT NULL,
  revision bigint NOT NULL CHECK (revision>0),
  policy_version_id uuid NOT NULL,
  selected_by uuid NOT NULL,
  selected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id,exam_id,revision),
  FOREIGN KEY (tenant_id,exam_id)
    REFERENCES academics.basic_exam(tenant_id,exam_id),
  FOREIGN KEY (tenant_id,policy_version_id)
    REFERENCES gradebook.grading_policy_version(tenant_id,policy_version_id)
);
DO $guard$ DECLARE n text; BEGIN
 FOREACH n IN ARRAY ARRAY['basic_exam_grading_policy_selection',
                        'basic_exam_grading_policy_history'] LOOP
  EXECUTE format('ALTER TABLE academics.%I ENABLE ROW LEVEL SECURITY',n);
  EXECUTE format('ALTER TABLE academics.%I FORCE ROW LEVEL SECURITY',n);
  EXECUTE format(
   'CREATE POLICY tenant_policy ON academics.%I USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',n);
  EXECUTE format('REVOKE ALL ON academics.%I FROM PUBLIC,app_runtime,app_production_runtime',n);
 END LOOP;
END $guard$;

CREATE FUNCTION academics.reject_basic_exam_policy_history_mutation()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,academics,pg_temp AS $immutable$
BEGIN RAISE EXCEPTION 'basic exam grading selection history is immutable'; END $immutable$;
REVOKE ALL ON FUNCTION academics.reject_basic_exam_policy_history_mutation()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_exam_grade_history_append_only BEFORE UPDATE OR DELETE
ON academics.basic_exam_grading_policy_history FOR EACH ROW
EXECUTE FUNCTION academics.reject_basic_exam_policy_history_mutation();

-- Only a draft without prepared gradebook assessment may have its policy selection
-- changed. Signed function handles authentication; no runtime table writes.
CREATE FUNCTION academics.reject_basic_exam_published_policy_mutation()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,academics,gradebook,pg_temp AS $published$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM academics.basic_exam ex
   WHERE ex.tenant_id=OLD.tenant_id AND ex.exam_id=OLD.exam_id
     AND ex.state='draft' AND ex.reporting_period_id IS NULL
 ) OR EXISTS (
   SELECT 1 FROM academics.basic_exam_subject b
   WHERE b.tenant_id=OLD.tenant_id AND b.exam_id=OLD.exam_id AND b.assessment_id IS NOT NULL
 ) THEN RAISE EXCEPTION 'exam policy selection locked'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $published$;
REVOKE ALL ON FUNCTION academics.reject_basic_exam_published_policy_mutation()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER basic_exam_grade_selection_draft_only BEFORE UPDATE OR DELETE
ON academics.basic_exam_grading_policy_selection FOR EACH ROW
EXECUTE FUNCTION academics.reject_basic_exam_published_policy_mutation();

-- Extend existing operator receipt constraint without losing admitted commands.
DO $receipt$ DECLARE check_def text; old_expr text; BEGIN
 SELECT pg_get_constraintdef(oid) INTO check_def FROM pg_constraint
 WHERE conrelid='platform.operator_domain_command_receipt'::regclass
   AND conname='operator_domain_command_receipt_command_type_check' AND contype='c';
 IF check_def IS NULL OR check_def NOT LIKE 'CHECK (%' THEN
   RAISE EXCEPTION 'operator receipt constraint missing'; END IF;
 IF check_def LIKE '%academics.exam.grade-policy.select%' THEN RETURN; END IF;
 old_expr:=substring(check_def FROM 8 FOR length(check_def)-8);
 EXECUTE 'ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check';
 EXECUTE format(
 'ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK ((%s) OR command_type=%L)',
 old_expr,'academics.exam.grade-policy.select');
END $receipt$;

CREATE FUNCTION platform.basic_exam_grading_policy(
 p_session uuid, p_action text, p_payload jsonb, p_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,platform,iam,academics,gradebook,tenancy,audit,pg_temp AS $fn$
DECLARE
 ctx record; exam_value uuid; requested_policy uuid; current_policy uuid;
 current_revision bigint:=0; expected_revision bigint;
 ex academics.basic_exam%ROWTYPE; prior platform.operator_domain_command_receipt%ROWTYPE;
 digest_value text; answer jsonb; corr uuid:=gen_random_uuid(); policy_config jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 IF NOT COALESCE((iam.evaluate_browser_permission(p_session,'academics.exam.manage')->>'allowed')::boolean,false)
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action NOT IN ('read','select') OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF p_action='read' AND
   ((SELECT count(*) FROM jsonb_object_keys(p_payload))<>1 OR NOT(p_payload ? 'examId'))
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF p_action='select' AND
   ((SELECT count(*) FROM jsonb_object_keys(p_payload))<>3 OR
     NOT(p_payload ?& ARRAY['examId','policyId','expectedVersion']))
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF (p_payload->>'examId') IS NULL OR (p_payload->>'examId') !~
 '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 exam_value:=(p_payload->>'examId')::uuid;
 SELECT e.* INTO ex FROM academics.basic_exam e
 JOIN academics.class_section s USING(tenant_id,section_id)
 WHERE e.tenant_id=ctx.tenant_id AND e.exam_id=exam_value
 AND s.campus_id=ctx.campus_id FOR UPDATE OF e;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 SELECT b.policy_version_id,b.revision INTO current_policy,current_revision
 FROM academics.basic_exam_grading_policy_selection b
 WHERE b.tenant_id=ctx.tenant_id AND b.exam_id=exam_value;
 current_revision:=COALESCE(current_revision,0);
 IF p_action='read' THEN
  RETURN jsonb_build_object('ok',true,'examId',exam_value,
   'examState',ex.state,'prepared',ex.reporting_period_id IS NOT NULL,
   'version',current_revision,'policyId',current_policy,
   'mode','planning-only',
   'available',CASE WHEN ex.state='draft' AND ex.reporting_period_id IS NULL THEN
     COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id',v.policy_version_id,'code',c.config->>'code','name',c.config->>'name',
      'version',v.version_label::bigint,'mode',c.config->>'mode')
      ORDER BY v.created_at DESC)
      FROM gradebook.grading_policy_version v
      JOIN gradebook.school_grading_policy_config c USING(tenant_id,policy_version_id)
      WHERE v.tenant_id=ctx.tenant_id AND v.publication_state='published'
        AND v.policy_key LIKE 'school-config:%'),'[]'::jsonb)
    ELSE '[]'::jsonb END);
 END IF;
 -- Original verified native Owner can select their own school policy at AAL1.
 -- All other sessions continue to require AAL2; the exam.manage grant above
 -- and tenant/campus/immutable receipt checks remain mandatory.
 IF ctx.assurance_level<>'aal2' AND NOT iam.is_native_school_owner_session(p_session)
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
  OR jsonb_typeof(p_payload->'policyId') IS DISTINCT FROM 'string'
  OR (p_payload->>'policyId') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  OR jsonb_typeof(p_payload->'expectedVersion') IS DISTINCT FROM 'number'
  OR (p_payload->>'expectedVersion') !~ '^(0|[1-9][0-9]{0,11})$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 requested_policy:=(p_payload->>'policyId')::uuid;
 expected_revision:=(p_payload->>'expectedVersion')::bigint;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO prior FROM platform.operator_domain_command_receipt
 WHERE tenant_id=ctx.tenant_id AND membership_id=ctx.membership_id
  AND campus_id=ctx.campus_id AND command_type='academics.exam.grade-policy.select'
  AND idempotency_key=p_key;
 IF FOUND THEN
  IF prior.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
  RETURN prior.response_body||jsonb_build_object('replayed',true);
 END IF;
 IF ex.state<>'draft' OR ex.reporting_period_id IS NOT NULL OR EXISTS(
  SELECT 1 FROM academics.basic_exam_subject b WHERE b.tenant_id=ctx.tenant_id
   AND b.exam_id=exam_value AND b.assessment_id IS NOT NULL
 ) THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 IF current_revision<>expected_revision
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 SELECT c.config INTO policy_config FROM gradebook.school_grading_policy_config c
 JOIN gradebook.grading_policy_version v USING(tenant_id,policy_version_id)
 WHERE c.tenant_id=ctx.tenant_id AND c.policy_version_id=requested_policy
  AND v.publication_state='published' AND v.policy_key LIKE 'school-config:%';
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF current_revision=0 THEN
  INSERT INTO academics.basic_exam_grading_policy_selection(
    tenant_id,exam_id,policy_version_id,revision,selected_by
  ) VALUES(ctx.tenant_id,exam_value,requested_policy,1,ctx.account_id);
 ELSE
  UPDATE academics.basic_exam_grading_policy_selection
   SET policy_version_id=requested_policy,revision=current_revision+1,
       selected_by=ctx.account_id,selected_at=clock_timestamp()
  WHERE tenant_id=ctx.tenant_id AND exam_id=exam_value;
 END IF;
 INSERT INTO academics.basic_exam_grading_policy_history(
  tenant_id,exam_id,revision,policy_version_id,selected_by
 ) VALUES(ctx.tenant_id,exam_value,current_revision+1,requested_policy,ctx.account_id);
 answer:=jsonb_build_object('ok',true,'examId',exam_value,
   'version',current_revision+1,'policyId',requested_policy,
   'mode','planning-only','replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(
  tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,
  idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id
 ) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,
   'academics.exam.grade-policy.select',p_key,digest_value,exam_value,answer,corr);
 INSERT INTO audit.audit_event(
  tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata
 ) VALUES(ctx.tenant_id,ctx.account_id,'academics.exam.grade-policy.select',
  'exam',exam_value::text,corr::text,jsonb_build_object(
   'policyId',requested_policy,'version',current_revision+1,'planningOnly',true));
 RETURN answer;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_exam_grading_policy(uuid,text,jsonb,text)
 FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_exam_grading_policy(uuid,text,jsonb,text)
 TO app_production_runtime;

-- Runtime SECURITY DEFINER allowlist: one new reviewed signed function (54 to 55).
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

  IF executable_security_definer_count <> 55 THEN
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

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612060004_BASIC-29_exam_policy_binding','BASIC-29',
  'Draft-only exam grading policy metadata with tenant CAS and immutable history')
ON CONFLICT(migration_id) DO NOTHING;
