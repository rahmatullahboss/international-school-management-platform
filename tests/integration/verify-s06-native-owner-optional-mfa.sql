\set ON_ERROR_STOP on
-- Isolated, transactional native Owner AAL1 calendar acceptance.
-- This fixture never creates a real account and rolls back all synthetic writes.
BEGIN;
SET ROLE app_production_runtime;
DO $test$
DECLARE
  digest_value text := repeat('3',64);
  hash_value text := 'scrypt:32768:8:3:'||repeat('e',32)||':'||repeat('f',64);
  email_value text := 's06-native-owner-optional-mfa@example.test';
  owner_session uuid := gen_random_uuid();
  low_session uuid := '99300000-0000-4000-8000-000000000009';
  native_record record;
  membership_record record;
  today_value date := (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
  year_response jsonb;
  pub_response jsonb;
  amend_response jsonb;
  list_response jsonb;
  year_id uuid;
  calendar_id uuid;
  request jsonb;
BEGIN
  IF NOT iam.school_native_begin(email_value,'S06 Native Owner QA','Owner',digest_value)
     OR NOT iam.school_native_complete(digest_value,hash_value,NULL,NULL)
  THEN RAISE EXCEPTION 'owner enrollment without MFA failed'; END IF;
  SELECT * INTO native_record FROM iam.school_native_lookup(email_value);
  IF native_record.mfa_envelope IS NOT NULL THEN RAISE EXCEPTION 'MFA unexpectedly enabled'; END IF;
  SELECT * INTO membership_record
  FROM iam.resolve_oidc_memberships('urn:ozzyl:school:identity',native_record.subject);
  IF NOT iam.school_native_admit_session(
     native_record.subject,hash_value,NULL,NULL,owner_session,
     membership_record.account_id,membership_record.tenant_id,
     membership_record.membership_id,membership_record.campus_id,
     membership_record.role_ids,clock_timestamp(),clock_timestamp()+interval '30 minutes')
  THEN RAISE EXCEPTION 'native AAL1 session denied'; END IF;
  -- The private native-owner predicate is deliberately not callable by the
  -- runtime role; the signed permission evaluator is its only public oracle.
  IF NOT COALESCE((iam.evaluate_browser_permission(owner_session,'school.basic.setup')->>'allowed')::boolean,false)
  THEN RAISE EXCEPTION 'original native Owner setup grant missing'; END IF;
  IF COALESCE((iam.evaluate_browser_permission(owner_session,'billing.refund.approve')->>'allowed')::boolean,false)
     OR COALESCE((iam.evaluate_browser_permission(owner_session,'school.basic.roles.manage')->>'allowed')::boolean,false)
  THEN RAISE EXCEPTION 'unrelated AAL2 financial/role approval bypass'; END IF;

  year_response:=platform.basic_school_setup(owner_session,'year',
    jsonb_build_object('code','YMFA1','name','MFA optional academic year',
                       'startsOn',today_value-10,'endsOn',today_value+355),
    's06-owner-optional-year');
  IF year_response->>'ok' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'native Owner AAL1 school setup: %',year_response; END IF;
  year_id:=(year_response->>'id')::uuid;
  list_response:=platform.basic_school_instructional_calendar(owner_session,'list','{}','');
  IF list_response->>'ok' IS DISTINCT FROM 'true' OR jsonb_array_length(list_response->'calendars')<>0
  THEN RAISE EXCEPTION 'native Owner AAL1 calendar read: %',list_response; END IF;

  request:=jsonb_build_object('yearId',year_id,'weekends',jsonb_build_array(5,6),
                              'holidays',jsonb_build_array(),'expectedVersion',0);
  pub_response:=platform.basic_school_instructional_calendar(owner_session,'publish',request,
                                                               's06-native-owner-publish');
  IF pub_response->>'ok' IS DISTINCT FROM 'true' OR pub_response->>'version'<>'1'
  THEN RAISE EXCEPTION 'native Owner AAL1 calendar publish: %',pub_response; END IF;
  calendar_id:=(pub_response->>'id')::uuid;
  IF platform.basic_school_instructional_calendar(low_session,'list','{}','')->>'reason'<>'permission-denied'
  THEN RAISE EXCEPTION 'other AAL1 admin read bypass'; END IF;

  request:=jsonb_build_object('yearId',year_id,'weekends',jsonb_build_array(0,6),
     'holidays',jsonb_build_array(),'expectedVersion',1,
     'reason','Native Owner changed the weekly holiday with an audited revision');
  amend_response:=platform.basic_school_calendar_amendment(owner_session,'amend',request,
                                                             's06-native-owner-amend');
  IF amend_response->>'ok' IS DISTINCT FROM 'true' OR amend_response->>'version'<>'2'
  THEN RAISE EXCEPTION 'native Owner AAL1 calendar amend: %',amend_response; END IF;
  IF platform.basic_school_calendar_amendment(low_session,'history',
       jsonb_build_object('yearId',year_id),'')->>'reason'<>'permission-denied'
  THEN RAISE EXCEPTION 'other AAL1 admin history bypass'; END IF;

  list_response:=platform.basic_school_instructional_calendar(owner_session,'list','{}','');
  IF list_response->'calendars'->0->>'id' IS DISTINCT FROM calendar_id::text
     OR list_response->'calendars'->0->>'version'<>'2'
  THEN RAISE EXCEPTION 'Owner signed amendment readback: %',list_response; END IF;
  list_response:=platform.basic_school_calendar_amendment(owner_session,'history',
     jsonb_build_object('yearId',year_id),'');
  IF list_response->>'ok' IS DISTINCT FROM 'true'
     OR jsonb_array_length(list_response->'revisions')<>1
  THEN RAISE EXCEPTION 'Owner revision audit readback: %',list_response; END IF;
END $test$;
RESET ROLE;
SELECT 'S06 native Owner optional MFA AAL1 publish/amend, denied unrelated approvals, AAL1 peer isolation and audit PASS' AS result;
ROLLBACK;
