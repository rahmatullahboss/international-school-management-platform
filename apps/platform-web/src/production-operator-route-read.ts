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

export type ProductionOperatorRouteRead =
  | {
      readonly state: 'ready';
      readonly role: 'admissions';
      readonly route: '/admissions/interviews';
      readonly items: readonly AdmissionsInterviewReadItem[];
    }
  | {
      readonly state: 'ready';
      readonly role: 'finance';
      readonly route: '/finance/invoices';
      readonly items: readonly FinanceInvoiceReadItem[];
    }
  | {
      readonly state: 'ready';
      readonly role: 'finance';
      readonly route: '/finance/cashier';
      readonly items: readonly FinanceCashierReadItem[];
    }
  | {
      readonly state: 'denied' | 'unavailable';
      readonly message: string;
    };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// The database validates these records before emitting them. Validate again at the
// browser boundary so malformed/partial HTTP responses never reach table rendering.
function boundedText(value: unknown, max = 200): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value
  );
}

function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function integerString(value: unknown, allowNegative = false): value is string {
  return (
    typeof value === 'string' &&
    (allowNegative ? /^-?(?:0|[1-9][0-9]*)$/u : /^(?:0|[1-9][0-9]*)$/u).test(value)
  );
}

function validInterview(value: unknown): value is AdmissionsInterviewReadItem {
  return (
    record(value) &&
    boundedText(value.interviewId, 128) &&
    boundedText(value.applicationNumber, 128) &&
    (value.applicantName === null || boundedText(value.applicantName)) &&
    validTimestamp(value.scheduledAt) &&
    ['scheduled', 'completed', 'cancelled', 'no-show'].includes(String(value.status)) &&
    typeof value.interviewerCount === 'number' &&
    Number.isSafeInteger(value.interviewerCount) &&
    value.interviewerCount >= 0 &&
    value.interviewerCount <= 100
  );
}

function validInvoice(value: unknown): value is FinanceInvoiceReadItem {
  return (
    record(value) &&
    boundedText(value.invoiceId, 128) &&
    boundedText(value.invoiceNumber, 128) &&
    boundedText(value.accountHolderRef) &&
    typeof value.dueDate === 'string' &&
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(value.dueDate) &&
    typeof value.currency === 'string' &&
    /^[A-Z]{3}$/u.test(value.currency) &&
    integerString(value.totalMinor) &&
    integerString(value.balanceMinor, true) &&
    boundedText(value.status, 64)
  );
}

function validCashier(value: unknown): value is FinanceCashierReadItem {
  return (
    record(value) &&
    boundedText(value.cashierSessionId, 128) &&
    boundedText(value.cashierId) &&
    validTimestamp(value.openedAt) &&
    typeof value.currency === 'string' &&
    /^[A-Z]{3}$/u.test(value.currency) &&
    integerString(value.expectedCashMinor) &&
    (value.countedCashMinor === null || integerString(value.countedCashMinor, true)) &&
    (value.varianceMinor === null || integerString(value.varianceMinor, true)) &&
    ['open', 'closed', 'deposited'].includes(String(value.status))
  );
}

function readyRead(
  value: unknown,
  route: ProductionOperatorReadRoute,
): ProductionOperatorRouteRead | undefined {
  if (
    !record(value) ||
    value.schemaVersion !== 1 ||
    value.route !== route ||
    !Array.isArray(value.items) ||
    value.items.length > 25
  ) {
    return undefined;
  }
  const items: unknown[] = value.items;
  if (route === '/admissions/interviews' && value.role === 'admissions') {
    if (!items.every(validInterview)) return undefined;
    return { state: 'ready', role: 'admissions', route, items };
  }
  if (route === '/finance/invoices' && value.role === 'finance') {
    if (!items.every(validInvoice)) return undefined;
    return { state: 'ready', role: 'finance', route, items };
  }
  if (route === '/finance/cashier' && value.role === 'finance') {
    if (!items.every(validCashier)) return undefined;
    return { state: 'ready', role: 'finance', route, items };
  }
  return undefined;
}

function errorMessage(value: unknown): string | undefined {
  if (!record(value) || !record(value.error) || typeof value.error.message !== 'string') return;
  return value.error.message.length <= 200 ? value.error.message : undefined;
}

export async function loadProductionOperatorRouteRead(
  route: ProductionOperatorReadRoute,
): Promise<ProductionOperatorRouteRead> {
  try {
    const response = await fetch(
      `/auth/v1/operator/route-read?route=${encodeURIComponent(route)}`,
      { credentials: 'include', cache: 'no-store', headers: { accept: 'application/json' } },
    );
    const value: unknown = await response.json();
    if (response.ok) {
      return (
        readyRead(value, route) ?? {
          state: 'unavailable',
          message: 'The route response could not be verified.',
        }
      );
    }
    return {
      state: response.status === 403 ? 'denied' : 'unavailable',
      message: errorMessage(value) ?? 'The route data is unavailable.',
    };
  } catch {
    return { state: 'unavailable', message: 'The route data could not be reached.' };
  }
}
