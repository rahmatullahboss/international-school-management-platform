import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';
import { ReportCsv } from './basic-report-csv';
import { SchoolPrintHeader, usePrintBrand, brandStyle } from './basic-school-branding';

const endpoint = '/auth/v1/academics/hifz';

export interface HifzStudent {
  id: string;
  name: string;
  roll: number | null;
  sectionName: string;
}

export interface HifzLogEntry {
  id: string;
  studentId: string;
  studentName: string;
  logDate: string;
  sabaq: string;
  satSabaq: string;
  amukhta: string;
  completedPara: number;
  ustazRemarks: string;
}

interface HifzState {
  ok: true;
  date: string;
  students: HifzStudent[];
  logs: HifzLogEntry[];
}

export function BasicHifz(): ReactElement {
  const { brand } = usePrintBrand();
  const [data, setData] = useState<HifzState>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);

  const [studentId, setStudentId] = useState('');
  const [logDate, setLogDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [sabaq, setSabaq] = useState('');
  const [satSabaq, setSatSabaq] = useState('');
  const [amukhta, setAmukhta] = useState('');
  const [completedPara, setCompletedPara] = useState('0');
  const [ustazRemarks, setUstazRemarks] = useState('');
  const [printStudentId, setPrintStudentId] = useState('');

  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const val = await readBasicJson<HifzState>(res);
        if (!res.ok || !val.ok) throw new Error();
        if (!controller.signal.aborted) {
          setData(val);
          if (!studentId && val.students[0]) setStudentId(val.students[0].id);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setData({ ok: true, date: new Date().toISOString().slice(0, 10), students: [], logs: [] });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [revision]);

  async function submitLog(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current || !studentId) return;
    const paraNum = Number(completedPara);
    if (!Number.isInteger(paraNum) || paraNum < 0 || paraNum > 30) {
      setMessage('সম্পন্ন পারা ০ থেকে ৩০ এর মধ্যে হতে হবে।');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    const key = 'academics.hifz.log:' + crypto.randomUUID();
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({
          action: 'record-log',
          studentId,
          logDate,
          sabaq: sabaq.trim(),
          satSabaq: satSabaq.trim(),
          amukhta: amukhta.trim(),
          completedPara: paraNum,
          ustazRemarks: ustazRemarks.trim(),
        }),
      });
      const result = await readBasicJson<{ ok: boolean }>(response);
      if (response.ok && result.ok) {
        setSabaq('');
        setSatSabaq('');
        setAmukhta('');
        setUstazRemarks('');
        setMessage('হিফজ ও নাযেরা অগ্রগতি সংরক্ষিত হয়েছে।');
        setRevision((r) => r + 1);
      } else {
        setMessage('অগ্রগতি সংরক্ষণ হয়নি। অনুমতি ও তথ্য যাচাই করুন।');
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। অফলাইন কিউ থেকে সিঙ্ক হবে।');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const cardLogs = printStudentId
    ? (data?.logs ?? []).filter((l) => l.studentId === printStudentId)
    : [];
  const printStudent = data?.students.find((s) => s.id === printStudentId);

  return (
    <section className="operator-register" lang="bn" aria-label="হিফজ ও নাযেরা অগ্রগতি লেজার">
      <div className="management-module-header">
        <div>
          <h2>হিফজ ও নাযেরা দৈনিক/সাপ্তাহিক অগ্রগতি</h2>
          <p className="management-module-subtitle">
            সবক, সাতসবক, আমুখতা, সম্পন্ন পারা (১–৩০) ও ওস্তাদের মন্তব্য সংরক্ষণ এবং মাসিক রিপোর্ট প্রিন্ট।
          </p>
        </div>
        <button type="button" disabled={busy || loading} onClick={() => setRevision((r) => r + 1)}>
          রিফ্রেশ
        </button>
      </div>

      <form onSubmit={(e) => void submitLog(e)}>
        <fieldset disabled={busy}>
          <legend>নতুন সবক / অগ্রগতি এন্ট্রি</legend>
          <label>
            তালেবে এলেম / শিক্ষার্থী *
            <select required value={studentId} onChange={(e) => setStudentId(e.target.value)}>
              <option value="">নির্বাচন করুন</option>
              {(data?.students ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.sectionName}
                  {s.roll !== null ? ` · রোল ${s.roll}` : ''})
                </option>
              ))}
            </select>
          </label>
          <label>
            তারিখ *
            <input type="date" required value={logDate} onChange={(e) => setLogDate(e.target.value)} />
          </label>
          <label>
            সবক (নতুন পড়া)
            <input
              maxLength={120}
              value={sabaq}
              onChange={(e) => setSabaq(e.target.value)}
              placeholder="যেমন: পারা ৫, পৃষ্ঠা ৩–৪"
            />
          </label>
          <label>
            সাতসবক (সাম্প্রতিক পুনরাবৃত্তি)
            <input
              maxLength={120}
              value={satSabaq}
              onChange={(e) => setSatSabaq(e.target.value)}
              placeholder="যেমন: পারা ৪ (সম্পূর্ণ)"
            />
          </label>
          <label>
            আমুখতা (পুরোনো পুনরাবৃত্তি)
            <input
              maxLength={120}
              value={amukhta}
              onChange={(e) => setAmukhta(e.target.value)}
              placeholder="যেমন: পারা ১–৩"
            />
          </label>
          <label>
            সম্পন্ন পারা (০–৩০)
            <input
              type="number"
              min={0}
              max={30}
              value={completedPara}
              onChange={(e) => setCompletedPara(e.target.value)}
            />
          </label>
          <label>
            ওস্তাদের মন্তব্য
            <input
              maxLength={200}
              value={ustazRemarks}
              onChange={(e) => setUstazRemarks(e.target.value)}
              placeholder="তাজভীদ ও মুখস্থের মান"
            />
          </label>
          <button type="submit">অগ্রগতি সংরক্ষণ করুন</button>
        </fieldset>
      </form>

      {message ? <p role="status">{message}</p> : null}

      <div className="management-filter-toolbar">
        <label>
          অভিভাবকের মাসিক হিফজ কার্ড প্রিন্ট
          <select value={printStudentId} onChange={(e) => setPrintStudentId(e.target.value)}>
            <option value="">শিক্ষার্থী নির্বাচন করুন</option>
            {(data?.students ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <ReportCsv
          name={'hifz-progress-' + (data?.date ?? 'log')}
          rows={[
            ['Date', 'Student', 'Sabaq', 'Sat-Sabaq', 'Amukhta', 'Completed Para', 'Ustaz Remarks'],
            ...(data?.logs ?? []).map((l) => [
              l.logDate,
              l.studentName,
              l.sabaq,
              l.satSabaq,
              l.amukhta,
              l.completedPara,
              l.ustazRemarks,
            ]),
          ]}
        />
      </div>

      {printStudent ? (
        <section className="basic-cash-receipt" data-ready="yes" style={brandStyle(brand)}>
          <SchoolPrintHeader
            school={brand?.school ?? 'মাদ্রাসা'}
            campus={brand?.campus ?? ''}
            brand={brand}
          />
          <h3>মাসিক হিফজ ও নাযেরা অগ্রগতি কার্ড</h3>
          <p>
            <strong>শিক্ষার্থী:</strong> {printStudent.name} · <strong>বিভাগ:</strong>{' '}
            {printStudent.sectionName}
          </p>
          <table>
            <thead>
              <tr>
                <th>তারিখ</th>
                <th>সবক</th>
                <th>সাতসবক</th>
                <th>আমুখতা</th>
                <th>পারা</th>
                <th>মন্তব্য</th>
              </tr>
            </thead>
            <tbody>
              {cardLogs.map((l) => (
                <tr key={l.id}>
                  <td>{l.logDate}</td>
                  <td>{l.sabaq || '—'}</td>
                  <td>{l.satSabaq || '—'}</td>
                  <td>{l.amukhta || '—'}</td>
                  <td>{l.completedPara.toLocaleString('bn-BD')}/৩০</td>
                  <td>{l.ustazRemarks || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="basic-cash-print-actions">
            <button type="button" onClick={() => window.print()}>
              কার্ড প্রিন্ট / PDF
            </button>
            <button type="button" onClick={() => setPrintStudentId('')}>
              বন্ধ
            </button>
          </div>
        </section>
      ) : null}

      <div className="operator-register__table">
        <table>
          <thead>
            <tr>
              <th>তারিখ</th>
              <th>শিক্ষার্থী</th>
              <th>সবক</th>
              <th>সাতসবক</th>
              <th>আমুখতা</th>
              <th>সম্পন্ন পারা</th>
              <th>ওস্তাদের মন্তব্য</th>
            </tr>
          </thead>
          <tbody>
            {(data?.logs ?? []).map((l) => (
              <tr key={l.id}>
                <td>{l.logDate}</td>
                <td>{l.studentName}</td>
                <td>{l.sabaq || '—'}</td>
                <td>{l.satSabaq || '—'}</td>
                <td>{l.amukhta || '—'}</td>
                <td>
                  <strong>{l.completedPara.toLocaleString('bn-BD')} / ৩০</strong>
                </td>
                <td>{l.ustazRemarks || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
