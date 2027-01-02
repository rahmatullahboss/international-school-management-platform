import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';
import { ReportCsv } from './basic-report-csv';

const endpoint = '/auth/v1/campus/boarding';

interface BoardingStudent {
  id: string;
  name: string;
  sectionName: string;
}

interface BoardingAllocation {
  id: string;
  studentId: string;
  studentName: string;
  roomCode: string;
  bedCode: string;
  status: 'active' | 'vacated';
  allocatedOn: string;
}

interface KhurujLog {
  id: string;
  studentId: string;
  studentName: string;
  guardianName: string;
  guardianPhone: string;
  reason: string;
  checkedOutAt: string;
  expectedReturnAt: string | null;
  returnedAt: string | null;
}

interface BoardingState {
  ok: true;
  date: string;
  students: BoardingStudent[];
  allocations: BoardingAllocation[];
  khurujLogs: KhurujLog[];
}

export function BasicBoarding(): ReactElement {
  const [data, setData] = useState<BoardingState>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);

  const [allocStudentId, setAllocStudentId] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [bedCode, setBedCode] = useState('');

  const [khurujStudentId, setKhurujStudentId] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [khurujReason, setKhurujReason] = useState('');

  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const val = await readBasicJson<BoardingState>(res);
        if (!res.ok || !val.ok) throw new Error();
        if (!controller.signal.aborted) setData(val);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setData({
            ok: true,
            date: new Date().toISOString().slice(0, 10),
            students: [],
            allocations: [],
            khurujLogs: [],
          });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [revision]);

  async function postAction(action: string, payload: Record<string, unknown>, okMsg: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    const key = 'campus.boarding.' + action + ':' + crypto.randomUUID();
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({ action, ...payload }),
      });
      const result = await readBasicJson<{ ok: boolean; reason?: string }>(response);
      if (response.ok && result.ok) {
        setMessage(okMsg);
        setRevision((r) => r + 1);
      } else {
        setMessage(
          result.reason === 'bed-occupied'
            ? 'এই রুম/বেডটি ইতিমধ্যে বরাদ্দ রয়েছে (ওভারবুকিং অনুমোদিত নয়)।'
            : 'কাজ সম্পন্ন হয়নি। তথ্য ও অনুমতি যাচাই করুন।',
        );
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। অফলাইন কিউ যাচাই করুন।');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function submitAllocation(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!allocStudentId || !roomCode.trim() || !bedCode.trim()) return;
    void postAction(
      'allocate-bed',
      { studentId: allocStudentId, roomCode: roomCode.trim(), bedCode: bedCode.trim() },
      'আবাসিক রুম ও বেড বরাদ্দ সম্পন্ন হয়েছে।',
    ).then(() => {
      setRoomCode('');
      setBedCode('');
    });
  }

  function submitKhuruj(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!khurujStudentId || !guardianName.trim() || !guardianPhone.trim()) return;
    void postAction(
      'khuruj-checkout',
      {
        studentId: khurujStudentId,
        guardianName: guardianName.trim(),
        guardianPhone: guardianPhone.trim(),
        reason: khurujReason.trim(),
      },
      'খুরুজ / ছুটি বহির্গমন নথিভুক্ত হয়েছে।',
    ).then(() => {
      setGuardianName('');
      setGuardianPhone('');
      setKhurujReason('');
    });
  }

  const activeBeds = (data?.allocations ?? []).filter((a) => a.status === 'active');
  const outStudents = (data?.khurujLogs ?? []).filter((k) => !k.returnedAt);

  return (
    <section className="operator-register" lang="bn" aria-label="আবাসিক বোর্ডিং ও খুরুজ ট্র্যাকার">
      <div className="management-module-header">
        <div>
          <h2>আবাসিক বোর্ডিং ও ছুটি (খুরুজ) ট্র্যাকার</h2>
          <p className="management-module-subtitle">
            রুম ও বেড বরাদ্দ (ওভারবুকিং সুরক্ষিত) এবং অভিভাবক-যাচাইকৃত ছুটি/খুরুজ বহির্গমন ও প্রত্যাবর্তন।
          </p>
        </div>
        <button type="button" disabled={busy || loading} onClick={() => setRevision((r) => r + 1)}>
          রিফ্রেশ
        </button>
      </div>

      <div className="management-kpi-strip">
        <div className="management-kpi-card" data-tone="positive">
          <span className="management-kpi-label">সক্রিয় আবাসিক শিক্ষার্থী</span>
          <strong className="management-kpi-value">{activeBeds.length.toLocaleString('bn-BD')}</strong>
          <small className="management-kpi-sub">বরাদ্দকৃত বেড</small>
        </div>
        <div className="management-kpi-card" data-tone="attention">
          <span className="management-kpi-label">বর্তমানে ছুটিতে (খুরুজ)</span>
          <strong className="management-kpi-value">{outStudents.length.toLocaleString('bn-BD')}</strong>
          <small className="management-kpi-sub">ফিরে আসা বাকি</small>
        </div>
      </div>

      <form onSubmit={submitAllocation}>
        <fieldset disabled={busy}>
          <legend>রুম ও বেড বরাদ্দ</legend>
          <label>
            শিক্ষার্থী *
            <select required value={allocStudentId} onChange={(e) => setAllocStudentId(e.target.value)}>
              <option value="">নির্বাচন করুন</option>
              {(data?.students ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.sectionName})
                </option>
              ))}
            </select>
          </label>
          <label>
            রুম নম্বর *
            <input
              required
              maxLength={40}
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              placeholder="যেমন: রুম-২০১"
            />
          </label>
          <label>
            বেড / সিট নম্বর *
            <input
              required
              maxLength={40}
              value={bedCode}
              onChange={(e) => setBedCode(e.target.value)}
              placeholder="যেমন: বি-০৪"
            />
          </label>
          <button type="submit">বেড বরাদ্দ করুন</button>
        </fieldset>
      </form>

      <form onSubmit={submitKhuruj}>
        <fieldset disabled={busy}>
          <legend>ছুটি / খুরুজ বহির্গমন (Check-out)</legend>
          <label>
            আবাসিক শিক্ষার্থী *
            <select required value={khurujStudentId} onChange={(e) => setKhurujStudentId(e.target.value)}>
              <option value="">নির্বাচন করুন</option>
              {(data?.students ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            অভিভাবকের নাম (যিনি নিতে এসেছেন) *
            <input
              required
              maxLength={120}
              value={guardianName}
              onChange={(e) => setGuardianName(e.target.value)}
            />
          </label>
          <label>
            অভিভাবকের ফোন *
            <input
              required
              maxLength={30}
              value={guardianPhone}
              onChange={(e) => setGuardianPhone(e.target.value)}
              placeholder="01XXXXXXXXX"
            />
          </label>
          <label>
            ছুটির কারণ
            <input
              maxLength={200}
              value={khurujReason}
              onChange={(e) => setKhurujReason(e.target.value)}
              placeholder="পারিবারিক প্রয়োজন / চিকিৎসা"
            />
          </label>
          <button type="submit">খুরুজ বহির্গমন নথিভুক্ত করুন</button>
        </fieldset>
      </form>

      {message ? <p role="status">{message}</p> : null}

      <ReportCsv
        name={'boarding-khuruj-' + (data?.date ?? 'log')}
        rows={[
          ['Student', 'Guardian', 'Phone', 'Reason', 'Checked Out', 'Returned'],
          ...(data?.khurujLogs ?? []).map((k) => [
            k.studentName,
            k.guardianName,
            k.guardianPhone,
            k.reason,
            k.checkedOutAt,
            k.returnedAt ?? 'বাইরে আছে',
          ]),
        ]}
      />

      <h3>খুরুজ / ছুটি রেজিস্টার</h3>
      <div className="operator-register__table">
        <table>
          <thead>
            <tr>
              <th>শিক্ষার্থী</th>
              <th>অভিভাবক ও ফোন</th>
              <th>কারণ</th>
              <th>বহির্গমন</th>
              <th>অবস্থা / প্রত্যাবর্তন</th>
            </tr>
          </thead>
          <tbody>
            {(data?.khurujLogs ?? []).map((k) => (
              <tr key={k.id}>
                <td>{k.studentName}</td>
                <td>
                  {k.guardianName} · {k.guardianPhone}
                </td>
                <td>{k.reason || '—'}</td>
                <td>{k.checkedOutAt}</td>
                <td>
                  {k.returnedAt ? (
                    `ফিরেছে (${k.returnedAt})`
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void postAction(
                          'khuruj-return',
                          { khurujId: k.id },
                          'শিক্ষার্থীর প্রত্যাবর্তন নিশ্চিত হয়েছে।',
                        )
                      }
                    >
                      প্রত্যাবর্তন নিশ্চিত করুন
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
