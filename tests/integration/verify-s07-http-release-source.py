#!/usr/bin/env python3
"""Build and verify the unadmitted S07-04 read-status signed writer from S07-03.

This never executes SQL or changes a Production migration manifest.
The real signed S07-03 lock/revocation check is preserved verbatim.
"""
from __future__ import annotations

import argparse
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "infra/database/verification/s07-atomic-writer-gate-candidate.sql"
TARGET = ROOT / "infra/database/verification/s07-http-release-status-candidate.sql"
SOURCE_SHA = "52ab59b76bb62e5b573bca20b171f14f4b16ee427c3b86f91f20bcec57a5cf37"
MIGRATION_ID = "202612100003_S07-04_signed_http_release_status"
FUNCTION = "CREATE OR REPLACE FUNCTION platform.basic_fee_demands(p_session uuid,p_action text,p_payload jsonb,p_key text)"
ANCHOR = " IF p_action='list' THEN"
LIST_RETURN = "   RETURN jsonb_build_object('ok',true,'date',today,"
BRANCH = """ -- Read-only signed server probe. This action is NOT accepted by the HTTP
 -- parser from user input; only an authenticated Worker may call it.
 IF p_action='fee-release-status' THEN
   IF p_payload IS DISTINCT FROM '{}'::jsonb OR p_key IS DISTINCT FROM '' THEN
     RETURN jsonb_build_object('ok',false,'reason','invalid');
   END IF;
   IF NOT (
     COALESCE((iam.evaluate_browser_permission(p_session,'billing.fee.write')->>'allowed')::boolean,false)
     OR COALESCE((iam.evaluate_browser_permission(p_session,'billing.invoice.write')->>'allowed')::boolean,false)
   ) THEN
     RETURN jsonb_build_object('ok',false,'reason','permission-denied');
   END IF;
   -- Advisory-only status. The signed financial writer checks again under
   -- the tenant lock immediately before any idempotency replay or DML.
   RETURN jsonb_build_object('ok',true,'recurringAllowed',
     platform.s07_tenant_release_admitted(ctx.tenant_id));
 END IF;
"""
PRE = """-- S07-04 ISOLATED QA ONLY: server-owned read-only HTTP release status.
-- Not in any Production migration manifest. Requires S07-01/02/03 receipts.
DO $s07_04$
BEGIN
 IF (SELECT count(*) FROM platform.schema_migration
   WHERE (migration_id='202612080001_S07-01_recurring_fee' AND stream_id='S07-01')
      OR (migration_id='202612100001_S07-02_tenant_release_admission' AND stream_id='S07-02')
      OR (migration_id='202612100002_S07-03_atomic_release_guard' AND stream_id='S07-03'))<>3
  OR EXISTS (SELECT 1 FROM platform.schema_migration
       WHERE migration_id='202612100003_S07-04_signed_http_release_status'
          OR stream_id='S07-04')
 THEN RAISE EXCEPTION 'S07_04_REVIEWED_BASELINE_REQUIRED'; END IF;
END;
$s07_04$;

"""
POST = """
INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612100003_S07-04_signed_http_release_status','S07-04',
  'Isolated QA signed fee read-only release status for authenticated HTTP admission');
"""


def render() -> bytes:
    raw = SOURCE.read_bytes()
    if hashlib.sha256(raw).hexdigest() != SOURCE_SHA:
        raise ValueError("Pinned S07-03 writer source drift")
    sql = raw.decode()
    if sql.count(FUNCTION) != 1:
        raise ValueError("Canonical S07-03 writer missing or repeated")
    start = sql.index(FUNCTION)
    end = sql.index("END $fn$;", start) + len("END $fn$;")
    writer = sql[start:end]
    if writer.count(ANCHOR) != 1 or writer.count(LIST_RETURN) != 1:
        raise ValueError("Unexpected signed list command layout")
    if writer.count("pg_advisory_xact_lock(hashtextextended('school:s07:release:'") != 1:
        raise ValueError("Atomic financial writer guard missing")
    writer = writer.replace(ANCHOR, BRANCH + ANCHOR)
    writer = writer.replace(LIST_RETURN,
      "   RETURN jsonb_build_object('ok',true,'recurringAllowed',platform.s07_tenant_release_admitted(ctx.tenant_id),'date',today,")
    return (PRE + writer + "\n" + POST).encode()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--generate", action="store_true")
    args = parser.parse_args()
    for manifest in (ROOT / "infra/database").rglob("*manifest*.json"):
        text = manifest.read_text()
        if MIGRATION_ID in text or TARGET.name in text:
            raise ValueError("S07-04 release-status QA accidentally entered Production manifest")
    expected = render()
    if args.generate:
        TARGET.write_bytes(expected)
    elif TARGET.read_bytes() != expected:
        raise SystemExit("S07-04 pinned output mismatch; blocked")
    print(f"S07-04 source-pinned signed release status PASS; sha256={hashlib.sha256(expected).hexdigest()}; SQL not executed")


if __name__ == "__main__":
    main()
