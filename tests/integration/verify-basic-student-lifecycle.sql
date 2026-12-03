\set ON_ERROR_STOP on
BEGIN;
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key) VALUES
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','sis.office.register'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','billing.invoice.post'),
('99300000-0000-4000-8000-000000000001','99300000-0000-4000-8000-000000000005','billing.refund.approve')
ON CONFLICT DO NOTHING;
INSERT INTO iam.role_permission(tenant_id,role_id,permission_key)
SELECT '99300000-0000-4000-8000-000000000001'::uuid,'99300000-0000-4000-8000-000000000015'::uuid,perm FROM unnest(ARRAY['billing.fee.write','billing.invoice.write','billing.account.write','billing.payment.verify','billing.allocation.write','cashier.session.open','cashier.session.close','billing.refund.request','billing.refund.settle']) perm ON CONFLICT DO NOTHING;
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; finance uuid:='99300000-0000-4000-8000-000000000020'; low uuid:='99300000-0000-4000-8000-000000000009'; r jsonb; setup jsonb; src jsonb; dst text; higher text; g text; student text; row_value jsonb; req jsonb; day_value date; registration jsonb; item text; schedule text; inv text; counter text; payment text; refund text; income text; x integer; ids text[]:=ARRAY[]::text[]; target text; action_value text; prior_roster text;
BEGIN
 setup:=platform.basic_school_setup(admin,'list','{}','');
 day_value:=(setup->>'date')::date;src:=setup->'sections'->0;
 SELECT gg->>'id' INTO g FROM jsonb_array_elements(setup->'programs') p CROSS JOIN LATERAL jsonb_array_elements(p->'grades') gg WHERE gg->>'name'='7';
 r:=platform.basic_school_setup(admin,'section',jsonb_build_object('code','6B','name','QA 6B','courseId',src->>'courseId','termId',src->>'termId','programId',src->>'programId','gradeId',src->>'gradeId','capacity',2),'lifecycle-section-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'section %',r;END IF;dst:=r->>'id';
 r:=platform.basic_school_setup(admin,'section',jsonb_build_object('code','7A','name','QA 7A','courseId',src->>'courseId','termId',src->>'termId','programId',src->>'programId','gradeId',g,'capacity',2),'lifecycle-section-002');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'higher section %',r;END IF;higher:=r->>'id';
 FOR x IN 1..3 LOOP
 registration:=jsonb_build_object('sectionId',src->>'id','admissionDate',day_value-2,'birthDate','','roll',x,'studentNumber','LIFE-'||x,'givenName','Lifecycle '||x,'familyName','','guardianName','Guardian','phone','01700000001');
 r:=platform.basic_office_students(admin,'register',registration,'lifecycle-register-'||x);IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'register %',r;END IF;ids:=array_append(ids,r->>'id');
 END LOOP;
 r:=platform.basic_student_lifecycle(low,'list','{}','');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'low %',r;END IF;
 r:=platform.basic_student_lifecycle(finance,'list','{}','');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'teacher %',r;END IF;
 r:=platform.basic_student_lifecycle('97000000-0000-4000-8000-000000000099','list','{}','');IF r->>'reason' IS DISTINCT FROM 'tenant-admin-required' THEN RAISE EXCEPTION 'multicampus %',r;END IF;
 FOR x IN 1..2 LOOP
 r:=platform.basic_student_lifecycle(admin,'list',jsonb_build_object('search','LIFE-'||x),'');row_value:=r->'students'->0;
 IF row_value->>'id'<>ids[x] THEN RAISE EXCEPTION 'student list %',r;END IF;
 prior_roster:=row_value->>'rosterId';target:=CASE WHEN x=1 THEN dst ELSE higher END;action_value:=CASE WHEN x=1 THEN 'move' ELSE 'promote' END;
 req:=jsonb_build_object('studentId',ids[x],'rosterId',prior_roster,'version',row_value->>'version','targetSectionId',target,'roll',1,'reason','QA lifecycle transition');
 r:=platform.basic_student_lifecycle(admin,action_value,req||jsonb_build_object('version','999'),'lifecycle-stale-'||x);IF r->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale %',r;END IF;
 r:=platform.basic_student_lifecycle(admin,action_value,req,'lifecycle-change-'||x);IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'rosterId'=prior_roster THEN RAISE EXCEPTION 'change %',r;END IF;
 r:=platform.basic_student_lifecycle(admin,action_value,req,'lifecycle-change-'||x);IF r->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replay %',r;END IF;
 r:=platform.basic_student_lifecycle(admin,'list',jsonb_build_object('search','LIFE-'||x),'');IF r->'students'->0->>'id'<>ids[x] OR r->'students'->0->>'sectionId'<>target THEN RAISE EXCEPTION 'readback %',r;END IF;
 END LOOP;
 r:=platform.basic_fee_demands(finance,'list','{}','');income:=r->'accounts'->0->>'id';
 r:=platform.basic_fee_demands(finance,'fee-item',jsonb_build_object('code','LIFE-FEE','name','Lifecycle fee','amountMinor','100000','incomeAccountId',income),'lifecycle-fee-item');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'fee %',r;END IF;item:=r->>'id';
 r:=platform.basic_fee_demands(finance,'fee-schedule',jsonb_build_object('feeItemId',item,'sectionId',src->>'id','frequency','monthly','startsOn',day_value,'endsOn',NULL,'dueDays',0),'lifecycle-fee-sched');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'schedule %',r;END IF;schedule:=r->>'id';
 r:=platform.basic_fee_demands(finance,'fee-generate',jsonb_build_object('scheduleId',schedule,'month',to_char(day_value,'YYYY-MM'),'studentId',ids[3]),'lifecycle-fee-generate');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'generate %',r;END IF;inv:=r->'invoiceIds'->>0;
 r:=platform.basic_student_lifecycle(admin,'list','{"search":"LIFE-3"}','');row_value:=r->'students'->0;req:=jsonb_build_object('studentId',ids[3],'rosterId',row_value->>'rosterId','version',row_value->>'version','reason','QA withdrawal');
 r:=platform.basic_student_lifecycle(admin,'withdraw',req,'lifecycle-draft-block');IF r->>'reason' IS DISTINCT FROM 'draft-fees-review' THEN RAISE EXCEPTION 'draft guard %',r;END IF;
 r:=platform.basic_fee_demands(admin,'fee-post',jsonb_build_object('invoiceId',inv),'lifecycle-fee-post');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'post %',r;END IF;
 r:=platform.basic_student_lifecycle(admin,'withdraw',req,'lifecycle-withdraw');IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'dueMinor'<>'100000' THEN RAISE EXCEPTION 'withdraw %',r;END IF;
 r:=platform.basic_student_lifecycle(admin,'list','{"search":"LIFE-3"}','');IF r->'students'->0->>'status'<>'withdrawn' OR r->'students'->0->>'dueMinor'<>'100000' THEN RAISE EXCEPTION 'withdraw readback %',r;END IF;
 r:=platform.basic_fee_demands(finance,'fee-generate',jsonb_build_object('scheduleId',schedule,'month',to_char(day_value,'YYYY-MM'),'studentId',ids[3]),'lifecycle-fee-after-exit');IF r->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'new fee after exit %',r;END IF;
 r:=platform.basic_cash_counter(finance,'list','{"search":"LIFE-3"}','');IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'invoices') q WHERE q->>'invoiceId'=inv AND q->>'balanceMinor'='100000') THEN RAISE EXCEPTION 'due disappeared %',r;END IF;
 r:=platform.basic_cash_counter(finance,'open','{"amountMinor":"0"}','lifecycle-counter-open');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'open %',r;END IF;counter:=r->>'cashierSessionId';
 r:=platform.basic_cash_counter(finance,'collect',jsonb_build_object('cashierSessionId',counter,'invoiceId',inv,'amountMinor','40000'),'lifecycle-counter-collect');IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'balanceMinor'<>'60000' THEN RAISE EXCEPTION 'collect historical %',r;END IF;payment:=r->>'paymentId';
 r:=platform.basic_cash_counter(finance,'reverse-request',jsonb_build_object('paymentId',payment,'reason','QA cash return'),'lifecycle-counter-refund');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'refund %',r;END IF;refund:=r->>'refundId';
 r:=platform.basic_cash_counter(admin,'reverse-approve',jsonb_build_object('refundId',refund),'lifecycle-counter-approve');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'approve %',r;END IF;
 r:=platform.basic_cash_counter(finance,'reverse-settle',jsonb_build_object('refundId',refund,'confirmedCashReturn',true),'lifecycle-counter-settle');IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'balanceMinor'<>'100000' THEN RAISE EXCEPTION 'refund settle %',r;END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM student_lifecycle.promotion_record WHERE tenant_id='99300000-0000-4000-8000-000000000001')<>1 OR (SELECT count(*) FROM student_lifecycle.withdrawal_record WHERE tenant_id='99300000-0000-4000-8000-000000000001')<>1 THEN RAISE EXCEPTION 'lifecycle history';END IF;
 IF (SELECT count(*) FROM academics.section_roster WHERE tenant_id='99300000-0000-4000-8000-000000000001' AND left_on IS NOT NULL)<>3 THEN RAISE EXCEPTION 'historical roster';END IF;
 IF has_table_privilege('app_production_runtime','student_lifecycle.enrollment','UPDATE') THEN RAISE EXCEPTION 'direct runtime update';END IF;
END $test$;
ROLLBACK;
SELECT 'Student move/promotion/withdrawal, preserved ID and history, draft guard, historical dues and refund PASS' AS result;
