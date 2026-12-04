import { ManagementReadStatus } from './management-read-status';
import { readBasicJson } from './basic-json';
import { useEffect, useRef, useState, type ReactElement, type FormEvent } from 'react';
const endpoint = '/auth/v1/school/finance-setup';
type State = {
  ok: true;
  date: string;
  eligible: boolean;
  empty: boolean;
  ready: boolean;
  bookCount: number;
  openingCutover: string | null;
  lastPeriod: {
    id: string;
    startsOn: string;
    endsOn: string;
    status: string;
    nextStartsOn: string;
  } | null;
};
export function BasicFinanceSetup(): ReactElement {
  const [data, setData] = useState<State>();
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ body: string; key: string } | undefined>(undefined);
  const running = useRef(false);
  useEffect(() => {
    const c = new AbortController();
    setLoading(true);
    setReadError('');
    void fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: c.signal })
      .then(async (r) => {
        const v = await readBasicJson<State>(r);
        if (!r.ok || !v.ok)
          throw Error(
            r.status === 403
              ? 'অর্থ হিসাব সেটআপের পৃথক অনুমতি ও উচ্চতর যাচাই প্রয়োজন।'
              : 'হিসাব সেটআপ পাওয়া যায়নি।',
          );
        if (!c.signal.aborted) setData(v);
      })
      .catch((e: unknown) => {
        if (!c.signal.aborted) {
          setData(undefined);
          setReadError(e instanceof Error ? e.message : 'তথ্য পাওয়া যায়নি।');
        }
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => c.abort();
  }, [version]);
  async function save(body: string) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const key = pending.current?.key ?? 'finance-setup:' + crypto.randomUUID();
    pending.current = { body, key };
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const v = await readBasicJson<{ ok: boolean; reason?: string }>(r);
      if (r.ok && v.ok) {
        pending.current = undefined;
        setVersion((x) => x + 1);
        setMessage('হিসাব সেটআপ সংরক্ষিত হয়েছে। কোনো লেনদেন তৈরি হয়নি।');
      } else {
        if (r.status >= 400 && r.status < 500) pending.current = undefined;
        setMessage(
          v.reason === 'existing-finance-review'
            ? 'বিদ্যমান হিসাব পরিবর্তন করা হয়নি। পর্যালোচনা প্রয়োজন।'
            : 'সেটআপ হয়নি; তথ্য ও অনুমতি যাচাই করুন।',
        );
      }
    } catch {
      setMessage('আগের অনুরোধ পুনরায় যাচাই করুন।');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading || pending.current || !data?.eligible || !data.empty) return;
    const body = JSON.stringify({
      action: 'bootstrap',
      ...Object.fromEntries(new FormData(e.currentTarget)),
    });
    if (
      window.confirm(
        'নতুন স্কুলের জন্য প্রাথমিক হিসাব কাঠামো তৈরি করবেন? কোনো বিদ্যমান হিসাব পরিবর্তন বা টাকা জমা হবে না।',
      )
    )
      void save(body);
  }
  return (
    <section>
      <h3>প্রাথমিক অর্থ হিসাব সেটআপ</h3>
      <p>
        নতুন স্কুলের জন্য নগদ, প্রাপ্য, অবণ্টিত আদায়, ফি আয় ও উদ্বোধনী ইকুইটি হিসাব। আগে থেকেই হিসাব
        থাকলে স্বয়ংক্রিয়ভাবে পরিবর্তন করা হবে না।
      </p>
      <button
        type="button"
        disabled={loading || busy || !!pending.current}
        onClick={() => setVersion((x) => x + 1)}
      >
        যাচাই করুন
      </button>
      <ManagementReadStatus
        loading={loading}
        error={readError}
        onRetry={loading || busy || !!pending.current ? undefined : () => setVersion((x) => x + 1)}
      />
      {data ? (
        <>
          <p>
            {data.ready
              ? 'ক্যাশ কাউন্টার পোস্টিং ও নম্বর সিরিজ প্রস্তুত'
              : data.empty
                ? 'নতুন হিসাব কাঠামো প্রয়োজন'
                : 'বিদ্যমান হিসাব পর্যালোচনা প্রয়োজন'}
          </p>
          {data.eligible && data.empty ? (
            <form onSubmit={submit}>
              <fieldset disabled={loading || busy || !!pending.current}>
                <label>
                  হিসাবকাল শুরু
                  <input
                    name="startsOn"
                    type="date"
                    defaultValue={data.date.slice(0, 4) + '-01-01'}
                    required
                  />
                </label>
                <label>
                  হিসাবকাল শেষ
                  <input
                    name="endsOn"
                    type="date"
                    defaultValue={data.date.slice(0, 4) + '-12-31'}
                    required
                  />
                </label>
                <label>
                  পুরনো বকেয়া কাটওভার (ঐচ্ছিক, মাসের প্রথম দিন)
                  <input name="openingCutover" type="date" />
                </label>
                {[
                  ['invoicePrefix', 'ইনভয়েস', 'INV-'],
                  ['receiptPrefix', 'রশিদ', 'RC-'],
                  ['refundPrefix', 'ফেরত', 'RF-'],
                ].map(([n, l, p]) => (
                  <label key={n}>
                    {l} নম্বরের উপসর্গ
                    <input name={n} defaultValue={p} required maxLength={20} />
                  </label>
                ))}
                <button type="submit">হিসাব কাঠামো তৈরি</button>
              </fieldset>
            </form>
          ) : null}
          {data.eligible && data.lastPeriod ? (
            <form
              key={data.lastPeriod.id}
              onSubmit={(e) => {
                e.preventDefault();
                if (pending.current || busy || !data.lastPeriod) return;
                const v = Object.fromEntries(new FormData(e.currentTarget));
                if (window.confirm('পরবর্তী হিসাবকাল তৈরি করবেন? পুরোনো হিসাব অপরিবর্তিত থাকবে।'))
                  void save(
                    JSON.stringify({
                      action: 'extend-period',
                      expectedLastPeriodId: data.lastPeriod.id,
                      ...v,
                    }),
                  );
              }}
            >
              <fieldset disabled={loading || busy || !!pending.current}>
                <legend>পরবর্তী হিসাবকাল</legend>
                <p>
                  সর্বশেষ হিসাবকাল: {data.lastPeriod.startsOn} – {data.lastPeriod.endsOn}
                </p>
                <p>নতুন হিসাবকাল শুরু: {data.lastPeriod.nextStartsOn}</p>
                <label>
                  শেষ তারিখ
                  <input name="endsOn" type="date" min={data.lastPeriod.nextStartsOn} required />
                </label>
                <label>
                  কারণ
                  <input name="reason" required minLength={8} maxLength={500} />
                </label>
                <button type="submit">পরবর্তী হিসাবকাল তৈরি</button>
              </fieldset>
            </form>
          ) : null}
          {data.openingCutover ? <p>অনুমোদিত বকেয়া কাটওভার: {data.openingCutover}</p> : null}
        </>
      ) : null}
      <p role="status">{message}</p>
      {pending.current && !busy ? (
        <button
          type="button"
          onClick={() => {
            if (pending.current) void save(pending.current.body);
          }}
        >
          আগের অনুরোধ পুনরায় যাচাই
        </button>
      ) : null}
    </section>
  );
}
