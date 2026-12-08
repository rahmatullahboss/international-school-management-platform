-- S07 verification-only strict provenance guard. NOT a live migration.
-- Apply after occurrence, range and signed writer candidates.
-- Explicitly avoid changing historical monthly/one-time financial records.

-- Advanced service period labels must never be silently stored as legacy
-- unbounded lines. Existing monthly and one-time rows remain unaffected.
ALTER TABLE billing.invoice_line ADD CONSTRAINT s07_candidate_advanced_range_required
  CHECK (basic_service_period IS NULL
    OR basic_service_period !~ '^(weekly|quarterly|annually):'
    OR basic_service_starts_on IS NOT NULL);

-- A new advanced line must be traceable to exactly the canonical signed
-- invoice, assignment, item, account, schedule and anchored occurrence.
CREATE FUNCTION billing.s07_candidate_validate_advanced_line()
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
  FROM billing.basic_fee_occurrence_candidate(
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
REVOKE ALL ON FUNCTION billing.s07_candidate_validate_advanced_line() FROM PUBLIC;
CREATE TRIGGER s07_candidate_validate_advanced_line
BEFORE INSERT ON billing.invoice_line
FOR EACH ROW EXECUTE FUNCTION billing.s07_candidate_validate_advanced_line();

-- Posting and payment legitimately update status, journal, allocations and
-- balance. Freeze only the identifiers and monetary evidence used to prove
-- what the invoice originally billed.
CREATE FUNCTION billing.s07_candidate_keep_invoice_source()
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
REVOKE ALL ON FUNCTION billing.s07_candidate_keep_invoice_source() FROM PUBLIC;
CREATE TRIGGER s07_candidate_keep_invoice_source
BEFORE UPDATE OR DELETE ON billing.invoice
FOR EACH ROW EXECUTE FUNCTION billing.s07_candidate_keep_invoice_source();

-- Once an advanced invoice exists, moving its assignment to another account
-- or schedule, or rewriting its effective dates, destroys invoice provenance.
CREATE FUNCTION billing.s07_candidate_keep_assignment_source()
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
REVOKE ALL ON FUNCTION billing.s07_candidate_keep_assignment_source() FROM PUBLIC;
CREATE TRIGGER s07_candidate_keep_assignment_source
BEFORE UPDATE OR DELETE ON billing.fee_assignment
FOR EACH ROW EXECUTE FUNCTION billing.s07_candidate_keep_assignment_source();

-- Fee schedule deactivation is permitted, but rewriting the historical
-- cadence/anchor/source item is not: create a new schedule revision instead.
CREATE FUNCTION billing.s07_candidate_keep_schedule_source()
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
REVOKE ALL ON FUNCTION billing.s07_candidate_keep_schedule_source() FROM PUBLIC;
CREATE TRIGGER s07_candidate_keep_schedule_source
BEFORE UPDATE OR DELETE ON billing.fee_schedule
FOR EACH ROW EXECUTE FUNCTION billing.s07_candidate_keep_schedule_source();
