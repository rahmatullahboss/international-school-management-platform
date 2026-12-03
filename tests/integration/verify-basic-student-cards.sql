\set ON_ERROR_STOP on
-- Synthetic 16x16 JPEG (plain gray pixels), not an actual pupil image.
SET ROLE app_production_runtime;
DO $test$
DECLARE sid uuid:='96000000-0000-4000-8000-000000000001'; denied uuid:='96000000-0000-4000-8000-000000000002'; scope jsonb:='{"sectionId":"96000000-0000-4000-8000-000000000015"}'; result jsonb; student text; photo text; next_photo text; request jsonb;
 jpeg text:='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKoAH//Z';
BEGIN
 result:=platform.basic_student_cards(denied,'list',scope,'');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied' THEN RAISE EXCEPTION 'role scope: %',result; END IF;
 result:=platform.basic_student_cards(sid,'list',scope||'{"sectionId":"96000000-0000-4000-8000-000000000016"}','');
 IF result->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'campus scope: %',result; END IF;
 result:=platform.basic_student_cards(sid,'list',scope,'');
 IF result->>'ok' IS DISTINCT FROM 'true' OR jsonb_array_length(result->'cards')<>3 OR (SELECT count(*) FROM jsonb_array_elements(result->'cards') q WHERE q->>'photoReady'='false')<>3 THEN RAISE EXCEPTION 'initial roster: %',result; END IF;
 SELECT q->>'studentId' INTO student FROM jsonb_array_elements(result->'cards') q WHERE q->>'studentNumber'='QA-001';
 IF student IS NULL THEN RAISE EXCEPTION 'canonical registered student missing'; END IF;
 scope:=scope||jsonb_build_object('studentId',student);
 request:=scope||jsonb_build_object('expectedPhotoId',null,'jpeg',jpeg);
 result:=platform.basic_student_cards(sid,'upload',request||'{"jpeg":"AAAAAAAAAAAAAAAAAAAAAAAA"}','card-invalid-image');
 IF result->>'reason' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'invalid photo: %',result; END IF;
 result:=platform.basic_student_cards(sid,'upload',request,'card-upload-001');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'upload: %',result; END IF;
 photo:=result->>'photoId';
 result:=platform.basic_student_cards(sid,'upload',request,'card-upload-001');
 IF result->>'replayed' IS DISTINCT FROM 'true' OR result->>'photoId' IS DISTINCT FROM photo THEN RAISE EXCEPTION 'upload replay'; END IF;
 result:=platform.basic_student_cards(sid,'upload',request,'card-upload-stale');
 IF result->>'reason' IS DISTINCT FROM 'revision-conflict' THEN RAISE EXCEPTION 'stale photo: %',result; END IF;
 result:=platform.basic_student_cards(sid,'list',scope,'');
 IF jsonb_array_length(result->'cards')<>1 OR result->'cards'->0->>'photoReady' IS DISTINCT FROM 'true' OR result->'cards'->0->>'photoId' IS DISTINCT FROM photo OR result::text LIKE '%jpeg%' THEN RAISE EXCEPTION 'card data: %',result; END IF;
 result:=platform.basic_student_cards(sid,'photo',scope||jsonb_build_object('photoId',photo),'');
 IF result->>'ok' IS DISTINCT FROM 'true' OR decode(result->>'jpeg','base64') IS DISTINCT FROM decode(jpeg,'base64') THEN RAISE EXCEPTION 'photo readback'; END IF;
 result:=platform.basic_student_cards(denied,'photo',scope||jsonb_build_object('photoId',photo),'');
 IF result->>'reason' IS DISTINCT FROM 'permission-denied' OR result ? 'jpeg' THEN RAISE EXCEPTION 'photo unauthorized'; END IF;
 result:=platform.basic_student_cards(sid,'photo',scope||jsonb_build_object('studentId','96000000-0000-4000-8000-000000000021','photoId',photo),'');
 IF result->>'reason' IS DISTINCT FROM 'scope-not-found' OR result ? 'jpeg' THEN RAISE EXCEPTION 'wrong student photo'; END IF;
 result:=platform.basic_student_cards(sid,'upload',request||jsonb_build_object('expectedPhotoId',photo),'card-replace-001');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replace: %',result; END IF;
 next_photo:=result->>'photoId';
 IF next_photo=photo THEN RAISE EXCEPTION 'photo revision not changed'; END IF;
 result:=platform.basic_student_cards(sid,'photo',scope||jsonb_build_object('photoId',photo),'');
 IF result->>'reason' IS DISTINCT FROM 'scope-not-found' THEN RAISE EXCEPTION 'old photo readable'; END IF;
 result:=platform.basic_student_cards(sid,'photo',scope||jsonb_build_object('photoId',next_photo),'');
 IF result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replacement unavailable'; END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT count(*) FROM integration_core.basic_private_image)<>1 THEN RAISE EXCEPTION 'old image content not removed'; END IF;
 IF (SELECT count(*) FROM student_lifecycle.profile_document WHERE document_type='student-photo' AND valid_to IS NULL)<>1 THEN RAISE EXCEPTION 'photo link authority'; END IF;
 IF (SELECT count(*) FROM audit.audit_event WHERE action='sis.office.student.photo')<>2 THEN RAISE EXCEPTION 'photo audit'; END IF;
 IF has_table_privilege('app_production_runtime','integration_core.basic_private_image','SELECT') OR has_table_privilege('app_runtime','integration_core.basic_private_image','SELECT') THEN RAISE EXCEPTION 'private image direct access'; END IF;
END $test$;
SELECT 'Canonical student ID card roster, missing photos, restricted photo readback, retry, replacement, campus/role/student denial and direct-table denial PASS' AS result;
