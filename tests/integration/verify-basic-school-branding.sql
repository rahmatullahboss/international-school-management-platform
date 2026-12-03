\set ON_ERROR_STOP on
SET ROLE app_production_runtime;
DO $test$
DECLARE admin uuid:='99300000-0000-4000-8000-000000000008'; office uuid:='96000000-0000-4000-8000-000000000001'; low uuid:='99300000-0000-4000-8000-000000000009'; r jsonb; request jsonb; logo_value text;
jpeg text:='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKoAH//Z';
BEGIN
 r:=platform.basic_school_branding(admin,'list','{}','');IF r->>'revision'<>'0' OR r->>'canEdit'<>'true' OR r->>'palette'<>'navy' THEN RAISE EXCEPTION 'default: %',r;END IF;
 request:=jsonb_build_object('revision',0,'address','পরীক্ষামূলক ঠিকানা','phone','01234567890','email','office@example.test','schoolCode','QA-1','motto','শিক্ষা ও শৃঙ্খলা','palette','green','inkSaver',true,'logo',jpeg);
 r:=platform.basic_school_branding(low,'save',request,'branding-denied-low');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'AAL1 write: %',r;END IF;
 r:=platform.basic_school_branding(office,'save',request,'branding-denied-office');IF r->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'office write: %',r;END IF;
 r:=platform.basic_school_branding(admin,'save',request||'{"palette":"red"}','branding-invalid');IF r->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'palette guard: %',r;END IF;
 r:=platform.basic_school_branding(admin,'save',request,'branding-save-001');IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'save: %',r;END IF;logo_value:=r->>'logoId';
 r:=platform.basic_school_branding(admin,'save',request,'branding-save-001');IF r->>'replayed'<>'true' OR r->>'logoId'<>logo_value THEN RAISE EXCEPTION 'replay: %',r;END IF;
 r:=platform.basic_school_branding(admin,'save',request,'branding-stale');IF r->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'revision: %',r;END IF;
 r:=platform.basic_school_branding(admin,'list','{}','');IF r->>'palette'<>'green' OR r->>'inkSaver'<>'true' OR r->>'address'<>'পরীক্ষামূলক ঠিকানা' OR decode(r->>'logoJpeg','base64')<>decode(jpeg,'base64') THEN RAISE EXCEPTION 'brand readback';END IF;
 r:=platform.basic_school_branding(office,'list','{}','');IF r->>'revision'<>'0' OR r->>'logoId' IS NOT NULL OR r->>'canEdit'<>'false' THEN RAISE EXCEPTION 'tenant isolation: %',r;END IF;
 r:=platform.basic_school_branding(admin,'save',request||'{"revision":1,"logo":"keep","inkSaver":false}','branding-keep');IF r->>'logoId'<>logo_value THEN RAISE EXCEPTION 'keep logo';END IF;
 r:=platform.basic_school_branding(admin,'save',request||'{"revision":2,"logo":null}','branding-remove');IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'logoId' IS NOT NULL THEN RAISE EXCEPTION 'remove';END IF;
 r:=platform.basic_school_branding(admin,'save',request||'{"revision":3}','branding-final');IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'logoId'=logo_value THEN RAISE EXCEPTION 'replacement';END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM integration_core.basic_private_image)<>2 THEN RAISE EXCEPTION 'photo/logo custody';END IF;
 IF NOT EXISTS(SELECT 1 FROM tenancy.entitlement WHERE tenant_id='99300000-0000-4000-8000-000000000001' AND configuration ? 'dailyPolicyId' AND configuration ? 'printBranding') THEN RAISE EXCEPTION 'attendance config preserved';END IF;
END $test$;
SELECT 'School branding upload/keep/remove, revision, permission, tenant isolation, canonical configuration PASS' AS result;
