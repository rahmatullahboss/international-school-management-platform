-- BASIC-36: supplement the EXISTING verified student/guardian mobile dashboard.
-- No new endpoint or SECURITY DEFINER grant. The original mobile identity,
-- person link, verified guardian authority and published-grade capability remain.
-- This is a forward-only candidate and must not be applied to Production until
-- BASIC-29..35 and protected family persona acceptance are admitted.
CREATE OR REPLACE FUNCTION platform.resolve_mobile_family_dashboard(
  p_provider_issuer text,
  p_provider_subject text,
  p_tenant_id uuid,
  p_campus_id uuid,
  p_persona text,
  p_student_profile_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  selected_account_id uuid;
  selected_time_zone text;
  selected_capabilities text[];
  selected_person_id uuid;
  selected_local_date date;
  selected_student_person_id uuid;
  selected_enrollment_id uuid;
  selected_grade_level_id uuid;
  selected_display_name text;
  selected_grade_label text;
  selected_relationship_label text;
  linked_person_count bigint;
  timetable_payload jsonb := '[]'::jsonb;
  attendance_payload jsonb := NULL;
  results_payload jsonb := '[]'::jsonb;
  exam_reports_payload jsonb := '[]'::jsonb;
BEGIN
  SELECT scope.account_id, scope.time_zone, scope.capabilities
  INTO selected_account_id, selected_time_zone, selected_capabilities
  FROM platform.resolve_mobile_request_scope(
    p_provider_issuer, p_provider_subject, p_tenant_id, p_campus_id, p_persona
  ) AS scope;

  IF selected_account_id IS NULL OR selected_time_zone IS NULL THEN RETURN NULL; END IF;
  IF p_persona NOT IN ('guardian', 'student') OR p_student_profile_id IS NULL THEN RETURN NULL; END IF;

  SELECT count(*), min(link.person_id::text)::uuid
  INTO linked_person_count, selected_person_id
  FROM iam.person_link AS link
  JOIN people.person AS person
    ON person.tenant_id = link.tenant_id
   AND person.person_id = link.person_id
   AND person.status = 'active'
  WHERE link.tenant_id = p_tenant_id
    AND link.account_id = selected_account_id;
  IF linked_person_count <> 1 OR selected_person_id IS NULL THEN RETURN NULL; END IF;

  selected_local_date := (clock_timestamp() AT TIME ZONE selected_time_zone)::date;

  SELECT
    student_profile.person_id,
    enrollment.enrollment_id,
    enrollment.grade_level_id,
    trim(concat_ws(' ', name.given_name, name.family_name)),
    'Current grade'::text,
    CASE WHEN p_persona = 'student' THEN 'Self' ELSE 'Guardian' END
  INTO
    selected_student_person_id,
    selected_enrollment_id,
    selected_grade_level_id,
    selected_display_name,
    selected_grade_label,
    selected_relationship_label
  FROM student_lifecycle.student_profile AS student_profile
  JOIN student_lifecycle.enrollment AS enrollment
    ON enrollment.tenant_id = student_profile.tenant_id
   AND enrollment.student_profile_id = student_profile.student_profile_id
   AND enrollment.campus_id = p_campus_id
   AND enrollment.status = 'active'
   AND enrollment.effective_from <= selected_local_date
   AND (enrollment.effective_to IS NULL OR enrollment.effective_to >= selected_local_date)
  JOIN LATERAL (
    SELECT person_name.given_name, person_name.family_name
    FROM people.person_name AS person_name
    WHERE person_name.tenant_id = p_tenant_id
      AND person_name.person_id = student_profile.person_id
      AND person_name.effective_from <= selected_local_date
      AND (person_name.effective_to IS NULL OR person_name.effective_to >= selected_local_date)
    ORDER BY CASE person_name.usage WHEN 'preferred' THEN 0 WHEN 'legal' THEN 1 ELSE 2 END,
      person_name.effective_from DESC, person_name.person_name_id
    LIMIT 1
  ) AS name ON true
  WHERE student_profile.tenant_id = p_tenant_id
    AND student_profile.student_profile_id = p_student_profile_id
    AND student_profile.status = 'active'
    AND (
      (p_persona = 'student' AND student_profile.person_id = selected_person_id)
      OR
      (p_persona = 'guardian' AND EXISTS (
        SELECT 1
        FROM people.guardian_student_authority AS authority
        WHERE authority.tenant_id = p_tenant_id
          AND authority.guardian_person_id = selected_person_id
          AND authority.student_person_id = student_profile.person_id
          AND authority.portal_access = true
          AND authority.verification_status = 'verified'
          AND authority.effective_from <= selected_local_date
          AND (authority.effective_to IS NULL OR authority.effective_to >= selected_local_date)
      ))
    )
  ORDER BY enrollment.effective_from DESC, enrollment.enrollment_id
  LIMIT 1;

  IF selected_student_person_id IS NULL OR selected_enrollment_id IS NULL THEN RETURN NULL; END IF;

  IF 'timetable.read' = ANY(selected_capabilities) THEN
    SELECT coalesce(jsonb_agg(item ORDER BY starts_at, item_id), '[]'::jsonb)
    INTO timetable_payload
    FROM (
      SELECT
        meeting.starts_at,
        meeting.scheduled_meeting_id AS item_id,
        jsonb_build_object(
          'itemId', meeting.scheduled_meeting_id,
          'subjectLabel', course.course_title,
          'locationLabel', CASE WHEN meeting.room_id IS NULL THEN 'Room not assigned' ELSE 'Room ' || meeting.room_id::text END,
          'startsAt', to_char(((meeting.local_date + meeting.starts_at) AT TIME ZONE meeting.timezone) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'endsAt', to_char(((meeting.local_date + meeting.ends_at) AT TIME ZONE meeting.timezone) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) AS item
      FROM scheduling.scheduled_class_meeting AS meeting
      JOIN scheduling.timetable_version AS timetable
        ON timetable.tenant_id = meeting.tenant_id
       AND timetable.timetable_version_id = meeting.timetable_version_id
       AND timetable.campus_id = p_campus_id
       AND timetable.publication_state = 'published'
      JOIN academics.class_section AS section
        ON section.tenant_id = meeting.tenant_id
       AND section.section_id = meeting.section_id
       AND section.campus_id = p_campus_id
       AND section.publication_state = 'published'
      JOIN academics.course_version AS course
        ON course.tenant_id = section.tenant_id
       AND course.course_version_id = section.course_version_id
       AND course.publication_state = 'published'
      JOIN academics.section_roster AS roster
        ON roster.tenant_id = section.tenant_id
       AND roster.section_id = section.section_id
       AND roster.student_profile_id = p_student_profile_id
       AND roster.enrollment_id = selected_enrollment_id
       AND roster.joined_on <= selected_local_date
       AND (roster.left_on IS NULL OR roster.left_on >= selected_local_date)
      WHERE meeting.tenant_id = p_tenant_id
        AND meeting.local_date = selected_local_date
        AND meeting.meeting_status = 'scheduled'
      ORDER BY meeting.starts_at, meeting.scheduled_meeting_id
      LIMIT 16
    ) AS timetable_item;
  END IF;

  IF 'attendance.read' = ANY(selected_capabilities) THEN
    SELECT jsonb_build_object(
      'presentSessions', count(*) FILTER (WHERE code.meaning IN ('present', 'excused', 'remote')),
      'absentSessions', count(*) FILTER (WHERE code.meaning = 'absent'),
      'lateSessions', count(*) FILTER (WHERE code.meaning = 'late'),
      'totalSessions', count(*),
      'summaryLabel', 'Finalized attendance'
    )
    INTO attendance_payload
    FROM attendance.attendance_session AS session
    LEFT JOIN attendance.attendance_record AS record
      ON record.tenant_id = session.tenant_id
     AND record.session_id = session.session_id
     AND record.student_profile_id = p_student_profile_id
    LEFT JOIN attendance.attendance_code AS code
      ON code.tenant_id = record.tenant_id
     AND code.attendance_code_id = record.attendance_code_id
    WHERE session.tenant_id = p_tenant_id
      AND session.campus_id = p_campus_id
      AND session.session_state = 'finalized'
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(session.roster_student_ids) AS roster(value)
        WHERE roster.value = p_student_profile_id::text
      );
  END IF;

  IF 'grades.read.published' = ANY(selected_capabilities) THEN
    SELECT coalesce(jsonb_agg(item ORDER BY published_at DESC, result_id), '[]'::jsonb)
    INTO results_payload
    FROM (
      SELECT
        publication.published_at,
        snapshot.snapshot_id AS result_id,
        jsonb_build_object(
          'resultId', snapshot.snapshot_id,
          'assessmentLabel', reporting_period.period_name,
          'subjectLabel', course.course_title,
          'gradeLabel', snapshot.displayed_grade,
          'publishedAt', to_char(publication.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ) AS item
      FROM gradebook.grade_publication AS publication
      JOIN gradebook.grade_calculation_snapshot AS snapshot
        ON snapshot.tenant_id = publication.tenant_id
       AND snapshot.snapshot_id = publication.snapshot_id
       AND snapshot.student_profile_id = p_student_profile_id
      JOIN records.reporting_period AS reporting_period
        ON reporting_period.tenant_id = snapshot.tenant_id
       AND reporting_period.reporting_period_id = snapshot.reporting_period_id
       AND reporting_period.period_state = 'closed'
      JOIN academics.class_section AS section
        ON section.tenant_id = snapshot.tenant_id
       AND section.section_id = snapshot.section_id
       AND section.campus_id = p_campus_id
       AND section.publication_state = 'published'
      JOIN academics.course_version AS course
        ON course.tenant_id = section.tenant_id
       AND course.course_version_id = section.course_version_id
       AND course.publication_state = 'published'
      WHERE publication.tenant_id = p_tenant_id
        AND publication.available_from <= clock_timestamp()
        AND (publication.available_to IS NULL OR publication.available_to >= clock_timestamp())
      ORDER BY publication.published_at DESC, snapshot.snapshot_id
      LIMIT 24
    ) AS published_result;
  END IF;

  -- S05 disclosure only after the SAME identity/campus/guardian-authority
  -- proof above. The existing grades.read.published capability is mandatory.
  -- No draft marks, correction reasons or staff identities are returned.
  IF 'grades.read.published' = ANY(selected_capabilities) THEN
    SELECT COALESCE(jsonb_agg(report.data ORDER BY report.released_at DESC,report.exam_id),'[]'::jsonb)
      INTO exam_reports_payload
    FROM (
      SELECT released.approved_at AS released_at,exam.exam_id,
       jsonb_build_object(
        'examId',exam.exam_id,'exam',exam.title,
        'publishedAt',to_char(released.approved_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'originalHash',released.evidence_hash,
        'revision',COALESCE(latest.revision_seq,0),
        'revisionHash',latest.revision_hash,
        'gpa',COALESCE(latest.revised_gpa,student_result.gpa_evidence-'subjectEvidence'),
        'subjects',subjects.data
       ) AS data
      FROM academics.basic_exam_result_student student_result
      JOIN academics.basic_exam_result_release released
        ON released.tenant_id=student_result.tenant_id AND released.exam_id=student_result.exam_id
      JOIN academics.basic_exam exam
        ON exam.tenant_id=student_result.tenant_id AND exam.exam_id=student_result.exam_id
      JOIN academics.class_section section
        ON section.tenant_id=exam.tenant_id AND section.section_id=exam.section_id
        AND section.campus_id=p_campus_id AND section.publication_state='published'
      JOIN academics.basic_exam_candidate candidate
        ON candidate.tenant_id=student_result.tenant_id
        AND candidate.exam_id=student_result.exam_id
        AND candidate.student_profile_id=student_result.student_profile_id
      LEFT JOIN LATERAL (
       SELECT decision.revision_seq,decision.revision_hash,decision.revised_gpa
       FROM academics.basic_exam_component_correction_decision decision
       WHERE decision.tenant_id=student_result.tenant_id
         AND decision.exam_id=student_result.exam_id
         AND decision.student_profile_id=student_result.student_profile_id
         AND decision.decision='approved'
       ORDER BY decision.revision_seq DESC LIMIT 1
      ) latest ON true
      JOIN LATERAL (
       SELECT count(*) AS item_count,
        COALESCE(jsonb_agg(
          jsonb_build_object(
           'subjectId',exam_subject.subject_id,'subject',course.course_title,
           'percent',COALESCE(revision_snapshot.calculated_percent,original_snapshot.calculated_percent),
           'label',COALESCE(revision_snapshot.displayed_grade,original_snapshot.displayed_grade),
           'gradePoint',COALESCE(revision_snapshot.grade_point,original_snapshot.grade_point),
           'passing',COALESCE(decision.revised_passing,original_result.passing),
           'components',COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
               'code',category.category_code,
               'score',input.raw_score,
               'maxMarks',input.maximum_points,
               'state',input.result_state
             ) ORDER BY category.category_code)
             FROM gradebook.grade_calculation_input input
             JOIN gradebook.assessment_category category
              ON category.tenant_id=input.tenant_id AND category.category_id=input.category_id
             WHERE input.tenant_id=original_result.tenant_id
               AND input.snapshot_id=COALESCE(revision_snapshot.snapshot_id,original_snapshot.snapshot_id)
           ),'[]'::jsonb)
          ) ORDER BY exam_subject.exam_date,exam_subject.starts_at,exam_subject.subject_id
        ),'[]'::jsonb) AS data
       FROM academics.basic_exam_result_subject original_result
       JOIN academics.basic_exam_subject exam_subject
         ON exam_subject.tenant_id=original_result.tenant_id
         AND exam_subject.exam_id=original_result.exam_id
         AND exam_subject.subject_id=original_result.subject_id
       JOIN academics.course_version course
         ON course.tenant_id=exam_subject.tenant_id
         AND course.course_version_id=exam_subject.course_version_id
       JOIN gradebook.grade_calculation_snapshot original_snapshot
         ON original_snapshot.tenant_id=original_result.tenant_id
         AND original_snapshot.snapshot_id=original_result.snapshot_id
       JOIN gradebook.grade_publication original_publication
         ON original_publication.tenant_id=original_snapshot.tenant_id
         AND original_publication.snapshot_id=original_snapshot.snapshot_id
       LEFT JOIN academics.basic_exam_component_correction_decision decision
         ON decision.tenant_id=original_result.tenant_id
         AND decision.exam_id=original_result.exam_id
         AND decision.student_profile_id=original_result.student_profile_id
         AND decision.subject_id=original_result.subject_id
         AND decision.decision='approved'
       LEFT JOIN gradebook.grade_calculation_snapshot revision_snapshot
         ON revision_snapshot.tenant_id=decision.tenant_id
         AND revision_snapshot.snapshot_id=decision.revised_snapshot_id
       LEFT JOIN gradebook.grade_publication revision_publication
         ON revision_publication.tenant_id=revision_snapshot.tenant_id
         AND revision_publication.snapshot_id=revision_snapshot.snapshot_id
       WHERE original_result.tenant_id=student_result.tenant_id
         AND original_result.exam_id=student_result.exam_id
         AND original_result.student_profile_id=student_result.student_profile_id
         AND original_publication.available_from<=clock_timestamp()
         AND (original_publication.available_to IS NULL
           OR original_publication.available_to>=clock_timestamp())
         AND (decision.request_id IS NULL OR
           (revision_publication.snapshot_id IS NOT NULL
            AND revision_publication.available_from<=clock_timestamp()
            AND (revision_publication.available_to IS NULL
             OR revision_publication.available_to>=clock_timestamp())))
      ) subjects ON subjects.item_count=(
       SELECT count(*) FROM academics.basic_exam_subject exam_subject_count
       WHERE exam_subject_count.tenant_id=exam.tenant_id
         AND exam_subject_count.exam_id=exam.exam_id
      ) AND subjects.item_count>0
      WHERE student_result.tenant_id=p_tenant_id
        AND student_result.student_profile_id=p_student_profile_id
        AND released.approved_at<=clock_timestamp()
      ORDER BY released.approved_at DESC,exam.exam_id DESC LIMIT 12
    ) report;
  END IF;

  RETURN jsonb_build_object(
    'student', jsonb_build_object(
      'studentId', p_student_profile_id,
      'campusId', p_campus_id,
      'displayName', selected_display_name,
      'gradeLabel', selected_grade_label,
      'relationshipLabel', selected_relationship_label
    ),
    'timetable', timetable_payload,
    'attendance', attendance_payload,
    'publishedResults', results_payload,
    'publishedExamReports', exam_reports_payload,
    'fees', NULL,
    'messages', NULL,
    'generatedAt', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
END
$function$;
-- CREATE OR REPLACE preserves the existing app_runtime EXECUTE and definer count.
-- Explicitly preserve the original least-privilege grant.
REVOKE ALL ON FUNCTION platform.resolve_mobile_family_dashboard(text,text,uuid,uuid,text,uuid)
 FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.resolve_mobile_family_dashboard(text,text,uuid,uuid,text,uuid)
 TO app_runtime;

INSERT INTO platform.schema_migration(migration_id,stream_id,description)
VALUES('202612070003_BASIC-36_family_published_exam_reports','BASIC-36',
 'Verified student/guardian published S05 immutable exam and corrected GPA readback')
ON CONFLICT(migration_id) DO NOTHING;
