#!/usr/bin/env python3
"""Generate/verify disposable S07-03 atomic release-gated signed-writer candidate.

Never runs SQL or adds a production migration. It derives the complete
canonical writer from exact pinned S07-01 source, with one explicit guard.
"""
from __future__ import annotations
import argparse
import hashlib
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
SOURCE=ROOT/"infra/database/post-integration-migrations/202612080001_S07-01_recurring_fee.sql"
OUTPUT=ROOT/"infra/database/verification/s07-atomic-writer-gate-candidate.sql"
BASE_HASH="310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157"
S07_02=ROOT/"infra/database/verification/s07-tenant-release-admission-candidate.sql"
S07_02_HASH="5579c64db59558580259e2e2f6c21908cddd5132493e2cff96201b73dd9466ab"
MIGRATION_ID="202612100002_S07-03_atomic_release_guard"

PRELUDE="""-- S07-03 ISOLATED QA ONLY. Not in Production migration manifest.
-- Requires signed S07-01 writer and private S07-02 tenant decision ledger.
-- Event inserts and fee writes acquire the same tenant-wide xact advisory lock.
-- Never run outside a disposable, network-disabled PostgreSQL QA container.
DO $guard$
BEGIN
 IF (SELECT count(*) FROM platform.schema_migration
   WHERE migration_id='202612080001_S07-01_recurring_fee' AND stream_id='S07-01')<>1
  OR (SELECT count(*) FROM platform.schema_migration
   WHERE migration_id='202612100001_S07-02_tenant_release_admission' AND stream_id='S07-02')<>1
  OR EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id='S07-03'
      OR migration_id='202612100002_S07-03_atomic_release_guard')
  OR to_regprocedure('platform.s07_tenant_release_admitted(uuid)') IS NULL
 THEN RAISE EXCEPTION 'S07_03_REVIEWED_BASELINE_REQUIRED'; END IF;
END;
$guard$;

-- Ordering event_id before the transaction lock would allow a concurrent
-- later commit with a smaller ID to override a newer revocation. Reassign
-- the identity *inside* the xact lock: gaps are safe and order is authoritative.
CREATE FUNCTION platform.s07_event_lock_and_order()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog AS $lock$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('school:s07:release:'||NEW.tenant_id::text,0));
 NEW.event_id:=nextval('platform.s07_tenant_release_event_event_id_seq'::regclass);
 RETURN NEW;
END;
$lock$;
REVOKE ALL ON FUNCTION platform.s07_event_lock_and_order()
 FROM PUBLIC,app_runtime,app_production_runtime;
CREATE TRIGGER s07_event_lock_before_append BEFORE INSERT
 ON platform.s07_tenant_release_event
 FOR EACH ROW EXECUTE FUNCTION platform.s07_event_lock_and_order();

-- A STABLE helper can read the caller's statement-start snapshot from before
-- waiting on a lock; VOLATILE causes a fresh snapshot after the lock.
CREATE OR REPLACE FUNCTION platform.s07_tenant_release_admitted(p_tenant uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog AS $admit$
 SELECT COALESCE((
  SELECT e.decision='allow' AND
    e.proposal_sha256='310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157'
  FROM platform.s07_tenant_release_event e
  WHERE e.tenant_id=p_tenant ORDER BY e.event_id DESC LIMIT 1
 ),false);
$admit$;
REVOKE ALL ON FUNCTION platform.s07_tenant_release_admitted(uuid)
 FROM PUBLIC,app_runtime,app_production_runtime;

-- Canonical finance function below is reproduced exactly from pinned S07-01,
-- except the single fail-closed guard inserted before any receipt replay/DML.
"""
END="""
INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612100002_S07-03_atomic_release_guard','S07-03',
 'Isolated QA: tenant-locked approval and canonical signed financial writer guard');
"""
START="CREATE OR REPLACE FUNCTION platform.basic_fee_demands(p_session uuid,p_action text,p_payload jsonb,p_key text)"
END_MARK="END $fn$;"
ANCHOR=" digest_value:=encode(public.digest(convert_to(p_payload::text,'UTF8'),'sha256'),'hex');"
GUARD="""  -- S07-03 QA: deny advanced financial writes at the canonical signed writer,
  -- before idempotency replay or any billing DML, not only in the HTTP route.
  IF (p_action='fee-schedule' AND p_payload->>'frequency' IN('weekly','quarterly','annually'))
     OR (p_action='fee-generate' AND p_payload ? 'occurrenceOn') THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('school:s07:release:'||ctx.tenant_id::text,0));
    IF NOT platform.s07_tenant_release_admitted(ctx.tenant_id) THEN
      RETURN jsonb_build_object('ok',false,'reason','release-not-authorized');
    END IF;
  END IF;
"""

def generate() -> bytes:
    original=SOURCE.read_bytes()
    if hashlib.sha256(original).hexdigest()!=BASE_HASH:
        raise ValueError("S07-01 canonical proposal source has drifted")
    if hashlib.sha256(S07_02.read_bytes()).hexdigest()!=S07_02_HASH:
        raise ValueError("S07-02 decision ledger source has drifted")
    sql=original.decode("utf-8")
    if sql.count(START)!=1:
        raise ValueError("S07-01 canonical writer not unique")
    after=sql.index(START)
    end=sql.index(END_MARK,after)+len(END_MARK)
    writer=sql[after:end]
    if writer.count(ANCHOR)!=1 or writer.count(END_MARK)!=1:
        raise ValueError("Unsafe S07 canonical writer insertion anchor")
    writer=writer.replace(ANCHOR,GUARD+ANCHOR)
    if writer.count("pg_advisory_xact_lock(hashtextextended('school:s07:release:'")!=1:
        raise ValueError("Unexpected canonical tenant release guard")
    return (PRELUDE+writer+"\n"+END).encode()

def main() -> None:
    parser=argparse.ArgumentParser()
    parser.add_argument("--generate",action="store_true")
    args=parser.parse_args()
    for p in (ROOT/"infra/database").rglob("*manifest*.json"):
        content=p.read_text()
        if MIGRATION_ID in content or OUTPUT.name in content:
            raise ValueError("Unreviewed S07-03 QA source appears in a release manifest")
    expected=generate()
    if args.generate:
        OUTPUT.write_bytes(expected)
    elif OUTPUT.read_bytes()!=expected:
        raise SystemExit("S07-03 generated candidate source drift; fail closed")
    print(f"S07-03 canonical writer source & decision locks PASS; {len(expected)} bytes; sha256={hashlib.sha256(expected).hexdigest()}; no SQL executed")

if __name__=="__main__":
    main()
