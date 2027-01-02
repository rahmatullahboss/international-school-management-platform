import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';
import { isCapacitorNative, resolveAndroidApkDownloadUrl } from './native-runtime';
import { buildQrSvgData } from './qr-svg';
import './gate-scanner.css';

const endpoint = '/auth/v1/attendance/gate-kiosks';

interface GateKioskItem {
  readonly kioskId: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly revokedAt: string | null;
  readonly lastSeenAt: string | null;
  readonly createdAt: string;
}

interface KioskListResponse {
  readonly ok: true;
  readonly kiosks: readonly GateKioskItem[];
}

interface KioskCreateResponse {
  readonly ok: true;
  readonly kiosk: GateKioskItem;
  readonly pairingUrl: string;
  readonly token: string;
}

export function BasicGateKiosks(): ReactElement {
  const [kiosks, setKiosks] = useState<readonly GateKioskItem[]>([]);
  const [label, setLabel] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [createdPairing, setCreatedPairing] = useState<{
    readonly label: string;
    readonly pairingUrl: string;
  } | null>(null);

  const loadKiosks = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(endpoint, { credentials: 'include', cache: 'no-store' });
      const data = await readBasicJson<KioskListResponse & { ok: boolean }>(response);
      if (response.ok && data.ok && Array.isArray(data.kiosks)) {
        setKiosks(data.kiosks);
      } else {
        setMessage('গেট স্ক্যানারের তালিকা পাওয়া যায়নি।');
      }
    } catch {
      setMessage('গেট স্ক্যানারের তালিকা লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKiosks();
  }, [loadKiosks]);

  const pairingQr = useMemo(() => {
    if (!createdPairing) return null;
    try {
      return buildQrSvgData(createdPairing.pairingUrl, 4);
    } catch {
      return null;
    }
  }, [createdPairing]);

  async function handleCreate(event: FormEvent): Promise<void> {
    event.preventDefault();
    const trimmed = label.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `gate-kiosk-create:${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ action: 'create', label: trimmed }),
      });
      const data = await readBasicJson<KioskCreateResponse & { ok: boolean }>(response);
      if (response.ok && data.ok && data.pairingUrl) {
        setLabel('');
        setCreatedPairing({ label: trimmed, pairingUrl: data.pairingUrl });
        setMessage('নতুন গেট স্ক্যানার লিংক তৈরি হয়েছে। নিচের QR বা লিংকটি সংরক্ষণ করুন।');
        await loadKiosks();
      } else {
        setMessage('গেট স্ক্যানার তৈরি করা যায়নি।');
      }
    } catch {
      setMessage('সংযোগ সমস্যা হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setBusy(false);
    }
  }

  async function handleAction(kioskId: string, action: 'toggle' | 'revoke', enabled?: boolean): Promise<void> {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `gate-kiosk-${action}:${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ action, kioskId, enabled }),
      });
      const data = await readBasicJson<{ ok: boolean }>(response);
      if (response.ok && data.ok) {
        setMessage(action === 'revoke' ? 'গেট লিংক স্থায়ীভাবে বাতিল করা হয়েছে।' : 'গেটের অবস্থা হালনাগাদ হয়েছে।');
        await loadKiosks();
      } else {
        setMessage('অবস্থা পরিবর্তন করা যায়নি।');
      }
    } catch {
      setMessage('সংযোগ সমস্যা হয়েছে।');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="operator-register gate-kiosk-manager" lang="bn">
      <header>
        <h3>জিরো-হার্ডওয়্যার QR গেট স্ক্যানার</h3>
        <p>
          যেকোনো অ্যান্ড্রয়েড ফোন বা ব্রাউজারকে স্কুল গেটের হাজিরা স্ক্যানারে রূপান্তর করুন। প্রতিটি
          গেটের জন্য আলাদা লিংক তৈরি ও প্রয়োজনে ১ ক্লিকে বাতিল করা যাবে।
        </p>
        {!isCapacitorNative() ? (
          <p>
            <a
              href={resolveAndroidApkDownloadUrl()}
              download="ozzyl-school-android.apk"
              rel="noopener noreferrer"
            >
              অ্যান্ড্রয়েড অ্যাপ ডাউনলোড করুন (APK) ↓
            </a>
          </p>
        ) : null}
      </header>

      <form className="gate-kiosk-create-form" onSubmit={(e) => void handleCreate(e)}>
        <label>
          গেটের নাম
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="যেমন: প্রধান গেট, ছাত্রী গেট"
            maxLength={60}
            required
          />
        </label>
        <button type="submit" disabled={busy || !label.trim()}>
          নতুন গেট লিংক তৈরি করুন
        </button>
      </form>

      {createdPairing ? (
        <div className="gate-kiosk-pairing-box" role="region" aria-label="গেট পেয়ারিং কোড">
          {pairingQr ? (
            <div className="gate-kiosk-pairing-qr">
              <svg viewBox={pairingQr.viewBox} role="img" aria-label="গেট পেয়ারিং QR কোড">
                <rect width={pairingQr.size} height={pairingQr.size} fill="#ffffff" />
                <path d={pairingQr.path} fill="#000000" />
              </svg>
            </div>
          ) : null}
          <div>
            <strong>{createdPairing.label} — পেয়ারিং লিংক (একবারই দেখা যাবে)</strong>
            <p>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(createdPairing.pairingUrl);
                  setMessage('পেয়ারিং লিংক কপি হয়েছে।');
                }}
              >
                লিংক কপি করুন
              </button>
            </p>
            <ol className="gate-kiosk-steps">
              <li>গেটের অ্যান্ড্রয়েড ফোনে Ozzyl School অ্যাপ বা Chrome ব্রাউজার খুলুন।</li>
              <li>উপরের QR কোডটি স্ক্যান করুন অথবা কপি করা লিংকটি খুলুন।</li>
              <li>প্রথমবার ইন্টারনেট চালু রেখে শিক্ষার্থী তালিকা ডাউনলোড হতে দিন।</li>
              <li>এরপর অফলাইনেই শিক্ষার্থীদের আইডি কার্ডের QR স্ক্যান করে হাজিরা নিন।</li>
            </ol>
          </div>
        </div>
      ) : null}

      <p role="status">{message}</p>

      <div className="operator-register__table">
        <table>
          <thead>
            <tr>
              <th>গেটের নাম</th>
              <th>অবস্থা</th>
              <th>সর্বশেষ সিঙ্ক</th>
              <th>কার্যক্রম</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={4}>লোড হচ্ছে...</td>
              </tr>
            ) : kiosks.length === 0 ? (
              <tr>
                <td colSpan={4}>কোনো গেট স্ক্যানার যুক্ত করা হয়নি।</td>
              </tr>
            ) : (
              kiosks.map((k) => {
                const revoked = Boolean(k.revokedAt);
                return (
                  <tr key={k.kioskId}>
                    <td>{k.label}</td>
                    <td>{revoked ? 'বাতিল' : k.enabled ? 'সক্রিয়' : 'বন্ধ'}</td>
                    <td>{k.lastSeenAt ? new Date(k.lastSeenAt).toLocaleString('bn-BD') : 'এখনো নয়'}</td>
                    <td>
                      {!revoked ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAction(k.kioskId, 'toggle', !k.enabled)}
                          >
                            {k.enabled ? 'সাময়িক বন্ধ' : 'চালু করুন'}
                          </button>{' '}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAction(k.kioskId, 'revoke')}
                          >
                            বাতিল করুন
                          </button>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
