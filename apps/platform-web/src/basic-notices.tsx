import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';
import { usePrintBrand } from './basic-school-branding';

const endpoint = '/auth/v1/comms/notices';

type NoticeAudience = 'all' | 'class_section' | 'boarding' | 'due_list' | 'absent_today';

const AUDIENCE_LABELS: Readonly<Record<NoticeAudience, string>> = {
  all: 'সকল অভিভাবক ও শিক্ষার্থী',
  class_section: 'নির্দিষ্ট শ্রেণি / শাখা',
  boarding: 'আবাসিক বোর্ডিং শিক্ষার্থী',
  due_list: 'বকেয়া তালিকা (Due List)',
  absent_today: 'আজকের অনুপস্থিত শিক্ষার্থী',
};

interface NoticeRecord {
  id: string;
  audience: NoticeAudience;
  audienceFilter: string;
  title: string;
  body: string;
  channel: 'whatsapp_copy' | 'sms_gateway';
  recipientCount: number;
  createdAt: string;
}

interface NoticeState {
  ok: true;
  smsGatewayConfigured: boolean;
  smsProvider?: string;
  notices: NoticeRecord[];
}

export function BasicNotices(): ReactElement {
  const { brand } = usePrintBrand();
  const [data, setData] = useState<NoticeState>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);

  const [audience, setAudience] = useState<NoticeAudience>('all');
  const [audienceFilter, setAudienceFilter] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [channel, setChannel] = useState<'whatsapp_copy' | 'sms_gateway'>('whatsapp_copy');

  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const val = await readBasicJson<NoticeState>(res);
        if (!res.ok || !val.ok) throw new Error();
        if (!controller.signal.aborted) setData(val);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setData({ ok: true, smsGatewayConfigured: false, notices: [] });
        }
      });
    return () => controller.abort();
  }, [revision]);

  const smsConfigured = data?.smsGatewayConfigured === true;
  const formattedBroadcast = `${brand?.school || 'প্রতিষ্ঠান'} · জরুরি নোটিশ\n${title.trim() ? title.trim() + '\n' : ''}${body.trim()}`;

  async function submitNotice(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current || !title.trim() || !body.trim()) return;
    if (channel === 'sms_gateway' && !smsConfigured) {
      setMessage('SMS গেটওয়ে কনফিগার করা নেই। WhatsApp ব্রডকাস্ট বা কপি ব্যবহার করুন।');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    const key = 'comms.notice.send:' + crypto.randomUUID();
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({
          action: 'publish',
          audience,
          audienceFilter: audienceFilter.trim(),
          title: title.trim(),
          body: body.trim(),
          channel,
        }),
      });
      const result = await readBasicJson<{ ok: boolean; reason?: string }>(response);
      if (response.ok && result.ok) {
        setTitle('');
        setBody('');
        setMessage(
          channel === 'sms_gateway'
            ? 'SMS গেটওয়ের মাধ্যমে নোটিশ পাঠানো হয়েছে।'
            : 'নোটিশ সংরক্ষিত হয়েছে। নিচ থেকে WhatsApp বা কপি করুন।',
        );
        setRevision((r) => r + 1);
      } else {
        setMessage(
          result.reason === 'sms-gateway-unconfigured'
            ? 'SMS গেটওয়ে কনফিগার করা নেই। WhatsApp ব্রডকাস্ট ব্যবহার করুন।'
            : 'নোটিশ সংরক্ষণ হয়নি।',
        );
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। WhatsApp কপি অপশন ব্যবহার করতে পারেন।');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="operator-register" lang="bn" aria-label="নোটিশ ও SMS/WhatsApp সেন্টার">
      <div className="management-module-header">
        <div>
          <h2>নোটিশ ও SMS / WhatsApp সেন্টার</h2>
          <p className="management-module-subtitle">
            সকল অভিভাবক, নির্দিষ্ট শ্রেণি, আবাসিক, বকেয়া বা আজকের অনুপস্থিতদের জন্য দ্রুত নোটিশ পাঠান।
          </p>
        </div>
      </div>

      {!smsConfigured ? (
        <div
          className="management-network-banner"
          data-state="pending"
          role="status"
          style={{ marginBottom: 14 }}
        >
          <div className="management-network-bar">
            <span>
              <strong>SMS গেটওয়ে কনফিগার করা নেই</strong> (BulkSMSBD / Alpha SMS / SSL Wireless API
              সিক্রেট সেট করা হয়নি)। এখনই বিনা খরচে নিচের <strong>WhatsApp ব্রডকাস্ট / কপি</strong>{' '}
              ব্যবহার করুন।
            </span>
          </div>
        </div>
      ) : null}

      <form onSubmit={(e) => void submitNotice(e)}>
        <fieldset disabled={busy}>
          <legend>নতুন নোটিশ তৈরি করুন</legend>
          <label>
            প্রাপক নির্বাচন
            <select
              value={audience}
              onChange={(e) => setAudience(e.target.value as NoticeAudience)}
            >
              {(Object.entries(AUDIENCE_LABELS) as [NoticeAudience, string][]).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {audience === 'class_section' ? (
            <label>
              শ্রেণি / শাখার নাম
              <input
                maxLength={80}
                value={audienceFilter}
                onChange={(e) => setAudienceFilter(e.target.value)}
                placeholder="যেমন: ষষ্ঠ - ক বা হিফজ বিভাগ"
              />
            </label>
          ) : null}
          <label>
            নোটিশের শিরোনাম *
            <input
              required
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="যেমন: অর্ধবার্ষিক পরীক্ষার সময়সূচি ও ফি পরিশোধ"
            />
          </label>
          <label>
            বিস্তারিত বার্তা *
            <textarea
              required
              rows={4}
              maxLength={1000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="অভিভাবকদের জন্য স্পষ্ট বাংলা বা ইংরেজি বার্তা লিখুন…"
            />
          </label>
          <label>
            পাঠানোর মাধ্যম
            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as 'whatsapp_copy' | 'sms_gateway')}
            >
              <option value="whatsapp_copy">WhatsApp ব্রডকাস্ট / কপি (তাৎক্ষণিক)</option>
              <option value="sms_gateway" disabled={!smsConfigured}>
                বাংলাদেশ SMS গেটওয়ে {!smsConfigured ? '(কনফিগার করা নেই)' : `(${data?.smsProvider})`}
              </option>
            </select>
          </label>
          <div className="basic-cash-print-actions">
            <button type="submit">নোটিশ প্রকাশ করুন</button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(formattedBroadcast)
                  .then(() => setMessage('নোটিশ বার্তা কপি হয়েছে — এখন WhatsApp গ্রুপে পেস্ট করুন।'))
                  .catch(() => setMessage('কপি করা যায়নি।'));
              }}
            >
              নোটিশ কপি করুন
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(formattedBroadcast)}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                padding: '8px 14px',
                borderRadius: 8,
                background: '#059669',
                color: '#fff',
                fontWeight: 700,
                textDecoration: 'none',
              }}
            >
              WhatsApp ব্রডকাস্ট ↗
            </a>
          </div>
        </fieldset>
      </form>

      {message ? <p role="status">{message}</p> : null}

      <h3>প্রকাশিত নোটিশ ইতিহাস</h3>
      <div className="operator-register__table">
        <table>
          <thead>
            <tr>
              <th>তারিখ</th>
              <th>প্রাপক</th>
              <th>শিরোনাম</th>
              <th>মাধ্যম</th>
            </tr>
          </thead>
          <tbody>
            {(data?.notices ?? []).map((n) => (
              <tr key={n.id}>
                <td>{n.createdAt}</td>
                <td>{AUDIENCE_LABELS[n.audience]}</td>
                <td>
                  <strong>{n.title}</strong>
                </td>
                <td>{n.channel === 'sms_gateway' ? 'SMS গেটওয়ে' : 'WhatsApp / কপি'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
