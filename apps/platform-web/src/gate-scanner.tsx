import {
  StrictMode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from 'react';
import { createRoot } from 'react-dom/client';

import './gate-scanner.css';
import { startGateCamera, type CameraFacing, type GateCameraSession } from './gate-camera-engine';
import {
  announceGateArrival,
  announceGateInvalid,
  playGateChime,
  type GateVoiceMode,
} from './gate-voice-engine';
import {
  isCapacitorNative,
  nativeHaptic,
  nativeKeepAwake,
  nativeKioskStartLockTask,
  nativeKioskStopLockTask,
  nativePreferencesGet,
  nativePreferencesRemove,
  nativePreferencesSet,
  nativeSubscribeAppResume,
  nativeSubscribeNetwork,
  resolveAndroidApkDownloadUrl,
  resolveApiUrl,
} from './native-runtime';
import {
  clearGateScannerData,
  enqueueGateScan,
  getGatePhoto,
  listGateScans,
  loadGateRoster,
  markGateScansSynced,
  putGatePhoto,
  saveGateRoster,
  type GateMetaRecord,
  type GateRosterPerson,
  type GateScanOutboxItem,
} from './offline-local-db';

const KIOSK_STORAGE_KEY = 'ozzyl_gate_kiosk_v1';
const VOICE_STORAGE_KEY = 'ozzyl_gate_voice_v1';
const GATE_AUTH_HEADER = ['x', 'gate', 'token'].join('-');
const COOLDOWN_MS = 10_000;
const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
const SYNC_INTERVAL_MS = 30_000;

interface RosterApiResponse {
  readonly ok: true;
  readonly schoolName: string;
  readonly campusName: string;
  readonly kioskLabel: string;
  readonly people: readonly GateRosterPerson[];
}

interface ScanFeedback {
  readonly kind: 'idle' | 'success' | 'duplicate' | 'invalid';
  readonly person?: GateRosterPerson | undefined;
  readonly photoUrl?: string | null | undefined;
  readonly timeLabel?: string | undefined;
  readonly isBirthday?: boolean | undefined;
  readonly message?: string | undefined;
}

export function extractKioskTokenFromHash(hash: string): string | null {
  const cleaned = hash.replace(/^#/u, '');
  if (!cleaned) return null;
  const params = new URLSearchParams(cleaned);
  const value = params.get('kiosk')?.trim();
  if (!value || value.length < 16 || value.length > 160) return null;
  return value;
}

export function dhakaMonthDay(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const month = parts.find((p) => p.type === 'month')?.value ?? '01';
    const day = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${month}-${day}`;
  } catch {
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    const d = String(date.getUTCDate()).padStart(2, '0');
    return `${m}-${d}`;
  }
}

export function dhakaTimeLabel(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('bn-BD', {
      timeZone: 'Asia/Dhaka',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  } catch {
    return date.toTimeString().slice(0, 5);
  }
}

async function hashSourceEventKey(personId: string, occurredAt: string): Promise<string> {
  const raw = `${personId}:${occurredAt}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `qr:${hex.slice(0, 32)}`;
  }
  return `qr:${personId.slice(0, 12)}:${Date.parse(occurredAt)}`;
}

export function GateScannerPage(): ReactElement {
  const [kioskCred, setKioskCred] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [pairInput, setPairInput] = useState('');
  const [pairError, setPairError] = useState('');
  const [meta, setMeta] = useState<GateMetaRecord | null>(null);
  const [roster, setRoster] = useState<GateRosterPerson[]>([]);
  const [scans, setScans] = useState<GateScanOutboxItem[]>([]);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState('');
  const [facing, setFacing] = useState<CameraFacing>('environment');
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [kioskLocked, setKioskLocked] = useState(false);
  const [voiceMode, setVoiceMode] = useState<GateVoiceMode>('bn');
  const [manualInput, setManualInput] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [feedback, setFeedback] = useState<ScanFeedback>({ kind: 'idle' });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraRef = useRef<GateCameraSession | null>(null);
  const lastScanByPersonRef = useRef<Map<string, number>>(new Map());
  const rosterByQr = useMemo(() => {
    const map = new Map<string, GateRosterPerson>();
    for (const p of roster) map.set(p.qrCodePayload, p);
    return map;
  }, [roster]);

  const clockInvalid = useMemo(() => new Date().getUTCFullYear() < 2025, []);
  const pendingCount = useMemo(() => scans.filter((s) => !s.synced).length, [scans]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const hashValue =
        typeof window !== 'undefined' ? extractKioskTokenFromHash(window.location.hash) : null;
      let resolved = hashValue;
      if (hashValue) {
        await nativePreferencesSet(KIOSK_STORAGE_KEY, hashValue);
        if (typeof window !== 'undefined' && window.history?.replaceState) {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        }
      } else {
        resolved = await nativePreferencesGet(KIOSK_STORAGE_KEY);
      }
      const savedVoice = await nativePreferencesGet(VOICE_STORAGE_KEY);
      if (active && (savedVoice === 'bn' || savedVoice === 'en' || savedVoice === 'beep')) {
        setVoiceMode(savedVoice);
      }
      const [cachedRoster, cachedScans] = await Promise.all([loadGateRoster(), listGateScans()]);
      if (active) {
        setRoster(cachedRoster.people);
        setMeta(cachedRoster.meta);
        setScans(cachedScans);
        setKioskCred(resolved);
        setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!kioskCred) return;
    let release: (() => Promise<void>) | undefined;
    let cancelled = false;
    void nativeKeepAwake().then((fn) => {
      if (cancelled) void fn();
      else release = fn;
    });
    return () => {
      cancelled = true;
      if (release) void release();
    };
  }, [kioskCred]);

  const refreshRoster = useCallback(
    async (activeCred: string, currentEtag?: string): Promise<boolean> => {
      try {
        const headers: Record<string, string> = { [GATE_AUTH_HEADER]: activeCred };
        if (currentEtag) headers['if-none-match'] = currentEtag;
        const response = await fetch(resolveApiUrl('/auth/v1/gate/roster'), {
          method: 'GET',
          cache: 'no-store',
          headers,
        });
        if (response.status === 304) return true;
        if (response.status === 401 || response.status === 403) {
          setSyncStatus('গেট লিংক বাতিল বা অকার্যকর হয়েছে। নতুন লিংক দিয়ে যুক্ত করুন।');
          return false;
        }
        if (!response.ok) return false;
        const body = JSON.parse(await response.text()) as RosterApiResponse;
        if (!body.ok || !Array.isArray(body.people)) return false;
        const etag = response.headers.get('etag') ?? undefined;
        const nextMeta: Omit<GateMetaRecord, 'id'> = {
          schoolName: body.schoolName,
          campusName: body.campusName,
          kioskLabel: body.kioskLabel,
          etag,
          rosterSyncedAt: Date.now(),
        };
        await saveGateRoster(body.people, nextMeta);
        setRoster(body.people);
        setMeta({ id: 'current', ...nextMeta });
        setSyncStatus('');
        return true;
      } catch {
        return false;
      }
    },
    [],
  );

  const flushScans = useCallback(async (activeCred: string): Promise<void> => {
    const all = await listGateScans();
    const pending = all.filter((item) => !item.synced);
    if (pending.length === 0) return;
    setSyncing(true);
    try {
      const batch = pending.slice(0, 100);
      const response = await fetch(resolveApiUrl('/auth/v1/gate/scans'), {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'content-type': 'application/json',
          [GATE_AUTH_HEADER]: activeCred,
          'idempotency-key': `gate-batch:${batch[0]!.sourceEventKey}:${batch.length}`,
        },
        body: JSON.stringify({
          rows: batch.map((row) => ({
            sourceEventKey: row.sourceEventKey,
            personType: row.personType,
            personId: row.personId,
            occurredAt: row.occurredAt,
            direction: row.direction,
          })),
        }),
      });
      if (response.ok) {
        await markGateScansSynced(batch.map((b) => b.sourceEventKey));
        setScans(await listGateScans());
        setSyncStatus('');
      } else if (response.status === 401 || response.status === 403) {
        setSyncStatus('গেট লিংক বাতিল হয়েছে। স্ক্যানগুলো ফোনেই সুরক্ষিত আছে।');
      }
    } catch {
      // Offline: retry on next interval or reconnect.
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    if (!kioskCred) return;
    void refreshRoster(kioskCred, meta?.etag);
    void flushScans(kioskCred);

    const timer = window.setInterval(() => {
      void flushScans(kioskCred);
    }, SYNC_INTERVAL_MS);

    const unsubNet = nativeSubscribeNetwork((isOnline) => {
      setOnline(isOnline);
      if (isOnline) {
        void flushScans(kioskCred);
        void refreshRoster(kioskCred, meta?.etag);
      }
    });
    const unsubResume = nativeSubscribeAppResume(() => {
      void flushScans(kioskCred);
      void refreshRoster(kioskCred, meta?.etag);
    });
    return () => {
      window.clearInterval(timer);
      unsubNet();
      unsubResume();
    };
  }, [kioskCred, flushScans, refreshRoster, meta?.etag]);

  const loadOrFetchPhoto = useCallback(
    async (person: GateRosterPerson, activeCred: string): Promise<string | null> => {
      if (!person.photoId) return null;
      const cacheKey = `${person.personId}:${person.photoVersion ?? person.photoId}`;
      const cached = await getGatePhoto(cacheKey);
      if (cached) return cached;
      try {
        const url = resolveApiUrl(
          `/auth/v1/gate/photo?${new URLSearchParams({
            personId: person.personId,
            photoId: person.photoId,
          }).toString()}`,
        );
        const res = await fetch(url, {
          headers: { [GATE_AUTH_HEADER]: activeCred },
          cache: 'force-cache',
        });
        if (!res.ok) return null;
        const blob = await res.blob();
        const dataUrl = await new Promise<string | null>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        });
        if (dataUrl) await putGatePhoto(cacheKey, dataUrl);
        return dataUrl;
      } catch {
        return null;
      }
    },
    [],
  );

  const handlePayloadDetected = useCallback(
    async (rawPayload: string): Promise<void> => {
      const payload = rawPayload.trim();
      if (!payload || !kioskCred) return;
      const person = rosterByQr.get(payload);
      if (!person) {
        setFeedback({
          kind: 'invalid',
          message: 'কার্ডটি যাচাই করা যায়নি (অবৈধ বা মেয়াদোত্তীর্ণ QR)।',
        });
        void nativeHaptic('error');
        void announceGateInvalid(voiceMode);
        return;
      }

      const nowMs = Date.now();
      const prevMs = lastScanByPersonRef.current.get(person.personId);
      if (prevMs !== undefined && nowMs - prevMs < COOLDOWN_MS) {
        return;
      }
      const isDuplicate = prevMs !== undefined && nowMs - prevMs < DUPLICATE_WINDOW_MS;
      lastScanByPersonRef.current.set(person.personId, nowMs);

      const now = new Date(nowMs);
      const timeLabel = dhakaTimeLabel(now);
      const isBirthday = Boolean(
        person.birthMonthDay && person.birthMonthDay === dhakaMonthDay(now),
      );
      const cachedPhoto = person.photoId
        ? await getGatePhoto(`${person.personId}:${person.photoVersion ?? person.photoId}`)
        : null;

      if (isDuplicate) {
        playGateChime('duplicate');
        void nativeHaptic('warning');
        setFeedback({
          kind: 'duplicate',
          person,
          photoUrl: cachedPhoto,
          timeLabel,
          isBirthday,
          message: 'ইতিমধ্যে স্ক্যান হয়েছে',
        });
        return;
      }

      setFeedback({
        kind: 'success',
        person,
        photoUrl: cachedPhoto,
        timeLabel,
        isBirthday,
      });
      void nativeHaptic('success');
      void announceGateArrival({ name: person.name, isBirthday, mode: voiceMode });

      if (!cachedPhoto && person.photoId) {
        void loadOrFetchPhoto(person, kioskCred).then((fetched) => {
          if (fetched) {
            setFeedback((curr) =>
              curr.person?.personId === person.personId ? { ...curr, photoUrl: fetched } : curr,
            );
          }
        });
      }

      const occurredAt = now.toISOString();
      const sourceEventKey = await hashSourceEventKey(person.personId, occurredAt);
      const item: GateScanOutboxItem = {
        sourceEventKey,
        personId: person.personId,
        personType: person.personType,
        occurredAt,
        direction: 'in',
        name: person.name,
        sectionLabel: person.sectionLabel,
        roll: person.roll,
        synced: false,
        createdAt: nowMs,
      };
      await enqueueGateScan(item);
      setScans(await listGateScans());
      if (online) void flushScans(kioskCred);
    },
    [flushScans, kioskCred, loadOrFetchPhoto, online, rosterByQr, voiceMode],
  );

  useEffect(() => {
    if (!kioskCred) return;
    let cancelled = false;
    setCameraError('');
    void startGateCamera({
      videoElement: videoRef.current,
      facing,
      onDetect: (raw) => {
        void handlePayloadDetected(raw);
      },
      onError: (msg) => {
        if (!cancelled) setCameraError(msg);
      },
    }).then((session) => {
      if (cancelled) {
        void session.stop();
        return;
      }
      cameraRef.current = session;
      setTorchSupported(session.torchSupported);
    });
    return () => {
      cancelled = true;
      const current = cameraRef.current;
      cameraRef.current = null;
      if (current) void current.stop();
    };
  }, [kioskCred, facing, handlePayloadDetected]);

  async function handlePairSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setPairError('');
    const raw = pairInput.trim();
    const extracted = raw.includes('#kiosk=')
      ? extractKioskTokenFromHash(raw.slice(raw.indexOf('#')))
      : raw;
    if (!extracted || extracted.length < 16) {
      setPairError('সঠিক গেট লিংক বা পেয়ারিং কোড দিন।');
      return;
    }
    const ok = await refreshRoster(extracted);
    if (!ok) {
      setPairError('গেট লিংক যাচাই করা যায়নি। ইন্টারনেট সংযোগ ও লিংক পরীক্ষা করুন।');
      return;
    }
    await nativePreferencesSet(KIOSK_STORAGE_KEY, extracted);
    setKioskCred(extracted);
    setPairInput('');
  }

  async function handleUnpair(): Promise<void> {
    await nativePreferencesRemove(KIOSK_STORAGE_KEY);
    await clearGateScannerData();
    setKioskCred(null);
    setRoster([]);
    setScans([]);
    setMeta(null);
    setFeedback({ kind: 'idle' });
  }

  if (booting) {
    return (
      <div className="gate-kiosk-shell" lang="bn">
        <div className="gate-pair-card">
          <h1>গেট স্ক্যানার চালু হচ্ছে...</h1>
        </div>
      </div>
    );
  }

  if (!kioskCred) {
    return (
      <div className="gate-kiosk-shell" lang="bn">
        <form className="gate-pair-card" onSubmit={(e) => void handlePairSubmit(e)}>
          <h1>ওজিল গেট হাজিরা স্ক্যানার</h1>
          <p>
            স্কুল অ্যাডমিন প্যানেল থেকে পাওয়া গেট লিংক খুলুন অথবা নিচে পেয়ারিং কোড পেস্ট করে এই
            ফোনটিকে গেট স্ক্যানার হিসেবে যুক্ত করুন।
          </p>
          <input
            type="text"
            value={pairInput}
            onChange={(e) => setPairInput(e.target.value)}
            placeholder="গেট লিংক বা পেয়ারিং কোড..."
            aria-label="গেট লিংক বা পেয়ারিং কোড"
            required
          />
          {pairError ? <p role="alert">{pairError}</p> : null}
          <button type="submit" className="gate-btn gate-btn--primary">
            গেট যুক্ত করুন
          </button>
          {!isCapacitorNative() ? (
            <p style={{ marginTop: '0.75rem', fontSize: '0.9rem' }}>
              দ্রুত ক্যামেরা স্ক্যানিংয়ের জন্য{' '}
              <a
                href={resolveAndroidApkDownloadUrl()}
                download="ozzyl-school-android.apk"
                rel="noopener noreferrer"
              >
                অ্যান্ড্রয়েড অ্যাপ ডাউনলোড করুন (APK) ↓
              </a>
            </p>
          ) : null}
        </form>
      </div>
    );
  }

  return (
    <div className="gate-kiosk-shell" lang="bn">
      <header className="gate-kiosk-topbar">
        <div className="gate-kiosk-brand">
          <strong>{meta?.schoolName || 'ওজিল স্কুল'}</strong>
          <span>
            {meta?.kioskLabel || 'গেট স্ক্যানার'} · রোস্টার {roster.length} জন
          </span>
        </div>
        <div className="gate-kiosk-badges">
          <span className={online ? 'gate-pill gate-pill--online' : 'gate-pill gate-pill--offline'}>
            {online ? 'অনলাইন' : 'অফলাইন'}
          </span>
          <span className="gate-pill gate-pill--pending">
            সিঙ্ক বাকি: {pendingCount}
            {syncing ? '…' : ''}
          </span>
        </div>
      </header>

      {clockInvalid ? (
        <div className="gate-warning-banner" role="alert">
          সতর্কতা: ফোনের তারিখ ও সময় সঠিক নয়। সঠিক হাজিরার জন্য ফোনের সময় ঠিক করুন।
        </div>
      ) : null}
      {syncStatus ? (
        <div className="gate-warning-banner" role="status">
          {syncStatus}
        </div>
      ) : null}

      <main className="gate-kiosk-main">
        <div className="gate-viewport">
          <video ref={videoRef} playsInline muted />
          <div className="gate-reticle" aria-hidden="true" />
          {cameraError ? <p role="alert">{cameraError}</p> : null}
        </div>

        <section
          className={`gate-result-card gate-result-card--${feedback.kind}`}
          aria-live="polite"
        >
          {feedback.kind === 'idle' ? (
            <p>শিক্ষার্থী বা কর্মীর আইডি কার্ডের QR কোড ক্যামেরার সামনে ধরুন</p>
          ) : feedback.kind === 'invalid' ? (
            <div className="gate-result-info">
              <h2>অবৈধ কার্ড</h2>
              <p>{feedback.message}</p>
            </div>
          ) : feedback.person ? (
            <>
              {feedback.photoUrl ? (
                <img
                  className="gate-result-photo"
                  src={feedback.photoUrl}
                  alt={feedback.person.name}
                />
              ) : (
                <div className="gate-result-avatar-fallback" aria-hidden="true">
                  {feedback.person.name.slice(0, 1)}
                </div>
              )}
              <div className="gate-result-info">
                <h2>{feedback.person.name}</h2>
                <p>
                  {feedback.person.sectionLabel ?? 'কর্মী'}
                  {feedback.person.roll !== null ? ` · রোল ${feedback.person.roll}` : ''} · সময়{' '}
                  {feedback.timeLabel}
                </p>
                {feedback.kind === 'duplicate' ? (
                  <p>{feedback.message ?? 'ইতিমধ্যে স্ক্যান হয়েছে'}</p>
                ) : null}
                {feedback.isBirthday ? (
                  <span className="gate-birthday-badge">শুভ জন্মদিন!</span>
                ) : null}
              </div>
            </>
          ) : null}
        </section>

        <div className="gate-controls">
          <button
            type="button"
            className="gate-btn"
            onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
          >
            ক্যামেরা পাল্টান
          </button>
          {torchSupported ? (
            <button
              type="button"
              className="gate-btn"
              onClick={() => {
                const next = !torchOn;
                setTorchOn(next);
                void cameraRef.current?.setTorch(next);
              }}
            >
              {torchOn ? 'ফ্ল্যাশ বন্ধ' : 'ফ্ল্যাশ চালু'}
            </button>
          ) : null}
          <button
            type="button"
            className="gate-btn"
            onClick={() => {
              const next: GateVoiceMode =
                voiceMode === 'bn' ? 'en' : voiceMode === 'en' ? 'beep' : 'bn';
              setVoiceMode(next);
              void nativePreferencesSet(VOICE_STORAGE_KEY, next);
            }}
          >
            ভয়েস: {voiceMode === 'bn' ? 'বাংলা' : voiceMode === 'en' ? 'English' : 'শুধু বিপ'}
          </button>
          <button
            type="button"
            className="gate-btn gate-btn--primary"
            onClick={() => {
              void flushScans(kioskCred);
              void refreshRoster(kioskCred, meta?.etag);
            }}
          >
            এখনই সিঙ্ক
          </button>
          {isCapacitorNative() ? (
            <button
              type="button"
              className="gate-btn"
              onClick={() => {
                const next = !kioskLocked;
                setKioskLocked(next);
                void (next ? nativeKioskStartLockTask() : nativeKioskStopLockTask());
              }}
            >
              {kioskLocked ? 'কিয়স্ক লক খুলুন' : 'কিয়স্ক লক চালু'}
            </button>
          ) : null}
          <button
            type="button"
            className="gate-btn gate-btn--danger"
            onClick={() => void handleUnpair()}
          >
            ডিসকানেক্ট
          </button>
        </div>

        <form
          className="gate-manual-form"
          onSubmit={(e) => {
            e.preventDefault();
            const val = manualInput.trim();
            if (!val) return;
            setManualInput('');
            void handlePayloadDetected(val);
          }}
        >
          <input
            type="text"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            placeholder="ম্যানুয়াল QR কোড পেস্ট করুন..."
            aria-label="ম্যানুয়াল QR কোড"
          />
          <button type="submit" className="gate-btn">
            স্ক্যান
          </button>
        </form>

        <section className="gate-recent-list" aria-label="সাম্প্রতিক স্ক্যান">
          <h3>সাম্প্রতিক স্ক্যান ({scans.length})</h3>
          <ul>
            {scans.slice(0, 8).map((s) => (
              <li key={s.sourceEventKey}>
                <span>
                  {s.name} {s.roll !== null ? `(রোল ${s.roll})` : ''}
                </span>
                <span>
                  {dhakaTimeLabel(new Date(s.occurredAt))} · {s.synced ? 'সিঙ্কড' : 'অপেক্ষমাণ'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}

export function mountGateScanner(): void {
  const root = document.getElementById('root');
  if (root === null) throw new Error('Root element not found');
  createRoot(root).render(
    <StrictMode>
      <GateScannerPage />
    </StrictMode>,
  );
}
