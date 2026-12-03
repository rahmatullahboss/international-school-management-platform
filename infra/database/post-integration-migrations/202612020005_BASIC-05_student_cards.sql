-- BASIC-05: private student photo + ID card from the canonical student roster.
-- No additional student master and no public image URL. Small photos are stored
-- transactionally beside the canonical document metadata while private R2 write
-- provisioning remains unavailable. No claim of external malware-scan clearance.
ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept',
 'admissions.application.applicant.convert','finance.bank-line.reconcile','support.break-glass.request',
 'sis.office.student.register','sis.office.student.correct','finance.cash.collect','finance.cash.open','finance.cash.close',
 'finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle',
 'finance.fee.item','finance.fee.schedule','finance.fee.generate','finance.fee.post','finance.fee.opening',
 'attendance.daily.save','attendance.daily.submit','attendance.daily.correct.request','attendance.daily.correct.approve',
 'sis.office.student.photo'
));
CREATE TABLE integration_core.basic_private_image (
 tenant_id uuid NOT NULL, document_id uuid NOT NULL, jpeg_bytes bytea NOT NULL,
 content_sha256 text NOT NULL,
 PRIMARY KEY(tenant_id,document_id),
 FOREIGN KEY(tenant_id,document_id) REFERENCES integration_core.document_object(tenant_id,document_id),
 CHECK(octet_length(jpeg_bytes) BETWEEN 16 AND 204800),
 CHECK(substring(jpeg_bytes from 1 for 3)=decode('ffd8ff','hex') AND substring(jpeg_bytes from octet_length(jpeg_bytes)-1 for 2)=decode('ffd9','hex')),
 CHECK(content_sha256=encode(public.digest(jpeg_bytes,'sha256'),'hex'))
);
ALTER TABLE integration_core.basic_private_image ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_core.basic_private_image FORCE ROW LEVEL SECURITY;
CREATE POLICY basic_private_image_scope ON integration_core.basic_private_image USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
REVOKE ALL ON integration_core.basic_private_image FROM PUBLIC,app_runtime,app_production_runtime;
-- Existing profile documents are the authoritative binding. If legacy duplicate
-- active student-photo links exist, migration intentionally fails for reconciliation.
CREATE UNIQUE INDEX basic_one_current_student_photo ON student_lifecycle.profile_document(tenant_id,profile_id)
 WHERE profile_kind='student' AND document_type='student-photo' AND valid_to IS NULL;
CREATE FUNCTION platform.basic_student_cards(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,student_lifecycle,academics,people,integration_core,audit,pg_temp AS $fn$
DECLARE ctx record; school text; campus_name text; zone text; today date; section_value uuid; student_value uuid; photo_value uuid; expected uuid; photo_bytes bytea; photo_sha text; previous platform.operator_domain_command_receipt%ROWTYPE; digest_value text; doc_value uuid; corr uuid:=gen_random_uuid(); result jsonb; total integer; cards jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF NOT COALESCE((iam.evaluate_browser_permission(p_session,'sis.office.register')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 SELECT t.display_name,c.name,c.time_zone INTO school,campus_name,zone FROM platform.tenant t JOIN tenancy.campus c USING(tenant_id) WHERE t.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id AND t.provisioning_status='active';
 IF school IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 section_value:=NULLIF(p_payload->>'sectionId','')::uuid;
 student_value:=NULLIF(p_payload->>'studentId','')::uuid;
 IF section_value IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF NOT EXISTS(SELECT 1 FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.publication_state='published') THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF p_action='list' THEN
   SELECT count(*),COALESCE(jsonb_agg(to_jsonb(q) ORDER BY q.roll NULLS LAST,q."studentNumber",q."studentId"),'[]') INTO total,cards FROM (
    SELECT sp.student_profile_id AS "studentId",concat_ws(' ',n.given_name,n.family_name) AS name,i.identifier_value::text AS "studentNumber",r.roll_number AS roll,s.section_title AS section,y.year_name AS year,d.document_id AS "photoId",im.document_id IS NOT NULL AS "photoReady"
    FROM academics.section_roster r JOIN academics.class_section s USING(tenant_id,section_id) JOIN academics.academic_year y USING(tenant_id,academic_year_id)
    JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id)
    JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id
    LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
    LEFT JOIN LATERAL(SELECT pi.identifier_value FROM student_lifecycle.profile_identifier pi WHERE pi.tenant_id=sp.tenant_id AND pi.profile_kind='student' AND pi.profile_id=sp.student_profile_id AND (pi.campus_id IS NULL OR pi.campus_id=ctx.campus_id) AND pi.effective_to IS NULL ORDER BY (pi.identifier_type='school-student-number') DESC,pi.effective_from DESC,pi.profile_identifier_id LIMIT 1) i ON true
    LEFT JOIN student_lifecycle.profile_document d ON d.tenant_id=sp.tenant_id AND d.profile_kind='student' AND d.profile_id=sp.student_profile_id AND d.document_type='student-photo' AND d.valid_to IS NULL AND (d.valid_from IS NULL OR d.valid_from<=today)
    LEFT JOIN integration_core.basic_private_image im ON im.tenant_id=d.tenant_id AND im.document_id=d.document_id
    WHERE r.tenant_id=ctx.tenant_id AND r.section_id=section_value AND r.left_on IS NULL AND r.joined_on<=today AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL AND e.effective_from<=today AND sp.status='active' AND (student_value IS NULL OR sp.student_profile_id=student_value)
    ORDER BY r.roll_number NULLS LAST,sp.student_profile_id LIMIT 501
   ) q;
   IF total>500 THEN RETURN jsonb_build_object('ok',false,'reason','card-batch-limit'); END IF;
   IF student_value IS NOT NULL AND total<>1 THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   RETURN jsonb_build_object('ok',true,'school',school,'campus',campus_name,'cards',cards);
 END IF;
 IF student_value IS NULL OR p_action NOT IN('photo','upload') THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF NOT EXISTS(SELECT 1 FROM academics.section_roster r JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id) JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id WHERE r.tenant_id=ctx.tenant_id AND r.section_id=section_value AND r.student_profile_id=student_value AND r.left_on IS NULL AND r.joined_on<=today AND sp.status='active' AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL AND e.effective_from<=today) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF p_action='photo' THEN
   SELECT im.jpeg_bytes,im.content_sha256 INTO photo_bytes,photo_sha FROM student_lifecycle.profile_document d JOIN integration_core.basic_private_image im USING(tenant_id,document_id)
   WHERE d.tenant_id=ctx.tenant_id AND d.profile_kind='student' AND d.profile_id=student_value AND d.document_type='student-photo' AND d.valid_to IS NULL AND (d.valid_from IS NULL OR d.valid_from<=today) AND d.document_id=(p_payload->>'photoId')::uuid;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   RETURN jsonb_build_object('ok',true,'jpeg',encode(photo_bytes,'base64'),'sha256',photo_sha);
 END IF;
 IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR NOT (p_payload ? 'expectedPhotoId') OR COALESCE(length(p_payload->>'jpeg'),0) NOT BETWEEN 24 AND 273068 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 photo_bytes:=decode(p_payload->>'jpeg','base64');
 IF octet_length(photo_bytes) NOT BETWEEN 16 AND 204800 OR substring(photo_bytes from 1 for 3)<>decode('ffd8ff','hex') OR substring(photo_bytes from octet_length(photo_bytes)-1 for 2)<>decode('ffd9','hex') THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 expected:=NULLIF(p_payload->>'expectedPhotoId','')::uuid;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|student-photo|'||student_value::text,0));
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type='sis.office.student.photo' AND r.idempotency_key=p_key;
 IF FOUND THEN IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF; RETURN previous.response_body||jsonb_build_object('replayed',true); END IF;
 SELECT d.document_id INTO photo_value FROM student_lifecycle.profile_document d WHERE d.tenant_id=ctx.tenant_id AND d.profile_kind='student' AND d.profile_id=student_value AND d.document_type='student-photo' AND d.valid_to IS NULL FOR UPDATE;
 IF photo_value IS DISTINCT FROM expected THEN RETURN jsonb_build_object('ok',false,'reason','revision-conflict'); END IF;
 -- Never silently replace a pre-existing externally stored document.
 IF photo_value IS NOT NULL AND NOT EXISTS(SELECT 1 FROM integration_core.basic_private_image im WHERE im.tenant_id=ctx.tenant_id AND im.document_id=photo_value) THEN RETURN jsonb_build_object('ok',false,'reason','existing-photo-review'); END IF;
 doc_value:=gen_random_uuid();photo_sha:=encode(public.digest(photo_bytes,'sha256'),'hex');
 INSERT INTO integration_core.document_object(tenant_id,document_id,object_key,content_type,scan_status)
 VALUES(ctx.tenant_id,doc_value,'postgres:basic-student-photo:'||doc_value::text,'image/jpeg','pending');
 INSERT INTO integration_core.basic_private_image(tenant_id,document_id,jpeg_bytes,content_sha256) VALUES(ctx.tenant_id,doc_value,photo_bytes,photo_sha);
 IF photo_value IS NOT NULL THEN
   UPDATE student_lifecycle.profile_document SET valid_to=today WHERE tenant_id=ctx.tenant_id AND profile_kind='student' AND profile_id=student_value AND document_id=photo_value AND document_type='student-photo' AND valid_to IS NULL;
   DELETE FROM integration_core.basic_private_image WHERE tenant_id=ctx.tenant_id AND document_id=photo_value;
 END IF;
 INSERT INTO student_lifecycle.profile_document(tenant_id,profile_kind,profile_id,document_id,document_type,visibility,valid_from)
 VALUES(ctx.tenant_id,'student',student_value,doc_value,'student-photo','restricted',today);
 result:=jsonb_build_object('ok',true,'photoId',doc_value,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,'sis.office.student.photo',p_key,digest_value,doc_value,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,'sis.office.student.photo','student_profile',student_value::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'documentId',doc_value,'replacedDocumentId',photo_value));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_student_cards(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_student_cards(uuid,text,jsonb,text) TO app_production_runtime;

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

  IF executable_security_definer_count <> 25 THEN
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
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020005_BASIC-05_student_cards','BASIC-05','Canonical private student photo and ID card register') ON CONFLICT(migration_id) DO NOTHING;
