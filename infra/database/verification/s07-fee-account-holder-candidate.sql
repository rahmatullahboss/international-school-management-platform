-- Isolated S07 verification only. Requires the provenance candidate.

-- Changing the account-holder identity would silently move all historical
-- advanced invoices to another student despite an immutable invoice parent.
-- Permit operational suspension/reactivation only, not identity relabeling.
CREATE FUNCTION billing.s07_candidate_keep_account_holder()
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
REVOKE ALL ON FUNCTION billing.s07_candidate_keep_account_holder() FROM PUBLIC;
CREATE TRIGGER s07_candidate_keep_account_holder
BEFORE UPDATE OR DELETE ON billing.billing_account
FOR EACH ROW EXECUTE FUNCTION billing.s07_candidate_keep_account_holder();
