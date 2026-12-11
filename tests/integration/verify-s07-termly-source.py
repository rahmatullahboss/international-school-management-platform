#!/usr/bin/env python3
"""Build/check S07-05 authoritative term-based financial writer QA candidate.

Never connects to a database and never registers a Production migration.
Source pinned to reviewed S07-01 and S07-04 SQL. No arbitrary replacement.
"""
from __future__ import annotations
import argparse
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "infra/database/verification/s07-http-release-status-candidate.sql"
SOURCE_SHA = "17fd43d92c648ba2877aaff8f932f6198d6d5c61f36bf6d3ee3f7ab32758042b"
BASE = ROOT / "infra/database/post-integration-migrations/202612080001_S07-01_recurring_fee.sql"
BASE_SHA = "310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157"
OUTPUT = ROOT / "infra/database/verification/s07-authoritative-termly-candidate.sql"
MIGRATION_ID = "202612110001_S07-05_authoritative_academic_term"

PRELUDE = r"""-- S07-05 ACADEMIC TERM BILLING, DISPOSABLE QA CANDIDATE ONLY.
-- NEVER register in Production migration manifests; requires independent review.
DO $guard$
BEGIN
 IF (SELECT count(*) FROM platform.schema_migration WHERE
    (migration_id='202612080001_S07-01_recurring_fee' AND stream_id='S07-01')
    OR (migration_id='202612100001_S07-02_tenant_release_admission' AND stream_id='S07-02')
    OR (migration_id='202612100002_S07-03_atomic_release_guard' AND stream_id='S07-03')
    OR (migration_id='202612100003_S07-04_signed_http_release_status' AND stream_id='S07-04')
  )<>4 OR EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='S07-05'
       OR migration_id='202612110001_S07-05_authoritative_academic_term')
  OR to_regprocedure('billing.s07_term_occurrence(uuid,uuid,date,date,date,date,integer,date)') IS NOT NULL
 THEN RAISE EXCEPTION 'S07_05_REVIEWED_BASELINE_REQUIRED'; END IF;
END;
$guard$;

-- Preserve existing legacy and calendar-anchored billing rules.
ALTER TABLE billing.invoice_line DROP CONSTRAINT s07_service_range;
ALTER TABLE billing.invoice_line ADD CONSTRAINT s07_service_range CHECK (
 (basic_service_starts_on IS NULL AND basic_service_ends_on IS NULL)
 OR (
   basic_service_starts_on IS NOT NULL AND basic_service_ends_on IS NOT NULL
   AND basic_service_starts_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
   AND basic_service_ends_on BETWEEN basic_service_starts_on AND DATE '9999-12-31'
   AND basic_assignment_id IS NOT NULL AND basic_service_period IS NOT NULL
   AND basic_opening_reference IS NULL
   AND (
     (basic_service_period ~ '^(weekly|quarterly|annually):[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND split_part(basic_service_period, ':', 2) =
        to_char(basic_service_starts_on, 'YYYY-MM-DD'))
     OR basic_service_period ~
       '^term:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   )
 )
);
ALTER TABLE billing.invoice_line DROP CONSTRAINT s07_advanced_range_required;
ALTER TABLE billing.invoice_line ADD CONSTRAINT s07_advanced_range_required
 CHECK (basic_service_period IS NULL
   OR basic_service_period !~ '^(weekly|quarterly|annually|term):'
   OR basic_service_starts_on IS NOT NULL);

-- A class section binds an academic term, academic year and published calendar.
-- Locks protect the source rows until the financial transaction commits.
CREATE FUNCTION billing.s07_term_occurrence(
 p_tenant uuid, p_section uuid, p_schedule_starts_on date,
 p_schedule_ends_on date, p_occurrence_on date,
 p_today date, p_due_days integer, p_opening_cutover date
) RETURNS TABLE(
 period_key text, service_starts_on date, service_ends_on date,
 scheduled_due_on date, invoice_due_on date
)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $term$
DECLARE termrow record;
BEGIN
 IF p_tenant IS NULL OR p_section IS NULL
 OR p_today IS NULL OR p_occurrence_on IS NULL
 OR p_schedule_starts_on IS NULL OR p_due_days IS NULL
 OR p_due_days NOT BETWEEN 0 AND 365 THEN
   RAISE EXCEPTION 'S07_TERM_MISSING_CONTEXT' USING ERRCODE='22023';
 END IF;
 SELECT t.term_id,t.starts_on,t.ends_on,y.starts_on AS year_starts,
        y.ends_on AS year_ends
 INTO termrow
 FROM academics.class_section s
 JOIN academics.academic_term t
   ON t.tenant_id=s.tenant_id AND t.term_id=s.term_id
   AND t.academic_year_id=s.academic_year_id
 JOIN academics.academic_year y
   ON y.tenant_id=s.tenant_id AND y.academic_year_id=s.academic_year_id
 JOIN academics.instructional_calendar c
   ON c.tenant_id=s.tenant_id
   AND c.academic_year_id=s.academic_year_id AND c.campus_id=s.campus_id
 WHERE s.tenant_id=p_tenant AND s.section_id=p_section
   AND s.publication_state='published'
   AND y.publication_state='published'
   AND c.publication_state='published'
 FOR SHARE OF s,t,y,c;
 IF NOT FOUND OR termrow.starts_on<termrow.year_starts
    OR termrow.ends_on>termrow.year_ends
    OR p_schedule_starts_on<>termrow.starts_on
    OR (p_schedule_ends_on IS NOT NULL AND p_schedule_ends_on<termrow.ends_on)
    OR p_occurrence_on<>termrow.starts_on
    OR p_occurrence_on>p_today
    OR (p_opening_cutover IS NOT NULL AND p_occurrence_on<p_opening_cutover)
 THEN RAISE EXCEPTION 'S07_INVALID_PUBLISHED_TERM' USING ERRCODE='22023';
 END IF;
 period_key:='term:'||termrow.term_id::text;
 service_starts_on:=termrow.starts_on;
 service_ends_on:=termrow.ends_on;
 scheduled_due_on:=termrow.starts_on+p_due_days;
 invoice_due_on:=greatest(p_today,scheduled_due_on);
 RETURN NEXT;
END;
$term$;
REVOKE ALL ON FUNCTION billing.s07_term_occurrence(uuid,uuid,date,date,date,date,integer,date)
 FROM PUBLIC,app_runtime,app_production_runtime;

-- Once a term invoice exists its original term metadata cannot be rewritten.
CREATE FUNCTION billing.s07_protect_billed_term()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $protect$
BEGIN
 IF EXISTS (
   SELECT 1 FROM billing.invoice_line l
   WHERE l.tenant_id=OLD.tenant_id
     AND l.basic_service_period='term:'||OLD.term_id::text
 ) THEN
   RAISE EXCEPTION 'S07_BILLED_TERM_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$protect$;
REVOKE ALL ON FUNCTION billing.s07_protect_billed_term()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER s07_protect_billed_term
 BEFORE UPDATE OR DELETE ON academics.academic_term
 FOR EACH ROW EXECUTE FUNCTION billing.s07_protect_billed_term();

CREATE FUNCTION billing.s07_protect_billed_section_term()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $protect$
BEGIN
 IF (TG_OP='DELETE' OR
     (NEW.term_id,NEW.academic_year_id,NEW.campus_id)
       IS DISTINCT FROM (OLD.term_id,OLD.academic_year_id,OLD.campus_id))
 AND EXISTS (
   SELECT 1 FROM billing.fee_schedule f
   JOIN billing.invoice_line l ON l.tenant_id=f.tenant_id
    AND l.legal_entity_id=f.legal_entity_id
   JOIN billing.fee_assignment a ON a.tenant_id=f.tenant_id
    AND a.legal_entity_id=f.legal_entity_id
    AND a.fee_schedule_id=f.fee_schedule_id
    AND a.fee_assignment_id=l.basic_assignment_id
   WHERE f.tenant_id=OLD.tenant_id
     AND f.basic_section_id=OLD.section_id
     AND l.basic_service_period='term:'||OLD.term_id::text
 ) THEN RAISE EXCEPTION 'S07_BILLED_TERM_SECTION_IMMUTABLE'
   USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$protect$;
REVOKE ALL ON FUNCTION billing.s07_protect_billed_section_term()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER s07_protect_billed_section_term
 BEFORE UPDATE OR DELETE ON academics.class_section
 FOR EACH ROW EXECUTE FUNCTION billing.s07_protect_billed_section_term();

-- Canonical S07-04 signed writer and S07-01 invoice provenance follow.
"""

SETUP_VALID = r"""   IF frequency_value='termly' AND NOT EXISTS(
     SELECT 1 FROM academics.class_section cs
     JOIN academics.academic_term t
       ON t.tenant_id=cs.tenant_id AND t.term_id=cs.term_id
       AND t.academic_year_id=cs.academic_year_id
     JOIN academics.academic_year y
       ON y.tenant_id=cs.tenant_id AND y.academic_year_id=cs.academic_year_id
     JOIN academics.instructional_calendar c
       ON c.tenant_id=cs.tenant_id AND c.academic_year_id=cs.academic_year_id
       AND c.campus_id=cs.campus_id
     WHERE cs.tenant_id=ctx.tenant_id AND cs.section_id=section_value
       AND cs.campus_id=ctx.campus_id AND cs.publication_state='published'
       AND y.publication_state='published' AND c.publication_state='published'
       AND t.starts_on>=y.starts_on AND t.ends_on<=y.ends_on
       AND t.starts_on=start_value
       AND (end_value IS NULL OR end_value>=t.ends_on)
   ) THEN RETURN jsonb_build_object('ok',false,'reason','academic-term-required'); END IF;
"""

TERM_CALL = r"""     IF sched.frequency='termly' THEN
       SELECT * INTO STRICT occurrence FROM billing.s07_term_occurrence(
         ctx.tenant_id,sched.basic_section_id,sched.starts_on,sched.ends_on,
         start_value,today,sched.due_days,opening_cutover);
     ELSE
       SELECT * INTO STRICT occurrence FROM billing.basic_fee_occurrence(
         sched.frequency,sched.starts_on,sched.ends_on,start_value,today,
         sched.due_days,opening_cutover);
     END IF;"""

PROVENANCE_TERM_CALL = r"""  IF r.frequency='termly' THEN
    SELECT * INTO STRICT occurrence FROM billing.s07_term_occurrence(
      NEW.tenant_id,r.basic_section_id,r.schedule_starts_on,r.schedule_ends_on,
      NEW.basic_service_starts_on,r.issue_date,r.due_days,NULL);
  ELSE
    SELECT * INTO STRICT occurrence
    FROM billing.basic_fee_occurrence(
      r.frequency, r.schedule_starts_on, r.schedule_ends_on,
      NEW.basic_service_starts_on, r.issue_date, r.due_days, NULL
    );
  END IF;"""

POST = r"""
INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612110001_S07-05_authoritative_academic_term','S07-05',
 'Isolated QA only: exact published academic term signed billing and immutable invoice provenance');
"""


def replace_once(source: str, old: str, new: str) -> str:
    if source.count(old) != 1:
        raise ValueError("S07-05 source replacement requires one exact anchor: " + old[:60])
    return source.replace(old,new)


def render() -> bytes:
    raw = SOURCE.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=SOURCE_SHA:
        raise ValueError("Pinned S07-04 signed writer source drift")
    old_base = BASE.read_bytes()
    if hashlib.sha256(old_base).hexdigest()!=BASE_SHA:
        raise ValueError("Pinned S07-01 provenance source drift")
    sql = raw.decode()
    fn = "CREATE OR REPLACE FUNCTION platform.basic_fee_demands(p_session uuid,p_action text,p_payload jsonb,p_key text)"
    if sql.count(fn)!=1:raise ValueError("Signed writer signature missing")
    start=sql.index(fn)
    end=sql.index("END $fn$;",start)+len("END $fn$;")
    writer=sql[start:end]
    writer=replace_once(writer,"p_payload->>'frequency' IN('weekly','quarterly','annually')",
                        "p_payload->>'frequency' IN('weekly','quarterly','annually','termly')")
    writer=replace_once(writer,"frequency_value NOT IN('monthly','one-time','weekly','quarterly','annually')",
                        "frequency_value NOT IN('monthly','one-time','weekly','quarterly','annually','termly')")
    writer=replace_once(writer,"sched.frequency NOT IN('monthly','one-time','weekly','quarterly','annually')",
                        "sched.frequency NOT IN('monthly','one-time','weekly','quarterly','annually','termly')")
    writer=replace_once(writer,"advanced:=sched.frequency IN('weekly','quarterly','annually');",
                        "advanced:=sched.frequency IN('weekly','quarterly','annually','termly');")
    writer=replace_once(writer,
      "platform.s07_tenant_release_admitted(ctx.tenant_id));",
      "platform.s07_tenant_release_admitted(ctx.tenant_id),'termlyEnabled',true);")
    term_fields = """'termlyEnabled',true,'terms',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id',t.term_id,'sectionId',s.section_id,'name',t.term_name,
        'startsOn',t.starts_on,'endsOn',t.ends_on)
        ORDER BY t.starts_on,s.section_id)
      FROM academics.class_section s
      JOIN academics.academic_term t
        ON t.tenant_id=s.tenant_id AND t.term_id=s.term_id
        AND t.academic_year_id=s.academic_year_id
      JOIN academics.academic_year y
        ON y.tenant_id=s.tenant_id AND y.academic_year_id=s.academic_year_id
      JOIN academics.instructional_calendar c
        ON c.tenant_id=s.tenant_id AND c.academic_year_id=s.academic_year_id
        AND c.campus_id=s.campus_id
      WHERE s.tenant_id=ctx.tenant_id AND s.campus_id=ctx.campus_id
        AND s.publication_state='published' AND y.publication_state='published'
        AND c.publication_state='published' AND t.starts_on>=y.starts_on
        AND t.ends_on<=y.ends_on
    ),'[]'::jsonb)"""
    writer=replace_once(writer,
      ",'date',today,",
      ","+term_fields+",'date',today,")
    before_setup = "   PERFORM pg_advisory_xact_lock(hashtextextended(ctx.tenant_id::text||'|fee-schedule|'"
    if writer.count(before_setup)!=1:raise ValueError("Term schedule gate anchor missing")
    writer=writer.replace(before_setup,SETUP_VALID+before_setup)
    old_call = "     SELECT * INTO STRICT occurrence FROM billing.basic_fee_occurrence(sched.frequency,sched.starts_on,sched.ends_on,start_value,today,sched.due_days,opening_cutover);"
    writer=replace_once(writer,old_call,TERM_CALL)
    if writer.count("pg_advisory_xact_lock(hashtextextended('school:s07:release:'")!=1:
        raise ValueError("Existing atomic release lock lost")

    base = old_base.decode()
    prov_start = "CREATE FUNCTION billing.s07_validate_advanced_line()"
    a = base.index(prov_start)
    z = base.index("CREATE TRIGGER s07_validate_advanced_line",a)
    provenance=base[a:z]
    target = """  SELECT * INTO STRICT occurrence
  FROM billing.basic_fee_occurrence(
    r.frequency, r.schedule_starts_on, r.schedule_ends_on,
    NEW.basic_service_starts_on, r.issue_date, r.due_days, NULL
  );"""
    provenance=replace_once(provenance,target,PROVENANCE_TERM_CALL)
    provenance=replace_once(provenance,
       "CREATE FUNCTION billing.s07_validate_advanced_line()",
       "CREATE OR REPLACE FUNCTION billing.s07_validate_advanced_line()")
    return (PRELUDE+writer+"\n"+provenance+"\n"+POST).encode()


def main() -> None:
    args=argparse.ArgumentParser()
    args.add_argument("--generate",action="store_true")
    value=args.parse_args()
    for f in (ROOT/"infra/database").rglob("*manifest*.json"):
        if MIGRATION_ID in f.read_text() or OUTPUT.name in f.read_text():
            raise ValueError("Unapproved S07-05 candidate in Production release manifest")
    expected=render()
    if value.generate:
        OUTPUT.write_bytes(expected)
    elif OUTPUT.read_bytes()!=expected:
        raise SystemExit("S07-05 source-pinned output drift")
    print(f"S07-05 term source and release gate pins PASS; sha256={hashlib.sha256(expected).hexdigest()}; no SQL executed")

if __name__=="__main__":
    main()
