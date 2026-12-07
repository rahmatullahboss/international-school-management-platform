"""Disposable PostgreSQL BASIC-37C separate-connection approval race."""
import json
import os
import subprocess
import time

if not os.environ.get("SCHOOL_V1_PG_CONTAINER", "").startswith("school-v1-pg18-"):
    raise SystemExit("Requires isolated Basic V1 PostgreSQL harness")
P = ["psql", "-X", "-v", "ON_ERROR_STOP=1", "-Atq"]
def query(sql):
    return subprocess.check_output(P, input=sql, text=True, timeout=20).strip()

fixture = json.loads(query("""
CREATE TEMP TABLE race_fixture(exam uuid, student uuid, subject uuid, written uuid, mcq uuid, release text, source text, baseline bigint);
DO $same_source_race$
DECLARE
 tid uuid:='95000000-0000-4000-8000-000000000001';
 teacher uuid:='99000000-0000-4000-8000-000000000008';
 approver uuid:='97000000-0000-4000-8000-000000000099';
 exam_value uuid; student uuid; subject_value uuid;
 written jsonb; mcq jsonb; req_w uuid; req_m uuid; res jsonb;
 release_hash text; request_data jsonb; count_after bigint;
BEGIN
 SELECT e.exam_id,release.evidence_hash INTO exam_value,release_hash
 FROM academics.basic_exam e JOIN academics.basic_exam_result_release release USING(tenant_id,exam_id)
 WHERE e.tenant_id=tid AND e.title='S05 atomic publication E2E QA';
 SELECT student_profile_id INTO student FROM academics.basic_exam_candidate
 WHERE tenant_id=tid AND exam_id=exam_value AND roll=2;
 SELECT subject_id INTO subject_value FROM academics.basic_exam_subject
 WHERE tenant_id=tid AND exam_id=exam_value LIMIT 1;
 written:=platform.basic_exam_component_marks(teacher,'correction-source',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student,'code','WRITTEN'),'');
 mcq:=platform.basic_exam_component_marks(teacher,'correction-source',
  jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student,'code','MCQ'),'');
 IF written->>'ok' IS DISTINCT FROM 'true' OR mcq->>'ok' IS DISTINCT FROM 'true'
  OR (written->>'sourceRevision')::int<>2
  OR mcq->>'expectedSourceHash' IS DISTINCT FROM written->>'expectedSourceHash'
 THEN RAISE EXCEPTION 'same-subject multi-component source missing % %',written,mcq; END IF;
 request_data:=jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student,'code','WRITTEN','state','scored','score',68,
    'reason','Synthetic parallel review of Written assessment component',
    'expectedVersion',(written->>'expectedVersion')::bigint,'releaseHash',release_hash,
    'expectedSourceHash',written->>'expectedSourceHash');
 res:=platform.basic_exam_component_marks(teacher,'correct-request',
   request_data,'s05-repeat-race-written-001');
 IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'first race request %',res; END IF;
 req_w:=(res->>'requestId')::uuid;
 request_data:=jsonb_build_object('examId',exam_value,'subjectId',subject_value,
    'studentId',student,'code','MCQ','state','scored','score',27,
    'reason','Synthetic parallel review of MCQ assessment component',
    'expectedVersion',(mcq->>'expectedVersion')::bigint,'releaseHash',release_hash,
    'expectedSourceHash',mcq->>'expectedSourceHash');
 res:=platform.basic_exam_component_marks(teacher,'correct-request',
   request_data,'s05-repeat-race-mcq-001');
 IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'second race request %',res; END IF;
 req_m:=(res->>'requestId')::uuid;
 INSERT INTO race_fixture VALUES (exam_value,student,subject_value,req_w,req_m,release_hash,written->>'expectedSourceHash',(SELECT count(*) FROM gradebook.grade_calculation_snapshot WHERE tenant_id=tid AND student_profile_id=student));
END $same_source_race$;
SELECT row_to_json(race_fixture) FROM race_fixture;
"""))
def approval(request, key, name, hold=False):
    data = json.dumps({"examId":fixture["exam"], "requestId":request, "decision":"approved",
                       "note":"Synthetic independent concurrent approval", "expectedReleaseHash":fixture["release"]})
    sql = ("SET application_name = '" + name + "'; SET statement_timeout='20s'; "
           "BEGIN; SET LOCAL ROLE app_production_runtime; SELECT platform.basic_exam_component_marks("
           "'97000000-0000-4000-8000-000000000099','correct-decide','" + data + "'::jsonb,'" + key + "'); "
           + ("SELECT pg_sleep(8); " if hold else "") + "COMMIT;")
    return subprocess.Popen(P + ["-c", sql], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

def await_event(name, predicate):
    deadline = time.monotonic() + 6
    while time.monotonic() < deadline:
        if query("SELECT count(*) FROM pg_stat_activity WHERE application_name='" + name + "' AND " + predicate) == "1":
            return
        time.sleep(0.05)
    raise AssertionError("Did not observe expected backend state: " + name)

first = approval(fixture["written"], "s05-two-session-approval-w", "s05_race_first", True)
second = None
try:
    await_event("s05_race_first", "wait_event='PgSleep'")
    second = approval(fixture["mcq"], "s05-two-session-approval-m", "s05_race_second")
    await_event("s05_race_second", "wait_event_type='Lock'")
    def result(process):
        out, err = process.communicate(timeout=25)
        assert process.returncode == 0, err
        return json.loads(out.strip().splitlines()[0])
    winner, loser = result(first), result(second)
    assert winner.get("ok") is True and winner.get("revision") == 3, winner
    assert loser.get("reason") == "revision-conflict", loser
    post = json.loads(query("""
SELECT json_build_object(
 'approved', (SELECT count(*) FROM academics.basic_exam_component_correction_decision WHERE request_id IN ('{written}','{mcq}') AND decision='approved'),
 'loser_receipts', (SELECT count(*) FROM academics.basic_exam_component_correction_decision WHERE request_id='{mcq}'),
 'snapshots', (SELECT count(*) FROM gradebook.grade_calculation_snapshot WHERE tenant_id='95000000-0000-4000-8000-000000000001' AND student_profile_id='{student}'));
""".format(**fixture)))
    assert post == {"approved":1,"loser_receipts":0,"snapshots":fixture["baseline"]+1}, post
    print("BASIC-37C separate sessions: observed lock wait, one revision 3, stale approval rejected, one snapshot PASS")
finally:
    for proc in (first, second):
        if proc is not None and proc.poll() is None:
            proc.kill()
            proc.communicate()

# On the newly published revision 3, race two requests for the same component.
# Different idempotency keys and scores must not create two pending requests.
teacher = "99000000-0000-4000-8000-000000000008"
scope = {"examId": fixture["exam"], "subjectId": fixture["subject"],
         "studentId": fixture["student"], "code": "WRITTEN"}

def request_sql(action, payload, key):
    return ("SELECT platform.basic_exam_component_marks('" + teacher + "','" +
            action + "','" + json.dumps(payload).replace("'", "''") +
            "'::jsonb,'" + key + "')")

source = json.loads(query("SET ROLE app_production_runtime; " +
                          request_sql("correction-source", scope, "") + ";"))
assert source.get("ok") is True and source.get("sourceRevision") == 3, source
assert source["score"] == 68 and source["expectedSourceHash"] == winner["revisionHash"], source
payload = dict(scope, state="scored", score=69, reason="Synthetic competing request for revision three",
               expectedVersion=source["expectedVersion"], releaseHash=fixture["release"],
               expectedSourceHash=source["expectedSourceHash"])

def request_counts():
    return json.loads(query("""
SELECT json_build_object(
 'links', (SELECT count(*) FROM academics.basic_exam_component_correction_link
    WHERE tenant_id='95000000-0000-4000-8000-000000000001' AND exam_id='{exam}'
      AND student_profile_id='{student}' AND subject_id='{subject}' AND component_code='WRITTEN'),
 'requests', (SELECT count(*) FROM gradebook.grade_change_request g
    JOIN academics.basic_exam_component_correction_link l USING(tenant_id,request_id)
    WHERE l.tenant_id='95000000-0000-4000-8000-000000000001' AND l.exam_id='{exam}'
      AND l.student_profile_id='{student}' AND l.subject_id='{subject}' AND l.component_code='WRITTEN'
      AND g.request_status='pending'),
 'receipts', (SELECT count(*) FROM platform.operator_domain_command_receipt
    WHERE tenant_id='95000000-0000-4000-8000-000000000001'
      AND command_type='academics.component.correct.request'
      AND idempotency_key IN ('s05-two-session-request-a','s05-two-session-request-b')),
 'snapshots', (SELECT count(*) FROM gradebook.grade_calculation_snapshot
    WHERE tenant_id='95000000-0000-4000-8000-000000000001' AND student_profile_id='{student}'));
""".format(**fixture)))

def start_request(data, key, name, hold=False):
    sql = ("SET application_name='" + name + "'; SET statement_timeout='20s'; "
           "BEGIN; SET LOCAL ROLE app_production_runtime; " +
           request_sql("correct-request", data, key) + "; " +
           ("SELECT pg_sleep(8); " if hold else "") + "COMMIT;")
    return subprocess.Popen(P + ["-c", sql], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

before = request_counts()
assert before["requests"] == 0 and before["receipts"] == 0, before
first = start_request(payload, "s05-two-session-request-a", "s05_request_first", True)
second = None
try:
    await_event("s05_request_first", "wait_event='PgSleep'")
    second = start_request(dict(payload, score=70), "s05-two-session-request-b", "s05_request_second")
    await_event("s05_request_second", "wait_event_type='Lock'")
    accepted, denied = result(first), result(second)
    assert accepted.get("ok") is True and accepted.get("status") == "pending", accepted
    assert accepted.get("sourceRevision") == 3 and accepted.get("snapshotPublished") is False, accepted
    assert denied.get("reason") == "pending-correction", denied
    replay = json.loads(query("SET ROLE app_production_runtime; " +
                             request_sql("correct-request", payload, "s05-two-session-request-a") + ";"))
    assert replay.get("replayed") is True and replay["requestId"] == accepted["requestId"], replay
    changed = json.loads(query("SET ROLE app_production_runtime; " +
                              request_sql("correct-request", dict(payload, score=70), "s05-two-session-request-a") + ";"))
    assert changed.get("reason") == "conflict", changed
    after = request_counts()
    assert after == dict(before, links=before["links"] + 1, requests=1, receipts=1), (before, after)
    print("BASIC-37C request race: observed lock wait, one pending request/receipt, replay and changed-key conflict, no new snapshot PASS")
finally:
    for proc in (first, second):
        if proc is not None and proc.poll() is None:
            proc.kill()
            proc.communicate()
