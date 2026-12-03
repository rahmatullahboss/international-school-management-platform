-- Basic V1: atomic cash counter. Reuse billing, ledger and operator receipts.
INSERT INTO iam.permission(permission_key,description,required_assurance) VALUES
 ('billing.payment.verify','Verify cash collection','aal1'),
 ('billing.allocation.write','Allocate payment to invoice','aal1'),
 ('cashier.session.open','Open own cash counter','aal1'),
 ('cashier.session.close','Close own cash counter','aal1'),
 ('billing.refund.request','Request cash reversal','aal1'),
 ('billing.refund.approve','Independently approve cash reversal','aal2'),
 ('billing.refund.settle','Settle approved cash reversal','aal1')
ON CONFLICT(permission_key) DO NOTHING;

ALTER TABLE platform.operator_domain_command_receipt DROP CONSTRAINT operator_domain_command_receipt_command_type_check;
ALTER TABLE platform.operator_domain_command_receipt ADD CONSTRAINT operator_domain_command_receipt_command_type_check CHECK(command_type IN (
 'admissions.application.review.record','admissions.application.offer.issue','admissions.application.offer.accept',
 'admissions.application.applicant.convert','finance.bank-line.reconcile','support.break-glass.request',
 'sis.office.student.register','sis.office.student.correct','finance.cash.collect','finance.cash.open','finance.cash.close','finance.cash.reverse.request','finance.cash.reverse.approve','finance.cash.reverse.settle'
));

-- Private helper; the existing ledger function checks period, balance and posting separation.
CREATE FUNCTION billing.basic_cash_journal(p_tenant uuid,p_entity uuid,p_book uuid,p_period uuid,p_date date,
 p_source text,p_reference text,p_correlation uuid,p_actor text,p_debit uuid,p_credit uuid,p_amount bigint,p_currency text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,ledger,pg_temp AS $fn$
DECLARE v_id uuid:=gen_random_uuid();
BEGIN
 IF p_debit=p_credit THEN RAISE EXCEPTION 'FIN_ACCOUNT_MAPPING_INVALID'; END IF;
 INSERT INTO ledger.journal_entry(tenant_id,legal_entity_id,book_id,fiscal_period_id,journal_entry_id,entry_date,description,source_document_type,source_document_id,correlation_id,idempotency_key,created_by)
 VALUES(p_tenant,p_entity,p_book,p_period,v_id,p_date,p_source||' '||p_reference,p_source,p_reference,p_correlation::text,p_source||':'||p_reference,p_actor);
 INSERT INTO ledger.journal_line(tenant_id,legal_entity_id,journal_entry_id,line_number,account_id,side,amount_minor,currency)
 VALUES(p_tenant,p_entity,v_id,1,p_debit,'debit',p_amount,p_currency),(p_tenant,p_entity,v_id,2,p_credit,'credit',p_amount,p_currency);
 PERFORM ledger.post_journal_entry(v_id,'system:cash-counter');
 RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION billing.basic_cash_journal(uuid,uuid,uuid,uuid,date,text,text,uuid,text,uuid,uuid,bigint,text) FROM PUBLIC,app_runtime,app_production_runtime;

-- Reverse the exact posted journal, preserving its original account and source identities.
CREATE FUNCTION billing.basic_cash_reverse_journal(p_tenant uuid,p_entity uuid,p_original uuid,p_day date,p_source text,p_reference text,p_reason text,p_corr uuid,p_actor text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,ledger,pg_temp AS $fn$
DECLARE original ledger.journal_entry%ROWTYPE; period_value uuid; period_count integer; v_id uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO original FROM ledger.journal_entry WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND journal_entry_id=p_original AND status='posted';
 IF NOT FOUND OR EXISTS(SELECT 1 FROM ledger.journal_entry WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND reversal_of=p_original) THEN RAISE EXCEPTION 'FIN_REVERSAL_JOURNAL_INVALID'; END IF;
 SELECT count(*),(array_agg(fiscal_period_id))[1] INTO period_count,period_value FROM ledger.fiscal_period WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND book_id=original.book_id AND status='open' AND p_day BETWEEN starts_on AND ends_on;
 IF period_count<>1 THEN RAISE EXCEPTION 'FIN_REVERSAL_PERIOD_INVALID'; END IF;
 INSERT INTO ledger.journal_entry(tenant_id,legal_entity_id,book_id,fiscal_period_id,journal_entry_id,entry_date,description,source_document_type,source_document_id,correlation_id,idempotency_key,created_by,reversal_of,reversal_reason)
 VALUES(p_tenant,p_entity,original.book_id,period_value,v_id,p_day,p_source||' '||p_reference,p_source,p_reference,p_corr::text,p_source||':'||p_reference,p_actor,p_original,p_reason);
 INSERT INTO ledger.journal_line(tenant_id,legal_entity_id,journal_entry_id,line_number,account_id,side,amount_minor,currency,description,dimensions)
 SELECT tenant_id,legal_entity_id,v_id,line_number,account_id,CASE side WHEN 'debit' THEN 'credit' ELSE 'debit' END,amount_minor,currency,description,dimensions
 FROM ledger.journal_line WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND journal_entry_id=p_original;
 PERFORM ledger.post_journal_entry(v_id,'system:cash-counter');
 RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION billing.basic_cash_reverse_journal(uuid,uuid,uuid,date,text,text,text,uuid,text) FROM PUBLIC,app_runtime,app_production_runtime;

-- A cash reversal is a canonical refund: request -> independent AAL2 approval -> confirmed cash return.
CREATE FUNCTION billing.basic_cash_reversal(p_tenant uuid,p_entity uuid,p_campus uuid,p_actor text,p_day date,p_zone text,p_action text,p_payload jsonb,p_corr uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,billing,ledger,student_lifecycle,pg_temp AS $fn$
DECLARE pay billing.payment_record%ROWTYPE; alloc billing.payment_allocation%ROWTYPE; inv billing.invoice%ROWTYPE; cs billing.cashier_session%ROWTYPE; ref billing.refund%ROWTYPE;
 pay_id uuid; ref_id uuid; reason_value text; alloc_reverse uuid; pay_reverse uuid; allocation_count integer; amount_value bigint;
BEGIN
 BEGIN
  IF p_action='reverse-request' THEN pay_id:=(p_payload->>'paymentId')::uuid;
  ELSE ref_id:=(p_payload->>'refundId')::uuid; END IF;
 EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END;
 IF p_action='reverse-request' THEN
  reason_value:=btrim(p_payload->>'reason');
  IF pay_id IS NULL OR reason_value IS NULL OR length(reason_value) NOT BETWEEN 8 AND 500 THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 ELSE
  IF ref_id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
  SELECT * INTO ref FROM billing.refund WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND refund_id=ref_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
  pay_id:=ref.payment_id;
 END IF;
 SELECT p.* INTO pay FROM billing.payment_record p JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
 WHERE p.tenant_id=p_tenant AND p.legal_entity_id=p_entity AND p.payment_id=pay_id AND p.provider='cash-counter' AND p.currency='BDT'
 AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=p_tenant AND cr.campus_id=p_campus AND cr.command_type='finance.cash.collect' AND cr.domain_evidence_id=p.payment_id)
 AND EXISTS(SELECT 1 FROM student_lifecycle.student_profile sp JOIN student_lifecycle.enrollment e USING(tenant_id,student_profile_id) WHERE sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref AND e.campus_id=p_campus AND e.status='active' AND e.effective_to IS NULL);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 -- All cash mutations lock cashier first, then invoice and payment. Approval only locks its refund.
 IF p_action='reverse-approve' THEN
   SELECT * INTO ref FROM billing.refund WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND refund_id=ref_id FOR UPDATE;
   IF ref.status<>'pending-approval' OR pay.status<>'settled' THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   IF ref.requested_by=p_actor OR pay.verified_by=p_actor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
   UPDATE billing.refund SET status='approved',approved_by=p_actor,approved_at=clock_timestamp() WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND refund_id=ref_id;
   RETURN jsonb_build_object('ok',true,'refundId',ref_id,'paymentId',pay_id,'status','approved','amountMinor',ref.amount_minor::text,'replayed',false);
 END IF;
 SELECT * INTO cs FROM billing.cashier_session WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND cashier_session_id=pay.cashier_session_id AND cashier_id=p_actor
 AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=p_tenant AND cr.campus_id=p_campus AND cr.command_type='finance.cash.open' AND cr.domain_evidence_id=pay.cashier_session_id) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 IF cs.status<>'open' OR (cs.opened_at AT TIME ZONE p_zone)::date<>p_day THEN RETURN jsonb_build_object('ok',false,'reason','cashier-closed'); END IF;
 SELECT count(*) INTO allocation_count FROM billing.payment_allocation WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND payment_id=pay_id AND reversed_at IS NULL;
 IF allocation_count<>1 THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
 SELECT * INTO alloc FROM billing.payment_allocation WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND payment_id=pay_id AND reversed_at IS NULL;
 SELECT * INTO inv FROM billing.invoice WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND invoice_id=alloc.invoice_id FOR UPDATE;
 SELECT * INTO pay FROM billing.payment_record WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND payment_id=pay_id FOR UPDATE;
 IF pay.status<>'settled' OR pay.allocated_minor<>pay.amount_minor OR pay.unapplied_minor<>0 OR pay.refunded_minor<>0 OR alloc.amount_minor<>pay.amount_minor OR inv.allocated_minor<alloc.amount_minor OR cs.expected_cash_minor<pay.amount_minor THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
 IF p_action='reverse-request' THEN
   IF EXISTS(SELECT 1 FROM billing.refund WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND payment_id=pay_id AND status IN('pending-approval','approved','settled')) THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   IF NOT EXISTS(SELECT 1 FROM billing.document_sequence WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND document_type='refund') THEN RETURN jsonb_build_object('ok',false,'reason','receipt-config-required'); END IF;
   ref_id:=gen_random_uuid();
   INSERT INTO billing.refund(tenant_id,legal_entity_id,refund_id,refund_number,payment_id,amount_minor,currency,reason,requested_by,idempotency_key)
   VALUES(p_tenant,p_entity,ref_id,billing.allocate_document_number(p_entity,'refund','cash-reversal:'||ref_id::text),pay_id,pay.amount_minor,'BDT',reason_value,p_actor,'cash-reversal:'||ref_id::text);
   RETURN jsonb_build_object('ok',true,'refundId',ref_id,'paymentId',pay_id,'status','pending-approval','amountMinor',pay.amount_minor::text,'replayed',false);
 END IF;
 SELECT * INTO ref FROM billing.refund WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND refund_id=ref_id FOR UPDATE;
 IF ref.status<>'approved' OR ref.requested_by<>p_actor OR ref.approved_by=p_actor OR ref.amount_minor<>pay.amount_minor THEN RETURN jsonb_build_object('ok',false,'reason','independent-approval-required'); END IF;
 IF p_payload->>'confirmedCashReturn' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 alloc_reverse:=billing.basic_cash_reverse_journal(p_tenant,p_entity,alloc.journal_entry_id,p_day,'payment-allocation-reversal',alloc.allocation_id::text,ref.reason,p_corr,p_actor);
 pay_reverse:=billing.basic_cash_reverse_journal(p_tenant,p_entity,pay.journal_entry_id,p_day,'payment-reversal',pay_id::text,ref.reason,p_corr,p_actor);
 UPDATE billing.payment_allocation SET reversed_at=clock_timestamp(),reversed_by=p_actor,reversal_reason=ref.reason,reversal_journal_entry_id=alloc_reverse WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND allocation_id=alloc.allocation_id;
 UPDATE billing.payment_record SET status='reversed',allocated_minor=0,refunded_minor=amount_minor,unapplied_minor=0 WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND payment_id=pay_id;
 UPDATE billing.invoice SET allocated_minor=allocated_minor-alloc.amount_minor,balance_minor=balance_minor+alloc.amount_minor,
 status=CASE WHEN allocated_minor-alloc.amount_minor=0 THEN 'posted' ELSE 'partially-paid' END WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND invoice_id=alloc.invoice_id;
 UPDATE billing.cashier_session SET expected_cash_minor=expected_cash_minor-pay.amount_minor WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND cashier_session_id=cs.cashier_session_id;
 UPDATE billing.refund SET status='settled',settled_at=clock_timestamp(),journal_entry_id=pay_reverse WHERE tenant_id=p_tenant AND legal_entity_id=p_entity AND refund_id=ref_id;
 RETURN jsonb_build_object('ok',true,'refundId',ref_id,'paymentId',pay_id,'status','settled','amountMinor',pay.amount_minor::text,'balanceMinor',(inv.balance_minor+alloc.amount_minor)::text,'replayed',false);
END $fn$;
REVOKE ALL ON FUNCTION billing.basic_cash_reversal(uuid,uuid,uuid,text,date,text,text,jsonb,uuid) FROM PUBLIC,app_runtime,app_production_runtime;

CREATE FUNCTION platform.basic_cash_counter(p_session uuid,p_action text,p_payload jsonb,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform,iam,tenancy,billing,ledger,student_lifecycle,people,audit,pg_temp AS $fn$
DECLARE
 ctx record; entity uuid; local_day date; currency_code text; tz text;
 actor text; permission_key text; command_name text; payload_hash text;
 previous platform.operator_domain_command_receipt%ROWTYPE;
 cash_session billing.cashier_session%ROWTYPE; invoice_row billing.invoice%ROWTYPE;
 payment_row billing.payment_record%ROWTYPE;
 invoice_id_value uuid; session_id_value uuid; amount_value bigint;
 payment_id_value uuid:=gen_random_uuid(); intent_id_value uuid:=gen_random_uuid();
 allocation_id_value uuid:=gen_random_uuid(); corr uuid:=gen_random_uuid();
 book_id_value uuid; period_id_value uuid; cash_account uuid; unapplied_account uuid; receivable_account uuid;
 receipt_journal uuid; allocation_journal uuid; receipt_no text; result jsonb;
 config jsonb; rule_count integer; valid_account_count integer; period_count integer;
BEGIN
 SELECT * INTO ctx FROM platform.resolve_operator_domain_command_session(p_session);
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','session-inactive'); END IF;
 SELECT c.legal_entity_id,c.time_zone,l.default_currency INTO entity,tz,currency_code
 FROM tenancy.campus c JOIN tenancy.legal_entity l USING(tenant_id,legal_entity_id)
 WHERE c.tenant_id=ctx.tenant_id AND c.campus_id=ctx.campus_id;
 IF entity IS NULL OR currency_code<>'BDT' THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
 actor:=ctx.account_id::text; local_day:=(clock_timestamp() AT TIME ZONE tz)::date;
 PERFORM set_config('app.tenant_id',ctx.tenant_id::text,true);
 IF p_action='list' OR p_action='receipt' THEN
   IF NOT COALESCE((iam.evaluate_browser_permission(p_session,'billing.payment.verify')->>'allowed')::boolean,false) THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
   IF p_action='receipt' THEN
     BEGIN payment_id_value:=(p_payload->>'paymentId')::uuid;
     EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END;
     SELECT jsonb_build_object('ok',true,'paymentId',p.payment_id,'receiptNumber',p.receipt_number,'amountMinor',p.amount_minor::text,'currency',p.currency,'receivedAt',p.received_at,'status',p.status,
       'invoiceNumber',i.invoice_number,'studentName',concat_ws(' ',n.given_name,n.family_name),'schoolName',l.legal_name)
     INTO result FROM billing.payment_record p
     JOIN billing.payment_allocation a USING(tenant_id,legal_entity_id,payment_id)
     JOIN billing.invoice i USING(tenant_id,legal_entity_id,invoice_id)
     JOIN billing.billing_account b ON b.tenant_id=p.tenant_id AND b.legal_entity_id=p.legal_entity_id AND b.billing_account_id=p.billing_account_id
     JOIN student_lifecycle.student_profile sp ON sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref
     JOIN tenancy.legal_entity l ON l.tenant_id=p.tenant_id AND l.legal_entity_id=p.legal_entity_id
     LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
     WHERE p.tenant_id=ctx.tenant_id AND p.legal_entity_id=entity AND p.payment_id=payment_id_value AND p.provider='cash-counter'
       AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='finance.cash.collect' AND cr.domain_evidence_id=p.payment_id)
       AND EXISTS(SELECT 1 FROM student_lifecycle.enrollment e WHERE e.tenant_id=sp.tenant_id AND e.student_profile_id=sp.student_profile_id AND e.campus_id=ctx.campus_id);
     RETURN COALESCE(result,jsonb_build_object('ok',false,'reason','scope-not-found'));
   END IF;
   SELECT jsonb_build_object('ok',true,'date',local_day,'cashierSession',(
      SELECT jsonb_build_object('id',c.cashier_session_id,'expectedMinor',c.expected_cash_minor::text,'openingMinor',c.opening_float_minor::text)
      FROM billing.cashier_session c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_id=actor AND c.status='open'
      AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='finance.cash.open' AND cr.domain_evidence_id=c.cashier_session_id)
    ),'invoices',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (
      SELECT i.invoice_id AS "invoiceId", i.invoice_number AS "invoiceNumber", i.balance_minor::text AS "balanceMinor",
       i.total_minor::text AS "totalMinor", i.due_date AS "dueDate", concat_ws(' ',n.given_name,n.family_name) AS "studentName"
      FROM billing.invoice i JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
      JOIN student_lifecycle.student_profile sp ON sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref
      LEFT JOIN people.person_name n ON n.tenant_id=sp.tenant_id AND n.person_id=sp.person_id AND n.usage='legal' AND n.effective_to IS NULL
      WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.currency='BDT' AND i.balance_minor>0 AND i.status IN('posted','partially-paid') AND b.status='active'
      AND EXISTS(SELECT 1 FROM student_lifecycle.enrollment e WHERE e.tenant_id=sp.tenant_id AND e.student_profile_id=sp.student_profile_id AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL)
      AND (COALESCE(p_payload->>'search','')='' OR strpos(lower(i.invoice_number),lower(p_payload->>'search'))>0 OR strpos(lower(concat_ws(' ',n.given_name,n.family_name)),lower(p_payload->>'search'))>0 OR EXISTS(SELECT 1 FROM student_lifecycle.profile_identifier pi WHERE pi.tenant_id=sp.tenant_id AND pi.profile_id=sp.student_profile_id AND pi.profile_kind='student' AND pi.effective_to IS NULL AND (pi.campus_id IS NULL OR pi.campus_id=ctx.campus_id) AND strpos(lower(pi.identifier_value::text),lower(p_payload->>'search'))>0))
      ORDER BY i.due_date,i.invoice_id LIMIT 100
    ) q),'[]'::jsonb),'receipts',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (
      SELECT p.payment_id AS "paymentId",p.receipt_number AS "receiptNumber",p.amount_minor::text AS "amountMinor",p.status
      FROM billing.payment_record p JOIN billing.cashier_session c USING(tenant_id,legal_entity_id,cashier_session_id)
      JOIN billing.billing_account b ON b.tenant_id=p.tenant_id AND b.legal_entity_id=p.legal_entity_id AND b.billing_account_id=p.billing_account_id
      JOIN student_lifecycle.student_profile sp ON sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref
      WHERE p.tenant_id=ctx.tenant_id AND p.legal_entity_id=entity AND p.provider='cash-counter' AND c.cashier_id=actor
      AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='finance.cash.collect' AND cr.domain_evidence_id=p.payment_id)
      AND EXISTS(SELECT 1 FROM student_lifecycle.enrollment e WHERE e.tenant_id=sp.tenant_id AND e.student_profile_id=sp.student_profile_id AND e.campus_id=ctx.campus_id)
      ORDER BY p.received_at DESC LIMIT 100
    ) q),'[]'::jsonb),'refunds',COALESCE((SELECT jsonb_agg(to_jsonb(q)) FROM (
      SELECT f.refund_id AS "refundId",f.refund_number AS "refundNumber",p.receipt_number AS "receiptNumber",f.payment_id AS "paymentId",f.amount_minor::text AS "amountMinor",f.reason,f.status,(f.requested_by=actor) AS own
      FROM billing.refund f JOIN billing.payment_record p USING(tenant_id,legal_entity_id,payment_id)
      JOIN billing.billing_account b ON b.tenant_id=p.tenant_id AND b.legal_entity_id=p.legal_entity_id AND b.billing_account_id=p.billing_account_id
      JOIN student_lifecycle.student_profile sp ON sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref
      WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND p.provider='cash-counter'
      AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='finance.cash.collect' AND cr.domain_evidence_id=p.payment_id)
      AND (f.requested_by=actor OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.refund.approve')->>'allowed')::boolean,false))
      AND EXISTS(SELECT 1 FROM student_lifecycle.enrollment e WHERE e.tenant_id=sp.tenant_id AND e.student_profile_id=sp.student_profile_id AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL)
      ORDER BY f.requested_at DESC LIMIT 100
    ) q),'[]'::jsonb)) INTO result;
   RETURN result;
 END IF;
 permission_key:=CASE p_action WHEN 'collect' THEN 'billing.payment.verify' WHEN 'open' THEN 'cashier.session.open' WHEN 'close' THEN 'cashier.session.close' WHEN 'reverse-request' THEN 'billing.refund.request' WHEN 'reverse-approve' THEN 'billing.refund.approve' WHEN 'reverse-settle' THEN 'billing.refund.settle' END;
 command_name:=CASE p_action WHEN 'collect' THEN 'finance.cash.collect' WHEN 'open' THEN 'finance.cash.open' WHEN 'close' THEN 'finance.cash.close' WHEN 'reverse-request' THEN 'finance.cash.reverse.request' WHEN 'reverse-approve' THEN 'finance.cash.reverse.approve' WHEN 'reverse-settle' THEN 'finance.cash.reverse.settle' END;
 IF permission_key IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 IF NOT COALESCE((iam.evaluate_browser_permission(p_session,permission_key)->>'allowed')::boolean,false)
 OR (p_action='collect' AND NOT COALESCE((iam.evaluate_browser_permission(p_session,'billing.allocation.write')->>'allowed')::boolean,false))
 OR (p_action='reverse-approve' AND ctx.assurance_level<>'aal2') THEN RETURN jsonb_build_object('ok',false,'reason','permission-denied'); END IF;
 IF p_action NOT IN('reverse-request','reverse-approve','reverse-settle') THEN
 BEGIN
   IF p_action<>'open' THEN session_id_value:=(p_payload->>'cashierSessionId')::uuid; END IF;
   IF p_action='collect' THEN invoice_id_value:=(p_payload->>'invoiceId')::uuid; END IF;
   IF COALESCE(p_payload->>'amountMinor','') !~ '^[0-9]{1,12}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
   amount_value:=(p_payload->>'amountMinor')::bigint;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END;
 IF amount_value<0 OR (p_action='collect' AND (amount_value=0 OR invoice_id_value IS NULL)) OR (p_action<>'open' AND session_id_value IS NULL) THEN RETURN jsonb_build_object('ok',false,'reason','invalid'); END IF;
 END IF;
 payload_hash:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|'||ctx.membership_id::text||'|'||ctx.campus_id::text||'|'||command_name||'|'||p_key,0));
 SELECT * INTO previous FROM platform.operator_domain_command_receipt r WHERE r.tenant_id=ctx.tenant_id AND r.membership_id=ctx.membership_id AND r.campus_id=ctx.campus_id AND r.command_type=command_name AND r.idempotency_key=p_key;
 IF FOUND THEN
   IF previous.request_hash<>payload_hash THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   RETURN previous.response_body||jsonb_build_object('replayed',true);
 END IF;
 IF p_action IN('reverse-request','reverse-approve','reverse-settle') THEN
   result:=billing.basic_cash_reversal(ctx.tenant_id,entity,ctx.campus_id,actor,local_day,tz,p_action,p_payload,corr);
   IF result->>'ok' IS DISTINCT FROM 'true' THEN RETURN result; END IF;
   amount_value:=(result->>'amountMinor')::bigint;
 ELSIF p_action='open' THEN
   PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|cashier|'||entity::text||'|'||actor,0));
   IF EXISTS(SELECT 1 FROM billing.cashier_session c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_id=actor AND c.status='open') THEN RETURN jsonb_build_object('ok',false,'reason','conflict'); END IF;
   INSERT INTO billing.cashier_session(tenant_id,legal_entity_id,cashier_id,opened_by,opening_float_minor,currency,expected_cash_minor)
   VALUES(ctx.tenant_id,entity,actor,actor,amount_value,'BDT',amount_value) RETURNING cashier_session_id INTO session_id_value;
   result:=jsonb_build_object('ok',true,'cashierSessionId',session_id_value,'expectedMinor',amount_value::text,'replayed',false);
 ELSE
   SELECT * INTO cash_session FROM billing.cashier_session c WHERE c.tenant_id=ctx.tenant_id AND c.legal_entity_id=entity AND c.cashier_session_id=session_id_value AND c.cashier_id=actor AND c.currency='BDT'
   AND EXISTS(SELECT 1 FROM platform.operator_domain_command_receipt cr WHERE cr.tenant_id=ctx.tenant_id AND cr.campus_id=ctx.campus_id AND cr.command_type='finance.cash.open' AND cr.domain_evidence_id=c.cashier_session_id) FOR UPDATE;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
   IF cash_session.status<>'open' THEN RETURN jsonb_build_object('ok',false,'reason','cashier-closed'); END IF;
   IF p_action='close' THEN
     UPDATE billing.cashier_session SET status='closed',counted_cash_minor=amount_value,variance_minor=amount_value-expected_cash_minor,closed_by=actor,closed_at=clock_timestamp()
     WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND cashier_session_id=session_id_value;
     result:=jsonb_build_object('ok',true,'cashierSessionId',session_id_value,'expectedMinor',cash_session.expected_cash_minor::text,'varianceMinor',(amount_value-cash_session.expected_cash_minor)::text,'replayed',false);
   ELSE
     IF (cash_session.opened_at AT TIME ZONE tz)::date<>local_day THEN RETURN jsonb_build_object('ok',false,'reason','cashier-close-required'); END IF;
     SELECT i.* INTO invoice_row FROM billing.invoice i JOIN billing.billing_account b USING(tenant_id,legal_entity_id,billing_account_id)
     WHERE i.tenant_id=ctx.tenant_id AND i.legal_entity_id=entity AND i.invoice_id=invoice_id_value AND i.currency='BDT' AND b.currency='BDT' AND b.status='active'
     AND EXISTS(SELECT 1 FROM student_lifecycle.student_profile sp JOIN student_lifecycle.enrollment e USING(tenant_id,student_profile_id)
       WHERE sp.tenant_id=b.tenant_id AND sp.person_id::text=b.account_holder_ref AND e.campus_id=ctx.campus_id AND e.status='active' AND e.effective_to IS NULL)
     FOR UPDATE OF i;
     IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','scope-not-found'); END IF;
     IF invoice_row.status NOT IN('posted','partially-paid') OR amount_value>invoice_row.balance_minor THEN RETURN jsonb_build_object('ok',false,'reason','balance-conflict'); END IF;
     -- Instalment allocation is not supported by this basic counter; fail closed.
     IF EXISTS(SELECT 1 FROM billing.invoice_instalment WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND invoice_id=invoice_id_value) THEN RETURN jsonb_build_object('ok',false,'reason','unsupported-instalments'); END IF;
     SELECT count(*),(array_agg(r.rule_document))[1] INTO rule_count,config FROM ledger.posting_rule_version r
     WHERE r.tenant_id=ctx.tenant_id AND r.legal_entity_id=entity AND r.trigger_name='basic.cash-counter' AND r.active AND r.effective_from<=clock_timestamp() AND (r.effective_to IS NULL OR r.effective_to>clock_timestamp());
     IF rule_count<>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
     BEGIN
       book_id_value:=(config->>'bookId')::uuid; cash_account:=(config->>'cashAccountId')::uuid;
       unapplied_account:=(config->>'unappliedCashAccountId')::uuid; receivable_account:=(config->>'receivableAccountId')::uuid;
     EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END;
     SELECT count(*) INTO valid_account_count FROM ledger.account a JOIN ledger.book b USING(tenant_id,legal_entity_id,book_id)
     WHERE a.tenant_id=ctx.tenant_id AND a.legal_entity_id=entity AND a.book_id=book_id_value AND a.active AND b.active AND b.base_currency='BDT'
       AND ((a.account_id IN(cash_account,receivable_account) AND a.account_type='asset') OR (a.account_id=unapplied_account AND a.account_type='liability'));
     IF valid_account_count<>3 THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
     IF NOT EXISTS(SELECT 1 FROM ledger.journal_entry j JOIN ledger.journal_line l USING(tenant_id,legal_entity_id,journal_entry_id)
        WHERE j.tenant_id=ctx.tenant_id AND j.legal_entity_id=entity AND j.journal_entry_id=invoice_row.journal_entry_id AND j.status='posted' AND j.book_id=book_id_value
        AND l.account_id=receivable_account AND l.side='debit' AND l.currency='BDT' AND l.amount_minor=invoice_row.total_minor) THEN RETURN jsonb_build_object('ok',false,'reason','posting-config-required'); END IF;
     SELECT count(*),(array_agg(f.fiscal_period_id))[1] INTO period_count,period_id_value FROM ledger.fiscal_period f
     WHERE f.tenant_id=ctx.tenant_id AND f.legal_entity_id=entity AND f.book_id=book_id_value AND f.status='open' AND local_day BETWEEN f.starts_on AND f.ends_on;
     IF period_count<>1 THEN RETURN jsonb_build_object('ok',false,'reason','posting-period-required'); END IF;
     IF NOT EXISTS(SELECT 1 FROM billing.document_sequence WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND document_type='receipt') THEN RETURN jsonb_build_object('ok',false,'reason','receipt-config-required'); END IF;
     receipt_no:=billing.allocate_document_number(entity,'receipt','cash:'||payment_id_value::text);
     receipt_journal:=billing.basic_cash_journal(ctx.tenant_id,entity,book_id_value,period_id_value,local_day,'payment',payment_id_value::text,corr,actor,cash_account,unapplied_account,amount_value,'BDT');
     allocation_journal:=billing.basic_cash_journal(ctx.tenant_id,entity,book_id_value,period_id_value,local_day,'payment-allocation',allocation_id_value::text,corr,actor,unapplied_account,receivable_account,amount_value,'BDT');
     INSERT INTO billing.payment_intent(tenant_id,legal_entity_id,payment_intent_id,billing_account_id,amount_minor,currency,provider,provider_intent_id,status,created_by,expires_at,idempotency_key)
     VALUES(ctx.tenant_id,entity,intent_id_value,invoice_row.billing_account_id,amount_value,'BDT','cash-counter',intent_id_value::text,'authorized',actor,clock_timestamp()+interval '1 day','cash:'||payment_id_value::text);
     INSERT INTO billing.payment_record(tenant_id,legal_entity_id,payment_id,billing_account_id,payment_intent_id,provider,provider_payment_id,provider_event_id,receipt_number,amount_minor,currency,status,allocated_minor,unapplied_minor,received_at,verified_by,journal_entry_id,cashier_session_id)
     VALUES(ctx.tenant_id,entity,payment_id_value,invoice_row.billing_account_id,intent_id_value,'cash-counter',payment_id_value::text,corr::text,receipt_no,amount_value,'BDT','settled',amount_value,0,clock_timestamp(),actor,receipt_journal,session_id_value);
     INSERT INTO billing.payment_allocation(tenant_id,legal_entity_id,allocation_id,payment_id,invoice_id,amount_minor,allocated_by,journal_entry_id,idempotency_key)
     VALUES(ctx.tenant_id,entity,allocation_id_value,payment_id_value,invoice_id_value,amount_value,actor,allocation_journal,'cash:'||payment_id_value::text);
     UPDATE billing.invoice SET allocated_minor=allocated_minor+amount_value,balance_minor=balance_minor-amount_value,status=CASE WHEN balance_minor=amount_value THEN 'paid' ELSE 'partially-paid' END
     WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND invoice_id=invoice_id_value;
     UPDATE billing.cashier_session SET expected_cash_minor=expected_cash_minor+amount_value WHERE tenant_id=ctx.tenant_id AND legal_entity_id=entity AND cashier_session_id=session_id_value;
     result:=jsonb_build_object('ok',true,'paymentId',payment_id_value,'receiptNumber',receipt_no,'amountMinor',amount_value::text,'balanceMinor',(invoice_row.balance_minor-amount_value)::text,'replayed',false);
   END IF;
 END IF;
 INSERT INTO platform.operator_domain_command_receipt(tenant_id,membership_id,campus_id,session_id,actor_account_id,command_type,idempotency_key,request_hash,domain_evidence_id,response_body,correlation_id)
 VALUES(ctx.tenant_id,ctx.membership_id,ctx.campus_id,p_session,ctx.account_id,command_name,p_key,payload_hash,CASE WHEN p_action='collect' THEN payment_id_value WHEN p_action LIKE 'reverse-%' THEN (result->>'refundId')::uuid ELSE session_id_value END,result,corr);
 INSERT INTO audit.audit_event(tenant_id,actor_account_id,action,subject_type,subject_id,correlation_id,metadata)
 VALUES(ctx.tenant_id,ctx.account_id,command_name,CASE WHEN p_action='collect' THEN 'payment_record' WHEN p_action LIKE 'reverse-%' THEN 'refund' ELSE 'cashier_session' END,
 CASE WHEN p_action='collect' THEN payment_id_value::text WHEN p_action LIKE 'reverse-%' THEN result->>'refundId' ELSE session_id_value::text END,corr::text,jsonb_build_object('amountMinor',amount_value::text,'campusId',ctx.campus_id));
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION platform.basic_cash_counter(uuid,text,jsonb,text) FROM PUBLIC,app_runtime;
GRANT EXECUTE ON FUNCTION platform.basic_cash_counter(uuid,text,jsonb,text) TO app_production_runtime;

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

  IF executable_security_definer_count <> 22 THEN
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
INSERT INTO platform.schema_migration(migration_id,stream_id,description) VALUES('202612020002_BASIC-02_cash_counter','BASIC-02','Atomic cash receipt and invoice allocation') ON CONFLICT(migration_id) DO NOTHING;
