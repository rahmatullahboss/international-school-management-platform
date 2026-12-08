-- Source-pinned S07-01 proposed forward-only schema migration.
-- NOT ADMITTED: do not add to any Production manifest until independently
-- reviewed, actual target preflight, verified backup and signed E2E acceptance.
-- This file is self-contained. Apply ONLY in one migration-controlled transaction.
-- Never run via generic SQL console/autocommit or on a live database.
--
-- Baseline: canonical BASIC-15 signed fee writer; no parallel financial writer.
-- Existing legacy monthly/one-time/opening rows remain unchanged.
DO $s07_preflight$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM platform.schema_migration
    WHERE migration_id='202612020015_BASIC-15_student_lifecycle'
      AND stream_id='BASIC-15'
  ) OR EXISTS (
    SELECT 1 FROM platform.schema_migration
    WHERE migration_id='202612080001_S07-01_recurring_fee'
       OR stream_id='S07-01'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='platform' AND p.proname='basic_fee_demands'
      AND pg_get_function_identity_arguments(p.oid)
        ='p_session uuid, p_action text, p_payload jsonb, p_key text'
      AND p.prosecdef
  ) OR NOT has_function_privilege(
    'app_production_runtime','platform.basic_fee_demands(uuid,text,jsonb,text)','EXECUTE'
  ) OR EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid='billing.invoice_line'::regclass
      AND attname IN('basic_service_starts_on','basic_service_ends_on')
      AND attnum>0 AND NOT attisdropped
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid='billing.fee_schedule'::regclass
      AND c.conname='fee_schedule_frequency_check' AND c.contype='c'
      AND c.convalidated
  ) OR current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 189999
  THEN
    RAISE EXCEPTION 'S07_01_BASELINE_OR_RECEIPT_DRIFT'
      USING ERRCODE='55000';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='billing'
      AND (p.proname LIKE 's07_%'
        OR p.proname='basic_fee_occurrence')
  ) OR EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='billing' AND NOT t.tgisinternal
      AND t.tgname LIKE 's07_%'
  )
  THEN RAISE EXCEPTION 'S07_01_PARTIAL_OR_FOREIGN_SOURCE'
    USING ERRCODE='55000';
  END IF;
END;
$s07_preflight$;


-- Verified component: infra/database/verification/s07-fee-occurrence-candidate.sql
-- S07 private calculation candidate. NOT a production migration or signed writer.
-- The caller must resolve the authoritative schedule, campus date, permissions,
-- enrollment, cutover and locked billing history before using this result.
CREATE FUNCTION billing.basic_fee_occurrence(
  p_frequency text,
  p_starts_on date,
  p_ends_on date,
  p_occurrence_on date,
  p_today date,
  p_due_days integer,
  p_opening_cutover date
)
RETURNS TABLE (
  period_key text,
  service_starts_on date,
  service_ends_on date,
  scheduled_due_on date,
  invoice_due_on date
)
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
  min_date CONSTANT date := DATE '0001-01-01';
  max_date CONSTANT date := DATE '9999-12-31';
  elapsed integer;
  stride integer;
  next_on date;
BEGIN
  IF p_frequency IS NULL OR p_frequency NOT IN ('weekly', 'quarterly', 'annually')
    OR p_starts_on IS NULL OR p_starts_on NOT BETWEEN min_date AND max_date
    OR p_occurrence_on IS NULL OR p_occurrence_on NOT BETWEEN min_date AND max_date
    OR p_today IS NULL OR p_today NOT BETWEEN min_date AND max_date
    OR (p_ends_on IS NOT NULL AND
        (p_ends_on NOT BETWEEN min_date AND max_date OR p_ends_on < p_starts_on))
    OR (p_opening_cutover IS NOT NULL AND
        (p_opening_cutover NOT BETWEEN min_date AND max_date OR p_opening_cutover > p_today))
    OR p_due_days IS NULL OR p_due_days NOT BETWEEN 0 AND 365
    OR p_occurrence_on < p_starts_on OR p_occurrence_on > p_today
    OR (p_ends_on IS NOT NULL AND p_occurrence_on > p_ends_on)
    OR (p_opening_cutover IS NOT NULL AND p_occurrence_on < p_opening_cutover)
  THEN
    RAISE EXCEPTION 'S07_INVALID_OCCURRENCE' USING ERRCODE = '22023';
  END IF;

  IF p_frequency = 'weekly' THEN
    elapsed := p_occurrence_on - p_starts_on;
    IF elapsed % 7 <> 0 THEN
      RAISE EXCEPTION 'S07_UNALIGNED_OCCURRENCE' USING ERRCODE = '22023';
    END IF;
    next_on := p_occurrence_on + 7;
  ELSE
    stride := CASE WHEN p_frequency = 'quarterly' THEN 3 ELSE 12 END;
    elapsed := ((EXTRACT(YEAR FROM p_occurrence_on)::integer
      - EXTRACT(YEAR FROM p_starts_on)::integer) * 12)
      + EXTRACT(MONTH FROM p_occurrence_on)::integer
      - EXTRACT(MONTH FROM p_starts_on)::integer;
    IF elapsed % stride <> 0 OR
       (p_starts_on + make_interval(months => elapsed))::date <> p_occurrence_on THEN
      RAISE EXCEPTION 'S07_UNALIGNED_OCCURRENCE' USING ERRCODE = '22023';
    END IF;
    -- Always anchor the next occurrence to the original date; never drift
    -- after February or a short month.
    next_on := (p_starts_on + make_interval(months => elapsed + stride))::date;
  END IF;

  period_key := p_frequency || ':' || to_char(p_occurrence_on, 'YYYY-MM-DD');
  service_starts_on := p_occurrence_on;
  service_ends_on := least(next_on - 1, coalesce(p_ends_on, max_date), max_date);
  scheduled_due_on := p_occurrence_on + p_due_days;
  IF scheduled_due_on > max_date THEN
    RAISE EXCEPTION 'S07_DUE_DATE_OVERFLOW' USING ERRCODE = '22023';
  END IF;
  -- Preserve the existing writer's rule that a newly created invoice cannot
  -- have an operational due date before its issue date.
  invoice_due_on := greatest(p_today, scheduled_due_on);
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION billing.basic_fee_occurrence(
  text, date, date, date, date, integer, date
) FROM PUBLIC;


-- Verified component: infra/database/verification/s07-fee-service-range-candidate.sql
-- S07 verification-only candidate. Do not apply to a live database.
-- Reuses canonical invoice lines; never backfills or reinterprets old history.
ALTER TABLE billing.invoice_line
  ADD COLUMN basic_service_starts_on date,
  ADD COLUMN basic_service_ends_on date,
  ADD CONSTRAINT s07_service_range CHECK (
    (basic_service_starts_on IS NULL AND basic_service_ends_on IS NULL)
    OR (
      basic_service_starts_on IS NOT NULL AND basic_service_ends_on IS NOT NULL
      AND basic_service_starts_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
      AND basic_service_ends_on BETWEEN basic_service_starts_on AND DATE '9999-12-31'
      AND basic_assignment_id IS NOT NULL AND basic_service_period IS NOT NULL
      AND basic_opening_reference IS NULL
      AND basic_service_period ~ '^(weekly|quarterly|annually):[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND split_part(basic_service_period, ':', 2) = to_char(basic_service_starts_on, 'YYYY-MM-DD')
    )
  );

CREATE FUNCTION billing.s07_keep_service_range()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.basic_service_starts_on IS NOT NULL THEN
    RAISE EXCEPTION 'S07_IMMUTABLE_SERVICE_LINE' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.basic_service_starts_on IS NOT NULL THEN
      RAISE EXCEPTION 'S07_NO_LEGACY_REINTERPRETATION' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION billing.s07_keep_service_range() FROM PUBLIC;

CREATE TRIGGER s07_keep_service_range
BEFORE UPDATE OR DELETE ON billing.invoice_line
FOR EACH ROW EXECUTE FUNCTION billing.s07_keep_service_range();

-- Caller must hold the existing per-student transaction lock, resolve the
-- account and fee item via signed authorization, and check exact replay first.
-- A "clear" result is not permission to generate an invoice.
CREATE FUNCTION billing.s07_history_guard(
  p_tenant uuid, p_entity uuid, p_account uuid, p_item uuid,
  p_starts_on date, p_ends_on date
)
-- VOLATILE permits a fresh READ COMMITTED snapshot after the caller's lock.
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  h record;
  old_start date;
  old_end date;
  overlap_found boolean := false;
BEGIN
  IF p_tenant IS NULL OR p_entity IS NULL OR p_account IS NULL OR p_item IS NULL
    OR current_setting('app.tenant_id', true) IS DISTINCT FROM p_tenant::text
    OR p_starts_on IS NULL OR p_ends_on IS NULL
    OR p_starts_on NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
    OR p_ends_on NOT BETWEEN p_starts_on AND DATE '9999-12-31'
    OR NOT EXISTS (
      SELECT 1 FROM billing.billing_account a
      WHERE a.tenant_id=p_tenant AND a.legal_entity_id=p_entity
        AND a.billing_account_id=p_account
    )
    OR NOT EXISTS (
      SELECT 1 FROM billing.fee_item f
      WHERE f.tenant_id=p_tenant AND f.legal_entity_id=p_entity AND f.fee_item_id=p_item
    )
  THEN
    RAISE EXCEPTION 'S07_INVALID_HISTORY_SCOPE' USING ERRCODE = '22023';
  END IF;

  FOR h IN
    SELECT l.basic_service_period AS period_key, l.basic_service_starts_on AS starts_on,
           l.basic_service_ends_on AS ends_on, i.status
    FROM billing.invoice i
    JOIN billing.invoice_line l USING (tenant_id, legal_entity_id, invoice_id)
    WHERE i.tenant_id=p_tenant AND i.legal_entity_id=p_entity
      AND i.billing_account_id=p_account AND l.fee_item_id=p_item
  LOOP
    IF h.starts_on IS NOT NULL THEN
      old_start := h.starts_on;
      old_end := h.ends_on;
    ELSIF h.period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
      AND left(h.period_key,4) <> '0000' THEN
      -- Legacy monthly and opening-balance keys represent the entire month.
      old_start := (h.period_key || '-01')::date;
      old_end := (old_start + interval '1 month')::date - 1;
    ELSE
      -- Once-per-year keys, unknown legacy and missing advanced provenance
      -- cannot establish an exact service interval; require reconciliation.
      RETURN 'review';
    END IF;
    IF old_start <= p_ends_on AND p_starts_on <= old_end THEN
      IF h.status = 'voided' THEN RETURN 'review'; END IF;
      overlap_found := true;
    END IF;
  END LOOP;
  RETURN CASE WHEN overlap_found THEN 'overlap' ELSE 'clear' END;
END;
$$;
REVOKE ALL ON FUNCTION billing.s07_history_guard(uuid,uuid,uuid,uuid,date,date) FROM PUBLIC;


-- Verified component: infra/database/verification/s07-weekly-signed-writer-candidate.sql
-- Isolated forward-only S07 signed writer candidate derived from BASIC-15.
-- Requires occurrence and service-range candidate SQL; not in production manifest.
-- Extend the existing canonical schedule constraint, retaining all legacy values.
ALTER TABLE billing.fee_schedule DROP CONSTRAINT fee_schedule_frequency_check;
ALTER TABLE billing.fee_schedule ADD CONSTRAINT fee_schedule_frequency_check
  CHECK (frequency IN ('one-time','weekly','monthly','termly','annually','quarterly'));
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
 IF p_action='list' THEN
   IF NOT (COALESCE((iam.evaluate_browser_permission(p_session,'billing.fee.write')->>'allowed')::boolean,false) OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.invoice.write')->>'allowed')::boolean,false) OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.invoice.post')->>'allowed')::boolean,false) OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.opening-balance.write')->>'allowed')::boolean,false)) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
   RETURN jsonb_build_object('ok',true,'date',today,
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
   IF frequency_value IS NULL OR frequency_value NOT IN('monthly','one-time','weekly','quarterly','annually') OR start_value IS NULL OR (end_value IS NOT NULL AND end_value<start_value) OR due_days_value IS NULL OR due_days_value NOT BETWEEN 0 AND 365 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   SELECT * INTO sec FROM academics.class_section s WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id AND s.section_id=section_value AND s.publication_state='published' AND EXISTS(SELECT 1 FROM student_lifecycle.basic_section_placement m WHERE m.tenant_id=s.tenant_id AND m.section_id=s.section_id);
   IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM billing.fee_item f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.fee_item_id=item_value AND f.active AND f.currency='BDT' AND f.tax_basis_points=0) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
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
   IF NOT FOUND OR sched.frequency NOT IN('monthly','one-time','weekly','quarterly','annually') THEN RETURN jsonb_build_object('ok',false,'reason','unsupported-fee'); END IF;
   advanced:=sched.frequency IN('weekly','quarterly','annually');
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
     SELECT * INTO STRICT occurrence FROM billing.basic_fee_occurrence(sched.frequency,sched.starts_on,sched.ends_on,start_value,today,sched.due_days,opening_cutover);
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
REVOKE ALL ON FUNCTION platform.basic_fee_demands(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_fee_demands(uuid,text,jsonb,text) TO app_production_runtime;


-- Verified component: infra/database/verification/s07-fee-provenance-candidate.sql
-- S07 verification-only strict provenance guard. NOT a live migration.
-- Apply after occurrence, range and signed writer candidates.
-- Explicitly avoid changing historical monthly/one-time financial records.

-- Advanced service period labels must never be silently stored as legacy
-- unbounded lines. Existing monthly and one-time rows remain unaffected.
ALTER TABLE billing.invoice_line ADD CONSTRAINT s07_advanced_range_required
  CHECK (basic_service_period IS NULL
    OR basic_service_period !~ '^(weekly|quarterly|annually):'
    OR basic_service_starts_on IS NOT NULL);

-- A new advanced line must be traceable to exactly the canonical signed
-- invoice, assignment, item, account, schedule and anchored occurrence.
CREATE FUNCTION billing.s07_validate_advanced_line()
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
  SELECT * INTO STRICT occurrence
  FROM billing.basic_fee_occurrence(
    r.frequency, r.schedule_starts_on, r.schedule_ends_on,
    NEW.basic_service_starts_on, r.issue_date, r.due_days, NULL
  );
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
CREATE TRIGGER s07_validate_advanced_line
BEFORE INSERT ON billing.invoice_line
FOR EACH ROW EXECUTE FUNCTION billing.s07_validate_advanced_line();

-- Posting and payment legitimately update status, journal, allocations and
-- balance. Freeze only the identifiers and monetary evidence used to prove
-- what the invoice originally billed.
CREATE FUNCTION billing.s07_keep_invoice_source()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  is_advanced boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM billing.invoice_line l
    WHERE l.tenant_id=OLD.tenant_id
      AND l.legal_entity_id=OLD.legal_entity_id
      AND l.invoice_id=OLD.invoice_id
      AND l.basic_service_starts_on IS NOT NULL
  ) INTO is_advanced;
  IF is_advanced AND (
    TG_OP='DELETE' OR (
      NEW.tenant_id, NEW.legal_entity_id, NEW.invoice_id,
      NEW.billing_account_id, NEW.invoice_number,
      NEW.issue_date, NEW.due_date, NEW.currency,
      NEW.subtotal_minor, NEW.adjustment_minor, NEW.tax_minor,
      NEW.total_minor, NEW.created_by, NEW.created_at,
      NEW.idempotency_key
    ) IS DISTINCT FROM (
      OLD.tenant_id, OLD.legal_entity_id, OLD.invoice_id,
      OLD.billing_account_id, OLD.invoice_number,
      OLD.issue_date, OLD.due_date, OLD.currency,
      OLD.subtotal_minor, OLD.adjustment_minor, OLD.tax_minor,
      OLD.total_minor, OLD.created_by, OLD.created_at,
      OLD.idempotency_key
    )
  ) THEN
    RAISE EXCEPTION 'S07_IMMUTABLE_INVOICE_SOURCE' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION billing.s07_keep_invoice_source() FROM PUBLIC;
CREATE TRIGGER s07_keep_invoice_source
BEFORE UPDATE OR DELETE ON billing.invoice
FOR EACH ROW EXECUTE FUNCTION billing.s07_keep_invoice_source();

-- Once an advanced invoice exists, moving its assignment to another account
-- or schedule, or rewriting its effective dates, destroys invoice provenance.
CREATE FUNCTION billing.s07_keep_assignment_source()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  used_advanced boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM billing.invoice_line l
    WHERE l.tenant_id=OLD.tenant_id
      AND l.legal_entity_id=OLD.legal_entity_id
      AND l.basic_assignment_id=OLD.fee_assignment_id
      AND l.basic_service_starts_on IS NOT NULL
  ) INTO used_advanced;
  IF used_advanced AND (
    TG_OP='DELETE' OR (
      NEW.tenant_id, NEW.legal_entity_id,
      NEW.fee_assignment_id, NEW.billing_account_id,
      NEW.fee_schedule_id, NEW.starts_on, NEW.ends_on, NEW.quantity
    ) IS DISTINCT FROM (
      OLD.tenant_id, OLD.legal_entity_id,
      OLD.fee_assignment_id, OLD.billing_account_id,
      OLD.fee_schedule_id, OLD.starts_on, OLD.ends_on, OLD.quantity
    )
  ) THEN
    RAISE EXCEPTION 'S07_IMMUTABLE_ASSIGNMENT_SOURCE' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION billing.s07_keep_assignment_source() FROM PUBLIC;
CREATE TRIGGER s07_keep_assignment_source
BEFORE UPDATE OR DELETE ON billing.fee_assignment
FOR EACH ROW EXECUTE FUNCTION billing.s07_keep_assignment_source();

-- Fee schedule deactivation is permitted, but rewriting the historical
-- cadence/anchor/source item is not: create a new schedule revision instead.
CREATE FUNCTION billing.s07_keep_schedule_source()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  used_advanced boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM billing.fee_assignment a
    JOIN billing.invoice_line l ON l.tenant_id=a.tenant_id
      AND l.legal_entity_id=a.legal_entity_id
      AND l.basic_assignment_id=a.fee_assignment_id
    WHERE a.tenant_id=OLD.tenant_id
      AND a.legal_entity_id=OLD.legal_entity_id
      AND a.fee_schedule_id=OLD.fee_schedule_id
      AND l.basic_service_starts_on IS NOT NULL
  ) INTO used_advanced;
  IF used_advanced AND (
    TG_OP='DELETE' OR (
      NEW.tenant_id, NEW.legal_entity_id,
      NEW.fee_schedule_id, NEW.fee_item_id,
      NEW.frequency, NEW.starts_on, NEW.ends_on,
      NEW.due_days, NEW.basic_section_id
    ) IS DISTINCT FROM (
      OLD.tenant_id, OLD.legal_entity_id,
      OLD.fee_schedule_id, OLD.fee_item_id,
      OLD.frequency, OLD.starts_on, OLD.ends_on,
      OLD.due_days, OLD.basic_section_id
    )
  ) THEN
    RAISE EXCEPTION 'S07_IMMUTABLE_SCHEDULE_SOURCE' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION billing.s07_keep_schedule_source() FROM PUBLIC;
CREATE TRIGGER s07_keep_schedule_source
BEFORE UPDATE OR DELETE ON billing.fee_schedule
FOR EACH ROW EXECUTE FUNCTION billing.s07_keep_schedule_source();


-- Verified component: infra/database/verification/s07-fee-account-holder-candidate.sql
-- Isolated S07 verification only. Requires the provenance candidate.

-- Changing the account-holder identity would silently move all historical
-- advanced invoices to another student despite an immutable invoice parent.
-- Permit operational suspension/reactivation only, not identity relabeling.
CREATE FUNCTION billing.s07_keep_account_holder()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  used_advanced boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM billing.invoice i
    JOIN billing.invoice_line l
      ON l.tenant_id=i.tenant_id
     AND l.legal_entity_id=i.legal_entity_id
     AND l.invoice_id=i.invoice_id
    WHERE i.tenant_id=OLD.tenant_id
      AND i.legal_entity_id=OLD.legal_entity_id
      AND i.billing_account_id=OLD.billing_account_id
      AND l.basic_service_starts_on IS NOT NULL
  ) INTO used_advanced;
  IF used_advanced AND (
    TG_OP='DELETE' OR (
      NEW.tenant_id, NEW.legal_entity_id, NEW.billing_account_id,
      NEW.account_holder_ref, NEW.currency, NEW.created_at
    ) IS DISTINCT FROM (
      OLD.tenant_id, OLD.legal_entity_id, OLD.billing_account_id,
      OLD.account_holder_ref, OLD.currency, OLD.created_at
    )
  ) THEN
    RAISE EXCEPTION 'S07_IMMUTABLE_ACCOUNT_HOLDER' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION billing.s07_keep_account_holder() FROM PUBLIC;
CREATE TRIGGER s07_keep_account_holder
BEFORE UPDATE OR DELETE ON billing.billing_account
FOR EACH ROW EXECUTE FUNCTION billing.s07_keep_account_holder();


-- Immutable schema receipt is inserted only after all components succeed.
-- The release controller must commit this statement in the same transaction.
INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES(
  '202612080001_S07-01_recurring_fee',
  'S07-01',
  'Signed recurring fee period, canonical history/provenance and anchored occurrence'
);
