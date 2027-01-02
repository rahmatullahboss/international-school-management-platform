import { decodeCardJpeg } from './basic-office-students-api.js';
import { createHttpDatabase } from '@school/database';
import { resolveAuthenticatedBrowserSessionContext, type AuthBindings } from './auth-boundary.js';
import { DurableAuthStore } from './auth-durable-store.js';
import { isAllowedAuthMutationOrigin } from './auth-logout.js';
import { readBoundedUtf8RequestBody } from './bounded-request-body.js';

interface Bindings extends AuthBindings {
  readonly APP_ENV: string;
  readonly DATABASE_URL?: string;
}
const path = '/auth/v1/finance/cash-counter';
const feePath = '/auth/v1/finance/fee-demands';
const attendancePath = '/auth/v1/attendance/daily';
const examPath = '/auth/v1/academics/exams';
const setupPath = '/auth/v1/school/setup';
const gradeSubjectsPath = '/auth/v1/school/grade-subjects';
const gradingPolicyPath = '/auth/v1/school/grading-policy';
const instructionalCalendarPath = '/auth/v1/school/instructional-calendar';
const calendarAmendmentPath = '/auth/v1/school/calendar-amendment';
const examPolicyPath = '/auth/v1/academics/exam-grade-policy';
const componentMarksPath = '/auth/v1/academics/component-marks';
const brandingPath = '/auth/v1/school/branding';
const financeSetupPath = '/auth/v1/school/finance-setup';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && uuidPattern.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const hasControl = (value: string): boolean =>
  [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
function reply(value: unknown, status: number): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
function fail(reason: string, status: number): Response {
  return reply({ ok: false, reason }, status);
}
export function parseCashCounterMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...payload } = value as Record<string, unknown>;
  if (action === 'reverse-request') {
    return Object.keys(payload).length === 2 &&
      uuid(payload.paymentId) &&
      typeof payload.reason === 'string' &&
      payload.reason.trim().length >= 8 &&
      payload.reason.length <= 500
      ? { action, payload }
      : undefined;
  }
  if (action === 'reverse-approve') {
    return Object.keys(payload).length === 1 && uuid(payload.refundId)
      ? { action, payload }
      : undefined;
  }
  if (action === 'reverse-settle') {
    return Object.keys(payload).length === 2 &&
      uuid(payload.refundId) &&
      payload.confirmedCashReturn === true
      ? { action, payload }
      : undefined;
  }
  if (action !== 'open' && action !== 'close' && action !== 'collect') return undefined;
  const fields =
    action === 'open'
      ? ['amountMinor']
      : action === 'close'
        ? ['amountMinor', 'cashierSessionId']
        : ['amountMinor', 'cashierSessionId', 'invoiceId'];
  if (
    Object.keys(payload).length !== fields.length ||
    fields.some((k) => !Object.hasOwn(payload, k))
  )
    return undefined;
  if (typeof payload.amountMinor !== 'string' || !/^\d{1,12}$/u.test(payload.amountMinor))
    return undefined;
  if (action !== 'open' && !uuid(payload.cashierSessionId)) return undefined;
  if (action === 'collect' && (!uuid(payload.invoiceId) || Number(payload.amountMinor) <= 0))
    return undefined;
  return { action, payload };
}
export function parseFeeDemandMutation(
  value: unknown,
  options: Readonly<{ s07Verified?: boolean }> = {},
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...payload } = value as Record<string, unknown>;
  const keys = Object.keys(payload);
  const exact = (...fields: string[]) =>
    keys.length === fields.length && fields.every((k) => Object.hasOwn(payload, k));
  const text = (v: unknown, max: number) =>
    typeof v === 'string' && v.trim().length > 0 && v.length <= max;
  const date = (v: unknown): v is string => {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(v) || v.startsWith('0000-'))
      return false;
    const parsed = new Date(v + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === v;
  };
  const month = (v: unknown): v is string =>
    typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/u.test(v) && !v.startsWith('0000-');
  if (action === 'fee-item') {
    if (
      !exact('code', 'name', 'amountMinor', 'incomeAccountId') ||
      typeof payload.code !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/u.test(payload.code) ||
      !text(payload.name, 120) ||
      typeof payload.amountMinor !== 'string' ||
      !/^\d{1,12}$/u.test(payload.amountMinor) ||
      Number(payload.amountMinor) <= 0 ||
      !uuid(payload.incomeAccountId)
    )
      return undefined;
  } else if (action === 'fee-schedule') {
    if (
      !exact('feeItemId', 'sectionId', 'frequency', 'startsOn', 'endsOn', 'dueDays') ||
      !uuid(payload.feeItemId) ||
      !uuid(payload.sectionId) ||
      !(
        payload.frequency === 'monthly' ||
        payload.frequency === 'one-time' ||
        (options.s07Verified === true &&
          (payload.frequency === 'weekly' ||
            payload.frequency === 'quarterly' ||
            payload.frequency === 'annually' ||
            payload.frequency === 'termly'))
      ) ||
      !date(payload.startsOn) ||
      (payload.endsOn !== null && (!date(payload.endsOn) || payload.endsOn < payload.startsOn)) ||
      typeof payload.dueDays !== 'number' ||
      !Number.isInteger(payload.dueDays) ||
      payload.dueDays < 0 ||
      payload.dueDays > 365
    )
      return undefined;
  } else if (action === 'fee-generate') {
    const legacyMonth = exact('scheduleId', 'month') || exact('scheduleId', 'month', 'studentId');
    const advancedOccurrence =
      exact('scheduleId', 'occurrenceOn') || exact('scheduleId', 'occurrenceOn', 'studentId');
    if (
      !(legacyMonth || (options.s07Verified === true && advancedOccurrence)) ||
      !uuid(payload.scheduleId) ||
      (legacyMonth ? !month(payload.month) : !date(payload.occurrenceOn)) ||
      (Object.hasOwn(payload, 'studentId') && !uuid(payload.studentId))
    )
      return undefined;
  } else if (action === 'fee-opening') {
    if (
      !exact('scheduleId', 'studentId', 'month', 'originalDueDate', 'reference', 'amountMinor') ||
      !uuid(payload.scheduleId) ||
      !uuid(payload.studentId) ||
      !month(payload.month) ||
      !date(payload.originalDueDate) ||
      payload.originalDueDate < payload.month + '-01' ||
      !text(payload.reference, 160) ||
      String(payload.reference).trim().length < 3 ||
      typeof payload.amountMinor !== 'string' ||
      !/^\d{1,12}$/u.test(payload.amountMinor) ||
      Number(payload.amountMinor) <= 0
    )
      return undefined;
  } else if (action === 'fee-post') {
    if (!exact('invoiceId') || !uuid(payload.invoiceId)) return undefined;
  } else return undefined;
  return { action, payload };
}
export function parseDailyAttendanceMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...payload } = value as Record<string, unknown>;
  const exact = (...fields: string[]) =>
    Object.keys(payload).length === fields.length && fields.every((k) => Object.hasOwn(payload, k));
  if (
    !uuid(payload.sectionId) ||
    typeof payload.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(payload.date)
  )
    return undefined;
  const mark = (v: unknown) => v === 'present' || v === 'absent' || v === 'excused';
  const version = (v: unknown) =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v < 1e12;
  if (action === 'save' || action === 'submit') {
    if (
      !exact('sectionId', 'date', 'version', 'lines') ||
      !version(payload.version) ||
      !Array.isArray(payload.lines) ||
      payload.lines.length > 500
    )
      return undefined;
    const ids = new Set<string>();
    for (const line of payload.lines as unknown[]) {
      if (
        !record(line) ||
        Object.keys(line).length !== 2 ||
        !uuid(line.studentId) ||
        !mark(line.mark) ||
        ids.has(line.studentId)
      )
        return undefined;
      ids.add(line.studentId);
    }
  } else if (action === 'correct-request') {
    if (
      !exact('sectionId', 'date', 'version', 'studentId', 'mark', 'reason') ||
      !uuid(payload.studentId) ||
      !version(payload.version) ||
      !mark(payload.mark) ||
      typeof payload.reason !== 'string' ||
      payload.reason.trim().length < 3 ||
      payload.reason.length > 500
    )
      return undefined;
  } else if (action === 'correct-approve') {
    if (!exact('sectionId', 'date', 'requestId') || !uuid(payload.requestId)) return undefined;
  } else return undefined;
  return { action, payload };
}
export function parseBasicExamMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...p } = value as Record<string, unknown>;
  const exact = (...fields: string[]) =>
    Object.keys(p).length === fields.length && fields.every((k) => Object.hasOwn(p, k));
  const version = (v: unknown) =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v < 1e12;
  const text = (v: unknown, max: number) =>
    typeof v === 'string' && v.trim().length > 0 && v.length <= max && !v.includes('\u0000');
  if (action === 'create') {
    if (!exact('sectionId', 'title') || !uuid(p.sectionId) || !text(p.title, 160)) return undefined;
  } else if (action === 'subject') {
    if (
      !exact(
        'examId',
        'version',
        'courseId',
        'teacherId',
        'date',
        'startsAt',
        'endsAt',
        'maxMarks',
      ) ||
      !uuid(p.examId) ||
      !version(p.version) ||
      !uuid(p.courseId) ||
      !uuid(p.teacherId) ||
      typeof p.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(p.date) ||
      typeof p.startsAt !== 'string' ||
      typeof p.endsAt !== 'string' ||
      !/^([01]\d|2[0-3]):[0-5]\d$/u.test(p.startsAt) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/u.test(p.endsAt) ||
      p.startsAt >= p.endsAt ||
      typeof p.maxMarks !== 'number' ||
      !Number.isInteger(p.maxMarks) ||
      p.maxMarks < 1 ||
      p.maxMarks > 1000
    )
      return undefined;
  } else if (action === 'publish') {
    if (
      !exact('examId', 'version', 'studentIds') ||
      !uuid(p.examId) ||
      !version(p.version) ||
      !Array.isArray(p.studentIds) ||
      p.studentIds.length < 1 ||
      p.studentIds.length > 500 ||
      !p.studentIds.every(uuid) ||
      new Set(p.studentIds).size !== p.studentIds.length
    )
      return undefined;
  } else if (action === 'question-save') {
    if (
      !exact('examId', 'subjectId', 'version', 'body') ||
      !uuid(p.examId) ||
      !uuid(p.subjectId) ||
      !version(p.version) ||
      !text(p.body, 24000)
    )
      return undefined;
  } else if (action === 'question-finalize') {
    if (
      !exact('examId', 'subjectId', 'version') ||
      !uuid(p.examId) ||
      !uuid(p.subjectId) ||
      !version(p.version)
    )
      return undefined;
  } else return undefined;
  return { action, payload: p };
}
export function parseBasicSchoolSetupMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...p } = value as Record<string, unknown>;
  const exact = (...fields: string[]) =>
    Object.keys(p).length === fields.length && fields.every((k) => Object.hasOwn(p, k));
  const text = (v: unknown, max: number) =>
    typeof v === 'string' && v.trim().length > 0 && v.length <= max && !v.includes('\u0000');
  const code = (v: unknown) =>
    typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/u.test(v);
  const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(v);
  const int = (v: unknown, min: number, max: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
  if (action === 'profile') {
    if (
      !exact('name', 'campusName', 'expectedSchool', 'expectedCampus') ||
      ![p.name, p.campusName, p.expectedSchool, p.expectedCampus].every((v) => text(v, 160))
    )
      return undefined;
  } else if (action === 'year' || action === 'term') {
    if (
      !(action === 'year'
        ? exact('code', 'name', 'startsOn', 'endsOn')
        : exact('code', 'name', 'startsOn', 'endsOn', 'yearId', 'sequence')) ||
      !code(p.code) ||
      !text(p.name, 160) ||
      !date(p.startsOn) ||
      !date(p.endsOn) ||
      String(p.startsOn) > String(p.endsOn) ||
      (action === 'term' && (!uuid(p.yearId) || !int(p.sequence, 1, 12)))
    )
      return undefined;
  } else if (action === 'curriculum') {
    if (
      !exact('code', 'name', 'startsOn') ||
      !code(p.code) ||
      !text(p.name, 160) ||
      !date(p.startsOn)
    )
      return undefined;
  } else if (action === 'program' || action === 'course') {
    if (
      !(action === 'program'
        ? exact('code', 'name', 'curriculumId', 'grades')
        : exact('code', 'name', 'curriculumId')) ||
      !code(p.code) ||
      !text(p.name, 160) ||
      !uuid(p.curriculumId)
    )
      return undefined;
    if (
      action === 'program' &&
      (!Array.isArray(p.grades) ||
        p.grades.length < 1 ||
        p.grades.length > 20 ||
        !p.grades.every((v) => text(v, 40)) ||
        new Set(p.grades.map((v) => String(v).trim())).size !== p.grades.length)
    )
      return undefined;
  } else if (action === 'section' || action === 'placement') {
    if (!uuid(p.programId) || !uuid(p.gradeId)) return undefined;
    if (
      action === 'section' &&
      (!exact('code', 'name', 'termId', 'courseId', 'programId', 'gradeId', 'capacity') ||
        !code(p.code) ||
        !text(p.name, 160) ||
        !uuid(p.termId) ||
        !uuid(p.courseId) ||
        !int(p.capacity, 1, 500))
    )
      return undefined;
    if (
      action === 'placement' &&
      (!exact('sectionId', 'programId', 'gradeId') || !uuid(p.sectionId))
    )
      return undefined;
  } else if (action === 'teacher') {
    if (
      !exact('sectionId', 'staffId', 'startsOn', 'role') ||
      !uuid(p.sectionId) ||
      !uuid(p.staffId) ||
      !date(p.startsOn) ||
      (p.role !== 'teacher' && p.role !== 'co-teacher')
    )
      return undefined;
  } else if (action === 'policy') {
    if (!exact('code', 'name') || !code(p.code) || !text(p.name, 160)) return undefined;
  } else if (action === 'policy-select') {
    if (!exact('policyId') || !uuid(p.policyId)) return undefined;
  } else if (action === 'role-create') {
    if (
      !exact('code', 'name', 'preset') ||
      typeof p.code !== 'string' ||
      !/^custom-[a-z0-9][a-z0-9-]{0,31}$/u.test(p.code) ||
      !text(p.name, 160) ||
      (p.preset !== 'blank' &&
        p.preset !== 'principal' &&
        p.preset !== 'manager' &&
        p.preset !== 'hr')
    )
      return undefined;
  } else if (action === 'permission') {
    if (
      !exact('roleId', 'permission', 'enabled', 'expectedEnabled') ||
      !uuid(p.roleId) ||
      typeof p.permission !== 'string' ||
      !/^[a-z][a-z0-9._-]{0,127}$/u.test(p.permission) ||
      typeof p.enabled !== 'boolean' ||
      typeof p.expectedEnabled !== 'boolean'
    )
      return undefined;
  } else return undefined;
  return { action, payload: p };
}
export function parseGradeSubjectMutation(
  value: unknown,
): { action: 'set'; payload: Record<string, unknown> } | undefined {
  if (!record(value)) return undefined;
  const { action, ...payload } = value;
  if (
    action !== 'set' ||
    Object.keys(payload).length !== 4 ||
    !['programId', 'gradeId', 'expectedVersion', 'assignments'].every((key) =>
      Object.hasOwn(payload, key),
    ) ||
    !uuid(payload.programId) ||
    !uuid(payload.gradeId) ||
    !Number.isSafeInteger(payload.expectedVersion) ||
    Number(payload.expectedVersion) < 0 ||
    Number(payload.expectedVersion) >= 1e12 ||
    !Array.isArray(payload.assignments) ||
    payload.assignments.length < 1 ||
    payload.assignments.length > 100
  )
    return undefined;
  const seen = new Set<string>();
  for (const item of payload.assignments) {
    if (
      !record(item) ||
      Object.keys(item).length !== 2 ||
      !uuid(item.courseId) ||
      !['required', 'optional', 'fourth', 'elective'].includes(String(item.requirement)) ||
      seen.has(item.courseId)
    )
      return undefined;
    seen.add(item.courseId);
  }
  return { action: 'set', payload };
}

export function parseExamGradePolicyMutation(
  value: unknown,
): { action: 'select'; payload: Record<string, unknown> } | undefined {
  if (!record(value)) return undefined;
  const { action, ...payload } = value;
  if (
    action !== 'select' ||
    Object.keys(payload).length !== 3 ||
    !['examId', 'policyId', 'expectedVersion'].every((key) => Object.hasOwn(payload, key)) ||
    !uuid(payload.examId) ||
    !uuid(payload.policyId) ||
    !Number.isSafeInteger(payload.expectedVersion) ||
    Number(payload.expectedVersion) < 0 ||
    Number(payload.expectedVersion) >= 1e12
  )
    return undefined;
  return { action: 'select', payload };
}

export function parseSchoolGradingPolicyMutation(
  value: unknown,
): { action: 'publish'; payload: Record<string, unknown> } | undefined {
  if (!record(value)) return undefined;
  const { action, ...payload } = value;
  if (
    action !== 'publish' ||
    Object.keys(payload).length !== 9 ||
    ![
      'code',
      'name',
      'mode',
      'missing',
      'decimals',
      'components',
      'bands',
      'optionalBonus',
      'expectedVersion',
    ].every((key) => Object.hasOwn(payload, key)) ||
    typeof payload.code !== 'string' ||
    !/^[A-Z][A-Z0-9_-]{1,19}$/u.test(payload.code) ||
    typeof payload.name !== 'string' ||
    payload.name.trim().length < 1 ||
    payload.name.length > 120 ||
    !['numeric', 'qualitative'].includes(String(payload.mode)) ||
    !['zero', 'incomplete'].includes(String(payload.missing)) ||
    !Number.isInteger(payload.decimals) ||
    Number(payload.decimals) < 0 ||
    Number(payload.decimals) > 2 ||
    !Number.isSafeInteger(payload.expectedVersion) ||
    Number(payload.expectedVersion) < 0 ||
    Number(payload.expectedVersion) >= 1e12 ||
    !Array.isArray(payload.components) ||
    payload.components.length < 1 ||
    payload.components.length > 8 ||
    !Array.isArray(payload.bands) ||
    payload.bands.length < 1 ||
    payload.bands.length > 20
  )
    return undefined;
  const codeSet = new Set<string>();
  let sum = 0;
  for (const item of payload.components as unknown[]) {
    if (
      !record(item) ||
      Object.keys(item).length !== 4 ||
      !['code', 'label', 'weight', 'minimumPass'].every((key) => Object.hasOwn(item, key)) ||
      typeof item.code !== 'string' ||
      !/^[A-Z][A-Z0-9_-]{1,19}$/u.test(item.code) ||
      codeSet.has(item.code) ||
      typeof item.label !== 'string' ||
      !item.label.trim() ||
      item.label.length > 100 ||
      typeof item.weight !== 'number' ||
      !Number.isFinite(item.weight) ||
      item.weight <= 0 ||
      item.weight > 100 ||
      Math.abs(item.weight * 100 - Math.round(item.weight * 100)) > 0.000001 ||
      typeof item.minimumPass !== 'number' ||
      !Number.isFinite(item.minimumPass) ||
      item.minimumPass < 0 ||
      item.minimumPass > 100 ||
      Math.abs(item.minimumPass * 100 - Math.round(item.minimumPass * 100)) > 0.000001
    )
      return undefined;
    codeSet.add(item.code);
    sum += item.weight;
  }
  if (Math.abs(sum - 100) > 0.000001) return undefined;
  let last = -1;
  const labels = new Set<string>();
  for (const item of payload.bands as unknown[]) {
    if (
      !record(item) ||
      Object.keys(item).length !== 4 ||
      !['label', 'minPercent', 'passing', 'gradePoint'].every((key) => Object.hasOwn(item, key)) ||
      typeof item.label !== 'string' ||
      !item.label.trim() ||
      item.label.length > 50 ||
      labels.has(item.label) ||
      typeof item.minPercent !== 'number' ||
      !Number.isFinite(item.minPercent) ||
      item.minPercent <= last ||
      item.minPercent > 100 ||
      Math.abs(item.minPercent * 100 - Math.round(item.minPercent * 100)) > 0.000001 ||
      typeof item.passing !== 'boolean' ||
      (payload.mode === 'numeric' &&
        (typeof item.gradePoint !== 'number' ||
          !Number.isFinite(item.gradePoint) ||
          item.gradePoint < 0 ||
          item.gradePoint > 10)) ||
      (payload.mode === 'qualitative' && item.gradePoint !== null)
    )
      return undefined;
    labels.add(item.label);
    last = item.minPercent;
  }
  if ((payload.bands as Record<string, unknown>[])[0]?.minPercent !== 0) return undefined;
  const optionalBonus = payload.optionalBonus;
  if (optionalBonus !== null) {
    if (
      payload.mode !== 'numeric' ||
      !record(optionalBonus) ||
      Object.keys(optionalBonus).length !== 2 ||
      !['threshold', 'cap'].every((key) => Object.hasOwn(optionalBonus, key)) ||
      typeof optionalBonus.threshold !== 'number' ||
      !Number.isFinite(optionalBonus.threshold) ||
      optionalBonus.threshold < 0 ||
      optionalBonus.threshold > 10 ||
      typeof optionalBonus.cap !== 'number' ||
      !Number.isFinite(optionalBonus.cap) ||
      optionalBonus.cap < 0 ||
      optionalBonus.cap > 10
    )
      return undefined;
  }
  return { action: 'publish', payload };
}

/** The S06 authoring endpoint never accepts tenant/campus identifiers from a client. */
export function parseSchoolCalendarMutation(
  value: unknown,
): { action: 'publish'; payload: Record<string, unknown> } | undefined {
  if (!record(value)) return undefined;
  const { action, ...payload } = value;
  if (
    action !== 'publish' ||
    Object.keys(payload).length !== 4 ||
    !['yearId', 'weekends', 'holidays', 'expectedVersion'].every((key) =>
      Object.hasOwn(payload, key),
    ) ||
    !uuid(payload.yearId) ||
    payload.expectedVersion !== 0 ||
    !Array.isArray(payload.weekends) ||
    !Array.isArray(payload.holidays) ||
    payload.weekends.length > 7 ||
    payload.holidays.length > 100 ||
    !payload.weekends.every(
      (day: unknown) => typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 6,
    ) ||
    new Set(payload.weekends as number[]).size !== payload.weekends.length
  )
    return undefined;
  const dates = new Set<string>();
  for (const item of payload.holidays as unknown[]) {
    if (
      !record(item) ||
      Object.keys(item).length !== 2 ||
      !Object.hasOwn(item, 'date') ||
      !Object.hasOwn(item, 'label') ||
      typeof item.date !== 'string' ||
      !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(item.date) ||
      !Number.isFinite(Date.parse(item.date + 'T00:00:00Z')) ||
      new Date(Date.parse(item.date + 'T00:00:00Z')).toISOString().slice(0, 10) !== item.date ||
      dates.has(item.date) ||
      typeof item.label !== 'string' ||
      item.label.length < 1 ||
      item.label.length > 120 ||
      item.label.trim() !== item.label ||
      hasControl(item.label)
    )
      return undefined;
    dates.add(item.date);
  }
  return { action: 'publish', payload };
}

/** S06-02 revisions use the canonical S06-01 weekend/holiday validator. */
export function parseSchoolCalendarAmendmentMutation(
  value: unknown,
): { action: 'amend'; payload: Record<string, unknown> } | undefined {
  if (!record(value) || Object.keys(value).length !== 6 || value.action !== 'amend')
    return undefined;
  const { yearId, weekends, holidays, expectedVersion, reason } = value;
  if (
    typeof expectedVersion !== 'number' ||
    !Number.isSafeInteger(expectedVersion) ||
    expectedVersion < 1 ||
    expectedVersion >= 999_999_999 ||
    typeof reason !== 'string' ||
    reason.length < 10 ||
    reason.length > 500 ||
    reason.trim() !== reason ||
    hasControl(reason) ||
    !parseSchoolCalendarMutation({
      action: 'publish',
      yearId,
      weekends,
      holidays,
      expectedVersion: 0,
    })
  )
    return undefined;
  return {
    action: 'amend',
    payload: { yearId, weekends, holidays, expectedVersion, reason },
  };
}

export function parseSchoolBrandingMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...p } = value as Record<string, unknown>;
  const limits = { address: 240, phone: 40, email: 120, schoolCode: 40, motto: 100 };
  const requiredKeys = [
    'revision',
    'address',
    'phone',
    'email',
    'schoolCode',
    'motto',
    'palette',
    'inkSaver',
    'logo',
  ];
  const allowedKeys = new Set([...requiredKeys, 'institutionMode', 'uiLocale', 'approvalMode']);
  const keys = Object.keys(p);
  if (
    action !== 'save' ||
    !requiredKeys.every((k) => Object.hasOwn(p, k)) ||
    !keys.every((k) => allowedKeys.has(k))
  )
    return undefined;
  if (
    (Object.hasOwn(p, 'institutionMode') &&
      !['school', 'alia_madrasa', 'qawmi_madrasa'].includes(String(p.institutionMode))) ||
    (Object.hasOwn(p, 'uiLocale') && !['bn', 'en'].includes(String(p.uiLocale))) ||
    (Object.hasOwn(p, 'approvalMode') && !['dual', 'solo'].includes(String(p.approvalMode)))
  )
    return undefined;
  if (
    typeof p.revision !== 'number' ||
    !Number.isSafeInteger(p.revision) ||
    p.revision < 0 ||
    p.revision >= 1e12 ||
    typeof p.inkSaver !== 'boolean' ||
    !['navy', 'green', 'maroon', 'slate'].includes(String(p.palette))
  )
    return undefined;
  for (const [key, max] of Object.entries(limits)) {
    const x = p[key];
    if (typeof x !== 'string' || x.length > max || hasControl(x)) return undefined;
  }
  if (p.email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(String(p.email))) return undefined;
  if (p.logo !== null && p.logo !== 'keep' && !decodeCardJpeg(p.logo)) return undefined;
  return { action, payload: p };
}
export function parseFinanceSetupMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...p } = value as Record<string, unknown>;
  if (action === 'extend-period') {
    if (
      Object.keys(p).length !== 3 ||
      !uuid(p.expectedLastPeriodId) ||
      typeof p.endsOn !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(p.endsOn) ||
      typeof p.reason !== 'string' ||
      p.reason.trim().length < 8 ||
      p.reason.length > 500
    )
      return undefined;
    return { action, payload: p };
  }
  if (
    action !== 'bootstrap' ||
    Object.keys(p).length !== 6 ||
    ![
      'startsOn',
      'endsOn',
      'openingCutover',
      'invoicePrefix',
      'receiptPrefix',
      'refundPrefix',
    ].every((k) => Object.hasOwn(p, k))
  )
    return undefined;
  const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(v);
  if (
    !date(p.startsOn) ||
    !date(p.endsOn) ||
    String(p.startsOn) > String(p.endsOn) ||
    (p.openingCutover !== '' &&
      (!date(p.openingCutover) || !String(p.openingCutover).endsWith('-01')))
  )
    return undefined;
  const prefixes = [p.invoicePrefix, p.receiptPrefix, p.refundPrefix];
  if (
    !prefixes.every((v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,19}$/u.test(v)) ||
    new Set(prefixes.map((v) => String(v).toLowerCase())).size !== 3
  )
    return undefined;
  return { action, payload: p };
}
export function parseBasicStaffMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...p } = value as Record<string, unknown>;
  const exact = (...keys: string[]) =>
    Object.keys(p).length === keys.length && keys.every((k) => Object.hasOwn(p, k));
  if (action === 'create') {
    if (
      !exact('number', 'name', 'email', 'joinedOn') ||
      typeof p.number !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/u.test(p.number) ||
      typeof p.name !== 'string' ||
      !p.name.trim() ||
      p.name.length > 180 ||
      typeof p.email !== 'string' ||
      p.email.length > 254 ||
      !/^\S+@[^\s@]+\.[^\s@]+$/u.test(p.email) ||
      typeof p.joinedOn !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(p.joinedOn)
    )
      return undefined;
  } else if (action === 'link') {
    if (!exact('staffId', 'accountId') || !uuid(p.staffId) || !uuid(p.accountId)) return undefined;
  } else if (action === 'personal-permission') {
    if (
      !exact(
        'staffId',
        'version',
        'expectedRoleId',
        'permission',
        'enabled',
        'expectedEnabled',
        'reason',
      ) ||
      !uuid(p.staffId) ||
      !uuid(p.expectedRoleId) ||
      typeof p.permission !== 'string' ||
      !/^[a-z][a-z0-9._-]{0,127}$/u.test(p.permission) ||
      typeof p.enabled !== 'boolean' ||
      typeof p.expectedEnabled !== 'boolean' ||
      p.enabled === p.expectedEnabled ||
      !Number.isSafeInteger(p.version) ||
      Number(p.version) < 1 ||
      typeof p.reason !== 'string' ||
      p.reason.trim().length < 3 ||
      p.reason.length > 500
    )
      return undefined;
  } else if (action === 'assign-role') {
    if (
      !exact('staffId', 'version', 'expectedRoleId', 'roleId', 'reason') ||
      !uuid(p.staffId) ||
      !uuid(p.expectedRoleId) ||
      !uuid(p.roleId) ||
      p.expectedRoleId === p.roleId ||
      !Number.isSafeInteger(p.version) ||
      Number(p.version) < 1 ||
      typeof p.reason !== 'string' ||
      p.reason.trim().length < 3 ||
      p.reason.length > 500
    )
      return undefined;
  } else if (action === 'reactivate-login') {
    if (
      !exact('staffId', 'version', 'reason') ||
      !uuid(p.staffId) ||
      !Number.isSafeInteger(p.version) ||
      Number(p.version) < 1 ||
      typeof p.reason !== 'string' ||
      p.reason.trim().length < 3 ||
      p.reason.length > 500
    )
      return undefined;
  } else if (action === 'update') {
    if (
      !exact('staffId', 'version', 'name', 'email', 'status', 'reason') ||
      !uuid(p.staffId) ||
      !Number.isSafeInteger(p.version) ||
      Number(p.version) < 1 ||
      typeof p.name !== 'string' ||
      !p.name.trim() ||
      p.name.length > 180 ||
      typeof p.email !== 'string' ||
      p.email.length > 254 ||
      !/^\S+@[^\s@]+\.[^\s@]+$/u.test(p.email) ||
      !['active', 'on-leave', 'suspended', 'ended'].includes(String(p.status)) ||
      typeof p.reason !== 'string' ||
      p.reason.trim().length < 3 ||
      p.reason.length > 500
    )
      return undefined;
  } else return undefined;
  return { action, payload: p };
}
export function parseComponentMarksMutation(value: unknown):
  | {
      action: 'prepare' | 'save' | 'finalize' | 'correct-request' | 'correct-decide';
      payload: Record<string, unknown>;
    }
  | undefined {
  if (!record(value)) return undefined;
  const { action, ...payload } = value;
  const exact = (...keys: string[]) =>
    Object.keys(payload).length === keys.length && keys.every((key) => Object.hasOwn(payload, key));
  const version = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0 && Number(n) < 1e12;
  if (!uuid(payload.examId)) return undefined;
  if (action === 'prepare') {
    if (!exact('examId', 'expectedVersion') || !version(payload.expectedVersion)) return undefined;
    return { action, payload };
  }
  if (action === 'finalize') {
    if (
      !exact('examId', 'evidenceHash') ||
      typeof payload.evidenceHash !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(payload.evidenceHash)
    )
      return undefined;
    return { action, payload };
  }
  if (action === 'correct-decide') {
    if (
      !exact('examId', 'requestId', 'decision', 'note', 'expectedReleaseHash') ||
      !uuid(payload.requestId) ||
      (payload.decision !== 'approved' && payload.decision !== 'rejected') ||
      typeof payload.note !== 'string' ||
      payload.note.trim().length < 8 ||
      payload.note.trim().length > 500 ||
      typeof payload.expectedReleaseHash !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(payload.expectedReleaseHash)
    )
      return undefined;
    return { action, payload };
  }
  if (action === 'correct-request') {
    if (
      !exact(
        'examId',
        'subjectId',
        'studentId',
        'code',
        'state',
        'score',
        'reason',
        'expectedVersion',
        'releaseHash',
        ...(Object.hasOwn(payload, 'expectedSourceHash') ? ['expectedSourceHash'] : []),
      ) ||
      (Object.hasOwn(payload, 'expectedSourceHash') &&
        (typeof payload.expectedSourceHash !== 'string' ||
          !/^[0-9a-f]{64}$/u.test(payload.expectedSourceHash))) ||
      !uuid(payload.subjectId) ||
      !uuid(payload.studentId) ||
      typeof payload.code !== 'string' ||
      !/^[A-Z][A-Z0-9_-]{1,19}$/u.test(payload.code) ||
      typeof payload.reason !== 'string' ||
      payload.reason.trim().length < 8 ||
      payload.reason.trim().length > 500 ||
      typeof payload.releaseHash !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(payload.releaseHash) ||
      !version(payload.expectedVersion) ||
      Number(payload.expectedVersion) < 1 ||
      !(
        (payload.state === 'absent' && payload.score === null) ||
        (payload.state === 'scored' &&
          typeof payload.score === 'number' &&
          Number.isFinite(payload.score) &&
          payload.score >= 0 &&
          payload.score <= 100000000 &&
          /^\d{1,8}(?:\.\d{1,2})?$/u.test(String(payload.score)))
      )
    )
      return undefined;
    return { action, payload };
  }
  if (
    action !== 'save' ||
    !exact('examId', 'subjectId', 'code', 'version', 'lines') ||
    !uuid(payload.subjectId) ||
    typeof payload.code !== 'string' ||
    !/^[A-Z][A-Z0-9_-]{1,19}$/u.test(payload.code) ||
    !version(payload.version) ||
    Number(payload.version) < 1 ||
    !Array.isArray(payload.lines) ||
    payload.lines.length < 1 ||
    payload.lines.length > 500
  )
    return undefined;
  const ids = new Set<string>();
  for (const item of payload.lines as unknown[]) {
    if (
      !record(item) ||
      Object.keys(item).length !== 3 ||
      !Object.hasOwn(item, 'studentId') ||
      !Object.hasOwn(item, 'state') ||
      !Object.hasOwn(item, 'score') ||
      !uuid(item.studentId) ||
      ids.has(item.studentId.toLowerCase()) ||
      !(
        (item.state === 'absent' && item.score === null) ||
        (item.state === 'scored' &&
          typeof item.score === 'number' &&
          Number.isFinite(item.score) &&
          item.score >= 0 &&
          item.score <= 100000000 &&
          /^\d{1,8}(?:\.\d{1,2})?$/u.test(String(item.score)))
      )
    )
      return undefined;
    ids.add(item.studentId.toLowerCase());
  }
  return { action: 'save', payload };
}

export function parseExamMarksMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...p } = value as Record<string, unknown>;
  if (!uuid(p.examId)) return undefined;
  if (action === 'prepare') {
    if (Object.keys(p).length !== 1) return undefined;
  } else if (action === 'finalize') {
    if (Object.keys(p).length !== 2 || !Number.isSafeInteger(p.version) || Number(p.version) < 1)
      return undefined;
  } else if (action === 'correct-request') {
    if (
      Object.keys(p).length !== 7 ||
      !uuid(p.subjectId) ||
      !uuid(p.studentId) ||
      !Number.isSafeInteger(p.version) ||
      Number(p.version) < 1 ||
      typeof p.reason !== 'string' ||
      p.reason.trim().length < 8 ||
      p.reason.length > 500 ||
      !(
        (p.state === 'absent' && p.score === null) ||
        (p.state === 'scored' &&
          typeof p.score === 'string' &&
          /^\d{1,4}(\.\d{1,2})?$/u.test(p.score))
      )
    )
      return undefined;
  } else if (action === 'correct-decide') {
    if (
      Object.keys(p).length !== 4 ||
      !uuid(p.requestId) ||
      !['approved', 'rejected'].includes(String(p.decision)) ||
      typeof p.reason !== 'string' ||
      p.reason.trim().length < 8 ||
      p.reason.length > 500
    )
      return undefined;
  } else if (action === 'save') {
    if (
      Object.keys(p).length !== 4 ||
      !uuid(p.subjectId) ||
      !Number.isSafeInteger(p.version) ||
      Number(p.version) < 1 ||
      !Array.isArray(p.lines) ||
      p.lines.length < 1 ||
      p.lines.length > 500
    )
      return undefined;
    const ids = new Set<string>();
    for (const l of p.lines as unknown[]) {
      if (
        !record(l) ||
        Object.keys(l).length !== 3 ||
        !uuid(l.studentId) ||
        ids.has(l.studentId) ||
        !(
          (l.state === 'absent' && l.score === null) ||
          (l.state === 'scored' &&
            typeof l.score === 'string' &&
            /^\d{1,4}(\.\d{1,2})?$/u.test(l.score))
        )
      )
        return undefined;
      ids.add(l.studentId);
    }
  } else return undefined;
  return { action, payload: p };
}
export function parseBasicTimetableMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...p } = value as Record<string, unknown>;
  const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(v);
  const time = (v: unknown): v is string =>
    typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/u.test(v);
  if (
    !['publish', 'replace'].includes(String(action)) ||
    (action === 'publish'
      ? Object.keys(p).length !== 5
      : Object.keys(p).length !== 8 ||
        !uuid(p.replaceId) ||
        !Number.isSafeInteger(p.version) ||
        Number(p.version) < 1 ||
        typeof p.reason !== 'string' ||
        p.reason.trim().length < 8 ||
        p.reason.length > 500) ||
    !uuid(p.termId) ||
    typeof p.name !== 'string' ||
    !p.name.trim() ||
    p.name.length > 160 ||
    !date(p.startsOn) ||
    !date(p.endsOn) ||
    String(p.endsOn) < String(p.startsOn) ||
    !Array.isArray(p.lines) ||
    p.lines.length < 1 ||
    p.lines.length > 120
  )
    return undefined;
  for (const l of p.lines as unknown[]) {
    if (
      !record(l) ||
      Object.keys(l).length !== 6 ||
      !uuid(l.sectionId) ||
      !uuid(l.courseId) ||
      !uuid(l.teacherId) ||
      typeof l.weekday !== 'number' ||
      !Number.isInteger(l.weekday) ||
      l.weekday < 0 ||
      l.weekday > 6 ||
      !time(l.startsAt) ||
      !time(l.endsAt) ||
      l.endsAt <= l.startsAt
    )
      return undefined;
  }
  return { action: String(action), payload: p };
}
export function parseStudentLifecycleMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...p } = value as Record<string, unknown>;
  if (
    !uuid(p.studentId) ||
    !uuid(p.rosterId) ||
    typeof p.version !== 'string' ||
    !/^\d{1,18}$/u.test(p.version) ||
    p.version === '0' ||
    typeof p.reason !== 'string' ||
    p.reason.trim().length < 3 ||
    p.reason.length > 500
  )
    return undefined;
  if (action === 'withdraw') {
    if (Object.keys(p).length !== 4) return undefined;
  } else if (action === 'move' || action === 'promote') {
    if (
      Object.keys(p).length !== 6 ||
      !uuid(p.targetSectionId) ||
      !Number.isInteger(p.roll) ||
      Number(p.roll) < 1 ||
      Number(p.roll) > 2147483647
    )
      return undefined;
  } else return undefined;
  return { action, payload: p };
}
export function parseBasicExpenseMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...p } = value as Record<string, unknown>;
  const exact = (...keys: string[]) =>
    Object.keys(p).length === keys.length && keys.every((k) => Object.hasOwn(p, k));
  const str = (v: unknown, min: number, max: number) =>
    typeof v === 'string' && v.trim().length >= min && v.length <= max;
  if (action === 'account') {
    if (
      !exact('code', 'name') ||
      typeof p.code !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/u.test(p.code) ||
      !str(p.name, 1, 160)
    )
      return undefined;
  } else if (action === 'request' || action === 'salary-request') {
    if (
      (action === 'request'
        ? !exact('accountId', 'amountMinor', 'description')
        : !exact('accountId', 'amountMinor', 'description', 'staffId', 'month') ||
          !uuid(p.staffId) ||
          typeof p.month !== 'string' ||
          !/^\d{4}-(0[1-9]|1[0-2])$/u.test(p.month)) ||
      !uuid(p.accountId) ||
      typeof p.amountMinor !== 'string' ||
      !/^\d{1,12}$/u.test(p.amountMinor) ||
      Number(p.amountMinor) <= 0 ||
      !str(p.description, 3, 500)
    )
      return undefined;
  } else if (action === 'review') {
    if (
      !exact('expenseId', 'decision', 'reason') ||
      !uuid(p.expenseId) ||
      !['approve', 'reject'].includes(String(p.decision)) ||
      !str(p.reason, 3, 500)
    )
      return undefined;
  } else if (action === 'cancel' || action === 'reverse-request') {
    if (!exact('expenseId', 'reason') || !uuid(p.expenseId) || !str(p.reason, 8, 500))
      return undefined;
  } else if (action === 'reverse-approve') {
    if (!exact('expenseId') || !uuid(p.expenseId)) return undefined;
  } else if (action === 'reverse-settle') {
    if (
      !exact('expenseId', 'cashierSessionId', 'confirmedCashReturned') ||
      !uuid(p.expenseId) ||
      !uuid(p.cashierSessionId) ||
      p.confirmedCashReturned !== true
    )
      return undefined;
  } else if (action === 'pay') {
    if (
      !exact('expenseId', 'cashierSessionId', 'confirmedCashPaid') ||
      !uuid(p.expenseId) ||
      !uuid(p.cashierSessionId) ||
      p.confirmedCashPaid !== true
    )
      return undefined;
  } else return undefined;
  return { action, payload: p };
}
export function parseStaffAttendanceMutation(
  value: unknown,
): { action: string; payload: Record<string, unknown> } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { action, ...p } = value as Record<string, unknown>;
  if (
    !['save', 'correct'].includes(String(action)) ||
    Object.keys(p).length !== 2 ||
    typeof p.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(p.date) ||
    !Array.isArray(p.lines) ||
    p.lines.length < 1 ||
    p.lines.length > 200
  )
    return undefined;
  const seen = new Set<string>();
  for (const l of p.lines as unknown[]) {
    if (
      !record(l) ||
      Object.keys(l).length !== 5 ||
      !uuid(l.staffId) ||
      seen.has(l.staffId) ||
      typeof l.status !== 'string' ||
      !['present', 'late', 'absent', 'leave'].includes(l.status) ||
      typeof l.minutes !== 'number' ||
      !Number.isInteger(l.minutes) ||
      l.minutes < 0 ||
      l.minutes > 1440 ||
      (['absent', 'leave'].includes(l.status) && l.minutes !== 0) ||
      typeof l.version !== 'string' ||
      !/^\d{1,18}$/u.test(l.version) ||
      typeof l.note !== 'string' ||
      l.note.length > 500 ||
      (action === 'correct' && l.note.trim().length < 3)
    )
      return undefined;
    seen.add(l.staffId);
  }
  return { action: String(action), payload: p };
}
export async function handleBasicCashCounter(
  request: Request,
  env: Bindings,
): Promise<Response | undefined> {
  const url = new URL(request.url);
  const fees = url.pathname === feePath;
  const daily = url.pathname === attendancePath;
  const exams = url.pathname === examPath;
  const setup = url.pathname === setupPath;
  const gradeSubjects = url.pathname === gradeSubjectsPath;
  const gradingPolicy = url.pathname === gradingPolicyPath;
  const instructionalCalendar = url.pathname === instructionalCalendarPath;
  const calendarAmendment = url.pathname === calendarAmendmentPath;
  const examGradePolicy = url.pathname === examPolicyPath;
  const componentMarks = url.pathname === componentMarksPath;
  const branding = url.pathname === brandingPath;
  const financeSetup = url.pathname === financeSetupPath;
  const staff = url.pathname === '/auth/v1/school/staff';
  const marks = url.pathname === '/auth/v1/academics/marks';
  const timetable = url.pathname === '/auth/v1/academics/timetable';
  const lifecycle = url.pathname === '/auth/v1/school/student-lifecycle';
  const expenses = url.pathname === '/auth/v1/finance/expenses';
  const staffAttendance = url.pathname === '/auth/v1/school/staff-attendance';
  if (
    (!fees &&
      !daily &&
      !exams &&
      !setup &&
      !gradeSubjects &&
      !gradingPolicy &&
      !instructionalCalendar &&
      !calendarAmendment &&
      !examGradePolicy &&
      !componentMarks &&
      !branding &&
      !financeSetup &&
      !staff &&
      !marks &&
      !timetable &&
      !lifecycle &&
      !expenses &&
      !staffAttendance &&
      url.pathname !== path) ||
    env.APP_ENV !== 'production'
  )
    return undefined;
  if (request.method !== 'GET' && request.method !== 'POST') return fail('method-not-allowed', 405);
  const databaseUrl = env.DATABASE_URL?.trim();
  if (
    !databaseUrl ||
    env.AUTH_SESSION_REGISTRY_SOURCE !== 'database' ||
    env.AUTH_PERMISSION_SOURCE !== 'database' ||
    (env.AUTH_SESSION_SECRET?.trim().length ?? 0) < 32 ||
    (request.method === 'POST' && env.RUNTIME_MUTATION_SOURCE !== 'database')
  )
    return fail('unavailable', 503);
  let action = 'list';
  let advancedFeeMutation = false;
  let payload: Record<string, unknown>;
  let key = '';
  if (request.method === 'POST') {
    if (
      !isAllowedAuthMutationOrigin(
        env.AUTH_ALLOWED_WEB_ORIGINS,
        request.headers.get('origin') ?? undefined,
      )
    )
      return fail('origin-denied', 403);
    key = request.headers.get('idempotency-key') ?? '';
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/u.test(key) ||
      !/^application\/json(?:\s*;.*)?$/iu.test(request.headers.get('content-type') ?? '')
    )
      return fail('invalid', 400);
    try {
      const body = await readBoundedUtf8RequestBody(
        request.body,
        branding
          ? 280000
          : exams
            ? 150000
            : daily || marks || componentMarks || timetable || staffAttendance
              ? 65536
              : gradingPolicy
                ? 16384
                : instructionalCalendar || calendarAmendment
                  ? 24576
                  : setup || gradeSubjects
                    ? 8192
                    : 4096,
      );
      const input: unknown = JSON.parse(body ?? '') as unknown;
      const parsed =
        (staffAttendance
          ? parseStaffAttendanceMutation
          : expenses
            ? parseBasicExpenseMutation
            : lifecycle
              ? parseStudentLifecycleMutation
              : timetable
                ? parseBasicTimetableMutation
                : componentMarks
                  ? parseComponentMarksMutation
                  : marks
                    ? parseExamMarksMutation
                    : staff
                      ? parseBasicStaffMutation
                      : financeSetup
                        ? parseFinanceSetupMutation
                        : branding
                          ? parseSchoolBrandingMutation
                          : examGradePolicy
                            ? parseExamGradePolicyMutation
                            : calendarAmendment
                              ? parseSchoolCalendarAmendmentMutation
                              : instructionalCalendar
                                ? parseSchoolCalendarMutation
                                : gradingPolicy
                                  ? parseSchoolGradingPolicyMutation
                                  : gradeSubjects
                                    ? parseGradeSubjectMutation
                                    : setup
                                      ? parseBasicSchoolSetupMutation
                                      : exams
                                        ? parseBasicExamMutation
                                        : daily
                                          ? parseDailyAttendanceMutation
                                          : fees
                                            ? parseFeeDemandMutation
                                            : parseCashCounterMutation)(input) ??
        (fees ? parseFeeDemandMutation(input, { s07Verified: true }) : undefined);
      if (!parsed) return fail('invalid', 400);
      ({ action, payload } = parsed);
      advancedFeeMutation =
        fees &&
        ((action === 'fee-schedule' &&
          ['weekly', 'quarterly', 'annually', 'termly'].includes(String(payload.frequency))) ||
          (action === 'fee-generate' && Object.hasOwn(payload, 'occurrenceOn')));
    } catch {
      return fail('invalid', 400);
    }
  } else if (staffAttendance) {
    const date = url.searchParams.get('date'),
      month = url.searchParams.get('month');
    if (url.searchParams.size === 0) payload = {};
    else if (url.searchParams.size === 1 && date && /^\d{4}-\d{2}-\d{2}$/u.test(date))
      payload = { date };
    else if (url.searchParams.size === 1 && month && /^\d{4}-(0[1-9]|1[0-2])$/u.test(month)) {
      action = 'monthly';
      payload = { month };
    } else return fail('invalid', 400);
  } else if (expenses) {
    const date = url.searchParams.get('date'),
      month = url.searchParams.get('month');
    if (url.searchParams.size === 0) payload = {};
    else if (url.searchParams.size === 1 && date && /^\d{4}-\d{2}-\d{2}$/u.test(date))
      payload = { date };
    else if (url.searchParams.size === 1 && month && /^\d{4}-(0[1-9]|1[0-2])$/u.test(month)) {
      action = 'monthly';
      payload = { month };
    } else return fail('invalid', 400);
  } else if (lifecycle) {
    const search = url.searchParams.get('search') ?? '';
    if (url.searchParams.size > (url.searchParams.has('search') ? 1 : 0) || search.length > 120)
      return fail('invalid', 400);
    payload = { search };
  } else if (timetable) {
    const versionId = url.searchParams.get('versionId');
    if (url.searchParams.size === 0) payload = {};
    else if (url.searchParams.size === 1 && uuid(versionId)) {
      action = 'detail';
      payload = { versionId };
    } else return fail('invalid', 400);
  } else if (marks) {
    const examId = url.searchParams.get('examId');
    if (url.searchParams.size === 0) payload = {};
    else if (url.searchParams.size === 1 && uuid(examId)) {
      action = 'detail';
      payload = { examId };
    } else return fail('invalid', 400);
  } else if (componentMarks) {
    const examId = url.searchParams.get('examId');
    const subjectId = url.searchParams.get('subjectId');
    const studentId = url.searchParams.get('studentId');
    if (
      url.searchParams.size === 2 &&
      uuid(examId) &&
      url.searchParams.get('view') === 'corrections'
    ) {
      action = 'correction-review';
      payload = { examId };
    } else if (
      url.searchParams.size === 2 &&
      uuid(examId) &&
      url.searchParams.get('view') === 'release-plan'
    ) {
      action = 'release-plan';
      payload = { examId };
    } else if (
      url.searchParams.size === 5 &&
      uuid(examId) &&
      uuid(subjectId) &&
      uuid(studentId) &&
      url.searchParams.get('view') === 'correction-source' &&
      /^[A-Z][A-Z0-9_-]{1,19}$/u.test(url.searchParams.get('code') ?? '')
    ) {
      action = 'correction-source';
      payload = { examId, subjectId, studentId, code: url.searchParams.get('code') };
    } else if (
      url.searchParams.size === 3 &&
      uuid(examId) &&
      uuid(studentId) &&
      url.searchParams.get('view') === 'published-result'
    ) {
      action = 'published-result';
      payload = { examId, studentId };
    } else if (
      url.searchParams.size === 2 &&
      uuid(examId) &&
      url.searchParams.get('view') === 'approval'
    ) {
      action = 'approval-preview';
      payload = { examId };
    } else if (url.searchParams.size === 1 && uuid(examId)) {
      action = 'mode';
      payload = { examId };
    } else {
      if (!uuid(examId) || !uuid(subjectId)) return fail('invalid', 400);
      if (studentId !== null) {
        if (url.searchParams.size !== 3 || !uuid(studentId)) return fail('invalid', 400);
        action = 'preview';
        payload = { examId, subjectId, studentId };
      } else {
        if (url.searchParams.size !== 2) return fail('invalid', 400);
        action = 'detail';
        payload = { examId, subjectId };
      }
    }
  } else if (examGradePolicy) {
    const examId = url.searchParams.get('examId');
    if (url.searchParams.size !== 1 || !uuid(examId)) return fail('invalid', 400);
    action = 'read';
    payload = { examId };
  } else if (gradeSubjects) {
    const programId = url.searchParams.get('programId');
    const gradeId = url.searchParams.get('gradeId');
    if (url.searchParams.size !== 2 || !uuid(programId) || !uuid(gradeId))
      return fail('invalid', 400);
    action = 'read';
    payload = { programId, gradeId };
  } else if (calendarAmendment) {
    const yearId = url.searchParams.get('yearId');
    if (url.searchParams.size !== 1 || !uuid(yearId)) return fail('invalid', 400);
    action = 'history';
    payload = { yearId };
  } else if (setup || gradingPolicy || instructionalCalendar || branding || financeSetup || staff) {
    if (url.searchParams.size !== 0) return fail('invalid', 400);
    payload = {};
  } else if (exams) {
    const mode = url.searchParams.get('view') ?? 'list';
    const examId = url.searchParams.get('examId');
    const subjectId = url.searchParams.get('subjectId');
    if (
      mode === 'list' &&
      (url.searchParams.size === 0 || (url.searchParams.size === 1 && url.searchParams.has('view')))
    ) {
      action = 'list';
      payload = {};
    } else if (mode === 'detail' && url.searchParams.size === 2 && uuid(examId)) {
      action = 'detail';
      payload = { examId };
    } else if (
      mode === 'question' &&
      url.searchParams.size === 3 &&
      uuid(examId) &&
      uuid(subjectId)
    ) {
      action = 'question';
      payload = { examId, subjectId };
    } else return fail('invalid', 400);
  } else if (daily) {
    const mode = url.searchParams.get('view') ?? 'sections';
    if (
      mode === 'sections' &&
      (url.searchParams.size === 0 || (url.searchParams.size === 1 && url.searchParams.has('view')))
    ) {
      action = 'sections';
      payload = {};
    } else if (mode === 'register' || mode === 'monthly') {
      const sectionId = url.searchParams.get('sectionId');
      const field = mode === 'register' ? 'date' : 'month';
      const when = url.searchParams.get(field);
      if (
        url.searchParams.size !== 3 ||
        !uuid(sectionId) ||
        !when ||
        !(mode === 'register' ? /^\d{4}-\d{2}-\d{2}$/u : /^\d{4}-(0[1-9]|1[0-2])$/u).test(when)
      )
        return fail('invalid', 400);
      action = mode;
      payload = { sectionId, [field]: when };
    } else return fail('invalid', 400);
  } else if (fees) {
    if (url.searchParams.size > 0) return fail('invalid', 400);
    payload = {};
  } else {
    const paymentId = url.searchParams.get('paymentId');
    if (paymentId !== null) {
      if (!uuid(paymentId) || url.searchParams.getAll('paymentId').length !== 1)
        return fail('invalid', 400);
      action = 'receipt';
      payload = { paymentId };
    } else {
      const search = url.searchParams.get('search') ?? '';
      if (search.length > 120) return fail('invalid', 400);
      payload = { search };
    }
  }
  try {
    const session = await resolveAuthenticatedBrowserSessionContext(
      env,
      request.headers.get('cookie') ?? undefined,
      (id) => new DurableAuthStore(createHttpDatabase(databaseUrl)).isSessionActive(id),
    );
    if (!session.ok) return fail(session.code, session.status);
    const database = createHttpDatabase(databaseUrl);
    if (advancedFeeMutation) {
      // A signed, tenant-scoped database decision—not a request field, env
      // feature flag or independent catalog read—admits advanced parsing.
      // S07-03 then re-checks under its tenant lock before every financial
      // mutation or idempotency replay, preventing revocation races.
      const statusRows = await database.query<{ value: unknown }>(
        'SELECT platform.basic_fee_demands($1::uuid,$2::text,$3::jsonb,$4::text) AS value',
        [session.context.sessionId, 'fee-release-status', '{}', ''],
      );
      const status = statusRows[0]?.value;
      if (statusRows.length === 1 && record(status) && status.reason === 'permission-denied')
        return fail('permission-denied', 403);
      if (statusRows.length === 1 && record(status) && status.reason === 'session-inactive')
        return fail('session-inactive', 401);
      if (
        statusRows.length !== 1 ||
        !record(status) ||
        status.ok !== true ||
        status.recurringAllowed !== true ||
        (action === 'fee-schedule' &&
          payload.frequency === 'termly' &&
          status.termlyEnabled !== true)
      )
        return fail('release-not-authorized', 409);
    }
    const rows = await database.query<{ value: unknown }>(
      staffAttendance
        ? 'SELECT platform.basic_staff_attendance($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
        : expenses
          ? 'SELECT platform.basic_expenses($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
          : lifecycle
            ? 'SELECT platform.basic_student_lifecycle($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
            : timetable
              ? 'SELECT platform.basic_timetable($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
              : componentMarks
                ? 'SELECT platform.basic_exam_component_marks($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                : marks
                  ? 'SELECT platform.basic_exam_marks($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                  : staff
                    ? 'SELECT platform.basic_staff($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                    : financeSetup
                      ? 'SELECT platform.basic_finance_setup($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                      : branding
                        ? 'SELECT platform.basic_school_branding($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                        : examGradePolicy
                          ? 'SELECT platform.basic_exam_grading_policy($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                          : calendarAmendment
                            ? 'SELECT platform.basic_school_calendar_amendment($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                            : instructionalCalendar
                              ? 'SELECT platform.basic_school_instructional_calendar($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                              : gradingPolicy
                                ? 'SELECT platform.basic_school_grading_policy($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                                : gradeSubjects
                                  ? 'SELECT platform.basic_grade_subjects($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                                  : setup
                                    ? 'SELECT platform.basic_school_setup($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                                    : exams
                                      ? 'SELECT platform.basic_exams($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                                      : daily
                                        ? 'SELECT platform.basic_daily_attendance($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                                        : fees
                                          ? 'SELECT platform.basic_fee_demands($1::uuid,$2::text,$3::jsonb,$4::text) AS value'
                                          : 'SELECT platform.basic_cash_counter($1::uuid,$2::text,$3::jsonb,$4::text) AS value',
      [session.context.sessionId, action, JSON.stringify(payload), key],
    );
    const value = rows[0]?.value;
    if (rows.length !== 1 || !value || typeof value !== 'object' || !('ok' in value))
      return fail('unavailable', 503);
    if (
      value.ok === true &&
      branding &&
      request.method === 'GET' &&
      'logoJpeg' in value &&
      value.logoJpeg !== null
    ) {
      const bytes =
        typeof value.logoJpeg === 'string'
          ? decodeCardJpeg(value.logoJpeg.replace(/\s/g, ''))
          : undefined;
      if (!bytes || !('logoSha256' in value) || typeof value.logoSha256 !== 'string')
        return fail('unavailable', 503);
      const hash = Array.from(
        new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice().buffer)),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      if (hash !== value.logoSha256) return fail('unavailable', 503);
    }
    if (value.ok === true)
      return reply(
        value,
        request.method === 'POST' && 'replayed' in value && value.replayed === false ? 201 : 200,
      );
    const reason =
      'reason' in value && typeof value.reason === 'string' ? value.reason : 'unavailable';
    return fail(
      reason,
      reason === 'session-inactive'
        ? 401
        : reason === 'permission-denied'
          ? 403
          : reason === 'scope-not-found'
            ? 404
            : reason === 'invalid'
              ? 400
              : [
                    'conflict',
                    'balance-conflict',
                    'cashier-closed',
                    'cashier-close-required',
                    'unsupported-instalments',
                    'independent-approval-required',
                    'revision-conflict',
                    'incomplete',
                    'schedule-conflict',
                    'question-exists',
                    'tenant-admin-required',
                    'existing-finance-review',
                    'linked-email-review',
                    'lifecycle-review-required',
                    'attendance-exists',
                    'draft-fees-review',
                    'expense-date-expired',
                    'attendance-review-required',
                    'salary-month-conflict',
                    'grade-publication-review',
                    'not-released',
                    'release-not-authorized',
                    'academic-term-required',
                    'pending-correction',
                    'no-change',
                    'already-revised',
                    'allocation-not-configured',
                    'invalid-allocation',
                    'invalid-policy',
                    'invalid-score',
                    'timetable-review-required',
                  ].includes(reason) ||
                  reason.startsWith('basic-fee-') ||
                  reason === 'unsupported-fee' ||
                  reason === 'opening-period-required'
                ? 409
                : 503,
    );
  } catch {
    return fail('unavailable', 503);
  }
}
