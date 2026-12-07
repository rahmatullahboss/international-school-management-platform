-- S07 private calculation candidate. NOT a production migration or signed writer.
-- The caller must resolve the authoritative schedule, campus date, permissions,
-- enrollment, cutover and locked billing history before using this result.
CREATE FUNCTION billing.basic_fee_occurrence_candidate(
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

REVOKE ALL ON FUNCTION billing.basic_fee_occurrence_candidate(
  text, date, date, date, date, integer, date
) FROM PUBLIC;
