-- BASIC-09: explicit first-school financial setup, no journals or balances invented.
INSERT INTO iam.permission(permission_key,description,required_assurance) VALUES('school.basic.finance.setup','Authorize initial school chart of accounts and document numbering','aal2') ON CONFLICT DO NOTHING;
ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept','admissions.application.applicant.convert',
 'finance.bank-line.reconcile','support.break-glass.request','sis.office.student.register','sis.office.student.correct',
 'finance.cash.collect','finance.cash.open','finance.cash.close','finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle',
 'finance.fee.item','finance.fee.schedule','finance.fee.generate','finance.fee.post','finance.fee.opening',
 'attendance.daily.save','attendance.daily.submit','attendance.daily.correct.request','attendance.daily.correct.approve','sis.office.student.photo',
 'academics.exam.create','academics.exam.subject','academics.exam.publish','academics.exam.question.save','academics.exam.question.finalize',
 'school.basic.profile','school.basic.year','school.basic.term','school.basic.curriculum','school.basic.program','school.basic.course','school.basic.section','school.basic.placement','school.basic.teacher','school.basic.policy','school.basic.policy.select','school.basic.permission','school.basic.branding','school.basic.finance.bootstrap'
));
CREATE FUNCTION platform.basic_finance_setup(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,ledger,billing,audit,pg_temp AS $fn$
DECLARE ctx record; entity uuid; zone text; currency text; today date; eligible boolean; books integer; rules integer; cfg jsonb; book_value uuid; cash_value uuid; unapplied_value uuid; ar_value uuid; income_value uuid; equity_value uuid; begin_day date; end_day date; cutover date; invoice_prefix text; receipt_prefix text; refund_prefix text; prior platform.operator_domain_command_receipt%ROWTYPE; hash_value text; corr uuid:=gen_random_uuid(); result jsonb; readiness boolean:=false;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 IF ctx.assurance_level<>'aal2' OR NOT COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.finance.setup')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT c.legal_entity_id,c.time_zone,e.default_currency INTO entity,zone,currency FROM tenancy.campus c JOIN tenancy.legal_entity e USING(tenant_id,legal_entity_id) WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;
 -- All finance masters are entity-wide. Never let one campus bootstrap another.
 eligible:=currency='BDT' AND (SELECT count(*) FROM tenancy.campus c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity)=1;
 SELECT count(*) INTO books FROM ledger.book b WHERE b.tenant_id=ctx.tenant_id AND b.legal_entity_id=entity;
 SELECT count(*),(array_agg(r.rule_document))[1] INTO rules,cfg FROM ledger.posting_rule_version r WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp());
 IF rules=1 THEN
  readiness:= (SELECT count(*) FROM ledger.account a JOIN ledger.book b USING(tenant_id,legal_entity_id,book_id) WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.active AND b.active AND b.base_currency='BDT' AND a.book_id::text=cfg->>'bookId' AND ((a.account_id::text IN(cfg->>'cashAccountId',cfg->>'receivableAccountId') AND a.account_type='asset') OR (a.account_id::text=cfg->>'unappliedCashAccountId' AND a.account_type='liability')))=3
  AND (SELECT count(*) FROM ledger.fiscal_period f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.book_id::text=cfg->>'bookId' AND f.status='open' AND today BETWEEN f.starts_on AND f.ends_on)=1
  AND (SELECT count(*) FROM billing.document_sequence d WHERE d.tenant_id=ctx.tenant_id AND d.legal_entity_id=entity AND d.document_type IN('invoice','receipt','refund'))=3;
 END IF;
 IF p_action='list' THEN RETURN jsonb_build_object('ok',true,'date',today,'eligible',eligible,'empty',books=0 AND NOT EXISTS(SELECT 1 FROM ledger.posting_rule_version WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) AND NOT EXISTS(SELECT 1 FROM billing.document_sequence WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) AND NOT EXISTS(SELECT 1 FROM billing.invoice WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) AND NOT EXISTS(SELECT 1 FROM billing.billing_account WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity),'ready',readiness,'bookCount',books,'openingCutover',cfg->>'openingCutoverDate'); END IF;
 IF p_action<>'bootstrap' OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>6 OR NOT(p_payload ?& ARRAY['startsOn','endsOn','openingCutover','invoicePrefix','receiptPrefix','refundPrefix']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF NOT eligible THEN RETURN jsonb_build_object('ok',false,'reason','tenant-admin-required'); END IF;
 hash_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|basic-finance-setup|'||entity::text,0));
 SELECT * INTO prior FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type='school.basic.finance.bootstrap' AND r.idempotency_key=p_key;
 IF FOUND THEN IF prior.request_hash<>hash_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF; RETURN prior.response_body||jsonb_build_object('replayed',true); END IF;
 IF EXISTS(SELECT 1 FROM ledger.book WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) OR EXISTS(SELECT 1 FROM ledger.posting_rule_version WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) OR EXISTS(SELECT 1 FROM billing.document_sequence WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) OR EXISTS(SELECT 1 FROM billing.invoice WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) OR EXISTS(SELECT 1 FROM billing.billing_account WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity) THEN RETURN jsonb_build_object('ok',false,'reason','existing-finance-review'); END IF;
 begin_day:=(p_payload->>'startsOn')::date;end_day:=(p_payload->>'endsOn')::date;cutover:=NULLIF(p_payload->>'openingCutover','')::date;
 invoice_prefix:=p_payload->>'invoicePrefix';receipt_prefix:=p_payload->>'receiptPrefix';refund_prefix:=p_payload->>'refundPrefix';
 IF begin_day IS NULL OR end_day IS NULL OR today NOT BETWEEN begin_day AND end_day OR end_day-begin_day>366 OR (cutover IS NOT NULL AND (extract(day FROM cutover)<>1 OR cutover>today OR cutover<begin_day)) OR COALESCE(invoice_prefix,'') !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,19}$' OR COALESCE(receipt_prefix,'') !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,19}$' OR COALESCE(refund_prefix,'') !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,19}$' OR lower(invoice_prefix)=lower(receipt_prefix) OR lower(invoice_prefix)=lower(refund_prefix) OR lower(receipt_prefix)=lower(refund_prefix) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 INSERT INTO ledger.book(tenant_id,legal_entity_id,code,name,base_currency) VALUES(ctx.tenant_id,entity,'SCHOOL','School operating ledger','BDT') RETURNING book_id INTO book_value;
 cash_value:=gen_random_uuid();unapplied_value:=gen_random_uuid();ar_value:=gen_random_uuid();income_value:=gen_random_uuid();equity_value:=gen_random_uuid();
 INSERT INTO ledger.account(tenant_id,legal_entity_id,book_id,account_id,account_code,account_name,account_type,natural_balance,control_account)
 SELECT ctx.tenant_id,entity,book_value,x.id,x.code,x.name,x.kind,x.side,x.control FROM (VALUES(cash_value,'CASH','Cash on hand','asset','debit',false),(ar_value,'AR','Student receivables','asset','debit',true),(unapplied_value,'UNAPPLIED','Unapplied collections','liability','credit',true),(income_value,'FEES','School fee income','income','credit',false),(equity_value,'OPENING','Opening balance equity','equity','credit',true)) x(id,code,name,kind,side,control);
 INSERT INTO ledger.fiscal_period(tenant_id,legal_entity_id,book_id,period_code,starts_on,ends_on) VALUES(ctx.tenant_id,entity,book_value,'INITIAL-'||begin_day::text,begin_day,end_day);
 cfg:=jsonb_build_object('bookId',book_value,'cashAccountId',cash_value,'unappliedCashAccountId',unapplied_value,'receivableAccountId',ar_value);
 IF cutover IS NOT NULL THEN cfg:=cfg||jsonb_build_object('openingCutoverDate',cutover,'openingEquityAccountId',equity_value); END IF;
 INSERT INTO ledger.posting_rule_version(tenant_id,legal_entity_id,posting_rule_id,version,trigger_name,rule_document,effective_from,created_by) VALUES(ctx.tenant_id,entity,gen_random_uuid(),1,'basic.cash-counter',cfg,clock_timestamp(),ctx.account_id::text);
 INSERT INTO billing.document_sequence(tenant_id,legal_entity_id,document_type,prefix) VALUES(ctx.tenant_id,entity,'invoice',invoice_prefix),(ctx.tenant_id,entity,'receipt',receipt_prefix),(ctx.tenant_id,entity,'refund',refund_prefix);
 result:=jsonb_build_object('ok',true,'bookId',book_value,'replayed',false);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,'school.basic.finance.bootstrap',p_key,hash_value,book_value,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,'school.basic.finance.bootstrap','ledger_book',book_value::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'legalEntityId',entity,'openingCutover',cutover));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');
 WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_finance_setup(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_finance_setup(uuid,text,jsonb,text) TO app_production_runtime;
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

  IF executable_security_definer_count <> 29 THEN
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
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020009_BASIC-09_finance_setup','BASIC-09','Explicit initial school finance setup') ON CONFLICT(migration_id) DO NOTHING;
