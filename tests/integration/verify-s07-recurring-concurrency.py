"""Real two-connection, isolated PostgreSQL recurring invoice admission races.

Runs ONLY under the disposable Basic V1 PostgreSQL Docker test harness.
The persisted fixture lives only in that network-isolated, automatically
destroyed database; no production databases or external connections.
"""
import json
import os
import subprocess
import time

container = os.environ.get("SCHOOL_V1_PG_CONTAINER", "")
if not container.startswith("school-v1-pg18-") or not os.environ.get("SCHOOL_V1_PG_ROOT"):
    raise SystemExit("Requires the disposable Basic V1 PostgreSQL Docker harness")
if os.environ.get("PGHOST") or os.environ.get("PGPORT") or os.environ.get("PGSERVICE"):
    raise SystemExit("External PostgreSQL connection overrides are forbidden")

PSQL = ["psql", "-X", "-v", "ON_ERROR_STOP=1", "-Atq"]
TENANT = "95000000-0000-4000-8000-000000000001"
ENTITY = "95000000-0000-4000-8000-000000000002"
SECTION = "96000000-0000-4000-8000-000000000015"
INCOME = "97000000-0000-4000-8000-000000000006"
SESSION = "96000000-0000-4000-8000-000000000002"


def sql_query(sql: str) -> str:
    return subprocess.check_output(PSQL, input=sql, text=True, timeout=20).strip()


def fixture() -> dict:
    return json.loads(sql_query("""
SELECT json_build_object(
  'student', (SELECT profile_id FROM student_lifecycle.profile_identifier WHERE identifier_value='QA-001'),
  'today', (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date
);
"""))


def make_fixtures() -> None:
    sql_query("""
INSERT INTO billing.fee_item(tenant_id,legal_entity_id,fee_item_id,code,name,amount_minor,currency,income_account_id)
VALUES
 ('{tid}','{entity}','98000000-0000-4000-8000-0000000000a1','S07-RACE-SAME','Same schedule race',12000,'BDT','{income}'),
 ('{tid}','{entity}','98000000-0000-4000-8000-0000000000a2','S07-RACE-OVERLAP','Cross cadence race',24000,'BDT','{income}');
INSERT INTO billing.fee_schedule(tenant_id,legal_entity_id,fee_schedule_id,fee_item_id,frequency,starts_on,ends_on,due_days,basic_section_id)
VALUES
 ('{tid}','{entity}','98000000-0000-4000-8000-0000000000b1','98000000-0000-4000-8000-0000000000a1','weekly',(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date,NULL,0,'{section}'),
 ('{tid}','{entity}','98000000-0000-4000-8000-0000000000b2','98000000-0000-4000-8000-0000000000a2','weekly',(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date,NULL,0,'{section}'),
 ('{tid}','{entity}','98000000-0000-4000-8000-0000000000b3','98000000-0000-4000-8000-0000000000a2','quarterly',(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date,NULL,0,'{section}');
""".format(tid=TENANT, entity=ENTITY, income=INCOME, section=SECTION))


def activity_observed(app: str, expr: str) -> None:
    deadline = time.monotonic() + 7.5
    while time.monotonic() < deadline:
        count = sql_query(
            "SELECT count(*) FROM pg_stat_activity "
            "WHERE application_name='" + app + "' AND " + expr)
        if count == "1":
            return
        time.sleep(0.08)
    raise AssertionError("Did not observe real PostgreSQL wait: " + app + ": " + expr)


def start_invoice(schedule: str, student: str, today: str,
                  key: str, application: str, hold: bool = False):
    data = json.dumps({
        "scheduleId": schedule, "studentId": student, "occurrenceOn": today
    }, separators=(",", ":"))
    sql = (
        "SET application_name='" + application + "'; "
        "SET statement_timeout='20s'; "
        "BEGIN; SET LOCAL ROLE app_production_runtime; "
        "SELECT platform.basic_fee_demands('" + SESSION +
        "','fee-generate','" + data + "'::jsonb,'" + key + "'); "
        + ("SELECT pg_sleep(5); " if hold else "") + "COMMIT;")
    return subprocess.Popen(PSQL + ["-c", sql], stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True)


def process_result(proc) -> dict:
    out, err = proc.communicate(timeout=26)
    if proc.returncode != 0:
        raise AssertionError("SQL worker failed: " + err)
    lines = [x.strip() for x in out.splitlines() if x.strip().startswith("{")]
    if len(lines) != 1:
        raise AssertionError("Unexpected SQL output: " + out)
    return json.loads(lines[0])


def invoice_count(code: str) -> dict:
    return json.loads(sql_query("""
SELECT json_build_object(
 'invoices', count(*),
 'drafts', count(*) FILTER (WHERE i.status='draft'),
 'total', coalesce(sum(i.total_minor),0),
 'periods', count(DISTINCT l.basic_service_period),
 'assigned', count(*) FILTER (WHERE l.basic_assignment_id IS NOT NULL),
 'journals', count(*) FILTER (WHERE i.journal_entry_id IS NOT NULL)
)
FROM billing.invoice i
JOIN billing.invoice_line l USING(tenant_id,legal_entity_id,invoice_id)
JOIN billing.fee_item f USING(tenant_id,legal_entity_id,fee_item_id)
WHERE i.tenant_id='{tid}' AND f.code='{code}';
""".format(tid=TENANT, code=code)))


def race(name: str, code: str, first_id: str, second_id: str,
         student: str, today: str, expected_second: str) -> None:
    p1 = start_invoice(first_id, student, today,
                       "s07-race-" + name + "-first", "s07_race_" + name + "_one", True)
    p2 = None
    try:
        activity_observed("s07_race_" + name + "_one", "wait_event='PgSleep'")
        p2 = start_invoice(second_id, student, today,
                           "s07-race-" + name + "-second", "s07_race_" + name + "_two")
        activity_observed("s07_race_" + name + "_two", "wait_event_type='Lock'")
        first, second = process_result(p1), process_result(p2)
        assert first.get("ok") is True and first.get("created") == 1, (name, first)
        if expected_second == "existing":
            assert second.get("ok") is True and second.get("created") == 0 and second.get("existing") == 1, (name, second)
            assert first["invoiceIds"] == second["invoiceIds"], (name, first, second)
        else:
            assert second.get("reason") == expected_second, (name, second)
        after = invoice_count(code)
        assert after == {"invoices": 1, "drafts": 1,
                         "total": 12000 if name == "same" else 24000,
                         "periods": 1, "assigned": 1, "journals": 0}, (name, after)
        receipts = int(sql_query(
            "SELECT count(*) FROM platform.operator_domain_command_receipt "
            "WHERE tenant_id='" + TENANT + "' "
            "AND command_type='finance.fee.generate' "
            "AND idempotency_key IN ('s07-race-" + name + "-first',"
            "'s07-race-" + name + "-second')"))
        assert receipts == (2 if name == "same" else 1), (name, receipts)
        print("S07 real two-connection " + name + " race: observed lock wait; "
              "one canonical invoice, no duplicate, no journal PASS", flush=True)
    finally:
        for proc in (p1, p2):
            if proc is not None and proc.poll() is None:
                proc.kill()
                proc.communicate(timeout=5)


make_fixtures()
info = fixture()
assert info["student"] and info["today"], info
race("same", "S07-RACE-SAME",
     "98000000-0000-4000-8000-0000000000b1",
     "98000000-0000-4000-8000-0000000000b1",
     info["student"], info["today"], "existing")
race("cross", "S07-RACE-OVERLAP",
     "98000000-0000-4000-8000-0000000000b2",
     "98000000-0000-4000-8000-0000000000b3",
     info["student"], info["today"], "basic-fee-range-review")

# Retrying the original command is harmless, while changing its payload
# under the same idempotency key must be rejected.
original = json.dumps({"scheduleId": "98000000-0000-4000-8000-0000000000b2",
                       "studentId": info["student"], "occurrenceOn": info["today"]},
                      separators=(",", ":"))
replayed = json.loads(sql_query(
    "SET ROLE app_production_runtime; SELECT platform.basic_fee_demands('"
    + SESSION + "','fee-generate','" + original + "'::jsonb,'s07-race-cross-first');"))
assert replayed.get("replayed") is True, replayed
tampered = json.loads(sql_query(
    "SET ROLE app_production_runtime; SELECT platform.basic_fee_demands('"
    + SESSION + "','fee-generate',('" + original +
    "'::jsonb || jsonb_build_object('studentId','98000000-0000-4000-8000-0000000000c0')),"
    "'s07-race-cross-first');"))
assert tampered.get("reason") == "conflict", tampered
print("S07 transaction receipt replay, rejected competing receipt and altered-key conflict PASS", flush=True)
