#!/usr/bin/env python3
"""Real PostgreSQL review replay and denial race, disposable harness only."""
import json
import os
import subprocess
import time

T = "a1700000-0000-4000-8000-000000000001"
OP = "a1700000-0000-4000-8000-000000000004"
REV = "a1700000-0000-4000-8000-000000000014"
OS = "a1700000-0000-4000-8000-000000000022"
RS = "a1700000-0000-4000-8000-000000000024"
PIN = "f75de80eac686dc923140bba2abbf75eae419d839a7bfbfb3268dbcdc30e4968"
LEDGER = "310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157"
ARGS = ["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"]
LOCK = f"hashtextextended('school:s07:release:{T}',0)"


def sql(query):
    return subprocess.run(ARGS + ["-c", query], capture_output=True, text=True,
                          check=True, timeout=20).stdout.strip()


def consume(rid, digest, issued):
    return (f"SELECT platform.s07_consume_verified_review('{rid}','{T}',"
            f"'{OP}','{REV}','{OS}','{RS}',repeat('a',40),'{PIN}',"
            f"repeat('b',64),repeat('c',64),repeat('{digest}',64),"
            f"'{issued}'::timestamptz,'{issued}'::timestamptz+interval '5 minutes');")


def run_race(holder_sql, request_sql, marker):
    processes = []
    try:
        holder = subprocess.Popen(ARGS+["-c",holder_sql],stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE,text=True)
        processes.append(holder)
        deadline = time.monotonic()+8
        while time.monotonic()<deadline:
            if sql(f"BEGIN; SELECT pg_try_advisory_xact_lock({LOCK}); ROLLBACK;")=="f":
                break
            if holder.poll() is not None:
                raise RuntimeError("Race holder exited prematurely")
            time.sleep(.1)
        else:
            raise RuntimeError("Tenant lock never acquired")
        request = subprocess.Popen(ARGS+["-c",f"SET application_name='{marker}';"+request_sql],
                                   stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        processes.append(request)
        deadline=time.monotonic()+2
        while time.monotonic()<deadline:
            if sql(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='{marker}' AND wait_event_type='Lock';")=="1":
                break
            if request.poll() is not None:
                raise RuntimeError("Request failed to wait for concurrent transaction")
            time.sleep(.08)
        else:
            raise RuntimeError("No actual PostgreSQL lock wait observed")
        out,err=holder.communicate(timeout=15)
        if holder.returncode:
            raise RuntimeError("Holder failed: "+err[-500:])
        result,err=request.communicate(timeout=15)
        if request.returncode:
            raise RuntimeError("Request failed: "+err[-500:])
        return out,json.loads(result.strip())
    finally:
        for p in processes:
            if p.poll() is None:
                p.kill()
                p.communicate()


def main():
    if (not os.environ.get("SCHOOL_V1_PG_CONTAINER","").startswith("school-v1-pg18-")
            or os.environ.get("SCHOOL_S07_SIGNED_REVIEW_QA")!="1"):
        raise RuntimeError("Disposable S07-07 harness required")
    if sql("SELECT current_database()")!="postgres":
        raise RuntimeError("Unexpected database")
    if sql(f"SELECT count(*) FROM platform.s07_verified_review WHERE tenant_id='{T}'")!="1":
        raise RuntimeError("Committed synthetic review required")
    if sql(f"SELECT iam.register_browser_session('{RS}','{REV}','{T}',"
           "'a1700000-0000-4000-8000-000000000016','a1700000-0000-4000-8000-000000000003',"
           "'s07-race-fresh-reviewer',ARRAY['a1700000-0000-4000-8000-000000000015'::uuid],"
           "'aal2',clock_timestamp(),clock_timestamp()+interval '10 minutes')")!="t":
        raise RuntimeError("Reviewer fixture failed")
    issued=sql("SELECT clock_timestamp()")
    cmd=consume("a1700000-0000-4000-8000-000000000031","1",issued)
    out,body=run_race("BEGIN;"+cmd+"SELECT pg_sleep(4);COMMIT;",cmd,"s07-review-replay-race")
    if not any(json.loads(line).get("ok") is True for line in out.splitlines() if line.startswith("{")):
        raise RuntimeError("First consumption failed")
    if body.get("reason")!="review-consumed":
        raise RuntimeError("Concurrent duplicate not rejected")
    issued=sql("SELECT clock_timestamp()")
    denial=(f"INSERT INTO platform.s07_tenant_release_event(tenant_id,event_token,decision,"
            "proposal_sha256,operator_key,reviewer_key,reason) "
            f"VALUES('{T}','s07-review-race-deny','deny','{LEDGER}','{OP}','{REV}',"
            "'Synthetic concurrent release revocation');")
    _,body=run_race("BEGIN;"+denial+"SELECT pg_sleep(4);COMMIT;",
                    consume("a1700000-0000-4000-8000-000000000032","2",issued),
                    "s07-review-denial-race")
    if body.get("reason")!="review-revoked":
        raise RuntimeError("Old pending packet survived committed denial")
    if sql(f"SELECT count(*) FROM platform.s07_verified_review WHERE tenant_id='{T}'")!="2":
        raise RuntimeError("Duplicate or revoked review persisted")
    if sql(f"SELECT platform.s07_tenant_release_admitted('{T}')")!="f":
        raise RuntimeError("Denied tenant reactivated")
    print("S07-07 real concurrent duplicate consumption and pending approval/denial race PASS")


if __name__=="__main__":
    main()
