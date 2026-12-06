-- BASIC-28: optional institutional grading policy catalogue, never bound automatically to historic exams.
-- Canonical gradebook parent, categories and scale are reused; no duplicate grade calculation master.
CREATE TABLE gradebook.school_grading_policy_config (
  tenant_id uuid NOT NULL,
  policy_version_id uuid NOT NULL,
  config jsonb NOT NULL CHECK(jsonb_typeof(config)='object'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(tenant_id,policy_version_id),
  FOREIGN KEY(tenant_id,policy_version_id)
    REFERENCES gradebook.grading_policy_version(tenant_id,policy_version_id)
);
ALTER TABLE gradebook.school_grading_policy_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE gradebook.school_grading_policy_config FORCE ROW LEVEL SECURITY;
CREATE POLICY school_grade_config_tenant ON gradebook.school_grading_policy_config
  USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
REVOKE ALL ON gradebook.school_grading_policy_config FROM PUBLIC,app_runtime,app_production_runtime;

CREATE FUNCTION gradebook.reject_school_grading_policy_config_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gradebook,pg_temp AS $block$
BEGIN RAISE EXCEPTION 'school grading policy versions are immutable'; END $block$;
REVOKE ALL ON FUNCTION gradebook.reject_school_grading_policy_config_mutation() FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER school_grading_config_append_only
BEFORE UPDATE OR DELETE ON gradebook.school_grading_policy_config
FOR EACH ROW EXECUTE FUNCTION gradebook.reject_school_grading_policy_config_mutation();

-- Protect the canonical category and scale rows of published *school-config*
-- versions. Existing Basic raw-exam and other gradebook policy semantics are untouched.
CREATE FUNCTION gradebook.reject_published_school_grading_child_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gradebook,pg_temp AS $block$
BEGIN
 IF EXISTS(
  SELECT 1 FROM gradebook.grading_policy_version v
  WHERE v.tenant_id=OLD.tenant_id AND v.policy_version_id=OLD.policy_version_id
   AND v.policy_key LIKE 'school-config:%' AND v.publication_state='published'
 ) THEN RAISE EXCEPTION 'published school grading category or scale is immutable'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $block$;
REVOKE ALL ON FUNCTION gradebook.reject_published_school_grading_child_mutation()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER published_school_category_immutable
 BEFORE UPDATE OR DELETE ON gradebook.assessment_category
 FOR EACH ROW EXECUTE FUNCTION gradebook.reject_published_school_grading_child_mutation();
CREATE TRIGGER published_school_grade_scale_immutable
 BEFORE UPDATE OR DELETE ON gradebook.grade_scale_level
 FOR EACH ROW EXECUTE FUNCTION gradebook.reject_published_school_grading_child_mutation();

-- Preserve every existing admitted operator command.
DO $receipt$ DECLARE check_def text; old_expr text; BEGIN
 SELECT pg_get_constraintdef(oid) INTO check_def FROM pg_constraint
 WHERE conrelid='platform.operator_domain_command_receipt'::regclass
  AND conname='operator_domain_command_receipt_command_type_check' AND contype='c';
 IF check_def IS NULL OR check_def NOT LIKE 'CHECK (%' THEN
  RAISE EXCEPTION 'operator command constraint missing'; END IF;
 IF check_def LIKE '%academics.grade-policy.publish%' THEN RETURN; END IF;
 old_expr:=substring(check_def FROM 8 FOR length(check_def)-8);
 EXECUTE 'ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check';
 EXECUTE format('ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK ((%s) OR command_type=%L)',old_expr,'academics.grade-policy.publish');
END $receipt$;

CREATE FUNCTION platform.basic_school_grading_policy(
 p_session uuid,p_action text,p_payload jsonb,p_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,platform,iam,tenancy,gradebook,audit,pg_temp AS $fn$
DECLARE
 ctx record; code_value text; mode_value text; name_value text; missing_value text;
 config_value jsonb; components jsonb; bands jsonb; item jsonb; item_code text;
 band_label text; last_min numeric:=-1; current_min numeric; weight_sum numeric:=0;
 score_point numeric; last_version bigint; new_version bigint; component_count int;
 rule_count int; codes text[]:=ARRAY[]::text[]; labels text[]:=ARRAY[]::text[];
 previous platform.operator_domain_command_receipt%ROWTYPE; digest_value text; evidence uuid;
 result jsonb; corr uuid:=gen_random_uuid(); rows_json jsonb; cfg gradebook.school_grading_policy_config%ROWTYPE;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF ctx.assurance_level<>'aal2' AND NOT iam.is_native_school_owner_session(p_session)
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false)
 THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 IF NOT EXISTS(SELECT 1 FROM tenancy.campus WHERE tenant_id=ctx.tenant_id AND campus_id=ctx.campus_id)
 THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF (SELECT count(*) FROM tenancy.campus WHERE tenant_id=ctx.tenant_id)<>1
 THEN RETURN jsonb_build_object('ok',false,'reason','tenant-admin-required'); END IF;
 IF p_action='list' THEN
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
   'code',r.config->>'code','version',v.version_label::bigint,'id',v.policy_version_id,
   'publishedAt',v.created_at,'config',r.config) ORDER BY v.created_at DESC),'[]'::jsonb)
  INTO rows_json
  FROM (
   SELECT v.* FROM gradebook.grading_policy_version v
   WHERE v.tenant_id=ctx.tenant_id AND v.policy_key LIKE 'school-config:%'
   ORDER BY v.created_at DESC LIMIT 100
  ) v JOIN gradebook.school_grading_policy_config r
  ON r.tenant_id=v.tenant_id AND r.policy_version_id=v.policy_version_id;
  RETURN jsonb_build_object('ok',true,'policies',rows_json);
 END IF;
 IF p_action<>'publish' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
  OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>9
  OR NOT(p_payload ?& ARRAY['code','name','mode','missing','decimals','components','bands','optionalBonus','expectedVersion'])
  OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF jsonb_typeof(p_payload->'code')<>'string' OR jsonb_typeof(p_payload->'name')<>'string'
   OR jsonb_typeof(p_payload->'mode')<>'string' OR jsonb_typeof(p_payload->'missing')<>'string'
   OR jsonb_typeof(p_payload->'decimals')<>'number' OR jsonb_typeof(p_payload->'expectedVersion')<>'number'
   OR jsonb_typeof(p_payload->'components')<>'array' OR jsonb_typeof(p_payload->'bands')<>'array'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 code_value:=p_payload->>'code';name_value:=btrim(p_payload->>'name');
 mode_value:=p_payload->>'mode';missing_value:=p_payload->>'missing';
 IF code_value !~ '^[A-Z][A-Z0-9_-]{1,19}$'
   OR length(name_value) NOT BETWEEN 1 AND 120
   OR mode_value NOT IN('numeric','qualitative')
   OR missing_value NOT IN('incomplete','zero')
   OR (p_payload->>'decimals') NOT IN('0','1','2')
   OR (p_payload->>'expectedVersion') !~ '^(0|[1-9][0-9]{0,11})$'
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 components:=p_payload->'components';bands:=p_payload->'bands';
 component_count:=jsonb_array_length(components);rule_count:=jsonb_array_length(bands);
 IF component_count NOT BETWEEN 1 AND 8 OR rule_count NOT BETWEEN 1 AND 20
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(components) LOOP
  IF jsonb_typeof(item)<>'object'
    OR (SELECT count(*) FROM jsonb_object_keys(item))<>4
    OR NOT(item ?& ARRAY['code','label','weight','minimumPass'])
    OR jsonb_typeof(item->'code')<>'string' OR jsonb_typeof(item->'label')<>'string'
    OR jsonb_typeof(item->'weight')<>'number' OR jsonb_typeof(item->'minimumPass')<>'number'
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  item_code:=item->>'code';
  IF item_code !~ '^[A-Z][A-Z0-9_-]{1,19}$'
   OR item_code=ANY(codes) OR length(btrim(item->>'label')) NOT BETWEEN 1 AND 100
   OR (item->>'weight')::numeric<=0 OR (item->>'weight')::numeric>100
   OR (item->>'minimumPass')::numeric NOT BETWEEN 0 AND 100
    OR (item->>'weight')::numeric*100<>trunc((item->>'weight')::numeric*100)
    OR (item->>'minimumPass')::numeric*100<>trunc((item->>'minimumPass')::numeric*100)
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  codes:=array_append(codes,item_code);
  weight_sum:=weight_sum+(item->>'weight')::numeric;
 END LOOP;
 IF weight_sum<>100 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(bands) LOOP
  IF jsonb_typeof(item)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(item))<>4
   OR NOT(item ?& ARRAY['label','minPercent','passing','gradePoint'])
   OR jsonb_typeof(item->'label')<>'string' OR jsonb_typeof(item->'minPercent')<>'number'
   OR jsonb_typeof(item->'passing')<>'boolean'
   OR jsonb_typeof(item->'gradePoint') NOT IN('number','null')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  band_label:=btrim(item->>'label');current_min:=(item->>'minPercent')::numeric;
  IF length(band_label) NOT BETWEEN 1 AND 50 OR band_label=ANY(labels)
   OR current_min NOT BETWEEN 0 AND 100 OR current_min<=last_min
    OR current_min*100<>trunc(current_min*100)
   OR (mode_value='numeric' AND
     (jsonb_typeof(item->'gradePoint')<>'number' OR (item->>'gradePoint')::numeric NOT BETWEEN 0 AND 10))
   OR (mode_value='qualitative' AND jsonb_typeof(item->'gradePoint')<>'null')
  THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  IF last_min=-1 AND current_min<>0 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  last_min:=current_min;labels:=array_append(labels,band_label);
 END LOOP;
 IF jsonb_typeof(p_payload->'optionalBonus') NOT IN('object','null')
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF jsonb_typeof(p_payload->'optionalBonus')='object' THEN
   item:=p_payload->'optionalBonus';
   IF mode_value<>'numeric' OR (SELECT count(*) FROM jsonb_object_keys(item))<>2
    OR NOT(item ?& ARRAY['threshold','cap'])
    OR jsonb_typeof(item->'threshold')<>'number' OR jsonb_typeof(item->'cap')<>'number'
    OR (item->>'threshold')::numeric NOT BETWEEN 0 AND 10
    OR (item->>'cap')::numeric NOT BETWEEN 0 AND 10
   THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|school-grading|'||code_value,0));
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r
 WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id
  AND r.campus_id=ctx.campus_id AND r.command_type='academics.grade-policy.publish'
  AND r.idempotency_key=p_key;
 IF FOUND THEN
   IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   RETURN previous.response_body||jsonb_build_object('replayed',true);
 END IF;
 SELECT COALESCE(max(v.version_label::bigint),0) INTO last_version
 FROM gradebook.grading_policy_version v
 WHERE v.tenant_id=ctx.tenant_id AND v.policy_key='school-config:'||code_value;
 IF last_version<>(p_payload->>'expectedVersion')::bigint
 THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 new_version:=last_version+1;
 INSERT INTO gradebook.grading_policy_version(
  tenant_id,policy_key,version_label,calculation_mode,missing_score_treatment,
  rounding_decimals,publication_state
 ) VALUES(ctx.tenant_id,'school-config:'||code_value,new_version::text,
  CASE WHEN mode_value='numeric' THEN 'traditional' ELSE 'standards' END,
  CASE WHEN missing_value='zero' THEN 'zero' ELSE 'exclude' END,
  (p_payload->>'decimals')::integer,'published') RETURNING policy_version_id INTO evidence;
 INSERT INTO gradebook.assessment_category(
   tenant_id,policy_version_id,category_code,category_label,weight_percent
 ) SELECT ctx.tenant_id,evidence,entry.value->>'code',entry.value->>'label',(entry.value->>'weight')::numeric
   FROM jsonb_array_elements(components) AS entry(value);
 INSERT INTO gradebook.grade_scale_level(
  tenant_id,policy_version_id,level_label,minimum_percent,maximum_percent,grade_point,passing
 ) SELECT ctx.tenant_id,evidence,b.value->>'label',
  (b.value->>'minPercent')::numeric,
  COALESCE((lead((b.value->>'minPercent')::numeric) OVER(ORDER BY b.ordinality))-0.0001,100),
  (b.value->>'gradePoint')::numeric,(b.value->>'passing')::boolean
 FROM jsonb_array_elements(bands) WITH ORDINALITY AS b(value,ordinality);
 config_value:=p_payload-'expectedVersion';
 INSERT INTO gradebook.school_grading_policy_config(
   tenant_id,policy_version_id,config,created_by
 ) VALUES(ctx.tenant_id,evidence,config_value,ctx.account_id);
 result:=jsonb_build_object('ok',true,'id',evidence,'code',code_value,
   'version',new_version,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(
  tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,
  idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id
 ) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,
   'academics.grade-policy.publish',p_key,digest_value,evidence,result,corr);
 INSERT INTO audit.audit_event(
  tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata
 ) VALUES(ctx.tenant_id,ctx.account_id,'academics.grade-policy.publish','grading_policy',
  evidence::text,corr::text,jsonb_build_object('code',code_value,'version',new_version,
  'campusId',ctx.campus_id,'mode',mode_value));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR numeric_value_out_of_range
 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_school_grading_policy(uuid,text,jsonb,text)
 FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_school_grading_policy(uuid,text,jsonb,text)
 TO app_production_runtime;

-- Canonical production credential count increases by exactly one signed function (53 -> 54).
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

  IF executable_security_definer_count <> 54 THEN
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
VALUES('202612060003_BASIC-28_school_grading_policies','BASIC-28',
 'Institution-configurable immutable grading policy templates; no historical exam rebinding')
ON CONFLICT(migration_id) DO NOTHING;
