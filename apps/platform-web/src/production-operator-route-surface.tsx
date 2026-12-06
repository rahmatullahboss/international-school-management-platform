import { useEffect, useState, type ReactElement } from 'react';

import {
  loadProductionOperatorRouteRead,
  type ProductionOperatorReadRoute,
  type ProductionOperatorRouteRead,
} from './production-operator-route-read.js';
import { formatOperatorMinorAmount } from './production-operator-money.js';

export type ProductionOperatorRouteRole = 'admissions' | 'finance' | 'support';

type RouteReadState = 'authoritative-workflow' | 'authoritative-read' | 'read-service-pending';

interface ProductionOperatorRouteSpec {
  readonly role: ProductionOperatorRouteRole;
  readonly title: string;
  readonly requiredCapabilities: readonly string[];
  readonly readState: RouteReadState;
  readonly columns?: readonly string[];
}

const routeSpecs: Readonly<Record<string, ProductionOperatorRouteSpec>> = {
  '/admissions/enquiries': {
    role: 'admissions',
    title: 'Enquiry register',
    requiredCapabilities: ['admissions.enquiry.read'],
    readState: 'read-service-pending',
  },
  '/admissions/applications': {
    role: 'admissions',
    title: 'Application review register',
    requiredCapabilities: ['admissions.application.review'],
    readState: 'authoritative-workflow',
  },
  '/admissions/interviews': {
    role: 'admissions',
    title: 'সাক্ষাৎকারের সময়সূচি',
    requiredCapabilities: ['admissions.interview.manage'],
    readState: 'authoritative-read',
    columns: ['আবেদন', 'আবেদনকারী', 'সময়সূচি', 'প্যানেল', 'অবস্থা'],
  },
  '/finance/invoices': {
    role: 'finance',
    title: 'ইনভয়েস তালিকা',
    requiredCapabilities: ['finance.invoice.read'],
    readState: 'authoritative-read',
    columns: ['ইনভয়েস', 'অ্যাকাউন্ট', 'শেষ তারিখ', 'মোট', 'বকেয়া', 'অবস্থা'],
  },
  '/finance/cashier': {
    role: 'finance',
    title: 'ক্যাশিয়ার সেশন তালিকা',
    requiredCapabilities: ['finance.cash-session.manage'],
    readState: 'authoritative-read',
    columns: ['ক্যাশিয়ার', 'শুরু', 'প্রত্যাশিত নগদ', 'গণনাকৃত নগদ', 'পার্থক্য', 'অবস্থা'],
  },
  '/finance/reconciliation': {
    role: 'finance',
    title: 'Reconciliation candidates',
    requiredCapabilities: ['finance.reconciliation.write'],
    readState: 'authoritative-workflow',
  },
  '/support/tenants': {
    role: 'support',
    title: 'Tenant scope register',
    requiredCapabilities: ['platform.tenant.select'],
    readState: 'read-service-pending',
  },
  '/support/health': {
    role: 'support',
    title: 'Deployment health register',
    requiredCapabilities: ['platform.deployment-health.read', 'support.diagnostics.read'],
    readState: 'read-service-pending',
  },
  '/support/access': {
    role: 'support',
    title: 'Privileged access requests',
    requiredCapabilities: ['support.break-glass.request'],
    readState: 'authoritative-workflow',
  },
};

function grantLabel(capabilities: readonly string[], required: readonly string[]): string {
  const missing = required.filter((capability) => !capabilities.includes(capability));
  return missing.length === 0 ? 'Granted in current session' : `Missing ${missing.join(', ')}`;
}

export function isProductionOperatorRoute(pathname: string): boolean {
  return routeSpecs[pathname] !== undefined;
}

function isReadRoute(pathname: string): pathname is ProductionOperatorReadRoute {
  return (
    pathname === '/admissions/interviews' ||
    pathname === '/finance/invoices' ||
    pathname === '/finance/cashier'
  );
}

function routeRows(
  read: Extract<ProductionOperatorRouteRead, { state: 'ready' }>,
): readonly (readonly [string, readonly string[]])[] {
  if (read.route === '/admissions/interviews') {
    return read.items.map((item) => [
      item.interviewId,
      [
        item.applicationNumber,
        item.applicantName ?? 'নাম পাওয়া যায়নি',
        item.scheduledAt,
        `${item.interviewerCount} জন দায়িত্বপ্রাপ্ত`,
        item.status,
      ],
    ]);
  }
  if (read.route === '/finance/invoices') {
    return read.items.map((item) => [
      item.invoiceId,
      [
        item.invoiceNumber,
        item.accountHolderRef,
        item.dueDate,
        formatOperatorMinorAmount(item.currency, item.totalMinor),
        formatOperatorMinorAmount(item.currency, item.balanceMinor),
        item.status,
      ],
    ]);
  }
  return read.items.map((item) => [
    item.cashierSessionId,
    [
      item.cashierId,
      item.openedAt,
      formatOperatorMinorAmount(item.currency, item.expectedCashMinor),
      item.countedCashMinor === null
        ? 'এখনো গণনা হয়নি'
        : formatOperatorMinorAmount(item.currency, item.countedCashMinor),
      item.varianceMinor === null
        ? 'বন্ধ করা বাকি'
        : formatOperatorMinorAmount(item.currency, item.varianceMinor),
      item.status,
    ],
  ]);
}

function AuthoritativeRead(props: {
  readonly pathname: ProductionOperatorReadRoute;
  readonly title: string;
  readonly columns: readonly string[];
}): ReactElement {
  const [read, setRead] = useState<ProductionOperatorRouteRead>();
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    void loadProductionOperatorRouteRead(props.pathname).then((result) => {
      if (active) setRead(result);
    });
    return () => {
      active = false;
    };
  }, [props.pathname, revision]);

  const rows = read?.state === 'ready' ? routeRows(read) : [];
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleRows = rows.filter(([, cells]) =>
    cells.some((cell) => cell.toLocaleLowerCase().includes(normalizedQuery)),
  );
  const message =
    read === undefined
      ? 'অনুমোদিত তথ্য লোড হচ্ছে…'
      : read.state !== 'ready'
        ? read.message
        : rows.length === 0
          ? 'এই অ্যাকাউন্টের অনুমোদিত পরিসরে কোনো বর্তমান রেকর্ড নেই।'
          : visibleRows.length === 0
            ? 'অনুসন্ধানের সঙ্গে কোনো লোড করা রেকর্ড মেলেনি।'
            : undefined;

  return (
    <div className="operator-register__records">
      <div className="operator-register__toolbar">
        <label>
          লোড করা রেকর্ডে খুঁজুন
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            disabled={read?.state !== 'ready'}
            placeholder="এই তালিকায় খুঁজুন"
          />
        </label>
        <button
          type="button"
          disabled={read === undefined}
          onClick={() => {
            setRead(undefined);
            setRevision((current) => current + 1);
          }}
        >
          তালিকা রিফ্রেশ
        </button>
        <p role="status">
          {read?.state === 'ready'
            ? `লোড করা ${rows.length}টি রেকর্ডের মধ্যে ${visibleRows.length}টি দেখানো হচ্ছে`
            : 'যাচাইকৃত কোনো রেকর্ড লোড হয়নি'}
        </p>
      </div>
      <div
        className="operator-register__table"
        role="region"
        aria-label={`${props.title} — অনুমোদিত তালিকা`}
        aria-live="polite"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              {props.columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {message === undefined ? (
              visibleRows.map(([key, cells]) => (
                <tr key={key}>
                  {cells.map((cell, index) => (
                    <td key={index} data-label={props.columns[index]}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={props.columns.length} className="operator-register__empty">
                  {message}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ProductionOperatorRouteSurface(props: {
  readonly role: ProductionOperatorRouteRole;
  readonly pathname: string;
  readonly capabilities: readonly string[];
  readonly assurance: 'aal1' | 'aal2';
}): ReactElement | null {
  const spec = routeSpecs[props.pathname];
  if (spec === undefined || spec.role !== props.role) return null;

  const grant = grantLabel(props.capabilities, spec.requiredCapabilities);
  const granted = grant === 'Granted in current session';
  const authoritativeRead = spec.readState === 'authoritative-read' && isReadRoute(props.pathname);
  const pendingRead = spec.readState === 'read-service-pending';

  return (
    <section
      className="operator-register production-operator-route"
      aria-labelledby="production-operator-route-title"
      data-role={props.role}
      data-read-state={spec.readState}
    >
      <header className="operator-register__header">
        <h2 id="production-operator-route-title">{spec.title}</h2>
      </header>

      {authoritativeRead && granted && spec.columns !== undefined ? (
        <AuthoritativeRead
          key={props.pathname}
          pathname={props.pathname}
          title={spec.title}
          columns={spec.columns}
        />
      ) : null}

      <section className="operator-route-evidence" aria-label={`${spec.title} authority evidence`}>
        <header>
          <h3>Authority and data source</h3>
          <p>
            Signed-in server-owned scope only; the browser never substitutes pilot rows for data.
          </p>
        </header>
        <p>
          {spec.requiredCapabilities.join(' + ')} · {grant} · {props.assurance.toUpperCase()}
        </p>
        {!granted ? (
          <aside className="operator-route-evidence__notice" data-tone="error" role="alert">
            <strong>Action not granted</strong>
            <span>{grant}</span>
          </aside>
        ) : pendingRead ? (
          <aside className="operator-route-evidence__notice" data-tone="warning" role="status">
            <strong>Authoritative read service pending</strong>
            <span>
              Production records remain hidden until the approved server read is connected.
            </span>
          </aside>
        ) : (
          <aside className="operator-route-evidence__notice" data-tone="success" role="status">
            <strong>Server-owned workflow connected</strong>
            <span>
              {authoritativeRead
                ? 'Authoritative scoped database read; never falls back to pilot rows.'
                : 'Server-owned task scope keeps identifiers outside browser control.'}
            </span>
          </aside>
        )}
      </section>
    </section>
  );
}
