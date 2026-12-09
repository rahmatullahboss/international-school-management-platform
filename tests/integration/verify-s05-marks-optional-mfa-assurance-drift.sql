\set ON_ERROR_STOP on
-- Disposable PG17/PG18 negative test. This deliberately simulates a *bad*
-- assurance configuration; it must never be run against Production.
-- The real release and role-permission tables return to their original state.
BEGIN;
SET LOCAL statement_timeout='20s';

-- Force an otherwise legitimate same-tenant AAL1 Admin into a situation where
-- the generic evaluator says "allowed". The S05 component writers must still
-- reject that non-owner at their own AAL2/original-owner boundary.
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
VALUES ('99300000-0000-4000-8000-000000000001',
        '99300000-0000-4000-8000-000000000005',
        'academics.marks.approve')
ON CONFLICT DO NOTHING;

DO $setup$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM iam.permission
     WHERE permission_key='academics.marks.approve' AND required_assurance='aal2')
 THEN RAISE EXCEPTION 'marks.approve must start as AAL2 for the negative drift test'; END IF;
 UPDATE iam.permission SET required_assurance='aal1'
 WHERE permission_key='academics.marks.approve' AND required_assurance='aal2';
 IF NOT FOUND THEN RAISE EXCEPTION 'the assurance downgrade was not exercised'; END IF;
END $setup$;

SET ROLE app_production_runtime;
DO $negative$
DECLARE
 low uuid:='99300000-0000-4000-8000-000000000009';
 evidence jsonb;
 result jsonb;
 nonexistent uuid:=gen_random_uuid();
BEGIN
 evidence:=iam.evaluate_browser_permission(low,'academics.marks.approve');
 IF evidence->>'allowed' IS DISTINCT FROM 'true'
 THEN RAISE EXCEPTION 'AAL1 drift simulation did not make generic evaluator permissive: %',evidence; END IF;

 result:=platform.basic_exam_component_marks(low,'mode',
   jsonb_build_object('examId',nonexistent),'');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied'
 THEN RAISE EXCEPTION 'non-owner AAL1 Admin bypassed component view under assurance drift: %',result; END IF;

 result:=platform.basic_exam_component_marks(low,'correct-decide',
   jsonb_build_object('examId',nonexistent),'s05-deny-drift-0001');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied'
 THEN RAISE EXCEPTION 'non-owner AAL1 Admin bypassed correction command under assurance drift: %',result; END IF;
END $negative$;
RESET ROLE;

-- Private SECURITY INVOKER helpers have no direct runtime grant, but their own
-- session checks must stay fail-closed even when called by a privileged test
-- operator. In Production this invocation route is unavailable to app users.
DO $helpers$
DECLARE
 low uuid:='99300000-0000-4000-8000-000000000009';
 nonexistent uuid:=gen_random_uuid();
 result jsonb;
BEGIN
 result:=academics.basic_exam_component_finalize(low,nonexistent,repeat('a',64),'s05-deny-drift-finalize');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied'
 THEN RAISE EXCEPTION 'private finalize permitted non-owner AAL1 under drift: %',result; END IF;
 result:=academics.basic_exam_published_result_read(low,nonexistent,nonexistent);
 IF result->>'reason' IS DISTINCT FROM 'permission-denied'
 THEN RAISE EXCEPTION 'private published read permitted non-owner AAL1 under drift: %',result; END IF;
 result:=academics.basic_exam_component_correction_decide(low,
  jsonb_build_object('examId',nonexistent),'s05-deny-drift-decide');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied'
 THEN RAISE EXCEPTION 'private correction decision permitted non-owner AAL1 under drift: %',result; END IF;
END $helpers$;

SELECT 'S05 source keeps true AAL2 for non-owner approvers even when required_assurance accidentally downgrades to AAL1 PASS' AS result;
ROLLBACK;
