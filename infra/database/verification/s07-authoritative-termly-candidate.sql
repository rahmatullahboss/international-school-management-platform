-- S07-05 ACADEMIC TERM BILLING, DISPOSABLE QA CANDIDATE ONLY.
-- NEVER register in Production migration manifests; requires independent review.
DO $guard$
BEGIN
 IF (SELECT count(*) FROM platform.schema_migration WHERE
    (migration_id='202612080001_S07-01_recurring_fee' AND stream_id='S07-01')
    OR (migration_id='202612100001_S07-02_tenant_release_admission' AND stream_id='S07-02')
    OR (migration_id='202612100002_S07-03_atomic_release_guard' AND stream_id='S07-03')
    OR (migration_id='202612100003_S07-04_signed_http_release_status' AND stream_id='S07-04')
  )<>4 OR EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='S07-05'
       OR migration_id='202612110001_S07-05_authoritative_academic_term')
  OR to_regprocedure('billing.s07_term_occurrence(uuid,uuid,date,date,date,date,integer,date)') IS NOT NULL
 THEN RAISE EXCEPTION 'S07_05_REVIEWED_BASELINE_REQUIRED'; END IF;
END;
$guard$;

-- Preserve existing legacy and calendar-anchored billing rules.
ALTER TABLE billing.invoice_line DROP CONSTRAINT s07_service_range;
ALTER TABLE billing.invoice_line ADD CONSTRAINT s07_service_range CHECK (
 (basic_service_starts_on IS NULL AND basic_service_ends_on IS NULL)
 OR (
   basic_service_starts_on IS NOT NULL AND basic_service_ends_on IS NOT NULL
   AND basic_service_starts_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
   AND basic_service_ends_on BETWEEN basic_service_starts_on AND DATE '9999-12-31'
   AND basic_assignment_id IS NOT NULL AND basic_service_period IS NOT NULL
   AND basic_opening_reference IS NULL
   AND (
     (basic_service_period ~ '^(weekly|quarterly|annually):[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND split_part(basic_service_period, ':', 2) =
        to_char(basic_service_starts_on, 'YYYY-MM-DD'))
     OR basic_service_period ~
       '^term:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   )
 )
);
ALTER TABLE billing.invoice_line DROP CONSTRAINT s07_advanced_range_required;
ALTER TABLE billing.invoice_line ADD CONSTRAINT s07_advanced_range_required
 CHECK (basic_service_period IS NULL
   OR basic_service_period !~ '^(weekly|quarterly|annually|term):'
   OR basic_service_starts_on IS NOT NULL);

-- A class section binds an academic term, academic year and published calendar.
-- Locks protect the source rows until the financial transaction commits.
CREATE FUNCTION billing.s07_term_occurrence(
 p_tenant uuid, p_section uuid, p_schedule_starts_on date,
 p_schedule_ends_on date, p_occurrence_on date,
 p_today date, p_due_days integer, p_opening_cutover date
) RETURNS TABLE(
 period_key text, service_starts_on date, service_ends_on date,
 scheduled_due_on date, invoice_due_on date
)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $term$
DECLARE termrow record;
BEGIN
 IF p_tenant IS NULL OR p_section IS NULL
 OR p_today IS NULL OR p_occurrence_on IS NULL
 OR p_schedule_starts_on IS NULL OR p_due_days IS NULL
 OR p_due_days NOT BETWEEN 0 AND 365 THEN
   RAISE EXCEPTION 'S07_TERM_MISSING_CONTEXT' USING ERRCODE='22023';
 END IF;
 SELECT t.term_id,t.starts_on,t.ends_on,y.starts_on AS year_starts,
        y.ends_on AS year_ends
 INTO termrow
 FROM academics.class_section s
 JOIN academics.academic_term t
   ON t.tenant_id=s.tenant_id AND t.term_id=s.term_id
   AND t.academic_year_id=s.academic_year_id
 JOIN academics.academic_year y
   ON y.tenant_id=s.tenant_id AND y.academic_year_id=s.academic_year_id
 JOIN academics.instructional_calendar c
   ON c.tenant_id=s.tenant_id
   AND c.academic_year_id=s.academic_year_id AND c.campus_id=s.campus_id
 WHERE s.tenant_id=p_tenant AND s.section_id=p_section
   AND s.publication_state='published'
   AND y.publication_state='published'
   AND c.publication_state='published'
 FOR SHARE OF s,t,y,c;
 IF NOT FOUND OR termrow.starts_on<termrow.year_starts
    OR termrow.ends_on>termrow.year_ends
    OR p_schedule_starts_on<>termrow.starts_on
    OR (p_schedule_ends_on IS NOT NULL AND p_schedule_ends_on<termrow.ends_on)
    OR p_occurrence_on<>termrow.starts_on
    OR p_occurrence_on>p_today
    OR (p_opening_cutover IS NOT NULL AND p_occurrence_on<p_opening_cutover)
 THEN RAISE EXCEPTION 'S07_INVALID_PUBLISHED_TERM' USING ERRCODE='22023';
 END IF;
 period_key:='term:'||termrow.term_id::text;
 service_starts_on:=termrow.starts_on;
 service_ends_on:=termrow.ends_on;
 scheduled_due_on:=termrow.starts_on+p_due_days;
 invoice_due_on:=greatest(p_today,scheduled_due_on);
 RETURN NEXT;
END;
$term$;
REVOKE ALL ON FUNCTION billing.s07_term_occurrence(uuid,uuid,date,date,date,date,integer,date)
 FROM PUBLIC,app_runtime,app_production_runtime;

-- Once a term invoice exists its original term metadata cannot be rewritten.
CREATE FUNCTION billing.s07_protect_billed_term()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $protect$
BEGIN
 IF EXISTS (
   SELECT 1 FROM billing.invoice_line l
   WHERE l.tenant_id=OLD.tenant_id
     AND l.basic_service_period='term:'||OLD.term_id::text
 ) THEN
   RAISE EXCEPTION 'S07_BILLED_TERM_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$protect$;
REVOKE ALL ON FUNCTION billing.s07_protect_billed_term()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER s07_protect_billed_term
 BEFORE UPDATE OR DELETE ON academics.academic_term
 FOR EACH ROW EXECUTE FUNCTION billing.s07_protect_billed_term();

CREATE FUNCTION billing.s07_protect_billed_section_term()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $protect$
BEGIN
 IF (TG_OP='DELETE' OR
     (NEW.term_id,NEW.academic_year_id,NEW.campus_id)
       IS DISTINCT FROM (OLD.term_id,OLD.academic_year_id,OLD.campus_id))
 AND EXISTS (
   SELECT 1 FROM billing.fee_schedule f
   JOIN billing.invoice_line l ON l.tenant_id=f.tenant_id
    AND l.legal_entity_id=f.legal_entity_id
   JOIN billing.fee_assignment a ON a.tenant_id=f.tenant_id
    AND a.legal_entity_id=f.legal_entity_id
    AND a.fee_schedule_id=f.fee_schedule_id
    AND a.fee_assignment_id=l.basic_assignment_id
   WHERE f.tenant_id=OLD.tenant_id
     AND f.basic_section_id=OLD.section_id
     AND l.basic_service_period='term:'||OLD.term_id::text
 ) THEN RAISE EXCEPTION 'S07_BILLED_TERM_SECTION_IMMUTABLE'
   USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$protect$;
REVOKE ALL ON FUNCTION billing.s07_protect_billed_section_term()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER s07_protect_billed_section_term
 BEFORE UPDATE OR DELETE ON academics.class_section
 FOR EACH ROW EXECUTE FUNCTION billing.s07_protect_billed_section_term();

-- Canonical S07-04 signed writer and S07-01 invoice provenance follow.
CREATE OR REPLACE FUNCTION platform.basic_fee_demands(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,billing,ledger,student_lifecycle,academics,people,audit,pg_temp AS $fn$
DECLARE
 ctx record; entity uuid; zone text; cur text; today date; actor text; permission_name text; cmd text; digest_value text;
 previous platform.operator_domain_command_receipt%ROWTYPE; corr uuid:=gen_random_uuid(); result jsonb; evidence uuid;
 config jsonb; rules integer; book_value uuid; ar_value uuid; period_value uuid; periods integer;
 item billing.fee_item%ROWTYPE; sched billing.fee_schedule%ROWTYPE; assign billing.fee_assignment%ROWTYPE; acct billing.billing_account%ROWTYPE; inv billing.invoice%ROWTYPE; line billing.invoice_line%ROWTYPE;
 section_value uuid; item_value uuid; sched_value uuid; student_value uuid; invoice_value uuid; account_value uuid; income_value uuid; guardian uuid;
 fee_code text; fee_name text; frequency_value text; amount_value bigint; start_value date; end_value date; due_days_value integer; service_date date; period_key text; business_key text;
 opening_cutover date; original_due date; opening_reference text; opening_account uuid; opening_mode boolean:=p_action='fee-opening';
 occurrence record; advanced boolean:=false; history_result text; range_start date; range_end date; advanced_due date;
 sec academics.class_section%ROWTYPE; pupil record; cnt integer; created_count integer:=0; existing_count integer:=0; selected_count integer:=0; invoices jsonb:='[]'; journal_value uuid; invoice_no text;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 SELECT c.legal_entity_id,c.time_zone,l.default_currency INTO entity,zone,cur FROM tenancy.campus c JOIN tenancy.legal_entity l USING(tenant_id,legal_entity_id) WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL OR cur<>'BDT' THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 actor:=ctx.account_id::text; today:=(clock_timestamp() AT TIME ZONE zone)::date;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 -- Read-only signed server probe. This action is NOT accepted by the HTTP
 -- parser from user input; only an authenticated Worker may call it.
 IF p_action='fee-release-status' THEN
   IF p_payload IS DISTINCT FROM '{}'::jsonb OR p_key IS DISTINCT FROM '' THEN
     RETURN jsonb_build_object('ok',false,'reason','invalid');
   END IF;
   IF NOT (
     COALESCE((iam.evaluate_browser_permission(p_session,'billing.fee.write')->>'allowed')::boolean,false)
     OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.invoice.write')->>'allowed')::boolean,false)
   ) THEN
     RETURN jsonb_build_object('ok',false,'reason','permission-denied');
   END IF;
   -- Advisory-only status. The signed financial writer checks again under
   -- the tenant lock immediately before any idempotency replay or DML.
   RETURN jsonb_build_object('ok',true,'recurringAllowed',
     platform.s07_tenant_release_admitted(ctx.tenant_id),'termlyEnabled',true);
 END IF;
 IF p_action='list' THEN
   IF NOT (COALESCE((iam.evaluate_browser_permission(p_session,'billing.fee.write')->>'allowed')::boolean,false) OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.invoice.write')->>'allowed')::boolean,false) OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.invoice.post')->>'allowed')::boolean,false) OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.opening-balance.write')->>'allowed')::boolean,false)) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
   RETURN jsonb_build_object('ok',true,'recurringAllowed',platform.s07_tenant_release_admitted(ctx.tenant_id),'termlyEnabled',true,'terms',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id',t.term_id,'sectionId',s.section_id,'name',t.term_name,
        'startsOn',t.starts_on,'endsOn',t.ends_on)
        ORDER BY t.starts_on,s.section_id)
      FROM academics.class_section s
      JOIN academics.academic_term t
        ON t.tenant_id=s.tenant_id AND t.term_id=s.term_id
        AND t.academic_year_id=s.academic_year_id
      JOIN academics.academic_year y
        ON y.tenant_id=s.tenant_id AND y.academic_year_id=s.academic_year_id
      JOIN academics.instructional_calendar c
        ON c.tenant_id=s.tenant_id AND c.academic_year_id=s.academic_year_id
        AND c.campus_id=s.campus_id
      WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id
        AND s.publication_state='published' AND y.publication_state='published'
        AND c.publication_state='published' AND t.starts_on>=y.starts_on
        AND t.ends_on<=y.ends_on
    ),'[]'::jsonb),'date',today,
    'openingCutover',(SELECT CASE WHEN count(*)=1 THEN (array_agg(r.rule_document->>'openingCutoverDate'))[1] END FROM ledger.posting_rule_version r WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp())),
    'students',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT sp.student_profile_id AS id,r.section_id AS "sectionId",concat_ws(' ',n.given_name,n.family_name) AS name,r.roll_number AS roll FROM academics.section_roster r JOIN academics.class_section s USING(tenant_id,section_id) JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id) JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL WHERE r.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published' AND r.left_on IS NULL AND sp.status='active' AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL ORDER BY s.section_id,r.roll_number,sp.student_profile_id LIMIT 2000) q),'[]'),
    'sections',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.section_id,'name',s.section_title) ORDER BY s.section_title) FROM academics.class_section s JOIN student_lifecycle.basic_section_placement m USING(tenant_id,section_id) WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.publication_state='published'),'[]'),
    'items',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',f.fee_item_id,'name',f.name,'code',f.code,'amountMinor',f.amount_minor::text) ORDER BY f.name) FROM billing.fee_item f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.active AND f.currency='BDT' AND f.tax_basis_points=0),'[]'),
    'accounts',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.account_id,'name',a.account_name,'code',a.account_code) ORDER BY a.account_code) FROM ledger.account a JOIN ledger.book b USING(tenant_id,legal_entity_id,book_id) WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.active AND b.active AND b.base_currency='BDT' AND a.account_type='income'),'[]'),
    'schedules',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',f.fee_schedule_id,'name',i.name,'sectionId',s.section_id,'sectionName',s.section_title,'frequency',f.frequency,'startsOn',f.starts_on,'endsOn',f.ends_on,'amountMinor',i.amount_minor::text) ORDER BY i.name,s.section_title) FROM billing.fee_schedule f JOIN billing.fee_item i USING(tenant_id,legal_entity_id,fee_item_id) JOIN academics.class_section s ON s.tenant_id=f.tenant_id AND s.section_id=f.basic_section_id WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND s.campus_id=ctx.campus_id AND f.active AND i.active),'[]'),
    'drafts',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT i.invoice_id AS "invoiceId",i.invoice_number AS "invoiceNumber",i.total_minor::text AS "totalMinor",i.due_date AS "dueDate",l.description AS "description",i.created_by=actor AS own,concat_ws(' ',n.given_name,n.family_name) AS "studentName"
      FROM billing.invoice i JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id) JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
      JOIN student_lifecycle.student_profile sp ON sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref
      LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
      WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.status='draft' AND l.basic_assignment_id IS NOT NULL
      AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type IN('finance.fee.generate','finance.fee.opening') AND r.response_body->'invoiceIds' ? i.invoice_id::text)
      AND EXISTS(SELECT 1 FROM student_lifecycle.enrollment e WHERE e.tenant_id=sp.tenant_id AND e.student_profile_id=sp.student_profile_id AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL)
      ORDER BY i.created_at,i.invoice_id LIMIT 200) q),'[]'));
 END IF;
 permission_name:=CASE p_action WHEN 'fee-item' THEN 'billing.fee.write' WHEN 'fee-schedule' THEN 'billing.fee.write' WHEN 'fee-generate' THEN 'billing.invoice.write' WHEN 'fee-opening' THEN 'billing.opening-balance.write' WHEN 'fee-post' THEN 'billing.invoice.post' END;
 cmd:=CASE p_action WHEN 'fee-item' THEN 'finance.fee.item' WHEN 'fee-schedule' THEN 'finance.fee.schedule' WHEN 'fee-generate' THEN 'finance.fee.generate' WHEN 'fee-opening' THEN 'finance.fee.opening' WHEN 'fee-post' THEN 'finance.fee.post' END;
 IF permission_name IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF NOT COALESCE((iam.evaluate_browser_permission(p_session,permission_name)->>'allowed')::boolean,false) OR (p_action='fee-post' AND ctx.assurance_level<>'aal2') THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
  -- S07-03 QA: deny advanced financial writes at the canonical signed writer,
  -- before idempotency replay or any billing DML, not only in the HTTP route.
  IF (p_action='fee-schedule' AND p_payload->>'frequency' IN('weekly','quarterly','annually','termly'))
     OR (p_action='fee-generate' AND p_payload ? 'occurrenceOn') THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('school:s07:release:'||ctx.tenant_id::text,0));
    IF NOT platform.s07_tenant_release_admitted(ctx.tenant_id) THEN
      RETURN jsonb_build_object('ok',false,'reason','release-not-authorized');
    END IF;
  END IF;
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|'||ctx.membership_id::text||'|'||ctx.campus_id::text||'|'||cmd||'|'||p_key,0));
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type=cmd AND r.idempotency_key=p_key;
 IF FOUND THEN IF previous.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF; RETURN previous.response_body||jsonb_build_object('replayed',true); END IF;
 BEGIN
 IF p_action='fee-item' THEN
   fee_code:=upper(btrim(p_payload->>'code')); fee_name:=btrim(p_payload->>'name');
   income_value:=(p_payload->>'incomeAccountId')::uuid;
   IF fee_code IS NULL OR fee_code !~ '^[A-Z0-9][A-Z0-9._-]{0,39}$' OR fee_name IS NULL OR length(fee_name) NOT BETWEEN 1 AND 120 OR COALESCE(p_payload->>'amountMinor','') !~ '^[0-9]{1,12}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   amount_value:=(p_payload->>'amountMinor')::bigint;
   IF amount_value<=0 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   IF NOT EXISTS(SELECT 1 FROM ledger.account a JOIN ledger.book b USING(tenant_id,legal_entity_id,book_id) WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.account_id=income_value AND a.active AND a.account_type='income' AND b.active AND b.base_currency='BDT') THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|fee-item|'||entity::text||'|'||fee_code,0));
   SELECT * INTO item FROM billing.fee_item WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND upper(code::text)=fee_code;
   IF FOUND THEN
     IF item.amount_minor<>amount_value OR item.name<>fee_name OR item.income_account_id<>income_value OR item.currency<>'BDT' OR NOT item.active OR item.tax_basis_points<>0 THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
     evidence:=item.fee_item_id; result:=jsonb_build_object('ok',true,'id',evidence,'reused',true);
   ELSE
     INSERT INTO billing.fee_item(tenant_id,legal_entity_id,code,name,amount_minor,currency,income_account_id) VALUES(ctx.tenant_id,entity,fee_code,fee_name,amount_value,'BDT',income_value) RETURNING fee_item_id INTO evidence;
     result:=jsonb_build_object('ok',true,'id',evidence,'reused',false);
   END IF;
 ELSIF p_action='fee-schedule' THEN
   item_value:=(p_payload->>'feeItemId')::uuid; section_value:=(p_payload->>'sectionId')::uuid;
   frequency_value:=p_payload->>'frequency'; start_value:=(p_payload->>'startsOn')::date; end_value:=NULLIF(p_payload->>'endsOn','')::date; due_days_value:=(p_payload->>'dueDays')::integer;
   IF frequency_value IS NULL OR frequency_value NOT IN('monthly','one-time','weekly','quarterly','annually','termly') OR start_value IS NULL OR (end_value IS NOT NULL AND end_value<start_value) OR due_days_value IS NULL OR due_days_value NOT BETWEEN 0 AND 365 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   SELECT * INTO sec FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.publication_state='published' AND EXISTS(SELECT 1 FROM student_lifecycle.basic_section_placement m WHERE m.tenant_id=s.tenant_id AND m.section_id=s.section_id);
   IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM billing.fee_item f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.fee_item_id=item_value AND f.active AND f.currency='BDT' AND f.tax_basis_points=0) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF frequency_value='termly' AND NOT EXISTS(
     SELECT 1 FROM academics.class_section cs
     JOIN academics.academic_term t
       ON t.tenant_id=cs.tenant_id AND t.term_id=cs.term_id
       AND t.academic_year_id=cs.academic_year_id
     JOIN academics.academic_year y
       ON y.tenant_id=cs.tenant_id AND y.academic_year_id=cs.academic_year_id
     JOIN academics.instructional_calendar c
       ON c.tenant_id=cs.tenant_id AND c.academic_year_id=cs.academic_year_id
       AND c.campus_id=cs.campus_id
     WHERE cs.tenant_id=ctx.tenant_id AND cs.section_id=section_value
       AND cs.campus_id=ctx.campus_id AND cs.publication_state='published'
       AND y.publication_state='published' AND c.publication_state='published'
       AND t.starts_on>=y.starts_on AND t.ends_on<=y.ends_on
       AND t.starts_on=start_value
       AND (end_value IS NULL OR end_value>=t.ends_on)
   ) THEN RETURN jsonb_build_object('ok',false,'reason','academic-term-required'); END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|fee-schedule|'||section_value::text||'|'||item_value::text,0));
   SELECT * INTO sched FROM billing.fee_schedule f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.basic_section_id=section_value AND f.fee_item_id=item_value AND f.active AND daterange(f.starts_on,f.ends_on,'[]') && daterange(start_value,end_value,'[]') LIMIT 1;
   IF FOUND THEN
     IF sched.starts_on<>start_value OR sched.ends_on IS DISTINCT FROM end_value OR sched.frequency<>frequency_value OR sched.due_days<>due_days_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
     evidence:=sched.fee_schedule_id;
   ELSE INSERT INTO billing.fee_schedule(tenant_id,legal_entity_id,fee_item_id,frequency,starts_on,ends_on,due_days,basic_section_id) VALUES(ctx.tenant_id,entity,item_value,frequency_value,start_value,end_value,due_days_value,section_value) RETURNING fee_schedule_id INTO evidence; END IF;
   result:=jsonb_build_object('ok',true,'id',evidence);
 ELSIF p_action IN('fee-generate','fee-opening') THEN
   sched_value:=(p_payload->>'scheduleId')::uuid; student_value:=NULLIF(p_payload->>'studentId','')::uuid;
   -- Advanced generation selects an exact occurrence.
   SELECT f.* INTO sched FROM billing.fee_schedule f JOIN academics.class_section s ON s.tenant_id=f.tenant_id AND s.section_id=f.basic_section_id
   WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.fee_schedule_id=sched_value AND f.active AND s.campus_id=ctx.campus_id AND s.publication_state='published' FOR UPDATE OF f;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   SELECT * INTO sec FROM academics.class_section WHERE tenant_id=ctx.tenant_id AND section_id=sched.basic_section_id;
   SELECT * INTO item FROM billing.fee_item WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND fee_item_id=sched.fee_item_id AND active AND currency='BDT' AND tax_basis_points=0;
   IF NOT FOUND OR sched.frequency NOT IN('monthly','one-time','weekly','quarterly','annually','termly') THEN RETURN jsonb_build_object('ok',false,'reason','unsupported-fee'); END IF;
   advanced:=sched.frequency IN('weekly','quarterly','annually','termly');
   IF advanced THEN
     IF opening_mode OR NOT (p_payload ? 'occurrenceOn') OR p_payload ? 'month' OR jsonb_typeof(p_payload->'occurrenceOn') IS DISTINCT FROM 'string' OR COALESCE(p_payload->>'occurrenceOn','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR (p_payload - ARRAY['scheduleId','occurrenceOn','studentId']) <> '{}'::jsonb THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     start_value:=(p_payload->>'occurrenceOn')::date;
   ELSE
     IF p_payload ? 'occurrenceOn' OR COALESCE(p_payload->>'month','') !~ '^[0-9]{4}-[0-9]{2}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     start_value:=((p_payload->>'month')||'-01')::date;
   END IF;
   IF start_value>today THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   -- Opening balances use a reviewed cutover and equity account, not current income.
   SELECT count(*),(array_agg(r.rule_document))[1] INTO rules,config FROM ledger.posting_rule_version r WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp());
   IF rules=1 AND config->>'openingCutoverDate' IS NOT NULL THEN opening_cutover:=(config->>'openingCutoverDate')::date; END IF;
   IF opening_mode THEN
     opening_account:=(config->>'openingEquityAccountId')::uuid; book_value:=(config->>'bookId')::uuid;
     original_due:=(p_payload->>'originalDueDate')::date; opening_reference:=btrim(p_payload->>'reference');
     IF rules<>1 OR opening_cutover IS NULL OR opening_cutover<>date_trunc('month',opening_cutover)::date OR opening_cutover>today OR opening_account IS NULL OR NOT EXISTS(SELECT 1 FROM ledger.account a WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.book_id=book_value AND a.account_id=opening_account AND a.account_type='equity' AND a.active) THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
     IF student_value IS NULL OR start_value>=date_trunc('month',opening_cutover)::date OR original_due IS NULL OR original_due>opening_cutover OR original_due<start_value OR opening_reference IS NULL OR length(opening_reference) NOT BETWEEN 3 AND 160 OR COALESCE(p_payload->>'amountMinor','') !~ '^[0-9]{1,12}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     amount_value:=(p_payload->>'amountMinor')::bigint;
     IF amount_value<=0 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     service_date:=today;
   ELSIF advanced THEN
     IF rules>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
     IF sched.frequency='termly' THEN
       SELECT * INTO STRICT occurrence FROM billing.s07_term_occurrence(
         ctx.tenant_id,sched.basic_section_id,sched.starts_on,sched.ends_on,
         start_value,today,sched.due_days,opening_cutover);
     ELSE
       SELECT * INTO STRICT occurrence FROM billing.basic_fee_occurrence(
         sched.frequency,sched.starts_on,sched.ends_on,start_value,today,
         sched.due_days,opening_cutover);
     END IF;
     service_date:=occurrence.service_starts_on; amount_value:=item.amount_minor;
     range_start:=occurrence.service_starts_on; range_end:=occurrence.service_ends_on; advanced_due:=occurrence.invoice_due_on;
   ELSE
     IF opening_cutover IS NOT NULL AND start_value<date_trunc('month',opening_cutover)::date THEN RETURN jsonb_build_object('ok',false,'reason','opening-period-required'); END IF;
     service_date:=least(today,(start_value+interval '1 month -1 day')::date,COALESCE(sched.ends_on,today));
     IF service_date<greatest(start_value,sched.starts_on) OR (sched.frequency='one-time' AND date_trunc('month',sched.starts_on)::date<>start_value) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
     amount_value:=item.amount_minor;
   END IF;
   IF NOT EXISTS(SELECT 1 FROM billing.document_sequence WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND document_type='invoice') THEN RETURN jsonb_build_object('ok',false,'reason','receipt-config-required'); END IF;
   IF advanced THEN period_key:=occurrence.period_key; ELSE period_key:=CASE WHEN sched.frequency='monthly' THEN to_char(start_value,'YYYY-MM') ELSE 'once:'||sec.academic_year_id::text END; END IF;
   -- One transaction for the class; stable person order prevents deadlocks on overlapping roster generation.
   FOR pupil IN SELECT DISTINCT sp.student_profile_id,sp.person_id FROM academics.section_roster r JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id)
      JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id
      WHERE r.tenant_id=ctx.tenant_id AND r.section_id=sched.basic_section_id AND r.joined_on<=service_date AND r.left_on IS NULL AND sp.status='active' AND e.status='active' AND e.effective_to IS NULL AND e.campus_id=ctx.campus_id AND e.effective_from<=service_date AND (student_value IS NULL OR sp.student_profile_id=student_value) ORDER BY sp.person_id
   LOOP
      selected_count:=selected_count+1; IF selected_count>500 THEN RAISE EXCEPTION 'BASIC_FEE_BATCH_LIMIT'; END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|billing-student|'||entity::text||'|'||pupil.person_id::text,0));
       IF NOT EXISTS(SELECT 1 FROM academics.section_roster r JOIN student_lifecycle.student_profile sp USING(tenant_id,student_profile_id) JOIN student_lifecycle.enrollment e ON e.tenant_id=r.tenant_id AND e.enrollment_id=r.enrollment_id AND e.student_profile_id=r.student_profile_id WHERE r.tenant_id=ctx.tenant_id AND r.student_profile_id=pupil.student_profile_id AND r.section_id=sched.basic_section_id AND r.joined_on<=service_date AND r.left_on IS NULL AND sp.status='active' AND e.status='active' AND e.effective_to IS NULL AND e.campus_id=ctx.campus_id AND e.effective_from<=service_date) THEN selected_count:=selected_count-1;CONTINUE;END IF;
      business_key:='basic-fee:'||pupil.person_id::text||':'||item.fee_item_id::text||':'||period_key;
      SELECT * INTO inv FROM billing.invoice WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND idempotency_key=business_key;
      IF FOUND THEN
        IF inv.status='voided' THEN RAISE EXCEPTION 'BASIC_FEE_VOIDED_REVIEW'; END IF;
        IF advanced AND NOT EXISTS(SELECT 1 FROM billing.invoice_line l JOIN billing.fee_assignment a ON a.tenant_id=l.tenant_id AND a.legal_entity_id=l.legal_entity_id AND a.fee_assignment_id=l.basic_assignment_id JOIN billing.billing_account b ON b.tenant_id=a.tenant_id AND b.legal_entity_id=a.legal_entity_id AND b.billing_account_id=a.billing_account_id WHERE l.tenant_id=ctx.tenant_id AND l.legal_entity_id=entity AND l.invoice_id=inv.invoice_id AND l.fee_item_id=item.fee_item_id AND l.basic_service_period=period_key AND l.basic_service_starts_on=range_start AND l.basic_service_ends_on=range_end AND l.total_minor=amount_value AND a.fee_schedule_id=sched.fee_schedule_id AND a.billing_account_id=inv.billing_account_id AND b.account_holder_ref=pupil.person_id::text) THEN RAISE EXCEPTION 'BASIC_FEE_RANGE_REVIEW'; END IF;
        IF opening_mode AND NOT EXISTS(SELECT 1 FROM billing.invoice_line l WHERE l.tenant_id=ctx.tenant_id AND l.legal_entity_id=entity AND l.invoice_id=inv.invoice_id AND l.basic_opening_reference=opening_reference AND l.basic_original_due_date=original_due AND l.basic_opening_cutover=opening_cutover AND l.total_minor=amount_value) THEN RAISE EXCEPTION 'BASIC_FEE_OPENING_CONFLICT'; END IF;
        existing_count:=existing_count+1; invoices:=invoices||jsonb_build_array(inv.invoice_id); CONTINUE;
      END IF;
      SELECT count(*) INTO cnt FROM billing.billing_account b WHERE b.tenant_id=ctx.tenant_id AND b.legal_entity_id=entity AND b.account_holder_ref=pupil.person_id::text;
      IF cnt>1 THEN RAISE EXCEPTION 'BASIC_FEE_AMBIGUOUS_ACCOUNT'; END IF;
      IF cnt=0 THEN
        IF NOT COALESCE((iam.evaluate_browser_permission(p_session,'billing.account.write')->>'allowed')::boolean,false) THEN RAISE EXCEPTION 'BASIC_FEE_ACCOUNT_PERMISSION'; END IF;
        SELECT rel.related_person_id INTO guardian FROM people.person_relationship rel WHERE rel.tenant_id=ctx.tenant_id AND rel.subject_person_id=pupil.person_id AND rel.relationship_type='guardian' AND rel.effective_to IS NULL ORDER BY rel.relationship_id LIMIT 1;
        IF guardian IS NULL THEN RAISE EXCEPTION 'BASIC_FEE_GUARDIAN_REQUIRED'; END IF;
        INSERT INTO billing.billing_account(tenant_id,legal_entity_id,account_holder_ref,currency) VALUES(ctx.tenant_id,entity,pupil.person_id::text,'BDT') RETURNING billing_account_id INTO account_value;
        INSERT INTO billing.responsible_party(tenant_id,legal_entity_id,billing_account_id,person_ref,responsibility_basis_points,priority) VALUES(ctx.tenant_id,entity,account_value,guardian::text,10000,1);
      ELSE
        SELECT * INTO acct FROM billing.billing_account b WHERE b.tenant_id=ctx.tenant_id AND b.legal_entity_id=entity AND b.account_holder_ref=pupil.person_id::text FOR UPDATE;
        IF acct.status<>'active' OR acct.currency<>'BDT' THEN RAISE EXCEPTION 'BASIC_FEE_ACCOUNT_INACTIVE'; END IF; account_value:=acct.billing_account_id;
      END IF;
      IF advanced THEN
        history_result:=billing.s07_history_guard(ctx.tenant_id,entity,account_value,item.fee_item_id,range_start,range_end);
        IF history_result IS DISTINCT FROM 'clear' THEN RAISE EXCEPTION 'BASIC_FEE_RANGE_REVIEW'; END IF;
      ELSIF EXISTS(SELECT 1 FROM billing.invoice i JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id) WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.billing_account_id=account_value AND l.fee_item_id=item.fee_item_id AND l.basic_service_starts_on IS NOT NULL) THEN
        IF sched.frequency='one-time' THEN RAISE EXCEPTION 'BASIC_FEE_RANGE_REVIEW'; END IF;
        history_result:=billing.s07_history_guard(ctx.tenant_id,entity,account_value,item.fee_item_id,start_value,(start_value+interval '1 month')::date-1);
        IF history_result IS DISTINCT FROM 'clear' THEN RAISE EXCEPTION 'BASIC_FEE_RANGE_REVIEW'; END IF;
      END IF;
      -- Existing unclassified lines cannot safely prove their service period. Fail closed rather than double bill.
      IF EXISTS(SELECT 1 FROM billing.invoice i JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id) WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.billing_account_id=account_value AND i.status<>'voided' AND l.fee_item_id=item.fee_item_id AND l.basic_service_period IS NULL) THEN RAISE EXCEPTION 'BASIC_FEE_LEGACY_RECONCILE'; END IF;
      SELECT count(*) INTO cnt FROM billing.fee_assignment a WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.billing_account_id=account_value AND a.fee_schedule_id=sched.fee_schedule_id;
      IF cnt>1 THEN RAISE EXCEPTION 'BASIC_FEE_AMBIGUOUS_ASSIGNMENT'; END IF;
      IF cnt=0 THEN INSERT INTO billing.fee_assignment(tenant_id,legal_entity_id,billing_account_id,fee_schedule_id,starts_on,ends_on) VALUES(ctx.tenant_id,entity,account_value,sched.fee_schedule_id,greatest(sched.starts_on,start_value),sched.ends_on) RETURNING * INTO assign;
      ELSE SELECT * INTO assign FROM billing.fee_assignment WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND billing_account_id=account_value AND fee_schedule_id=sched.fee_schedule_id; END IF;
      IF NOT assign.active OR assign.starts_on>service_date OR (assign.ends_on IS NOT NULL AND assign.ends_on<service_date) OR assign.quantity<>1 OR EXISTS(SELECT 1 FROM billing.fee_assignment_adjustment a WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.fee_assignment_id=assign.fee_assignment_id) THEN RAISE EXCEPTION 'BASIC_FEE_ASSIGNMENT_REVIEW'; END IF;
      invoice_value:=gen_random_uuid(); invoice_no:=billing.allocate_document_number(entity,'invoice',business_key);
      INSERT INTO billing.invoice(tenant_id,legal_entity_id,invoice_id,billing_account_id,invoice_number,issue_date,due_date,currency,subtotal_minor,total_minor,balance_minor,created_by,idempotency_key)
      VALUES(ctx.tenant_id,entity,invoice_value,account_value,invoice_no,today,CASE WHEN opening_mode THEN today WHEN advanced THEN advanced_due ELSE greatest(today,start_value+ sched.due_days) END,'BDT',amount_value,amount_value,amount_value,actor,business_key);
      INSERT INTO billing.invoice_line(tenant_id,legal_entity_id,invoice_id,line_number,fee_item_id,description,quantity,unit_amount_minor,gross_minor,taxable_minor,total_minor,income_account_id,basic_service_period,basic_assignment_id,basic_opening_reference,basic_opening_cutover,basic_original_due_date,basic_service_starts_on,basic_service_ends_on)
      VALUES(ctx.tenant_id,entity,invoice_value,1,item.fee_item_id,CASE WHEN opening_mode THEN 'Opening due · ' ELSE '' END||item.name||' · '||CASE WHEN advanced OR sched.frequency='monthly' THEN period_key ELSE 'one-time' END,1,amount_value,amount_value,amount_value,amount_value,CASE WHEN opening_mode THEN opening_account ELSE item.income_account_id END,period_key,assign.fee_assignment_id,opening_reference,CASE WHEN opening_mode THEN opening_cutover END,original_due,range_start,range_end);
      created_count:=created_count+1; invoices:=invoices||jsonb_build_array(invoice_value);
   END LOOP;
   IF selected_count=0 THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   evidence:=sched.fee_schedule_id;
   result:=jsonb_build_object('ok',true,'id',evidence,'created',created_count,'existing',existing_count,'invoiceIds',invoices);
 ELSE
   invoice_value:=(p_payload->>'invoiceId')::uuid;
   SELECT i.* INTO inv FROM billing.invoice i JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
   WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.invoice_id=invoice_value AND b.currency='BDT' AND b.status='active'
   AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type IN('finance.fee.generate','finance.fee.opening') AND r.response_body->'invoiceIds' ? i.invoice_id::text)
   AND EXISTS(SELECT 1 FROM student_lifecycle.student_profile sp JOIN student_lifecycle.enrollment e USING(tenant_id,student_profile_id) WHERE sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL) FOR UPDATE OF i;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF inv.created_by=actor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
   IF inv.status<>'draft' THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   SELECT count(*) INTO cnt FROM billing.invoice_line WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND invoice_id=invoice_value;
   SELECT * INTO line FROM billing.invoice_line WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND invoice_id=invoice_value AND basic_assignment_id IS NOT NULL;
   IF cnt<>1 OR line.invoice_line_id IS NULL OR inv.total_minor<>line.total_minor OR line.tax_minor<>0 OR inv.adjustment_minor<>0 OR inv.allocated_minor<>0 OR inv.credited_minor<>0 THEN RETURN jsonb_build_object('ok',false,'reason','unsupported-fee'); END IF;
   SELECT count(*),(array_agg(r.rule_document))[1] INTO rules,config FROM ledger.posting_rule_version r WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp());
   IF rules<>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
   book_value:=(config->>'bookId')::uuid; ar_value:=(config->>'receivableAccountId')::uuid;
   SELECT count(*) INTO cnt FROM ledger.account a JOIN ledger.book b USING(tenant_id,legal_entity_id,book_id) WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.book_id=book_value AND a.active AND b.active AND b.base_currency='BDT'
   AND ((a.account_id=ar_value AND a.account_type='asset') OR (a.account_id=line.income_account_id AND ((line.basic_opening_reference IS NULL AND a.account_type='income') OR (line.basic_opening_reference IS NOT NULL AND a.account_type='equity' AND a.account_id=(config->>'openingEquityAccountId')::uuid AND line.basic_opening_cutover=(config->>'openingCutoverDate')::date))));
   IF cnt<>2 THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
   SELECT count(*),(array_agg(fiscal_period_id))[1] INTO periods,period_value FROM ledger.fiscal_period WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND book_id=book_value AND status='open' AND today BETWEEN starts_on AND ends_on;
   IF periods<>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-period-required'); END IF;
   journal_value:=gen_random_uuid();
   INSERT INTO ledger.journal_entry(tenant_id,legal_entity_id,book_id,fiscal_period_id,journal_entry_id,entry_date,description,source_document_type,source_document_id,correlation_id,idempotency_key,created_by)
   VALUES(ctx.tenant_id,entity,book_value,period_value,journal_value,today,'Invoice '||inv.invoice_number,'invoice',invoice_value::text,corr::text,'invoice:'||invoice_value::text,inv.created_by);
   INSERT INTO ledger.journal_line(tenant_id,legal_entity_id,journal_entry_id,line_number,account_id,side,amount_minor,currency)
   VALUES(ctx.tenant_id,entity,journal_value,1,ar_value,'debit',inv.total_minor,'BDT'),(ctx.tenant_id,entity,journal_value,2,line.income_account_id,'credit',inv.total_minor,'BDT');
   PERFORM ledger.post_journal_entry(journal_value,actor);
   UPDATE billing.invoice SET status='posted',posted_by=actor,posted_at=clock_timestamp(),journal_entry_id=journal_value WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND invoice_id=invoice_value;
   evidence:=invoice_value; result:=jsonb_build_object('ok',true,'id',evidence,'status','posted','invoiceNumber',inv.invoice_number,'amountMinor',inv.total_minor::text);
 END IF;
 result:=result||jsonb_build_object('replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,cmd,p_key,digest_value,evidence,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,cmd,CASE p_action WHEN 'fee-item' THEN 'fee_item' WHEN 'fee-schedule' THEN 'fee_schedule' WHEN 'fee-generate' THEN 'fee_schedule' WHEN 'fee-opening' THEN 'fee_schedule' ELSE 'invoice' END,evidence::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'result',result));
 RETURN result;
 EXCEPTION WHEN invalid_parameter_value OR invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
 WHEN raise_exception THEN
   IF SQLERRM IN('BASIC_FEE_BATCH_LIMIT','BASIC_FEE_VOIDED_REVIEW','BASIC_FEE_AMBIGUOUS_ACCOUNT','BASIC_FEE_ACCOUNT_PERMISSION','BASIC_FEE_ACCOUNT_INACTIVE','BASIC_FEE_GUARDIAN_REQUIRED','BASIC_FEE_OPENING_CONFLICT','BASIC_FEE_LEGACY_RECONCILE','BASIC_FEE_AMBIGUOUS_ASSIGNMENT','BASIC_FEE_ASSIGNMENT_REVIEW','BASIC_FEE_RANGE_REVIEW') THEN RETURN jsonb_build_object('ok',false,'reason',lower(replace(SQLERRM,'_','-'))); END IF;
   RAISE;
 END;
END $fn$;
CREATE OR REPLACE FUNCTION billing.s07_validate_advanced_line()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  r record;
  occurrence record;
  expected_key text;
BEGIN
  IF NEW.basic_service_starts_on IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT i.billing_account_id, i.currency, i.issue_date, i.due_date,
         i.total_minor, i.subtotal_minor, i.status, i.idempotency_key,
         b.account_holder_ref, b.status AS account_status,
         a.fee_schedule_id, a.starts_on AS assign_starts_on,
         a.ends_on AS assign_ends_on, a.quantity AS assign_quantity,
         a.active AS assign_active,
         s.fee_item_id, s.frequency, s.starts_on AS schedule_starts_on,
         s.ends_on AS schedule_ends_on, s.due_days, s.active AS schedule_active,
         s.basic_section_id, f.amount_minor, f.income_account_id, f.currency AS item_currency
  INTO r
  FROM billing.invoice i
  JOIN billing.billing_account b
    ON b.tenant_id=i.tenant_id AND b.legal_entity_id=i.legal_entity_id
   AND b.billing_account_id=i.billing_account_id
  JOIN billing.fee_assignment a
    ON a.tenant_id=i.tenant_id AND a.legal_entity_id=i.legal_entity_id
   AND a.billing_account_id=i.billing_account_id
   AND a.fee_assignment_id=NEW.basic_assignment_id
  JOIN billing.fee_schedule s
    ON s.tenant_id=a.tenant_id AND s.legal_entity_id=a.legal_entity_id
   AND s.fee_schedule_id=a.fee_schedule_id
  JOIN billing.fee_item f
    ON f.tenant_id=s.tenant_id AND f.legal_entity_id=s.legal_entity_id
   AND f.fee_item_id=s.fee_item_id
  WHERE i.tenant_id=NEW.tenant_id AND i.legal_entity_id=NEW.legal_entity_id
    AND i.invoice_id=NEW.invoice_id;
  IF NOT FOUND OR r.basic_section_id IS NULL OR NOT r.assign_active
    OR NOT r.schedule_active OR r.account_status<>'active'
    OR r.assign_quantity<>1 OR NEW.line_number<>1
    OR r.status<>'draft' OR r.currency<>'BDT' OR r.item_currency<>'BDT'
    OR r.fee_item_id IS DISTINCT FROM NEW.fee_item_id
    OR r.amount_minor IS DISTINCT FROM NEW.total_minor
    OR r.income_account_id IS DISTINCT FROM NEW.income_account_id
    OR r.total_minor IS DISTINCT FROM NEW.total_minor
    OR r.subtotal_minor IS DISTINCT FROM NEW.total_minor
    OR NEW.unit_amount_minor IS DISTINCT FROM NEW.total_minor
    OR NEW.quantity<>1 OR NEW.basic_opening_reference IS NOT NULL
    OR NEW.basic_opening_cutover IS NOT NULL OR NEW.basic_original_due_date IS NOT NULL
    OR (r.assign_ends_on IS NOT NULL
         AND r.assign_ends_on<NEW.basic_service_starts_on)
    OR r.assign_starts_on>NEW.basic_service_starts_on
    OR EXISTS (
      SELECT 1 FROM billing.invoice_line prior_line
      WHERE prior_line.tenant_id=NEW.tenant_id
        AND prior_line.legal_entity_id=NEW.legal_entity_id
        AND prior_line.invoice_id=NEW.invoice_id
    )
  THEN
    RAISE EXCEPTION 'S07_INVALID_CANONICAL_SOURCE' USING ERRCODE='23514';
  END IF;
  expected_key:='basic-fee:'||r.account_holder_ref||':'||NEW.fee_item_id::text
    ||':'||NEW.basic_service_period;
  IF r.idempotency_key IS DISTINCT FROM expected_key THEN
    RAISE EXCEPTION 'S07_INVALID_CANONICAL_SOURCE' USING ERRCODE='23514';
  END IF;
  IF r.frequency='termly' THEN
    SELECT * INTO STRICT occurrence FROM billing.s07_term_occurrence(
      NEW.tenant_id,r.basic_section_id,r.schedule_starts_on,r.schedule_ends_on,
      NEW.basic_service_starts_on,r.issue_date,r.due_days,NULL);
  ELSE
    SELECT * INTO STRICT occurrence
    FROM billing.basic_fee_occurrence(
      r.frequency, r.schedule_starts_on, r.schedule_ends_on,
      NEW.basic_service_starts_on, r.issue_date, r.due_days, NULL
    );
  END IF;
  IF occurrence.period_key IS DISTINCT FROM NEW.basic_service_period
    OR occurrence.service_starts_on IS DISTINCT FROM NEW.basic_service_starts_on
    OR occurrence.service_ends_on IS DISTINCT FROM NEW.basic_service_ends_on
    OR occurrence.invoice_due_on IS DISTINCT FROM r.due_date
  THEN
    RAISE EXCEPTION 'S07_INVALID_CANONICAL_SOURCE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION billing.s07_validate_advanced_line() FROM PUBLIC;


INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612110001_S07-05_authoritative_academic_term','S07-05',
 'Isolated QA only: exact published academic term signed billing and immutable invoice provenance');
