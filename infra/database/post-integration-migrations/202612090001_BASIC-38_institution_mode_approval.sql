-- BASIC-38: Institution mode (school / alia_madrasa / qawmi_madrasa), UI locale (bn / en),
-- and owner-controlled approval mode (dual / solo) in campus branding configuration.
-- Preserves FORCE RLS, idempotency keys, revision CAS, audit trail, and exact runtime function grants.

CREATE OR REPLACE FUNCTION platform.basic_school_branding(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,integration_core,audit,pg_temp AS $fn$
DECLARE
  ctx record;
  school text;
  campus_name text;
  cfg jsonb;
  brand jsonb;
  revision bigint;
  old_logo uuid;
  new_logo uuid;
  logo_bytes bytea;
  logo_sha text;
  can_edit boolean;
  perm text;
  allowed boolean:=false;
  corr uuid:=gen_random_uuid();
  digest_value text;
  prior platform.operator_domain_command_receipt%ROWTYPE;
  result jsonb;
  f text;
  value text;
  inst_mode text;
  ui_locale text;
  approval_mode text;
  extra_keys text[];
BEGIN
  SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
  PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
  SELECT t.display_name,c.name INTO school,campus_name
  FROM platform.tenant t JOIN tenancy.campus c USING(tenant_id)
  WHERE t.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id AND t.provisioning_status='active';
  IF school IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;

  can_edit:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.setup')->>'allowed')::boolean,false);
  allowed:=can_edit;
  FOREACH perm IN ARRAY ARRAY['sis.office.register','attendance.take','attendance.daily.approve','academics.exam.manage','academics.exam.approve','academics.exam.question.write','billing.payment.verify','billing.fee.write','billing.invoice.write','billing.invoice.post'] LOOP
    IF NOT allowed THEN allowed:=COALESCE((iam.evaluate_browser_permission(p_session,perm)->>'allowed')::boolean,false); END IF;
  END LOOP;
  IF NOT allowed OR (p_action<>'list' AND NOT can_edit) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;

  IF p_action<>'list' THEN
    IF p_action<>'save' OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
      RETURN jsonb_build_object('ok',false,'reason','invalid');
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|school-basic-setup',0));
    digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
    SELECT * INTO prior FROM platform.operator_domain_command_receipt r
    WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id
      AND r.command_type='school.basic.branding' AND r.idempotency_key=p_key;
    IF FOUND THEN
      IF prior.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
      RETURN prior.response_body||jsonb_build_object('replayed',true);
    END IF;
  END IF;

  SELECT e.configuration INTO cfg FROM tenancy.entitlement e
  WHERE e.tenant_id=ctx.tenant_id AND e.entitlement_key='basic-v1:'||ctx.campus_id::text AND e.enabled;
  brand:=COALESCE(cfg->'printBranding','{}'::jsonb);
  revision:=COALESCE((brand->>'revision')::bigint,0);
  old_logo:=NULLIF(brand->>'logoId','')::uuid;

  IF p_action='list' THEN
    IF old_logo IS NOT NULL THEN
      SELECT i.jpeg_bytes,i.content_sha256 INTO logo_bytes,logo_sha
      FROM integration_core.basic_private_image i
      JOIN integration_core.document_object d USING(tenant_id,document_id)
      WHERE i.tenant_id=ctx.tenant_id AND i.document_id=old_logo
        AND d.object_key='postgres:basic-school-logo:'||ctx.campus_id::text||':'||old_logo::text;
      IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','unavailable'); END IF;
    END IF;
    RETURN jsonb_build_object(
      'ok',true,
      'school',school,
      'campus',campus_name,
      'canEdit',can_edit,
      'revision',revision,
      'address',COALESCE(brand->>'address',''),
      'phone',COALESCE(brand->>'phone',''),
      'email',COALESCE(brand->>'email',''),
      'schoolCode',COALESCE(brand->>'schoolCode',''),
      'motto',COALESCE(brand->>'motto',''),
      'palette',COALESCE(brand->>'palette','navy'),
      'inkSaver',COALESCE((brand->>'inkSaver')::boolean,false),
      'institutionMode',COALESCE(brand->>'institutionMode','school'),
      'uiLocale',COALESCE(brand->>'uiLocale','bn'),
      'approvalMode',COALESCE(brand->>'approvalMode','dual'),
      'logoId',old_logo,
      'logoJpeg',CASE WHEN logo_bytes IS NOT NULL THEN encode(logo_bytes,'base64') END,
      'logoSha256',logo_sha
    );
  END IF;

  SELECT array_agg(k) INTO extra_keys
  FROM jsonb_object_keys(p_payload) AS k
  WHERE k NOT IN ('revision','address','phone','email','schoolCode','motto','palette','inkSaver','logo','institutionMode','uiLocale','approvalMode');
  IF extra_keys IS NOT NULL
     OR NOT(p_payload ?& ARRAY['revision','address','phone','email','schoolCode','motto','palette','inkSaver','logo'])
     OR COALESCE(p_payload->>'revision','') !~ '^[0-9]{1,12}$' THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid');
  END IF;
  IF (p_payload->>'revision')::bigint<>revision THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;

  FOREACH f IN ARRAY ARRAY['address','phone','email','schoolCode','motto'] LOOP
    value:=p_payload->>f;
    IF jsonb_typeof(p_payload->f) IS DISTINCT FROM 'string'
       OR length(value)>(CASE f WHEN 'address' THEN 240 WHEN 'motto' THEN 100 WHEN 'email' THEN 120 WHEN 'phone' THEN 40 ELSE 40 END)
       OR value ~ '[[:cntrl:]]' THEN
      RETURN jsonb_build_object('ok',false,'reason','invalid');
    END IF;
  END LOOP;
  IF COALESCE(p_payload->>'palette','') NOT IN('navy','green','maroon','slate')
     OR jsonb_typeof(p_payload->'inkSaver') IS DISTINCT FROM 'boolean' THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid');
  END IF;
  IF p_payload->>'email'<>'' AND p_payload->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid');
  END IF;

  inst_mode:=COALESCE(NULLIF(p_payload->>'institutionMode',''), COALESCE(brand->>'institutionMode','school'));
  ui_locale:=COALESCE(NULLIF(p_payload->>'uiLocale',''), COALESCE(brand->>'uiLocale','bn'));
  approval_mode:=COALESCE(NULLIF(p_payload->>'approvalMode',''), COALESCE(brand->>'approvalMode','dual'));
  IF inst_mode NOT IN ('school','alia_madrasa','qawmi_madrasa')
     OR ui_locale NOT IN ('bn','en')
     OR approval_mode NOT IN ('dual','solo') THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid');
  END IF;

  new_logo:=old_logo;
  IF jsonb_typeof(p_payload->'logo')='null' THEN
    new_logo:=NULL;
  ELSIF jsonb_typeof(p_payload->'logo')='string' THEN
    IF p_payload->>'logo'<>'keep' THEN
      IF length(p_payload->>'logo') NOT BETWEEN 24 AND 273068 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
      logo_bytes:=decode(p_payload->>'logo','base64');
      IF octet_length(logo_bytes) NOT BETWEEN 16 AND 204800
         OR substring(logo_bytes from 1 for 3)<>decode('ffd8ff','hex')
         OR substring(logo_bytes from octet_length(logo_bytes)-1 for 2)<>decode('ffd9','hex') THEN
        RETURN jsonb_build_object('ok',false,'reason','invalid');
      END IF;
      new_logo:=gen_random_uuid();
      INSERT INTO integration_core.document_object(tenant_id,document_id,object_key,content_type,scan_status)
      VALUES(ctx.tenant_id,new_logo,'postgres:basic-school-logo:'||ctx.campus_id::text||':'||new_logo::text,'image/jpeg','pending');
      INSERT INTO integration_core.basic_private_image(tenant_id,document_id,jpeg_bytes,content_sha256)
      VALUES(ctx.tenant_id,new_logo,logo_bytes,encode(public.digest(logo_bytes,'sha256'),'hex'));
    END IF;
  ELSE
    RETURN jsonb_build_object('ok',false,'reason','invalid');
  END IF;

  brand:=(p_payload-'logo'-'revision')||jsonb_build_object(
    'logoId',new_logo,
    'revision',revision+1,
    'institutionMode',inst_mode,
    'uiLocale',ui_locale,
    'approvalMode',approval_mode
  );
  INSERT INTO tenancy.entitlement(tenant_id,entitlement_key,enabled,configuration)
  VALUES(ctx.tenant_id,'basic-v1:'||ctx.campus_id::text,true,jsonb_build_object('printBranding',brand))
  ON CONFLICT(tenant_id,entitlement_key) DO UPDATE
    SET enabled=true,
        configuration=tenancy.entitlement.configuration||EXCLUDED.configuration,
        updated_at=clock_timestamp();

  IF old_logo IS NOT NULL AND old_logo IS DISTINCT FROM new_logo THEN
    DELETE FROM integration_core.basic_private_image i
    USING integration_core.document_object d
    WHERE i.tenant_id=ctx.tenant_id AND i.document_id=old_logo
      AND d.tenant_id=i.tenant_id AND d.document_id=i.document_id
      AND d.object_key='postgres:basic-school-logo:'||ctx.campus_id::text||':'||old_logo::text;
  END IF;

  result:=jsonb_build_object(
    'ok',true,
    'revision',revision+1,
    'logoId',new_logo,
    'institutionMode',inst_mode,
    'uiLocale',ui_locale,
    'approvalMode',approval_mode,
    'replayed',false
  );
  INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
  VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,'school.basic.branding',p_key,digest_value,ctx.campus_id,result,corr);
  INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
  VALUES(ctx.tenant_id,ctx.account_id,'school.basic.branding','campus',ctx.campus_id::text,corr::text,
    jsonb_build_object('revision',revision+1,'logoId',new_logo,'previousLogoId',old_logo,'institutionMode',inst_mode,'uiLocale',ui_locale,'approvalMode',approval_mode));
  RETURN result;
EXCEPTION
  WHEN invalid_text_representation OR invalid_parameter_value OR numeric_value_out_of_range THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid');
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;

REVOKE ALL ON FUNCTION platform.basic_school_branding(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_school_branding(uuid,text,jsonb,text) TO app_production_runtime;

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612090001_BASIC-38_institution_mode_approval','BASIC-38','Institution mode, UI locale, and solo/dual approval mode in school branding settings')
ON CONFLICT(migration_id) DO NOTHING;
