import type { HttpDatabase } from '@school/database';

export type ProductionOperatorReadRoute =
  '/admissions/interviews' | '/finance/invoices' | '/finance/cashier';

export interface AdmissionsInterviewReadItem {
  readonly interviewId: string;
  readonly applicationNumber: string;
  readonly applicantName: string | null;
  readonly scheduledAt: string;
  readonly status: 'scheduled' | 'completed' | 'cancelled' | 'no-show';
  readonly interviewerCount: number;
}

export interface FinanceInvoiceReadItem {
  readonly invoiceId: string;
  readonly invoiceNumber: string;
  readonly accountHolderRef: string;
  readonly dueDate: string;
  readonly currency: string;
  readonly totalMinor: string;
  readonly balanceMinor: string;
  readonly status: string;
}

export interface FinanceCashierReadItem {
  readonly cashierSessionId: string;
  readonly cashierId: string;
  readonly openedAt: string;
  readonly currency: string;
  readonly expectedCashMinor: string;
  readonly countedCashMinor: string | null;
  readonly varianceMinor: string | null;
  readonly status: 'open' | 'closed' | 'deposited';
}

export type DatabaseOperatorRouteRead =
  | {
      readonly schemaVersion: 1;
      readonly role: 'admissions';
      readonly route: '/admissions/interviews';
      readonly items: readonly AdmissionsInterviewReadItem[];
    }
  | {
      readonly schemaVersion: 1;
      readonly role: 'finance';
      readonly route: '/finance/invoices';
      readonly items: readonly FinanceInvoiceReadItem[];
    }
  | {
      readonly schemaVersion: 1;
      readonly role: 'finance';
      readonly route: '/finance/cashier';
      readonly items: readonly FinanceCashierReadItem[];
    };

interface RouteReadRow extends Record<string, unknown> {
  readonly result: unknown;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const INTEGER_PATTERN = /^-?(?:0|[1-9][0-9]*)$/u;
const NON_NEGATIVE_INTEGER_PATTERN = /^(?:0|[1-9][0-9]*)$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boundedText(value: unknown, max = 200): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value
  );
}

function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function validateInterview(value: unknown): AdmissionsInterviewReadItem {
  if (!isRecord(value)) throw new Error('Operator route read returned an invalid interview.');
  const { interviewId, applicationNumber, applicantName, scheduledAt, status, interviewerCount } =
    value;
  if (
    typeof interviewId !== 'string' ||
    !UUID_PATTERN.test(interviewId) ||
    !boundedText(applicationNumber, 128) ||
    !(applicantName === null || boundedText(applicantName, 200)) ||
    !validTimestamp(scheduledAt) ||
    !['scheduled', 'completed', 'cancelled', 'no-show'].includes(String(status)) ||
    typeof interviewerCount !== 'number' ||
    !Number.isSafeInteger(interviewerCount) ||
    interviewerCount < 0 ||
    interviewerCount > 100
  ) {
    throw new Error('Operator route read returned an invalid interview.');
  }
  return {
    interviewId,
    applicationNumber,
    applicantName,
    scheduledAt,
    status: status as AdmissionsInterviewReadItem['status'],
    interviewerCount,
  };
}

function validateInvoice(value: unknown): FinanceInvoiceReadItem {
  if (!isRecord(value)) throw new Error('Operator route read returned an invalid invoice.');
  const {
    invoiceId,
    invoiceNumber,
    accountHolderRef,
    dueDate,
    currency,
    totalMinor,
    balanceMinor,
    status,
  } = value;
  if (
    typeof invoiceId !== 'string' ||
    !UUID_PATTERN.test(invoiceId) ||
    !boundedText(invoiceNumber, 128) ||
    !boundedText(accountHolderRef, 200) ||
    typeof dueDate !== 'string' ||
    !DATE_ONLY_PATTERN.test(dueDate) ||
    typeof currency !== 'string' ||
    !/^[A-Z]{3}$/u.test(currency) ||
    typeof totalMinor !== 'string' ||
    !NON_NEGATIVE_INTEGER_PATTERN.test(totalMinor) ||
    typeof balanceMinor !== 'string' ||
    !INTEGER_PATTERN.test(balanceMinor) ||
    !boundedText(status, 64)
  ) {
    throw new Error('Operator route read returned an invalid invoice.');
  }
  return {
    invoiceId,
    invoiceNumber,
    accountHolderRef,
    dueDate,
    currency,
    totalMinor,
    balanceMinor,
    status,
  };
}

function nullableIntegerString(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && INTEGER_PATTERN.test(value));
}

function validateCashier(value: unknown): FinanceCashierReadItem {
  if (!isRecord(value)) throw new Error('Operator route read returned an invalid cashier session.');
  const {
    cashierSessionId,
    cashierId,
    openedAt,
    currency,
    expectedCashMinor,
    countedCashMinor,
    varianceMinor,
    status,
  } = value;
  if (
    typeof cashierSessionId !== 'string' ||
    !UUID_PATTERN.test(cashierSessionId) ||
    !boundedText(cashierId, 200) ||
    !validTimestamp(openedAt) ||
    typeof currency !== 'string' ||
    !/^[A-Z]{3}$/u.test(currency) ||
    typeof expectedCashMinor !== 'string' ||
    !NON_NEGATIVE_INTEGER_PATTERN.test(expectedCashMinor) ||
    !nullableIntegerString(countedCashMinor) ||
    !nullableIntegerString(varianceMinor) ||
    !['open', 'closed', 'deposited'].includes(String(status))
  ) {
    throw new Error('Operator route read returned an invalid cashier session.');
  }
  return {
    cashierSessionId,
    cashierId,
    openedAt,
    currency,
    expectedCashMinor,
    countedCashMinor,
    varianceMinor,
    status: status as FinanceCashierReadItem['status'],
  };
}

function validateRouteRead(
  value: unknown,
  route: ProductionOperatorReadRoute,
): DatabaseOperatorRouteRead {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    value.route !== route ||
    !Array.isArray(value.items) ||
    value.items.length > 25
  ) {
    throw new Error('Operator route read returned an invalid database response.');
  }

  if (route === '/admissions/interviews' && value.role === 'admissions') {
    return {
      schemaVersion: 1,
      role: 'admissions',
      route,
      items: value.items.map(validateInterview),
    };
  }
  if (route === '/finance/invoices' && value.role === 'finance') {
    return {
      schemaVersion: 1,
      role: 'finance',
      route,
      items: value.items.map(validateInvoice),
    };
  }
  if (route === '/finance/cashier' && value.role === 'finance') {
    return {
      schemaVersion: 1,
      role: 'finance',
      route,
      items: value.items.map(validateCashier),
    };
  }
  throw new Error('Operator route read returned a role-mismatched database response.');
}

export class DatabaseOperatorRouteReadStore {
  readonly #database: HttpDatabase;

  constructor(database: HttpDatabase) {
    this.#database = database;
  }

  async resolve(
    sessionId: string,
    route: ProductionOperatorReadRoute,
  ): Promise<DatabaseOperatorRouteRead | undefined> {
    if (!UUID_PATTERN.test(sessionId)) throw new Error('sessionId must be a UUID.');
    const rows = await this.#database.query<RouteReadRow>(
      'SELECT platform.resolve_operator_route_read($1::uuid, $2::text) AS result',
      [sessionId, route],
    );
    if (rows.length !== 1 || rows[0] === undefined) {
      throw new Error('Operator route read returned an invalid database response.');
    }
    if (rows[0].result === null) return undefined;
    return validateRouteRead(rows[0].result, route);
  }
}
