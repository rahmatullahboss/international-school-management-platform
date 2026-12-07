\set ON_ERROR_STOP on
CREATE SCHEMA billing;
\ir ../../infra/database/verification/s07-fee-occurrence-candidate.sql

DO $$
DECLARE
  r record;
  bad record;
BEGIN
  SELECT * INTO STRICT r FROM billing.basic_fee_occurrence_candidate(
    'weekly', '2026-12-01', '2026-12-31', '2026-12-29', '2026-12-30', 10, NULL);
  IF r.period_key <> 'weekly:2026-12-29' OR r.service_ends_on <> DATE '2026-12-31'
    OR r.scheduled_due_on <> DATE '2027-01-08' OR r.invoice_due_on <> DATE '2027-01-08'
  THEN RAISE EXCEPTION 'weekly clipped range failed'; END IF;

  SELECT * INTO STRICT r FROM billing.basic_fee_occurrence_candidate(
    'quarterly', '2024-01-31', NULL, '2024-04-30', '2024-05-15', 10, NULL);
  IF r.period_key <> 'quarterly:2024-04-30' OR r.service_ends_on <> DATE '2024-07-30'
    OR r.scheduled_due_on <> DATE '2024-05-10' OR r.invoice_due_on <> DATE '2024-05-15'
  THEN RAISE EXCEPTION 'quarterly anchor or due date failed'; END IF;

  SELECT * INTO STRICT r FROM billing.basic_fee_occurrence_candidate(
    'annually', '2024-02-29', NULL, '2027-02-28', '2027-02-28', 0, NULL);
  IF r.period_key <> 'annually:2027-02-28' OR r.service_ends_on <> DATE '2028-02-28'
    OR r.invoice_due_on <> DATE '2027-02-28'
  THEN RAISE EXCEPTION 'annual leap anchor failed'; END IF;

  SELECT * INTO STRICT r FROM billing.basic_fee_occurrence_candidate(
    'weekly', '0001-01-01', NULL, '0001-01-01', '0001-01-01', 0, NULL);
  IF r.period_key <> 'weekly:0001-01-01' THEN RAISE EXCEPTION 'ISO year failed'; END IF;

  SELECT * INTO STRICT r FROM billing.basic_fee_occurrence_candidate(
    'annually', '9999-12-31', NULL, '9999-12-31', '9999-12-31', 0, NULL);
  IF r.service_ends_on <> DATE '9999-12-31' THEN RAISE EXCEPTION 'upper bound failed'; END IF;

  FOR bad IN SELECT * FROM (VALUES
    ('monthly', DATE '2026-01-01', NULL::date, DATE '2026-01-01', DATE '2026-01-01', 0, NULL::date),
    ('termly', DATE '2026-01-01', NULL, DATE '2026-01-01', DATE '2026-01-01', 0, NULL),
    ('weekly', DATE '2026-01-01', NULL, DATE '2026-01-02', DATE '2026-01-02', 0, NULL),
    ('quarterly', DATE '2026-01-31', NULL, DATE '2026-04-29', DATE '2026-04-30', 0, NULL),
    ('annually', DATE '2024-02-29', NULL, DATE '2025-03-01', DATE '2025-03-01', 0, NULL),
    ('weekly', DATE '2026-01-01', NULL, DATE '2026-01-08', DATE '2026-01-07', 0, NULL),
    ('weekly', DATE '2026-01-01', DATE '2026-01-07', DATE '2026-01-08', DATE '2026-01-08', 0, NULL),
    ('weekly', DATE '2026-01-01', NULL, DATE '2026-01-01', DATE '2026-01-02', 0, DATE '2026-01-02'),
    ('weekly', DATE '2026-01-01', NULL, DATE '2026-01-01', DATE '2026-01-01', -1, NULL),
    ('weekly', DATE '2026-01-01', NULL, DATE '2026-01-01', DATE '2026-01-01', NULL, NULL),
    ('weekly', DATE 'infinity', NULL, DATE '2026-01-01', DATE '2026-01-01', 0, NULL),
    ('annually', DATE '9999-12-31', NULL, DATE '9999-12-31', DATE '9999-12-31', 1, NULL),
    (NULL, DATE '2026-01-01', NULL, DATE '2026-01-01', DATE '2026-01-01', 0, NULL),
    ('weekly', DATE '2026-01-01', DATE '2025-12-31', DATE '2026-01-01', DATE '2026-01-01', 0, NULL)
  ) AS cases(freq, starts_on, ends_on, occurrence_on, today, due_days, cutoff)
  LOOP
    BEGIN
      PERFORM * FROM billing.basic_fee_occurrence_candidate(
        bad.freq, bad.starts_on, bad.ends_on, bad.occurrence_on, bad.today, bad.due_days, bad.cutoff);
      RAISE EXCEPTION 'unexpectedly accepted invalid case %', bad;
    EXCEPTION WHEN invalid_parameter_value THEN
      NULL;
    END;
  END LOOP;
END;
$$;

CREATE ROLE s07_untrusted NOLOGIN;
GRANT USAGE ON SCHEMA billing TO s07_untrusted;
DO $$
BEGIN
  IF has_function_privilege('s07_untrusted',
    'billing.basic_fee_occurrence_candidate(text,date,date,date,date,integer,date)', 'EXECUTE')
  THEN RAISE EXCEPTION 'untrusted role has execute'; END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='billing' AND p.proname='basic_fee_occurrence_candidate' AND p.prosecdef
  ) THEN RAISE EXCEPTION 'unexpected SECURITY DEFINER'; END IF;
END;
$$;
\echo 'S07: 5 positive + 14 negative + 2 privilege checks PASS'
