import { useEffect, useState, type FormEvent, type ReactElement } from 'react';

type Fields = Record<string, string>;

async function post(action: string, fields: Fields): Promise<Record<string, unknown>> {
  const response = await fetch(`/auth/v1/native/${action}`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(fields),
  });
  const value = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const code = (value.error as { code?: string } | undefined)?.code;
    throw new Error(
      code === 'mfa-required'
        ? 'mfa-required'
        : code === 'invalid-code'
          ? 'Authenticator code is invalid or expired.'
          : response.status === 429
            ? 'Too many requests. Try again later.'
            : 'Request could not be completed. Check your details or try again.',
    );
  }
  return value;
}

export function NativeSchoolAccount({
  signup,
  token,
  invite = false,
  reset = false,
}: {
  signup: boolean;
  token?: string;
  invite?: boolean;
  reset?: boolean;
}): ReactElement {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [verified, setVerified] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [created, setCreated] = useState(false);
  const [existing, setExisting] = useState(false);
  const [schools, setSchools] = useState<
    { tenantId: string; campusId?: string; name: string; campus?: string }[]
  >([]);
  useEffect(() => {
    if (!token) return;
    let active = true;
    setBusy(true);
    void post(reset ? 'reset-enrollment' : invite ? 'invite-enrollment' : 'enrollment', { token })
      .then((value) => {
        if (active && value.existing === true) setExisting(true);
        if (active) {
          setVerified(true);
          setMfaRequired(value.mfaRequired === true);
        }
      })
      .catch(() => {
        if (active) setMessage('Verification link is invalid or expired. Request a new link.');
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [token, invite, reset]);
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(
      Array.from(new FormData(event.currentTarget), ([name, value]) => [
        name,
        typeof value === 'string' ? value : '',
      ]),
    );
    setBusy(true);
    setMessage('');
    try {
      if (token) {
        await post(reset ? 'reset-complete' : invite ? 'invite-complete' : 'complete', {
          token,
          password: fields.password ?? '',
          code: fields.code ?? '',
        });
        setCreated(true);
        setMessage(
          reset
            ? 'Password reset. Sign in with your new password.'
            : 'Account created or linked. Sign in to continue.',
        );
      } else if (signup || reset) {
        await post(reset ? 'reset-request' : 'signup', fields);
        setMessage(
          'If this address is eligible, a verification link will arrive by email. Check your inbox and spam folder.',
        );
      } else {
        const [tenantId, campusId] = (fields.school ?? '').split('|');
        const result = await post('login', {
          ...fields,
          ...(tenantId ? { tenantId } : {}),
          ...(campusId ? { campusId } : {}),
        });
        if (result.selectionRequired === true && Array.isArray(result.schools)) {
          setSchools(result.schools as typeof schools);
          setMessage(
            'আপনার স্কুল নির্বাচন করে আবার Sign in করুন। প্রয়োজনে নতুন authenticator code ব্যবহার করুন।',
          );
        } else if (result.authenticated === true) window.location.assign('/app');
        else throw new Error('Sign-in unavailable.');
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'mfa-required') {
        setMfaRequired(true);
        setMessage('আপনার অ্যাকাউন্টে MFA চালু আছে। Authenticator code দিন।');
      } else setMessage(error instanceof Error ? error.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="school-native-account">
      {created ? (
        <a className="school-login-primary" href="/login">
          Sign in / লগইন করুন
        </a>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="school-native-form">
          {token ? (
            <>
              <p>
                {reset
                  ? 'নতুন পাসওয়ার্ড দিন।'
                  : existing
                    ? 'আপনার বর্তমান অ্যাকাউন্টের পাসওয়ার্ড ব্যবহার করুন।'
                    : 'ইমেইল যাচাই হয়েছে। অ্যাকাউন্টের পাসওয়ার্ড দিন।'}
              </p>
              <label>
                নতুন পাসওয়ার্ড / Password
                <input
                  type="password"
                  name="password"
                  autoComplete={existing ? 'current-password' : 'new-password'}
                  minLength={existing ? 1 : 8}
                  maxLength={256}
                  required
                />
              </label>
              {!existing && <small>কমপক্ষে ৮ অক্ষরের পাসওয়ার্ড দিন।</small>}
              {mfaRequired && (
                <label>
                  Authenticator code
                  <input
                    name="code"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                  />
                </label>
              )}
            </>
          ) : (
            <>
              {signup && (
                <>
                  <label>
                    School name / স্কুলের নাম
                    <input name="schoolName" autoComplete="organization" required maxLength={160} />
                  </label>
                  <label>
                    Owner name / মালিকের নাম
                    <input name="ownerName" autoComplete="name" required maxLength={160} />
                  </label>
                </>
              )}
              <label>
                Email / ইমেইল
                <input type="email" name="email" autoComplete="username" required maxLength={254} />
              </label>
              {!signup && !reset && (
                <>
                  {schools.length > 0 && (
                    <label>
                      School / স্কুল
                      <select name="school" required defaultValue="">
                        <option value="" disabled>
                          স্কুল নির্বাচন করুন
                        </option>
                        {schools.map((s) => (
                          <option
                            key={s.tenantId + '|' + (s.campusId ?? '')}
                            value={s.tenantId + '|' + (s.campusId ?? '')}
                          >
                            {s.name}
                            {s.campus ? ' — ' + s.campus : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Password / পাসওয়ার্ড
                    <input
                      type="password"
                      name="password"
                      autoComplete="current-password"
                      required
                      maxLength={256}
                    />
                  </label>
                  {mfaRequired && (
                    <label>
                      Authenticator code
                      <input
                        name="code"
                        inputMode="numeric"
                        pattern="[0-9]{6}"
                        autoComplete="one-time-code"
                        maxLength={6}
                        required
                      />
                    </label>
                  )}
                </>
              )}
            </>
          )}
          <button
            className="school-login-primary"
            type="submit"
            disabled={busy || (!!token && !verified)}
          >
            {busy
              ? 'Processing…'
              : token
                ? reset
                  ? 'Reset password'
                  : invite
                    ? 'Accept invitation'
                    : 'Create verified account'
                : signup || reset
                  ? 'Send verification email'
                  : 'Sign in'}
          </button>
        </form>
      )}
      {message && (
        <p className="school-login-status" role="status">
          {message}
        </p>
      )}
      {!token && !created && (
        <a className="school-login-home" href={signup || reset ? '/login' : '/signup'}>
          {signup || reset
            ? 'Already have an account? Sign in'
            : 'Create School Account / নতুন স্কুল নিবন্ধন'}
        </a>
      )}
      {!token && !created && !signup && !reset && (
        <a className="school-login-home" href="/reset-password">
          Forgot password?
        </a>
      )}
    </div>
  );
}
