import { StrictMode, useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';

import { BasicFeeDemands } from './basic-fee-demands';
import { BasicCashCounter } from './basic-cash-counter';
import { BasicOfficeStudents } from './basic-office-students';
import { BasicExpenses } from './basic-expenses';
import { BasicStaffAttendance } from './basic-staff-attendance';
import { formatOperatorMinorAmount } from './production-operator-money';
import { ManagementShell, ManagementHome, specialistManagementLinks } from './management-shell';
import { ProductionAdmissionsLifecyclePanel } from './production-admissions-lifecycle';
import {
  ProductionOperatorRouteSurface,
  isProductionOperatorRoute,
} from './production-operator-route-surface';
import type { ProductionWorkspace } from './production-gateway';
import {
  newOperatorIdempotencyKey,
  submitProductionOperatorCommand,
  type ProductionOperatorCommandBody,
  type ProductionOperatorCommandResult,
} from './production-operator-command';
import {
  loadProductionOperatorWorkQueue,
  type ProductionOperatorWorkQueue,
} from './production-operator-work-queue';
import './operator-route-workspace.css';
import './pilot.css';
import './styles.css';

type OperatorRole = Extract<ProductionWorkspace['role'], 'admissions' | 'finance' | 'support'>;

type OperatorCommandConfig = {
  readonly command: ProductionOperatorCommandBody['command'];
  readonly permission: string;
};

const operatorConfig: Readonly<
  Record<
    OperatorRole,
    {
      readonly title: string;
      readonly description: string;
      readonly routes: readonly {
        readonly href: string;
        readonly label: string;
        readonly detail: string;
      }[];
    }
  >
> = {
  admissions: {
    title: 'Admissions workspace',
    description:
      'Review enquiries, applications and enrolment work within the current school scope.',
    routes: [
      { href: '/admissions/students', label: 'শিক্ষার্থী', detail: 'সরাসরি নিবন্ধন ও তালিকা' },
      { href: '/admissions/exams', label: 'পরীক্ষা', detail: 'পরীক্ষা ও প্রবেশপত্র' },
      {
        href: '/admissions/staff-attendance',
        label: 'কর্মচারীর হাজিরা',
        detail: 'Permission-scoped staff register',
      },
      {
        href: '/admissions/enquiries',
        label: 'Enquiries',
        detail: 'Prospective-family enquiry workflow',
      },
      {
        href: '/admissions/applications',
        label: 'Applications',
        detail: 'Application review and evidence',
      },
      {
        href: '/admissions/interviews',
        label: 'Interviews',
        detail: 'Interview scheduling and review',
      },
    ],
  },
  finance: {
    title: 'Finance and cashier workspace',
    description: 'Work with invoices, cashier sessions and reconciliation under explicit grants.',
    routes: [
      { href: '/finance/invoices', label: 'Invoices', detail: 'Invoice and statement context' },
      { href: '/finance/cashier', label: 'Cashier', detail: 'Receipt and cashier-session work' },
      {
        href: '/finance/staff-attendance',
        label: 'কর্মচারীর হাজিরা',
        detail: 'Permission-scoped staff register',
      },
      {
        href: '/finance/expenses',
        label: 'স্কুল আয়-ব্যয়',
        detail: 'Cash expense requests and daily ledger summary',
      },
      {
        href: '/finance/reconciliation',
        label: 'Reconciliation',
        detail: 'Reviewed payment matching',
      },
    ],
  },
  support: {
    title: 'Platform support workspace',
    description: 'Use tenant-scoped diagnostics and audited privileged-access requests.',
    routes: [
      {
        href: '/support/tenants',
        label: 'Tenant scope',
        detail: 'Explicit support tenant selection',
      },
      {
        href: '/support/health',
        label: 'Deployment health',
        detail: 'Approved operational diagnostics',
      },
      {
        href: '/support/access',
        label: 'Privileged access',
        detail: 'Purpose-bound AAL2 support access',
      },
    ],
  },
};

function commandConfig(role: OperatorRole, pathname: string): OperatorCommandConfig | undefined {
  if (role === 'finance' && pathname === '/finance/reconciliation') {
    return {
      command: 'finance.bank-line.reconcile',
      permission: 'finance.reconciliation.write',
    };
  }
  if (role === 'support' && pathname === '/support/access') {
    return {
      command: 'support.break-glass.request',
      permission: 'support.break-glass.request',
    };
  }
  return undefined;
}

function formString(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

function resultMessage(result: ProductionOperatorCommandResult): ReactElement {
  if (result.state === 'accepted') {
    return (
      <div className="pilot-demo-note" role="status">
        <strong>{result.replayed ? 'Existing receipt verified' : 'Command accepted'}</strong>
        <span>Command {result.commandId}</span>
        <span>Evidence {result.evidenceId}</span>
        <span>{new Date(result.acceptedAt).toLocaleString()}</span>
      </div>
    );
  }
  if (result.state === 'rejected') {
    return (
      <div className="pilot-demo-note" role="alert">
        <strong>{result.message}</strong>
        <span>Code: {result.code}</span>
        {result.requiredAssurance === 'aal2' ? (
          <span>Fresh AAL2 authentication is required before this privileged request.</span>
        ) : null}
        {result.currentVersion === undefined ? null : (
          <span>Current record version: {result.currentVersion}</span>
        )}
      </div>
    );
  }
  return (
    <div className="pilot-demo-note" role="alert">
      <strong>Command unavailable</strong>
      <span>{result.message}</span>
    </div>
  );
}

function queueMessage(queue: ProductionOperatorWorkQueue | undefined): ReactElement {
  if (queue === undefined) {
    return (
      <div className="pilot-demo-note" role="status">
        <strong>Loading current work queue…</strong>
        <span>Only database-owned candidates in the signed-in scope will be shown.</span>
      </div>
    );
  }
  if (queue.state !== 'ready') {
    return (
      <div className="pilot-demo-note" role="alert">
        <strong>Work queue unavailable</strong>
        <span>{queue.message}</span>
      </div>
    );
  }
  if (queue.items.length === 0) {
    return (
      <div className="pilot-demo-note" role="status">
        <strong>No current candidates</strong>
        <span>There is no eligible work in the current database-owned scope.</span>
      </div>
    );
  }
  return <></>;
}

function workQueueList(queue: ProductionOperatorWorkQueue | undefined): ReactElement | null {
  if (queue?.state !== 'ready' || queue.role !== 'finance' || queue.items.length === 0) return null;
  return (
    <section className="pilot-work-queue" aria-labelledby="production-work-queue-title">
      <div>
        <p>Current database work</p>
        <h3 id="production-work-queue-title">Work queue</h3>
        <span>Only candidates returned for the signed-in tenant and campus are actionable.</span>
      </div>
      <ol>
        {queue.items.map((candidate) => (
          <li key={`${candidate.bankStatementLineId}:${candidate.paymentId}`}>
            <div>
              <strong>{candidate.bookingDate}</strong>
              <span>Payment received {new Date(candidate.paymentReceivedAt).toLocaleString()}</span>
            </div>
            <span className="pilot-status">Ready to match</span>
            <span>{formatOperatorMinorAmount(candidate.currency, candidate.amountMinor)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function OperatorCommandPanel(props: {
  readonly role: OperatorRole;
  readonly pathname: string;
  readonly capabilities: readonly string[];
}): ReactElement | null {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ProductionOperatorCommandResult>();
  const [workQueue, setWorkQueue] = useState<ProductionOperatorWorkQueue>();
  const config = commandConfig(props.role, props.pathname);
  const command = config?.command;
  const permission = config?.permission;
  const allowed = permission !== undefined && props.capabilities.includes(permission);
  const needsWorkQueue = command === 'finance.bank-line.reconcile';

  useEffect(() => {
    let cancelled = false;
    if (!allowed || !needsWorkQueue) {
      setWorkQueue(undefined);
      return () => {
        cancelled = true;
      };
    }
    setWorkQueue(undefined);
    void loadProductionOperatorWorkQueue().then((queue) => {
      if (!cancelled) setWorkQueue(queue);
    });
    return () => {
      cancelled = true;
    };
  }, [allowed, needsWorkQueue, props.pathname, props.role]);

  if (config === undefined || command === undefined || permission === undefined) return null;

  if (!allowed) {
    return (
      <section className="pilot-demo-note" aria-labelledby="operator-command-title">
        <strong id="operator-command-title">Action not granted</strong>
        <span>The current database role does not grant {permission}.</span>
      </section>
    );
  }

  const queueReadyForCommand =
    !needsWorkQueue ||
    (workQueue?.state === 'ready' && workQueue.role === 'finance' && workQueue.items.length > 0);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    let body: ProductionOperatorCommandBody;

    if (command === 'finance.bank-line.reconcile') {
      if (workQueue?.state !== 'ready' || workQueue.role !== 'finance') return;
      const candidateKey = formString(form, 'candidate');
      const candidate = workQueue.items.find(
        (item) => `${item.bankStatementLineId}:${item.paymentId}` === candidateKey,
      );
      if (candidate === undefined) {
        setResult({
          state: 'unavailable',
          message: 'The selected reconciliation candidate is no longer in the current work queue.',
        });
        return;
      }
      body = {
        command,
        bankStatementLineId: candidate.bankStatementLineId,
        paymentId: candidate.paymentId,
        reason: formString(form, 'reason'),
      };
    } else if (command === 'support.break-glass.request') {
      body = {
        command,
        reason: formString(form, 'reason'),
        requestedMinutes: Number(formString(form, 'requestedMinutes')),
      };
    } else {
      return;
    }

    setPending(true);
    setResult(undefined);
    const nextResult = await submitProductionOperatorCommand(
      body,
      newOperatorIdempotencyKey(command),
    );
    setResult(nextResult);
    if (nextResult.state === 'accepted' && needsWorkQueue) {
      setWorkQueue(await loadProductionOperatorWorkQueue());
    }
    setPending(false);
  };

  return (
    <section className="pilot-coverage" aria-labelledby="operator-command-title">
      <div className="pilot-section-heading">
        <p>Reviewed database command</p>
        <h2 id="operator-command-title">
          {command === 'finance.bank-line.reconcile'
            ? 'Reconcile bank statement line'
            : 'Request privileged support access'}
        </h2>
        <span>
          The browser cannot choose tenant, campus, account, session or correlation scope.
          Admissions and Finance candidates are also loaded from the current server-owned database
          scope.
        </span>
      </div>
      {needsWorkQueue && !queueReadyForCommand ? queueMessage(workQueue) : null}
      {queueReadyForCommand ? workQueueList(workQueue) : null}
      <form className="pilot-demo-note" onSubmit={(event) => void submit(event)}>
        {command === 'finance.bank-line.reconcile' ? (
          <>
            <label>
              Current reconciliation candidate
              <select name="candidate" required defaultValue="" disabled={!queueReadyForCommand}>
                <option value="" disabled>
                  Select an eligible bank-line/payment pair
                </option>
                {workQueue?.state === 'ready' && workQueue.role === 'finance'
                  ? workQueue.items.map((candidate) => (
                      <option
                        key={`${candidate.bankStatementLineId}:${candidate.paymentId}`}
                        value={`${candidate.bankStatementLineId}:${candidate.paymentId}`}
                      >
                        {candidate.bookingDate} · {candidate.currency} {candidate.amountMinor} minor
                        units
                      </option>
                    ))
                  : null}
              </select>
            </label>
            <label>
              Reconciliation reason
              <textarea name="reason" minLength={8} maxLength={500} required />
            </label>
          </>
        ) : (
          <>
            <label>
              Purpose
              <textarea name="reason" minLength={8} maxLength={500} required />
            </label>
            <label>
              Requested minutes
              <input
                name="requestedMinutes"
                type="number"
                min="5"
                max="30"
                step="1"
                defaultValue="15"
                required
              />
            </label>
            <span>Support access remains pending and requires fresh AAL2 authorization.</span>
          </>
        )}
        <button type="submit" disabled={pending || !queueReadyForCommand}>
          {pending ? 'Submitting…' : 'Submit reviewed command'}
        </button>
      </form>
      {result === undefined ? null : resultMessage(result)}
    </section>
  );
}

export function ProductionOperatorPortal(props: {
  readonly workspace: ProductionWorkspace;
  readonly pathname: string;
  readonly embedded?: boolean;
}): ReactElement {
  const role = props.workspace.role as OperatorRole;
  const config = operatorConfig[role];
  const active = config.routes.find((route) => route.href === props.pathname);
  const signOut = (): void => {
    void fetch('/auth/v1/logout', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope: 'current' }),
    }).finally(() => window.location.assign('/'));
  };

  const content = (
    <>
      {role !== 'support' &&
      props.pathname.endsWith('/staff-attendance') &&
      props.workspace.capabilities.some(
        (c) => c === 'hr.attendance.manage' || c === 'hr.attendance.correct',
      ) ? (
        <BasicStaffAttendance />
      ) : null}
      {role === 'finance' &&
      props.pathname === '/finance/expenses' &&
      props.workspace.capabilities.some((c) =>
        [
          'billing.expense.write',
          'billing.expense.approve',
          'school.basic.finance.setup',
          'hr.salary.write',
          'hr.salary.approve',
        ].includes(c),
      ) ? (
        <BasicExpenses />
      ) : null}
      {role === 'admissions' && props.pathname === '/admissions/students' ? (
        props.workspace.capabilities.includes('sis.office.register') ? (
          <BasicOfficeStudents />
        ) : (
          <p>শিক্ষার্থী নিবন্ধনের অনুমতি নেই।</p>
        )
      ) : null}
      {role === 'finance' &&
      props.pathname === '/finance/cashier' &&
      props.workspace.capabilities.includes('billing.payment.verify') ? (
        <BasicCashCounter
          capabilities={props.workspace.capabilities}
          assurance={props.workspace.assurance}
        />
      ) : null}
      {role === 'finance' &&
      props.pathname === '/finance/invoices' &&
      props.workspace.capabilities.some((capability) =>
        [
          'billing.fee.write',
          'billing.invoice.write',
          'billing.invoice.post',
          'billing.opening-balance.write',
        ].includes(capability),
      ) ? (
        <BasicFeeDemands
          capabilities={props.workspace.capabilities}
          assurance={props.workspace.assurance}
          cashierHref="/finance/cashier"
        />
      ) : null}
      {isProductionOperatorRoute(props.pathname) ? (
        <ProductionOperatorRouteSurface
          role={role}
          pathname={props.pathname}
          capabilities={props.workspace.capabilities}
          assurance={props.workspace.assurance}
        />
      ) : null}
      {role === 'admissions' && props.pathname === '/admissions/applications' ? (
        <ProductionAdmissionsLifecyclePanel capabilities={props.workspace.capabilities} />
      ) : (
        <OperatorCommandPanel
          role={role}
          pathname={props.pathname}
          capabilities={props.workspace.capabilities}
        />
      )}
      <details className="pilot-demo-note" data-secondary-context="true">
        <summary>
          <strong>Access & security</strong>
          <span>
            {props.workspace.assurance.toUpperCase()} · {props.workspace.capabilities.length}{' '}
            current database grants
          </span>
        </summary>
        <p>
          Permission details are secondary context. Task controls above remain constrained by the
          signed-in database role, current assurance and server-owned scope.
        </p>
        <ul aria-label="Current database grants">
          {props.workspace.capabilities.map((capability) => (
            <li key={capability}>{capability}</li>
          ))}
        </ul>
      </details>
    </>
  );
  if (props.embedded && role !== 'support') {
    return (
      <>
        <h1>{active?.label ?? config.title}</h1>
        {content}
      </>
    );
  }
  if (role !== 'support') {
    const links = specialistManagementLinks(role, props.workspace.capabilities);
    const home = '/' + role;
    return (
      <ManagementShell
        home={home}
        path={props.pathname}
        role={role === 'finance' ? 'হিসাব অফিস' : 'স্কুল অফিস'}
        links={links}
        signOut={signOut}
      >
        {props.pathname === home ? (
          <ManagementHome
            home={home}
            links={links}
            capabilities={props.workspace.capabilities}
            assurance={props.workspace.assurance}
          />
        ) : (
          <>
            <h1>{active?.label ?? config.title}</h1>
            {content}
          </>
        )}
      </ManagementShell>
    );
  }
  return (
    <div className="pilot-entry operator-entry" data-role={role}>
      <header className="pilot-entry__masthead">
        <div>
          <p className="pilot-kicker">Production workspace</p>
          <h1>{active?.label ?? config.title}</h1>
          <p>{active?.detail ?? config.description}</p>
        </div>
        <div className="pilot-entry__status">
          <strong>{role}</strong>
          <span>
            {props.workspace.assurance.toUpperCase()} · {props.workspace.capabilities.length}{' '}
            current grants
          </span>
          <button type="button" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>
      <main className="pilot-entry__main" id="main-content" tabIndex={-1}>
        <nav className="pilot-actions" aria-label={`${config.title} navigation`}>
          {config.routes
            .filter(
              (route) =>
                !route.href.endsWith('/staff-attendance') ||
                props.workspace.capabilities.some(
                  (c) => c === 'hr.attendance.manage' || c === 'hr.attendance.correct',
                ),
            )
            .map((route) => (
              <a
                href={route.href}
                key={route.href}
                aria-current={route.href === props.pathname ? 'page' : undefined}
              >
                {route.label}
              </a>
            ))}
        </nav>
        {content}
      </main>
    </div>
  );
}

export function mountProductionOperatorPortal(
  workspace: ProductionWorkspace,
  pathname: string,
): void {
  const root = document.getElementById('root');
  if (root === null) throw new Error('Root element not found');
  createRoot(root).render(
    <StrictMode>
      <ProductionOperatorPortal workspace={workspace} pathname={pathname} />
    </StrictMode>,
  );
}
