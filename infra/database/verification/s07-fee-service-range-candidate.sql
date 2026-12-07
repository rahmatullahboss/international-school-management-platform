-- S07 verification-only candidate. Do not apply to a live database.
-- Reuses canonical invoice lines; never backfills or reinterprets old history.
ALTER TABLE billing.invoice_line
  ADD COLUMN basic_service_starts_on date,
  ADD COLUMN basic_service_ends_on date,
  ADD CONSTRAINT s07_candidate_service_range CHECK (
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

CREATE FUNCTION billing.s07_candidate_keep_service_range()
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
REVOKE ALL ON FUNCTION billing.s07_candidate_keep_service_range() FROM PUBLIC;

CREATE TRIGGER s07_candidate_keep_service_range
BEFORE UPDATE OR DELETE ON billing.invoice_line
FOR EACH ROW EXECUTE FUNCTION billing.s07_candidate_keep_service_range();

-- Caller must hold the existing per-student transaction lock, resolve the
-- account and fee item via signed authorization, and check exact replay first.
-- A "clear" result is not permission to generate an invoice.
CREATE FUNCTION billing.s07_candidate_history_guard(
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
REVOKE ALL ON FUNCTION billing.s07_candidate_history_guard(uuid,uuid,uuid,uuid,date,date) FROM PUBLIC;
