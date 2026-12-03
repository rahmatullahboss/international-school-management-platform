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

function readyRead(
  value: unknown,
  route: ProductionOperatorReadRoute,
): ProductionOperatorRouteRead | undefined {
  if (
    !record(value) ||
    value.schemaVersion !== 1 ||
    value.route !== route ||
    !Array.isArray(value.items) ||
    value.items.length > 25 ||
    !value.items.every(record)
  ) {
    return undefined;
  }
  const role = route === '/admissions/interviews' ? 'admissions' : 'finance';
  if (value.role !== role) return undefined;
  return {
    state: 'ready',
    role,
    route,
    items: value.items,
  } as unknown as ProductionOperatorRouteRead;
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
