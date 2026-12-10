#!/usr/bin/env python3
"""Real two-connection S07-03 event-revocation/fee-write race in disposable PG.

The harness sets SCHOOL_V1_PG_CONTAINER and supplies an isolated psql wrapper.
No external DB URL is accepted. The test adds synthetic release events only.
"""
from __future__ import annotations

import json
import os
import select
import subprocess
import time

TENANT="95000000-0000-4000-8000-000000000001"
SID="96000000-0000-4000-8000-000000000002"
SECTION="96000000-0000-4000-8000-000000000015"
PIN="310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157"

def psql(sql: str, *, timeout: int=20) -> str:
    run=subprocess.run(
        ["psql","-X","-q","-A","-t","-v","ON_ERROR_STOP=1","-c",sql],
        capture_output=True,text=True,timeout=timeout,check=False
    )
    if run.returncode:
        raise RuntimeError("Isolated PostgreSQL SQL failed: "+run.stderr[-650:])
    return run.stdout.strip()

def main() -> None:
    if not os.environ.get("SCHOOL_V1_PG_CONTAINER","").startswith("school-v1-pg18-"):
        raise RuntimeError("S07 concurrency QA requires network-isolated Basic V1 Docker container")
    if os.environ.get("SCHOOL_S07_ATOMIC_GATE_QA")!="1":
        raise RuntimeError("S07 atomic QA opt-in missing")
    if psql("SELECT current_database()")!="postgres":
        raise RuntimeError("S07 atomic race wrong database")
    receipt=psql(
        "SELECT count(*) FROM platform.schema_migration "
        "WHERE migration_id='202612100002_S07-03_atomic_release_guard' AND stream_id='S07-03'"
    )
    if receipt!="1":raise RuntimeError("S07-03 release guard missing")
    before=psql(
        f"SELECT (SELECT count(*) FROM billing.invoice WHERE tenant_id='{TENANT}')::text||'|'||"
        f"(SELECT count(*) FROM ledger.journal_entry WHERE tenant_id='{TENANT}')::text||'|'||"
        f"(SELECT count(*) FROM billing.payment_record WHERE tenant_id='{TENANT}')::text"
    )
    def decision(event: str, kind: str, reason: str) -> str:
        return (
            "INSERT INTO platform.s07_tenant_release_event "
            "(tenant_id,event_token,decision,proposal_sha256,operator_key,reviewer_key,reason) "
            f"VALUES('{TENANT}','{event}','{kind}','{PIN}',"
            f"'qa-race-operator','qa-race-independent-reviewer','{reason}');"
        )

    psql(decision(
        "s07-qa-race-allow-005","allow",
        "Isolated release allow for transactional race only"
    ))
    if psql(f"SELECT platform.s07_tenant_release_admitted('{TENANT}'::uuid)")!="t":
        raise RuntimeError("Synthetic race prerequisite approval absent")

    # The denial row is inserted but left uncommitted while holding the
    # exact same tenant-wide xact lock as the signed financial writer.
    holder_sql=(
        "BEGIN;"
        "SELECT pg_advisory_xact_lock(hashtextextended("
        f"'school:s07:release:{TENANT}',0));"
        + decision(
            "s07-qa-race-deny-006","deny",
            "Isolated denial committed during a signed fee request"
        ) +
        "SELECT pg_sleep(4.0);COMMIT;"
    )
    holder=subprocess.Popen(
        ["psql","-X","-q","-A","-t","-v","ON_ERROR_STOP=1","-c",holder_sql],
        stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,bufsize=1
    )
    try:
        # Do not use psql stdout as a signal: its pipe buffering can delay
        # the marker until the holder has already committed.
        deadline=time.monotonic()+8
        lock_held=False
        while time.monotonic()<deadline:
            probe=psql(
                "BEGIN;SELECT pg_try_advisory_xact_lock("
                f"hashtextextended('school:s07:release:{TENANT}',0));ROLLBACK;"
            )
            if probe=="f":
                lock_held=True
                break
            if holder.poll() is not None:
                break
            time.sleep(0.12)
        if not lock_held:
            raise RuntimeError("S07 denial was not observed holding the PG advisory lock")
        write_sql=(
            "SET ROLE app_production_runtime;"
            "SELECT platform.basic_fee_demands("
            f"'{SID}'::uuid,'fee-schedule',"
            "jsonb_build_object("
            "'feeItemId','97000000-0000-4000-8000-000000000001',"
            f"'sectionId','{SECTION}',"
            "'frequency','weekly',"
            "'startsOn',(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date,"
            "'endsOn',NULL,'dueDays',4),"
            "'s07-race-revoked-schedule-001')::text;"
        )
        started=time.monotonic()
        writer=subprocess.Popen(
            ["psql","-X","-q","-A","-t","-v","ON_ERROR_STOP=1","-c",write_sql],
            stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True
        )
        try:
            time.sleep(0.35)
            if writer.poll() is not None:
                out,err=writer.communicate(timeout=3)
                raise RuntimeError("Fee request did not wait for release lock: "+(out+err)[-400:])
            held_out,held_err=holder.communicate(timeout=15)
            if holder.returncode:
                raise RuntimeError("S07 denial transaction failed: "+held_err[-650:])
            out,err=writer.communicate(timeout=15)
            if writer.returncode:
                raise RuntimeError("S07 signed fee writer SQL failed: "+err[-650:])
            lines=[line for line in out.splitlines() if line.strip().startswith("{")]
            if len(lines)!=1:
                raise RuntimeError("Unexpected signed fee response shape")
            body=json.loads(lines[0])
            if body.get("ok") is not False or body.get("reason")!="release-not-authorized":
                raise RuntimeError("S07 writer used stale pre-denial snapshot")
            if time.monotonic()-started<1.0:
                raise RuntimeError("S07 signed fee request did not serialize with deny transaction")
        finally:
            if writer.poll() is None:
                writer.kill()
                writer.communicate()
    finally:
        if holder.poll() is None:
            holder.kill()
            holder.communicate()

    if psql(f"SELECT platform.s07_tenant_release_admitted('{TENANT}'::uuid)")!="f":
        raise RuntimeError("Post-race approval still effective despite denial")
    after=psql(
        f"SELECT (SELECT count(*) FROM billing.invoice WHERE tenant_id='{TENANT}')::text||'|'||"
        f"(SELECT count(*) FROM ledger.journal_entry WHERE tenant_id='{TENANT}')::text||'|'||"
        f"(SELECT count(*) FROM billing.payment_record WHERE tenant_id='{TENANT}')::text"
    )
    if after!=before:
        raise RuntimeError("Revoked concurrent signed attempt changed invoice/journal/payment counts")
    print("S07-03 actual separate-connection locked revocation, fresh VOLATILE read, signed write rejection and finance parity PASS")

if __name__=="__main__":
    main()
