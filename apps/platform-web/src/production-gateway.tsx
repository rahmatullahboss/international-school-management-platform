import { StrictMode, Suspense, lazy, useEffect, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';

import './pilot.css';
import './styles.css';
import './school-login.css';
const NativeSchoolAccount = lazy(() =>
  import('./native-school-account.js').then((module) => ({ default: module.NativeSchoolAccount })),
);

export const PRODUCTION_WEB_HOST = 'school.ozzyl.com';
const LEGACY_PRODUCTION_WEB_HOST =
  'international-school-platform-web-production.rahmatullahzisan.workers.dev';

type ProductionRole =
  'admin' | 'teacher' | 'guardian' | 'student' | 'admissions' | 'finance' | 'support' | 'staff';

export interface ProductionWorkspace {
  readonly role: ProductionRole;
  readonly path: string;
  readonly assurance: 'aal1' | 'aal2';
  readonly expiresAt: string;
  readonly capabilities: readonly string[];
}

interface WorkspaceResponse {
  readonly schemaVersion: 1;
  readonly workspace: ProductionWorkspace;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProductionRole(value: unknown): value is ProductionRole {
  return (
    value === 'admin' ||
    value === 'teacher' ||
    value === 'guardian' ||
    value === 'student' ||
    value === 'admissions' ||
    value === 'finance' ||
    value === 'support' ||
    value === 'staff'
  );
}

function isValidExpiry(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isWorkspaceResponse(value: unknown): value is WorkspaceResponse {
  if (!isRecord(value) || value.schemaVersion !== 1 || !isRecord(value.workspace)) return false;
  return (
    isProductionRole(value.workspace.role) &&
    typeof value.workspace.path === 'string' &&
    value.workspace.path.startsWith('/') &&
    (value.workspace.assurance === 'aal1' || value.workspace.assurance === 'aal2') &&
    isValidExpiry(value.workspace.expiresAt) &&
    Array.isArray(value.workspace.capabilities) &&
    value.workspace.capabilities.every((capability) => typeof capability === 'string')
  );
}

export function isProductionWebHost(): boolean {
  const hostname = window.location.hostname;
  return hostname === PRODUCTION_WEB_HOST || hostname === LEGACY_PRODUCTION_WEB_HOST;
}

export async function resolveProductionWorkspace(): Promise<
  | { readonly state: 'current'; readonly workspace: ProductionWorkspace }
  | { readonly state: 'anonymous' }
  | { readonly state: 'unavailable' }
> {
  try {
    const response = await fetch('/auth/v1/workspace', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (response.status === 401) return { state: 'anonymous' };
    if (!response.ok) return { state: 'unavailable' };
    const value: unknown = await response.json();
    if (!isWorkspaceResponse(value)) return { state: 'unavailable' };
    return { state: 'current', workspace: value.workspace };
  } catch {
    return { state: 'unavailable' };
  }
}

type LoginReadiness = 'checking' | 'ready' | 'native' | 'unavailable';
async function checkLoginReadiness(signal: AbortSignal): Promise<LoginReadiness> {
  try {
    const native = await fetch('/auth/v1/native/readiness', {
      cache: 'no-store',
      credentials: 'include',
      signal,
    });
    if (native.ok) {
      const value: unknown = await native.json();
      if (isRecord(value) && value.schemaVersion === 1 && value.ready === true) return 'native';
    }
    const response = await fetch('/auth/v1/readiness', {
      cache: 'no-store',
      credentials: 'include',
      signal,
    });
    if (!response.ok) return 'unavailable';
    const value: unknown = await response.json();
    return isRecord(value) &&
      value.schemaVersion === 1 &&
      value.loginEnabled === true &&
      value.state === 'provider-test-ready' &&
      Array.isArray(value.missingConfiguration) &&
      value.missingConfiguration.length === 0
      ? 'ready'
      : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

// The timeout is a deadline for the pending request, not for an already-ready form.
export function startLoginReadinessCheck(onResult: (state: LoginReadiness) => void): () => void {
  const controller = new AbortController();
  let active = true;
  const timeout = setTimeout(() => {
    if (!active) return;
    active = false;
    controller.abort();
    onResult('unavailable');
  }, 10000);
  void checkLoginReadiness(controller.signal).then((next) => {
    if (!active) return;
    active = false;
    clearTimeout(timeout);
    onResult(next);
  });
  return () => {
    active = false;
    clearTimeout(timeout);
    controller.abort();
  };
}

function ProductionGate(props: {
  readonly state: 'anonymous' | 'unavailable' | 'denied';
  readonly workspace?: ProductionWorkspace;
  readonly signup?: boolean;
  readonly token?: string;
  readonly invite?: boolean;
  readonly reset?: boolean;
}): ReactElement {
  const denied = props.state === 'denied';
  const anonymous = props.state === 'anonymous';
  const [readiness, setReadiness] = useState<LoginReadiness>('checking');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!anonymous) return;
    return startLoginReadinessCheck(setReadiness);
  }, [anonymous, attempt]);
  return (
    <div className="school-login">
      <a className="school-login-back" href="/">
        ← School Platform
      </a>
      <main className="school-login-layout" id="main-content">
        <aside className="school-login-intro">
          <span className="school-login-mark" aria-hidden="true">
            S
          </span>
          <p className="school-login-eyebrow">SCHOOL MANAGEMENT</p>
          <h2>এক জায়গায় আপনার স্কুলের প্রতিদিনের কাজ।</h2>
          <p>
            Manage students, attendance, fees and school operations in your authorized workspace.
          </p>
          <div className="school-login-points">
            <span>✓ School-specific access</span>
            <span>✓ Role-based permissions</span>
            <span>✓ Secure school account</span>
          </div>
        </aside>
        <section className="school-login-card" aria-labelledby="production-gate-title">
          <p className="school-login-eyebrow">School account</p>
          <h1 id="production-gate-title">
            {denied
              ? 'This account cannot open that workspace'
              : anonymous
                ? props.reset
                  ? 'Reset school account password'
                  : props.invite
                    ? 'Accept staff invitation'
                    : props.signup
                      ? 'Create school account'
                      : 'Sign in to continue'
                : 'Production sign-in is not configured yet'}
          </h1>
          <p>
            {denied
              ? 'Workspace access is derived from your database role assignment.'
              : anonymous
                ? 'আপনার স্কুলের অনুমোদিত অ্যাকাউন্ট দিয়ে প্রবেশ করুন।'
                : 'Sign-in remains fail-closed until the identity provider is configured. Please try again later.'}
          </p>
          {anonymous && readiness === 'native' ? (
            <Suspense
              fallback={
                <p className="school-login-status" role="status">
                  লগইন ফর্ম লোড হচ্ছে…
                </p>
              }
            >
              <NativeSchoolAccount
                signup={props.signup === true}
                invite={props.invite === true}
                reset={props.reset === true}
                {...(props.token === undefined ? {} : { token: props.token })}
              />
            </Suspense>
          ) : null}
          {anonymous && readiness === 'ready' && !props.signup && !props.invite && !props.reset ? (
            <a className="school-login-primary" href="/auth/v1/login?returnTo=%2Fapp">
              Sign in with school account <span aria-hidden="true">→</span>
            </a>
          ) : null}
          {anonymous && readiness === 'checking' ? (
            <p className="school-login-status" role="status">
              Checking sign-in availability…
            </p>
          ) : null}
          {anonymous && readiness === 'unavailable' ? (
            <div className="school-login-status" role="status">
              <strong>School sign-in is not available yet.</strong>
              <p>স্কুল অ্যাকাউন্ট চালু করতে প্রশাসকের সঙ্গে যোগাযোগ করুন।</p>
              <button
                type="button"
                onClick={() => {
                  setReadiness('checking');
                  setAttempt((value) => value + 1);
                }}
              >
                Check again
              </button>
            </div>
          ) : null}
          {denied && props.workspace !== undefined ? (
            <a className="school-login-primary" href={props.workspace.path}>
              Open my authorized workspace
            </a>
          ) : null}
          <a className="school-login-home" href="/">
            Back to home
          </a>
          <p className="school-login-help">Need access? Contact your school administrator.</p>
        </section>
      </main>
    </div>
  );
}

export function mountProductionGate(
  state: 'anonymous' | 'unavailable' | 'denied',
  workspace?: ProductionWorkspace,
): void {
  const root = document.getElementById('root');
  if (root === null) throw new Error('Root element not found');
  const signup = typeof window !== 'undefined' && window.location.pathname === '/signup';
  const invite = typeof window !== 'undefined' && window.location.pathname === '/invite';
  const reset = typeof window !== 'undefined' && window.location.pathname === '/reset-password';
  const token =
    signup || invite || reset
      ? (new URLSearchParams(window.location.hash.slice(1)).get('token') ?? undefined)
      : undefined;
  if (token !== undefined)
    window.history.replaceState(
      null,
      '',
      reset ? '/reset-password' : invite ? '/invite' : '/signup',
    );
  createRoot(root).render(
    <StrictMode>
      <ProductionGate
        state={state}
        signup={signup}
        invite={invite}
        reset={reset}
        {...(token === undefined ? {} : { token })}
        {...(workspace === undefined ? {} : { workspace })}
      />
    </StrictMode>,
  );
}

export function pathBelongsToWorkspace(pathname: string, workspacePath: string): boolean {
  return pathname === workspacePath || pathname.startsWith(`${workspacePath}/`);
}
