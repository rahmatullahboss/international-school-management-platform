import { StrictMode, Suspense, lazy, useEffect, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { isCapacitorNative, nativeBearerTokenGet, resolveApiUrl } from './native-runtime';
import { useUiLocale } from './school-terminology';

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
  if (isCapacitorNative()) return true;
  const hostname = window.location.hostname;
  return hostname === PRODUCTION_WEB_HOST || hostname === LEGACY_PRODUCTION_WEB_HOST;
}

export async function resolveProductionWorkspace(): Promise<
  | { readonly state: 'current'; readonly workspace: ProductionWorkspace }
  | { readonly state: 'anonymous' }
  | { readonly state: 'unavailable' }
> {
  try {
    const bearer = await nativeBearerTokenGet();
    const response = await fetch(resolveApiUrl('/auth/v1/workspace'), {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      ...(bearer ? { headers: { authorization: `Bearer ${bearer}` } } : {}),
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

type LoginReadiness = 'checking' | 'native' | 'unavailable';
async function checkLoginReadiness(signal: AbortSignal): Promise<LoginReadiness> {
  try {
    const native = await fetch(resolveApiUrl('/auth/v1/native/readiness'), {
      cache: 'no-store',
      credentials: 'include',
      signal,
    });
    if (native.ok) {
      const value: unknown = await native.json();
      if (isRecord(value) && value.schemaVersion === 1 && value.ready === true) return 'native';
    }
    // Native school-password sign-in is canonical. Never fall back to external SSO.
    return 'unavailable';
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
  const nativeApp = isCapacitorNative();
  const [readiness, setReadiness] = useState<LoginReadiness>('checking');
  const [attempt, setAttempt] = useState(0);
  const [uiLocale, setUiLocale] = useUiLocale();
  const en = uiLocale === 'en';
  useEffect(() => {
    if (!anonymous) return;
    return startLoginReadinessCheck(setReadiness);
  }, [anonymous, attempt]);
  return (
    <div className={nativeApp ? 'school-login school-login--native' : 'school-login'} lang={uiLocale}>
      <div className="school-login-topbar">
        {nativeApp ? (
          <div className="school-login-native-brand">
            <svg width="28" height="28" viewBox="0 0 48 48" aria-hidden="true">
              <rect width="48" height="48" rx="12" fill="#047857" />
              <path d="M24 11L9 18.5L24 26L39 18.5L24 11Z" fill="#ffffff" />
              <path
                d="M14 22.5V31C14 34 18.5 36.5 24 36.5C29.5 36.5 34 34 34 31V22.5L24 27.5L14 22.5Z"
                fill="#d1fae5"
              />
            </svg>
            <strong>Ozzyl School</strong>
          </div>
        ) : (
          <a className="school-login-back" href="/">
            {en ? '← School & Madrasa Platform' : '← মূল পাতায় ফিরুন'}
          </a>
        )}
        <button
          type="button"
          className="school-login-locale-btn"
          onClick={() => setUiLocale(en ? 'bn' : 'en')}
        >
          {en ? 'EN / বাং' : 'বাং / EN'}
        </button>
      </div>
      <main className="school-login-layout" id="main-content">
        <aside className="school-login-intro">
          <div className="school-login-brand-row">
            <span className="school-login-mark" aria-hidden="true">
              <svg width="30" height="30" viewBox="0 0 48 48" fill="none">
                <path d="M24 8L6 17L24 26L42 17L24 8Z" fill="#047857" />
                <path
                  d="M13 22V32C13 35.5 18 38.5 24 38.5C30 38.5 35 35.5 35 32V22L24 27.5L13 22Z"
                  fill="#059669"
                />
                <rect x="38" y="18" width="3" height="12" rx="1.5" fill="#047857" />
              </svg>
            </span>
            <span className="school-login-brand-name">Ozzyl School</span>
          </div>
          <p className="school-login-eyebrow">
            {en ? 'SCHOOL & MADRASA PLATFORM' : 'স্কুল ও মাদ্রাসা ম্যানেজমেন্ট'}
          </p>
          <h2>
            {en
              ? 'Run your school or madrasa daily operations from one place.'
              : 'এক জায়গায় আপনার স্কুল ও মাদ্রাসার প্রতিদিনের কাজ।'}
          </h2>
          <p>
            {en
              ? 'Manage students, attendance, fees, donations, and daily accounts in your authorized workspace.'
              : 'শিক্ষার্থী, হাজিরা, ফি আদায়, অনুদান ও দৈনিক হিসাব পরিচালনা করুন আপনার অনুমোদিত ওয়ার্কস্পেসে।'}
          </p>
          <div className="school-login-points">
            <span>{en ? '✓ Institution-isolated access' : '✓ প্রতিষ্ঠানভিত্তিক সুরক্ষিত অ্যাক্সেস'}</span>
            <span>{en ? '✓ Role-based permissions' : '✓ ভূমিকাভিত্তিক অনুমতি নিয়ন্ত্রণ'}</span>
            <span>{en ? '✓ Offline-ready daily registers' : '✓ অফলাইন-সাপোর্টেড দৈনিক রেজিস্টার'}</span>
          </div>
        </aside>
        <section className="school-login-card" aria-labelledby="production-gate-title">
          <p className="school-login-eyebrow">
            {en ? 'Institution account' : 'প্রতিষ্ঠান অ্যাকাউন্ট'}
          </p>
          <h1 id="production-gate-title">
            {denied
              ? en
                ? 'This account cannot open that workspace'
                : 'এই অ্যাকাউন্ট দিয়ে উক্ত ওয়ার্কস্পেস খোলা যাবে না'
              : anonymous
                ? props.reset
                  ? en
                    ? 'Reset account credentials'
                    : 'পাসওয়ার্ড রিসেট করুন'
                  : props.invite
                    ? en
                      ? 'Accept staff invitation'
                      : 'স্টাফ আমন্ত্রণ গ্রহণ করুন'
                    : props.signup
                      ? en
                        ? 'Create institution account'
                        : 'নতুন প্রতিষ্ঠান অ্যাকাউন্ট তৈরি করুন'
                      : en
                        ? 'Sign in to continue'
                        : 'এগিয়ে যেতে লগইন করুন'
                : en
                  ? 'Production sign-in is not configured yet'
                  : 'লগইন সেবা এখনো চালু হয়নি'}
          </h1>
          <p>
            {denied
              ? en
                ? 'Workspace access is derived from your database role assignment.'
                : 'ওয়ার্কস্পেস অ্যাক্সেস আপনার নির্ধারিত ভূমিকা অনুযায়ী নিয়ন্ত্রিত।'
              : anonymous
                ? en
                  ? 'Sign in with your authorized school or madrasa account.'
                  : 'আপনার স্কুল বা মাদ্রাসার অনুমোদিত অ্যাকাউন্ট দিয়ে প্রবেশ করুন।'
                : en
                  ? 'Institution sign-in is temporarily unavailable. Please try again later.'
                  : 'লগইন সাময়িকভাবে বন্ধ রয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।'}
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
          {anonymous && readiness === 'checking' ? (
            <p className="school-login-status" role="status">
              {en ? 'Checking sign-in availability…' : 'লগইন সংযোগ যাচাই হচ্ছে…'}
            </p>
          ) : null}
          {anonymous && readiness === 'unavailable' ? (
            <div className="school-login-status" role="status">
              <strong>
                {en ? 'Sign-in is not available right now.' : 'লগইন সেবা এখন পাওয়া যাচ্ছে না।'}
              </strong>
              <p>
                {en
                  ? 'Contact your administrator to activate your institution account.'
                  : 'অ্যাকাউন্ট চালু করতে প্রতিষ্ঠানের প্রশাসকের সঙ্গে যোগাযোগ করুন।'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setReadiness('checking');
                  setAttempt((value) => value + 1);
                }}
              >
                {en ? 'Check again' : 'আবার যাচাই করুন'}
              </button>
            </div>
          ) : null}
          {!anonymous && !denied ? (
            <div className="school-login-status" role="status">
              <button type="button" onClick={() => window.location.reload()}>
                {en ? 'Retry connection' : 'আবার চেষ্টা করুন'}
              </button>
            </div>
          ) : null}
          {denied && props.workspace !== undefined ? (
            <a className="school-login-primary" href={props.workspace.path}>
              {en ? 'Open my authorized workspace' : 'আমার অনুমোদিত ওয়ার্কস্পেস খুলুন'}
            </a>
          ) : null}
          {nativeApp ? (
            <a className="school-login-gate-cta" href="/gate-scanner">
              <span>{en ? 'Open QR Gate Attendance Scanner' : 'QR গেট হাজিরা স্ক্যানার খুলুন'}</span>
              <span aria-hidden="true">→</span>
            </a>
          ) : (
            <a className="school-login-home" href="/">
              {en ? 'Back to home' : 'মূল পাতায় ফিরুন'}
            </a>
          )}
          <p className="school-login-help">
            {en
              ? 'Need access? Contact your institution administrator.'
              : 'অ্যাক্সেস প্রয়োজন? আপনার প্রতিষ্ঠানের প্রশাসকের সাথে যোগাযোগ করুন।'}
          </p>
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
