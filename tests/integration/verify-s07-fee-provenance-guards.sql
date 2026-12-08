-- Called by verify-s07-weekly-signed-candidate.sql in an uncommitted
-- synthetic S07 transaction, after real signed post/collect/refund tests.
DO $test$
DECLARE
  t constant uuid := '95000000-0000-4000-8000-000000000001';
  e constant uuid := '95000000-0000-4000-8000-000000000002';
  i billing.invoice%ROWTYPE;
  l billing.invoice_line%ROWTYPE;
  assignment billing.fee_assignment%ROWTYPE;
  schedule billing.fee_schedule%ROWTYPE;
  other_account uuid;
  other_schedule uuid;
  original_holder text;
  before_count bigint;
BEGIN
  PERFORM set_config('app.tenant_id', t::text, true);
  SELECT inv.* INTO STRICT i
  FROM billing.invoice inv
  JOIN billing.invoice_line line
    USING (tenant_id, legal_entity_id, invoice_id)
  JOIN billing.fee_item f
    USING (tenant_id, legal_entity_id, fee_item_id)
  WHERE inv.tenant_id=t AND inv.legal_entity_id=e
    AND f.code='WEEKLY-S07-QA';
  SELECT * INTO STRICT l FROM billing.invoice_line
  WHERE tenant_id=t AND legal_entity_id=e AND invoice_id=i.invoice_id;
  SELECT * INTO STRICT assignment FROM billing.fee_assignment
  WHERE tenant_id=t AND legal_entity_id=e
    AND fee_assignment_id=l.basic_assignment_id;
  SELECT * INTO STRICT schedule FROM billing.fee_schedule
  WHERE tenant_id=t AND legal_entity_id=e
    AND fee_schedule_id=assignment.fee_schedule_id;
  SELECT account_holder_ref INTO STRICT original_holder
  FROM billing.billing_account WHERE tenant_id=t AND legal_entity_id=e
    AND billing_account_id=i.billing_account_id;
  SELECT billing_account_id INTO STRICT other_account
  FROM billing.billing_account
  WHERE tenant_id=t AND legal_entity_id=e
    AND billing_account_id<>i.billing_account_id LIMIT 1;
  SELECT fee_schedule_id INTO STRICT other_schedule
  FROM billing.fee_schedule
  WHERE tenant_id=t AND legal_entity_id=e
    AND fee_schedule_id<>assignment.fee_schedule_id LIMIT 1;

  -- Advanced invoice parent identity, original amount and payment terms
  -- must survive posting, cash collection and settled reversal unchanged.
  BEGIN
    UPDATE billing.invoice SET billing_account_id=other_account
    WHERE tenant_id=t AND legal_entity_id=e AND invoice_id=i.invoice_id;
    RAISE EXCEPTION 'advanced invoice account rewrite allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE billing.invoice SET idempotency_key='s07-forged-key'
    WHERE tenant_id=t AND legal_entity_id=e AND invoice_id=i.invoice_id;
    RAISE EXCEPTION 'advanced invoice business key rewrite allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE billing.invoice SET due_date=due_date+1
    WHERE tenant_id=t AND legal_entity_id=e AND invoice_id=i.invoice_id;
    RAISE EXCEPTION 'advanced invoice due date rewrite allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE billing.invoice SET total_minor=total_minor+1,
      subtotal_minor=subtotal_minor+1,balance_minor=balance_minor+1
    WHERE tenant_id=t AND legal_entity_id=e AND invoice_id=i.invoice_id;
    RAISE EXCEPTION 'advanced invoice total rewrite allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE billing.invoice SET invoice_number=invoice_number||'-EDIT'
    WHERE tenant_id=t AND legal_entity_id=e AND invoice_id=i.invoice_id;
    RAISE EXCEPTION 'advanced invoice serial rewrite allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    DELETE FROM billing.invoice
    WHERE tenant_id=t AND legal_entity_id=e AND invoice_id=i.invoice_id;
    RAISE EXCEPTION 'advanced invoice deletion allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    UPDATE billing.fee_assignment SET fee_schedule_id=other_schedule
    WHERE tenant_id=t AND legal_entity_id=e
      AND fee_assignment_id=assignment.fee_assignment_id;
    RAISE EXCEPTION 'advanced assignment rebind allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE billing.fee_assignment SET starts_on=starts_on-1
    WHERE tenant_id=t AND legal_entity_id=e
      AND fee_assignment_id=assignment.fee_assignment_id;
    RAISE EXCEPTION 'advanced assignment historical date rewrite allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE billing.fee_schedule SET frequency='annually'
    WHERE tenant_id=t AND legal_entity_id=e
      AND fee_schedule_id=schedule.fee_schedule_id;
    RAISE EXCEPTION 'advanced schedule cadence rewrite allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE billing.fee_schedule SET due_days=due_days+1
    WHERE tenant_id=t AND legal_entity_id=e
      AND fee_schedule_id=schedule.fee_schedule_id;
    RAISE EXCEPTION 'advanced schedule due rule rewrite allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE billing.fee_schedule SET starts_on=starts_on-7
    WHERE tenant_id=t AND legal_entity_id=e
      AND fee_schedule_id=schedule.fee_schedule_id;
    RAISE EXCEPTION 'advanced schedule anchor rewrite allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    UPDATE billing.billing_account SET account_holder_ref='unrelated-person'
    WHERE tenant_id=t AND legal_entity_id=e AND billing_account_id=i.billing_account_id;
    RAISE EXCEPTION 'advanced billing account holder rewrite allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE billing.billing_account SET currency='USD'
    WHERE tenant_id=t AND legal_entity_id=e AND billing_account_id=i.billing_account_id;
    RAISE EXCEPTION 'advanced billing account currency rewrite allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- A forged advanced line with an incorrect canonical invoice business
  -- key cannot be inserted even by a privileged direct SQL writer.
  SELECT count(*) INTO before_count FROM billing.invoice_line
  WHERE tenant_id=t AND legal_entity_id=e;
  BEGIN
    INSERT INTO billing.invoice(
      tenant_id,legal_entity_id,invoice_id,billing_account_id,invoice_number,
      issue_date,due_date,currency,subtotal_minor,total_minor,balance_minor,
      created_by,idempotency_key
    ) VALUES (
      t,e,'98000000-0000-4000-8000-0000000000de',i.billing_account_id,
      'S07-INVALID-PROVENANCE',i.issue_date,i.due_date,i.currency,
      i.subtotal_minor,i.total_minor,i.total_minor,i.created_by,'invalid-s07-key'
    );
    INSERT INTO billing.invoice_line(
      tenant_id,legal_entity_id,invoice_id,line_number,fee_item_id,
      description,quantity,unit_amount_minor,gross_minor,taxable_minor,
      total_minor,income_account_id,basic_service_period,basic_assignment_id,
      basic_service_starts_on,basic_service_ends_on
    ) VALUES (
      t,e,'98000000-0000-4000-8000-0000000000de',1,l.fee_item_id,
      l.description,1,l.total_minor,l.total_minor,l.total_minor,
      l.total_minor,l.income_account_id,l.basic_service_period,l.basic_assignment_id,
      l.basic_service_starts_on,l.basic_service_ends_on
    );
    RAISE EXCEPTION 'forged advanced line accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- An advanced period key with both dates missing cannot bypass the
  -- explicit advanced-line admission trigger by masquerading as legacy.
  BEGIN
    INSERT INTO billing.invoice_line(
      tenant_id,legal_entity_id,invoice_id,line_number,fee_item_id,
      description,quantity,unit_amount_minor,gross_minor,taxable_minor,
      total_minor,income_account_id,basic_service_period,basic_assignment_id
    ) VALUES (
      t,e,i.invoice_id,2,l.fee_item_id,'Forged unbounded advanced period',
      1,l.total_minor,l.total_minor,l.total_minor,l.total_minor,
      l.income_account_id,l.basic_service_period,l.basic_assignment_id
    );
    RAISE EXCEPTION 'unbounded advanced fee period accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF (SELECT count(*) FROM billing.invoice_line
      WHERE tenant_id=t AND legal_entity_id=e)<>before_count
    OR EXISTS (SELECT 1 FROM billing.invoice
       WHERE tenant_id=t AND legal_entity_id=e
         AND invoice_number='S07-INVALID-PROVENANCE')
  THEN RAISE EXCEPTION 'forged advanced lineage left database records'; END IF;
  IF to_jsonb((SELECT i2 FROM billing.invoice i2
      WHERE i2.tenant_id=t AND i2.legal_entity_id=e
        AND i2.invoice_id=i.invoice_id)) IS DISTINCT FROM to_jsonb(i)
  THEN RAISE EXCEPTION 'advanced parent changed after denial'; END IF;

  -- Deactivation remains a supported operational action, distinct from
  -- rewriting the evidence for already-generated invoices.
  UPDATE billing.fee_assignment SET active=false
  WHERE tenant_id=t AND legal_entity_id=e
    AND fee_assignment_id=assignment.fee_assignment_id;
  UPDATE billing.fee_schedule SET active=false
  WHERE tenant_id=t AND legal_entity_id=e
    AND fee_schedule_id=schedule.fee_schedule_id;
  IF (SELECT active FROM billing.fee_assignment
      WHERE tenant_id=t AND legal_entity_id=e
        AND fee_assignment_id=assignment.fee_assignment_id)
    OR (SELECT active FROM billing.fee_schedule
      WHERE tenant_id=t AND legal_entity_id=e
        AND fee_schedule_id=schedule.fee_schedule_id)
  THEN RAISE EXCEPTION 'safe deactivation blocked'; END IF;
  -- Account suspension and reactivation must remain operational, even
  -- when its invoice parent and account-holder identity are frozen.
  UPDATE billing.billing_account SET status='suspended'
  WHERE tenant_id=t AND legal_entity_id=e
    AND billing_account_id=i.billing_account_id;
  UPDATE billing.billing_account SET status='active'
  WHERE tenant_id=t AND legal_entity_id=e
    AND billing_account_id=i.billing_account_id;
  IF (SELECT account_holder_ref FROM billing.billing_account
      WHERE tenant_id=t AND legal_entity_id=e AND billing_account_id=i.billing_account_id)
    IS DISTINCT FROM original_holder
  THEN RAISE EXCEPTION 'billing account identity changed'; END IF;
  IF EXISTS (
    SELECT 1 FROM (VALUES
      ('billing.s07_candidate_validate_advanced_line()'),
      ('billing.s07_candidate_keep_invoice_source()'),
      ('billing.s07_candidate_keep_assignment_source()'),
      ('billing.s07_candidate_keep_schedule_source()'),
      ('billing.s07_candidate_keep_account_holder()')
    ) v(signature)
    WHERE has_function_privilege('app_production_runtime', v.signature, 'EXECUTE')
  ) THEN RAISE EXCEPTION 'unexpected runtime direct execute privilege'; END IF;
END;
$test$;
\echo 'S07 provenance: signed posting/cash/refund intact, immutable parent and source, forged line denial, safe deactivation, runtime ACL PASS'
