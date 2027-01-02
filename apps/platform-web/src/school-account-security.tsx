import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import type { ProductionWorkspace } from './production-gateway';
import { useUiLocale } from './school-terminology';
import './school-login.css';
import { readBasicJson } from './basic-json';

function readText(fields: FormData, name: string): string {
  const value = fields.get(name);
  return typeof value === 'string' ? value : '';
}

async function security(fields: Record<string, string>): Promise<Record<string, unknown>> {
  const response = await fetch('/auth/v1/native/security', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(fields),
  });
  if (!response.ok) throw new Error('অনুরোধ সম্পন্ন হয়নি। বর্তমান পাসওয়ার্ড ও কোড যাচাই করুন।');
  return await readBasicJson<Record<string, unknown>>(response);
}
export function SchoolAccountSecurity({ workspace }: { workspace: ProductionWorkspace }) {
  const [uiLocale, setUiLocale] = useUiLocale();
  const en = uiLocale === 'en';
  const [enabled, setEnabled] = useState<boolean | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [setup, setSetup] = useState<{ secret: string; envelope: string } | undefined>(undefined);
  const [done, setDone] = useState(false);
  useEffect(() => {
    let active = true;
    void security({ action: 'status' })
      .then((value) => {
        if (active) setEnabled(value.enabled === true);
      })
      .catch(() => {
        if (active) setMessage('নিজস্ব School account-এর নিরাপত্তা সেটিংস পাওয়া যাচ্ছে না।');
      });
    return () => {
      active = false;
    };
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      const password = readText(fields, 'password');
      if (!setup) {
        const result = await security({ action: 'begin', password });
        if (typeof result.secret !== 'string' || typeof result.envelope !== 'string')
          throw new Error('Setup unavailable');
        setSetup({ secret: result.secret, envelope: result.envelope });
      } else {
        const result = await security({
          action: 'enable',
          password,
          envelope: setup.envelope,
          code: readText(fields, 'code'),
        });
        if (result.enabled !== true) throw new Error('Setup unavailable');
        setSetup(undefined);
        setEnabled(true);
        setDone(true);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'অনুরোধ ব্যর্থ হয়েছে।');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="school-login" lang={uiLocale}>
      <section className="school-login-card school-account-security-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <a className="school-login-home" href={workspace.path}>
            {en ? 'Back to dashboard' : 'ড্যাশবোর্ডে ফিরুন'}
          </a>
          <button
            type="button"
            className="school-login-home"
            style={{ background: 'transparent', border: '1px solid #cbd5e1', borderRadius: 999, padding: '4px 10px', cursor: 'pointer', fontWeight: 700 }}
            onClick={() => setUiLocale(en ? 'bn' : 'en')}
          >
            {en ? 'EN / বাং' : 'বাং / EN'}
          </button>
        </div>
        <h1>{en ? 'Account Security' : 'অ্যাকাউন্ট নিরাপত্তা'}</h1>
        <p>
          MFA ঐচ্ছিক। মূল School Owner নিজের বিদ্যালয়ের ক্যালেন্ডার MFA ছাড়াই প্রকাশ বা সংশোধন করতে
          পারেন। S05-এ নিজের বিদ্যালয়ের Grade Policy নির্বাচন ও অনুমোদিত Component Result বা
          Correction-এও মূল Owner-এর জন্য সীমিত AAL1 সুবিধা আছে। অন্য Admin বা Staff-এর বিশেষ
          অনুমোদন, অন্যান্য পরীক্ষা প্রকাশ এবং ভূমিকা/অনুমতি পরিবর্তনের মতো সংবেদনশীল কাজে AAL2
          প্রয়োজন হতে পারে।
        </p>
        {enabled === true ? (
          <p role="status">Authenticator চালু আছে।</p>
        ) : enabled === false ? (
          <>
            <p>
              Authenticator বন্ধ আছে। মূল Owner-এর ক্যালেন্ডারের জন্য MFA বাধ্যতামূলক নয়। অন্য
              Admin/Staff-এর বিশেষ কাজের ক্ষেত্রে প্রয়োজন হতে পারে। এটি নতুন অ্যাকাউন্ট তৈরি করবে না
              বা অতিরিক্ত দায়িত্ব দেবে না।
            </p>
            <form className="school-native-form" onSubmit={(event) => void submit(event)}>
              <label>
                বর্তমান পাসওয়ার্ড
                <input
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  required
                  maxLength={256}
                />
              </label>
              {setup && (
                <>
                  <p>Authenticator app-এ এই setup key যোগ করুন। কাউকে শেয়ার করবেন না।</p>
                  <code className="school-native-key">{setup.secret}</code>
                  <label>
                    ৬ সংখ্যার কোড
                    <input
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      required
                      maxLength={6}
                    />
                  </label>
                </>
              )}
              <button type="submit" className="school-login-primary" disabled={busy}>
                {busy
                  ? en
                    ? 'Processing…'
                    : 'অপেক্ষা করুন…'
                  : setup
                    ? en
                      ? 'Confirm and enable MFA'
                      : 'নিশ্চিত করে MFA চালু করুন'
                    : en
                      ? 'Set up authenticator'
                      : 'Authenticator সেটআপ করুন'}
              </button>
              {setup && (
                <button type="button" disabled={busy} onClick={() => setSetup(undefined)}>
                  {en ? 'Cancel' : 'বাতিল'}
                </button>
              )}
            </form>
          </>
        ) : null}
        {message && <p role="status">{message}</p>}
        {done && (
          <p>
            নিরাপত্তার জন্য আগের session বন্ধ করা হয়েছে। <a href="/login">আবার লগইন করুন</a> এবং
            Authenticator-এর নতুন ৬ সংখ্যার কোড ব্যবহার করুন।
          </p>
        )}
      </section>
    </main>
  );
}
export function mountSchoolAccountSecurity(workspace: ProductionWorkspace) {
  const root = document.getElementById('root');
  if (!root) throw new Error('Root element missing');
  createRoot(root).render(<SchoolAccountSecurity workspace={workspace} />);
}
