-- BASIC-26: additive, bounded read-only ledger trend using existing expense authorization.
-- Preserve BASIC-19 daily reads and mutation implementation unchanged.
CREATE OR REPLACE FUNCTION platform.basic_expenses(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,billing,ledger,hr,audit,pg_temp AS $fn$
DECLARE ctx record; entity uuid; zone text; today date; report_day date; actor text; can_write boolean; can_review boolean; can_setup boolean; salary_write boolean; salary_review boolean; salary_staff uuid; salary_month date; salary_name text; salary_source text; cfg jsonb; rules integer; book uuid; cash uuid; period uuid; periods integer; category uuid; amount bigint; jid uuid; journal ledger.journal_entry%ROWTYPE; cs billing.cashier_session%ROWTYPE; reviewer platform.operator_domain_command_receipt%ROWTYPE; reverse_request platform.operator_domain_command_receipt%ROWTYPE; reverse_approval platform.operator_domain_command_receipt%ROWTYPE; reversal uuid; command_name text; digest_value text; prev platform.operator_domain_command_receipt%ROWTYPE; corr uuid:=gen_random_uuid(); result jsonb; label_value text; code_value text; reason_value text; decision text; total jsonb;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive');END IF;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 SELECT c.legal_entity_id,c.time_zone INTO entity,zone FROM tenancy.campus c JOIN tenancy.legal_entity l USING(tenant_id,legal_entity_id) WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id AND l.default_currency='BDT';
 IF entity IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF (SELECT count(*) FROM tenancy.campus WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity)<>1 THEN RETURN jsonb_build_object('ok',false,'reason','tenant-admin-required');END IF;
 today:=(clock_timestamp() AT TIME ZONE zone)::date;actor:=ctx.account_id::text;
 can_write:=COALESCE((iam.evaluate_browser_permission(p_session,'billing.expense.write')->>'allowed')::boolean,false);
 can_review:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'billing.expense.approve')->>'allowed')::boolean,false);
 can_setup:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'school.basic.finance.setup')->>'allowed')::boolean,false);
 salary_write:=COALESCE((iam.evaluate_browser_permission(p_session,'hr.salary.write')->>'allowed')::boolean,false);
 salary_review:=ctx.assurance_level='aal2' AND COALESCE((iam.evaluate_browser_permission(p_session,'hr.salary.approve')->>'allowed')::boolean,false);
 IF NOT(can_write OR can_review OR can_setup OR salary_write OR salary_review) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 SELECT count(*),(array_agg(r.rule_document))[1] INTO rules,cfg FROM ledger.posting_rule_version r WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp());
 IF rules<>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required');END IF;
 book:=(cfg->>'bookId')::uuid;cash:=(cfg->>'cashAccountId')::uuid;
 IF NOT EXISTS(SELECT 1 FROM ledger.account a JOIN ledger.book b USING(tenant_id,legal_entity_id,book_id) WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.book_id=book AND a.account_id=cash AND a.account_type='asset' AND a.active AND b.active AND b.base_currency='BDT') THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required');END IF;
 IF p_action='monthly' THEN
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1 OR COALESCE(p_payload->>'month','') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
  report_day:=((p_payload->>'month')||'-01')::date;
  IF report_day>today OR report_day<DATE '0002-01-01' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
  WITH months AS (
    SELECT generate_series(report_day-interval '5 months',report_day,interval '1 month')::date AS month_start
  ), posted AS (
    SELECT date_trunc('month',j.entry_date::timestamp)::date AS month_start,
      COALESCE(sum(CASE WHEN l.side='credit' THEN l.amount_minor ELSE -l.amount_minor END) FILTER(WHERE a.account_type='income'),0) AS income,
      COALESCE(sum(CASE WHEN l.side='debit' THEN l.amount_minor ELSE -l.amount_minor END) FILTER(WHERE a.account_type='expense'),0) AS expense
    FROM ledger.journal_entry j
    JOIN ledger.journal_line l USING(tenant_id,legal_entity_id,journal_entry_id)
    JOIN ledger.account a USING(tenant_id,legal_entity_id,account_id)
    WHERE j.tenant_id=ctx.tenant_id AND j.legal_entity_id=entity AND j.book_id=book
      AND j.status='posted' AND l.currency='BDT'
      AND j.entry_date>=report_day-interval '5 months'
      AND j.entry_date<report_day+interval '1 month' AND j.entry_date<=today
    GROUP BY 1
  )
  SELECT jsonb_agg(jsonb_build_object('month',to_char(m.month_start,'YYYY-MM'),'incomeMinor',COALESCE(p.income,0)::text,'expenseMinor',COALESCE(p.expense,0)::text) ORDER BY m.month_start)
    INTO total FROM months m LEFT JOIN posted p USING(month_start);
  RETURN jsonb_build_object('ok',true,'reportMonth',to_char(report_day,'YYYY-MM'),'asOf',today,'months',total);
 END IF;
 IF p_action='list' THEN
 report_day:=COALESCE((p_payload->>'date')::date,today);IF report_day>today THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 SELECT jsonb_build_object('cashInMinor',COALESCE(sum(l.amount_minor) FILTER(WHERE l.account_id=cash AND l.side='debit'),0)::text,'cashOutMinor',COALESCE(sum(l.amount_minor) FILTER(WHERE l.account_id=cash AND l.side='credit'),0)::text,'feeCollectionsMinor',COALESCE(sum(l.amount_minor) FILTER(WHERE l.account_id=cash AND l.side='debit' AND j.source_document_type='payment'),0)::text,'refundsMinor',COALESCE(sum(l.amount_minor) FILTER(WHERE l.account_id=cash AND l.side='credit' AND j.source_document_type='payment-reversal'),0)::text,'cashExpensesMinor',COALESCE(sum(l.amount_minor) FILTER(WHERE l.account_id=cash AND l.side='credit' AND j.source_document_type IN('basic-expense','basic-salary')),0)::text,'incomeMinor',COALESCE(sum(CASE WHEN l.side='credit' THEN l.amount_minor ELSE -l.amount_minor END) FILTER(WHERE a.account_type='income'),0)::text,'expenseMinor',COALESCE(sum(CASE WHEN l.side='debit' THEN l.amount_minor ELSE -l.amount_minor END) FILTER(WHERE a.account_type='expense'),0)::text)
 INTO total FROM ledger.journal_entry j JOIN ledger.journal_line l USING(tenant_id,legal_entity_id,journal_entry_id) JOIN ledger.account a USING(tenant_id,legal_entity_id,account_id) WHERE j.tenant_id=ctx.tenant_id AND j.legal_entity_id=entity AND j.book_id=book AND j.status='posted' AND j.entry_date=report_day AND l.currency='BDT';
 RETURN jsonb_build_object('ok',true,'date',today,'reportDate',report_day,'canWrite',can_write,'canReview',can_review,'canSetup',can_setup,'totals',total,
 'salaryWrite',salary_write,'salaryReview',salary_review,'staff',CASE WHEN salary_write OR salary_review THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.staff_id,'name',h.display_name,'number',h.staff_number::text) ORDER BY h.display_name) FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.campus_id=ctx.campus_id AND h.legal_entity_id=entity AND h.employment_status IN('active','on-leave','ended','suspended')),'[]') ELSE '[]'::jsonb END,
 'accounts',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.account_id,'code',a.account_code,'name',a.account_name) ORDER BY a.account_code) FROM ledger.account a WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.book_id=book AND a.account_type='expense' AND a.active AND NOT a.control_account),'[]'),
 'cashierSession',(SELECT jsonb_build_object('id',c.cashier_session_id,'expectedMinor',c.expected_cash_minor::text) FROM billing.cashier_session c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_id=actor AND c.status='open' AND (c.opened_at AT TIME ZONE zone)::date=today AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=c.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type='finance.cash.open' AND r.domain_evidence_id=c.cashier_session_id)),
 'expenses',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT j.journal_entry_id AS id,j.entry_number::text AS number,j.entry_date AS date,j.description,a.account_name AS category,l.amount_minor::text AS "amountMinor",j.created_by=actor AS own,EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt z WHERE z.tenant_id=j.tenant_id AND z.command_type='finance.expense.reverse.request' AND z.domain_evidence_id=j.journal_entry_id AND z.actor_account_id=ctx.account_id) AS "ownReversal",j.source_document_type='basic-salary' AS salary,CASE WHEN EXISTS(SELECT 1 FROM ledger.journal_entry z WHERE z.tenant_id=j.tenant_id AND z.legal_entity_id=j.legal_entity_id AND z.reversal_of=j.journal_entry_id AND z.status='posted') THEN 'reversed' WHEN EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt z WHERE z.tenant_id=j.tenant_id AND z.command_type='finance.expense.cancel' AND z.domain_evidence_id=j.journal_entry_id) THEN 'cancelled' WHEN EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt z WHERE z.tenant_id=j.tenant_id AND z.command_type='finance.expense.reverse.approve' AND z.domain_evidence_id=j.journal_entry_id) THEN 'reverse-approved' WHEN EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt z WHERE z.tenant_id=j.tenant_id AND z.command_type='finance.expense.reverse.request' AND z.domain_evidence_id=j.journal_entry_id) THEN 'reverse-pending' WHEN j.status='posted' THEN 'paid' WHEN review.response_body->>'decision'='reject' THEN 'rejected' WHEN review.response_body->>'decision'='approve' THEN 'approved' ELSE 'pending' END AS state FROM ledger.journal_entry j JOIN ledger.journal_line l USING(tenant_id,legal_entity_id,journal_entry_id) JOIN ledger.account a USING(tenant_id,legal_entity_id,account_id) LEFT JOIN LATERAL(SELECT r.response_body FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=j.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type='finance.expense.review' AND r.domain_evidence_id=j.journal_entry_id LIMIT 1) review ON true WHERE j.tenant_id=ctx.tenant_id AND j.legal_entity_id=entity AND j.book_id=book AND j.source_document_type IN('basic-expense','basic-salary') AND (j.source_document_type='basic-expense' OR salary_write OR salary_review) AND l.side='debit' AND (j.entry_date=report_day OR (j.status='draft' AND review.response_body->>'decision' IS DISTINCT FROM 'reject' AND NOT EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt z WHERE z.tenant_id=j.tenant_id AND z.command_type='finance.expense.cancel' AND z.domain_evidence_id=j.journal_entry_id)) OR (EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt z WHERE z.tenant_id=j.tenant_id AND z.command_type='finance.expense.reverse.request' AND z.domain_evidence_id=j.journal_entry_id) AND NOT EXISTS(SELECT 1 FROM ledger.journal_entry z WHERE z.tenant_id=j.tenant_id AND z.legal_entity_id=j.legal_entity_id AND z.reversal_of=j.journal_entry_id AND z.status='posted'))) AND ((j.source_document_type='basic-expense' AND (can_review OR can_setup OR j.created_by=actor OR j.status='posted')) OR (j.source_document_type='basic-salary' AND (salary_review OR j.created_by=actor OR j.status='posted'))) ORDER BY j.entry_date DESC,j.entry_number DESC LIMIT 200) x),'[]'));
 END IF;
 command_name:=CASE p_action WHEN 'account' THEN 'finance.expense.account' WHEN 'request' THEN 'finance.expense.request' WHEN 'salary-request' THEN 'finance.expense.request' WHEN 'review' THEN 'finance.expense.review' WHEN 'pay' THEN 'finance.expense.pay' WHEN 'cancel' THEN 'finance.expense.cancel' WHEN 'reverse-request' THEN 'finance.expense.reverse.request' WHEN 'reverse-approve' THEN 'finance.expense.reverse.approve' WHEN 'reverse-settle' THEN 'finance.expense.reverse.settle' END;
 IF command_name IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF (p_action='account' AND NOT can_setup) OR (p_action IN('review','cancel','reverse-approve') AND NOT(can_review OR salary_review)) OR (p_action IN('pay','reverse-request','reverse-settle') AND NOT(can_write OR salary_write)) OR (p_action='request' AND NOT can_write) OR (p_action='salary-request' AND NOT salary_write) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|basic-expense|'||entity::text,0));
 digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO prev FROM platform.operator_domain_command_receipt WHERE tenant_id=ctx.tenant_id AND membership_id=ctx.membership_id AND campus_id=ctx.campus_id AND command_type=command_name AND idempotency_key=p_key;
 IF FOUND THEN IF prev.request_hash<>digest_value THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;RETURN prev.response_body||jsonb_build_object('replayed',true);END IF;
 IF p_action='account' THEN
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR NOT(p_payload ?& ARRAY['code','name']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 code_value:=upper(btrim(p_payload->>'code'));label_value:=btrim(p_payload->>'name');
 IF COALESCE(code_value,'') !~ '^[A-Z0-9][A-Z0-9_-]{0,39}$' OR COALESCE(length(label_value),0) NOT BETWEEN 1 AND 160 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 INSERT INTO ledger.account(tenant_id,legal_entity_id,book_id,account_code,account_name,account_type,natural_balance) VALUES(ctx.tenant_id,entity,book,code_value,label_value,'expense','debit') RETURNING account_id INTO jid;
 ELSIF p_action IN('request','salary-request') THEN
 IF (p_action='request' AND ((SELECT count(*) FROM jsonb_object_keys(p_payload))<>3 OR NOT(p_payload ?& ARRAY['accountId','amountMinor','description']))) OR (p_action='salary-request' AND ((SELECT count(*) FROM jsonb_object_keys(p_payload))<>5 OR NOT(p_payload ?& ARRAY['accountId','amountMinor','description','staffId','month']))) OR COALESCE(p_payload->>'amountMinor','') !~ '^[0-9]{1,12}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 category:=(p_payload->>'accountId')::uuid;amount:=(p_payload->>'amountMinor')::bigint;label_value:=btrim(p_payload->>'description');
 IF amount<=0 OR COALESCE(length(label_value),0) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF NOT EXISTS(SELECT 1 FROM ledger.account a WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.book_id=book AND a.account_id=category AND a.account_type='expense' AND a.active AND NOT a.control_account) THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF p_action='salary-request' THEN
 salary_staff:=(p_payload->>'staffId')::uuid;
 IF COALESCE(p_payload->>'month','') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 salary_month:=((p_payload->>'month')||'-01')::date;
 SELECT h.display_name INTO salary_name FROM hr.staff_profile h WHERE h.tenant_id=ctx.tenant_id AND h.legal_entity_id=entity AND h.campus_id=ctx.campus_id AND h.staff_id=salary_staff AND h.joined_on<salary_month+interval '1 month';
 IF NOT FOUND OR salary_month>date_trunc('month',today)::date THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 salary_source:=salary_staff::text||':'||to_char(salary_month,'YYYY-MM');
 IF EXISTS(SELECT 1 FROM ledger.journal_entry j WHERE j.tenant_id=ctx.tenant_id AND j.legal_entity_id=entity AND j.source_document_type='basic-salary' AND j.source_document_id=salary_source AND NOT EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=j.tenant_id AND r.command_type='finance.expense.review' AND r.domain_evidence_id=j.journal_entry_id AND r.response_body->>'decision'='reject') AND NOT EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=j.tenant_id AND r.command_type='finance.expense.cancel' AND r.domain_evidence_id=j.journal_entry_id) AND NOT EXISTS(SELECT 1 FROM ledger.journal_entry z WHERE z.tenant_id=j.tenant_id AND z.legal_entity_id=j.legal_entity_id AND z.reversal_of=j.journal_entry_id AND z.status='posted')) THEN RETURN jsonb_build_object('ok',false,'reason','salary-month-conflict');END IF;
 label_value:='Salary '||to_char(salary_month,'YYYY-MM')||' · '||salary_name||' · '||label_value;
 END IF;
 SELECT count(*),(array_agg(f.fiscal_period_id))[1] INTO periods,period FROM ledger.fiscal_period f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.book_id=book AND f.status='open' AND today BETWEEN f.starts_on AND f.ends_on;
 IF periods<>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-period-required');END IF;
 jid:=gen_random_uuid();
 INSERT INTO ledger.journal_entry(tenant_id,legal_entity_id,book_id,fiscal_period_id,journal_entry_id,entry_date,description,source_document_type,source_document_id,correlation_id,idempotency_key,created_by) VALUES(ctx.tenant_id,entity,book,period,jid,today,label_value,CASE WHEN p_action='salary-request' THEN 'basic-salary' ELSE 'basic-expense' END,COALESCE(salary_source,jid::text),corr::text,'basic-expense:'||jid::text,actor);
 INSERT INTO ledger.journal_line(tenant_id,legal_entity_id,journal_entry_id,line_number,account_id,side,amount_minor,currency) VALUES(ctx.tenant_id,entity,jid,1,category,'debit',amount,'BDT'),(ctx.tenant_id,entity,jid,2,cash,'credit',amount,'BDT');
 ELSE
 jid:=(p_payload->>'expenseId')::uuid;
 SELECT * INTO journal FROM ledger.journal_entry j WHERE j.tenant_id=ctx.tenant_id AND j.legal_entity_id=entity AND j.book_id=book AND j.journal_entry_id=jid AND j.source_document_type IN('basic-expense','basic-salary') FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF (journal.source_document_type='basic-salary' AND ((p_action IN('review','cancel','reverse-approve') AND NOT salary_review) OR (p_action IN('pay','reverse-request','reverse-settle') AND NOT salary_write))) OR (journal.source_document_type='basic-expense' AND ((p_action IN('review','cancel','reverse-approve') AND NOT can_review) OR (p_action IN('pay','reverse-request','reverse-settle') AND NOT can_write))) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied');END IF;
 IF p_action='cancel' THEN
 IF journal.status<>'draft' OR EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.domain_evidence_id=jid AND (r.command_type='finance.expense.cancel' OR (r.command_type='finance.expense.review' AND r.response_body->>'decision'='reject'))) THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 IF journal.created_by=actor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required');END IF;
 reason_value:=btrim(p_payload->>'reason');
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR NOT(p_payload ?& ARRAY['expenseId','reason']) OR COALESCE(length(reason_value),0) NOT BETWEEN 8 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 ELSIF p_action IN('reverse-request','reverse-approve','reverse-settle') THEN
 IF journal.status<>'posted' OR EXISTS(SELECT 1 FROM ledger.journal_entry z WHERE z.tenant_id=ctx.tenant_id AND z.legal_entity_id=entity AND z.reversal_of=jid) THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 SELECT * INTO reverse_request FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type='finance.expense.reverse.request' AND r.domain_evidence_id=jid;
 SELECT * INTO reverse_approval FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type='finance.expense.reverse.approve' AND r.domain_evidence_id=jid;
 IF p_action='reverse-request' THEN
 reason_value:=btrim(p_payload->>'reason');
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR NOT(p_payload ?& ARRAY['expenseId','reason']) OR COALESCE(length(reason_value),0) NOT BETWEEN 8 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF reverse_request.command_id IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 ELSIF p_action='reverse-approve' THEN
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1 OR NOT(p_payload ? 'expenseId') THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF reverse_request.command_id IS NULL OR reverse_request.actor_account_id=ctx.account_id OR journal.created_by=actor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required');END IF;
 IF reverse_approval.command_id IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 ELSE
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>3 OR NOT(p_payload ?& ARRAY['expenseId','cashierSessionId','confirmedCashReturned']) OR p_payload->>'confirmedCashReturned' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF reverse_approval.command_id IS NULL OR reverse_request.actor_account_id IS DISTINCT FROM ctx.account_id OR reverse_approval.actor_account_id=ctx.account_id THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required');END IF;
 SELECT * INTO cs FROM billing.cashier_session c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_session_id=(p_payload->>'cashierSessionId')::uuid AND c.cashier_id=actor AND c.currency='BDT' AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=c.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type='finance.cash.open' AND r.domain_evidence_id=c.cashier_session_id) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF cs.status<>'open' OR (cs.opened_at AT TIME ZONE zone)::date<>today THEN RETURN jsonb_build_object('ok',false,'reason','cashier-closed');END IF;
 SELECT l.amount_minor INTO amount FROM ledger.journal_line l WHERE l.tenant_id=ctx.tenant_id AND l.legal_entity_id=entity AND l.journal_entry_id=jid AND l.side='credit' AND l.account_id=cash AND l.currency='BDT';
 IF amount IS NULL OR (SELECT count(*) FROM ledger.journal_line WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND journal_entry_id=jid)<>2 OR NOT EXISTS(SELECT 1 FROM ledger.journal_line l JOIN ledger.account a USING(tenant_id,legal_entity_id,account_id) WHERE l.tenant_id=ctx.tenant_id AND l.legal_entity_id=entity AND l.journal_entry_id=jid AND l.side='debit' AND l.amount_minor=amount AND l.currency='BDT' AND a.book_id=book AND a.account_type='expense') THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required');END IF;
 SELECT count(*) INTO periods FROM ledger.fiscal_period f WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.book_id=book AND f.status='open' AND today BETWEEN f.starts_on AND f.ends_on;
 IF periods<>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-period-required');END IF;
 reversal:=billing.basic_cash_reverse_journal(ctx.tenant_id,entity,jid,today,'basic-expense-reversal',jid::text,reverse_request.response_body->>'reasonText',corr,actor);
 UPDATE billing.cashier_session SET expected_cash_minor=expected_cash_minor+amount WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND cashier_session_id=cs.cashier_session_id;
 END IF;
 ELSE
 IF journal.status<>'draft' OR EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.command_type='finance.expense.cancel' AND r.domain_evidence_id=jid) THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 SELECT * INTO reviewer FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type='finance.expense.review' AND r.domain_evidence_id=jid;
 IF p_action='review' THEN
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>3 OR NOT(p_payload ?& ARRAY['expenseId','decision','reason']) THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 decision:=p_payload->>'decision';reason_value:=btrim(p_payload->>'reason');
 IF COALESCE(decision,'') NOT IN('approve','reject') OR COALESCE(length(reason_value),0) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF journal.created_by=actor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required');END IF;
 IF reviewer.command_id IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'reason','conflict');END IF;
 IF decision='approve' AND journal.entry_date<>today THEN RETURN jsonb_build_object('ok',false,'reason','expense-date-expired');END IF;
 ELSE
 IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>3 OR NOT(p_payload ?& ARRAY['expenseId','cashierSessionId','confirmedCashPaid']) OR p_payload->>'confirmedCashPaid' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('ok',false,'reason','invalid');END IF;
 IF journal.created_by<>actor OR reviewer.response_body->>'decision' IS DISTINCT FROM 'approve' OR reviewer.actor_account_id=ctx.account_id THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required');END IF;
 IF journal.entry_date<>today THEN RETURN jsonb_build_object('ok',false,'reason','expense-date-expired');END IF;
 SELECT * INTO cs FROM billing.cashier_session c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_session_id=(p_payload->>'cashierSessionId')::uuid AND c.cashier_id=actor AND c.currency='BDT' AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=c.tenant_id AND r.campus_id=ctx.campus_id AND r.command_type='finance.cash.open' AND r.domain_evidence_id=c.cashier_session_id) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found');END IF;
 IF cs.status<>'open' OR (cs.opened_at AT TIME ZONE zone)::date<>today THEN RETURN jsonb_build_object('ok',false,'reason','cashier-closed');END IF;
 SELECT l.amount_minor INTO amount FROM ledger.journal_line l WHERE l.tenant_id=ctx.tenant_id AND l.legal_entity_id=entity AND l.journal_entry_id=jid AND l.side='credit' AND l.account_id=cash AND l.currency='BDT';
 IF amount IS NULL OR (SELECT count(*) FROM ledger.journal_line WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND journal_entry_id=jid)<>2 OR NOT EXISTS(SELECT 1 FROM ledger.journal_line l JOIN ledger.account a USING(tenant_id,legal_entity_id,account_id) WHERE l.tenant_id=ctx.tenant_id AND l.legal_entity_id=entity AND l.journal_entry_id=jid AND l.side='debit' AND l.amount_minor=amount AND l.currency='BDT' AND a.book_id=book AND a.account_type='expense' AND a.active AND NOT a.control_account) THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required');END IF;
 IF cs.expected_cash_minor<amount THEN RETURN jsonb_build_object('ok',false,'reason','balance-conflict');END IF;
 PERFORM ledger.post_journal_entry(jid,reviewer.actor_account_id::text);
 UPDATE billing.cashier_session SET expected_cash_minor=expected_cash_minor-amount WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND cashier_session_id=cs.cashier_session_id;
 END IF;
 END IF;
 END IF;
 result:=jsonb_build_object('ok',true,'id',jid,'replayed',false,'decision',decision,'amountMinor',amount::text,'cashierSessionId',cs.cashier_session_id,'reasonText',reason_value,'reversalId',reversal);
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id) VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,command_name,p_key,digest_value,jid,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata) VALUES(ctx.tenant_id,ctx.account_id,command_name,'school_expense',jid::text,corr::text,jsonb_build_object('campusId',ctx.campus_id,'decision',decision,'reason',reason_value,'amountMinor',amount::text,'cashierSessionId',cs.cashier_session_id));
 RETURN result;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid');WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'reason','conflict');
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_expenses(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_expenses(uuid,text,jsonb,text) TO app_production_runtime;
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612060001_BASIC-26_monthly_finance','BASIC-26','Six-month scoped posted ledger trend') ON CONFLICT(migration_id) DO NOTHING;
