import { readBasicJson } from './basic-json';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import './basic-student-cards.css';
import {
  SchoolPrintHeader,
  brandStyle,
  usePrintBrand,
  type PrintBrand,
} from './basic-school-branding';
import { buildQrSvgData } from './qr-svg';
const endpoint = '/auth/v1/office/student-cards';
type QrPlacement = 'front' | 'back';
interface Card {
  studentId: string;
  name: string;
  studentNumber: string | null;
  roll: number | null;
  section: string;
  year: string;
  photoId: string | null;
  photoReady: boolean;
  qrCodePayload?: string | null;
}
interface CardList {
  ok: true;
  school: string;
  campus: string;
  cards: Card[];
}
interface Section {
  id: string;
  label: string;
  year: string;
}
export function cardPhotoUrl(sectionId: string, card: Card): string {
  return (
    endpoint +
    '?' +
    new URLSearchParams({
      sectionId,
      studentId: card.studentId,
      photoId: card.photoId ?? '',
    }).toString()
  );
}
export async function normalizeCardPhoto(file: File): Promise<string> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw new Error('JPEG, PNG বা WebP ছবি দিন (সর্বোচ্চ ৮ MB)।');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width < 1 || bitmap.height < 1 || bitmap.width * bitmap.height > 24000000)
      throw new Error('ছবির আকার সঠিক নয়।');
    const scale = Math.min(1, 480 / bitmap.width, 640 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ছবি প্রস্তুত করা যাচ্ছে না।');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.7, 0.5, 0.35]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      const prefix = 'data:image/jpeg;base64,';
      if (url.startsWith(prefix) && url.length - prefix.length <= 273068)
        return url.slice(prefix.length);
    }
    throw new Error('ছবি ২০০ KB-এর মধ্যে আনুন।');
  } finally {
    bitmap.close();
  }
}
function StudentQrCode({
  payload,
  studentNumber,
  name,
  compact,
}: {
  payload: string;
  studentNumber: string | null;
  name: string;
  compact?: boolean;
}): ReactElement {
  const qr = useMemo(() => {
    try {
      return buildQrSvgData(payload, 4);
    } catch {
      return null;
    }
  }, [payload]);
  if (!qr) return <></>;
  return (
    <div className={compact ? 'id-card-qr id-card-qr--front' : 'id-card-qr id-card-qr--back'}>
      <svg
        viewBox={qr.viewBox}
        role="img"
        aria-label={name + '-এর গেট কিউআর কোড'}
        shapeRendering="crispEdges"
      >
        <rect width={qr.size} height={qr.size} fill="#ffffff" />
        <path d={qr.path} fill="#000000" />
      </svg>
      <span className="id-card-qr-code-text">{studentNumber ?? '—'}</span>
    </div>
  );
}
export function StudentIdCard({
  school,
  campus,
  card,
  sectionId,
  onReady,
  onError,
  brand,
  qrPlacement = 'front',
}: {
  school: string;
  campus: string;
  card: Card;
  sectionId: string;
  onReady: () => void;
  onError: () => void;
  brand?: PrintBrand | undefined;
  qrPlacement?: QrPlacement | undefined;
}): ReactElement {
  const qrPayload = card.qrCodePayload?.trim() || '';
  return (
    <article
      className="basic-id-card"
      aria-label={'আইডি কার্ড ' + card.name}
      style={brandStyle(brand)}
    >
      <header>
        <SchoolPrintHeader school={school} campus={campus} brand={brand} compact />
        <b>শিক্ষার্থী পরিচয়পত্র</b>
      </header>
      {card.photoReady && card.photoId ? (
        <img
          className="id-card-student-photo"
          src={cardPhotoUrl(sectionId, card)}
          alt={card.name + '-এর ছবি'}
          onLoad={onReady}
          onError={onError}
          loading="eager"
        />
      ) : (
        <div className="id-card-photo-missing">ছবি নেই</div>
      )}
      <strong className="id-card-name">{card.name || 'নাম নেই'}</strong>
      <div className={qrPlacement === 'front' && qrPayload ? 'id-card-body-with-qr' : 'id-card-body'}>
        <dl>
          <div>
            <dt>আইডি</dt>
            <dd>{card.studentNumber ?? '—'}</dd>
          </div>
          <div>
            <dt>শ্রেণি</dt>
            <dd>{card.section}</dd>
          </div>
          <div>
            <dt>রোল</dt>
            <dd>{card.roll ?? '—'}</dd>
          </div>
          <div>
            <dt>শিক্ষাবর্ষ</dt>
            <dd>{card.year}</dd>
          </div>
        </dl>
        {qrPlacement === 'front' && qrPayload ? (
          <StudentQrCode
            payload={qrPayload}
            studentNumber={card.studentNumber}
            name={card.name}
            compact
          />
        ) : null}
      </div>
    </article>
  );
}
export function StudentIdCardBack({
  school,
  card,
  brand,
}: {
  school: string;
  card: Card;
  brand?: PrintBrand | undefined;
}): ReactElement {
  const qrPayload = card.qrCodePayload?.trim() || '';
  return (
    <article
      className="basic-id-card basic-id-card--back"
      aria-label={'আইডি কার্ড পেছনের পাতা ' + card.name}
      style={brandStyle(brand)}
    >
      <header>
        <strong>{school}</strong>
        <b>গেট হাজিরা কিউআর</b>
      </header>
      {qrPayload ? (
        <StudentQrCode payload={qrPayload} studentNumber={card.studentNumber} name={card.name} />
      ) : (
        <div className="id-card-photo-missing">QR নেই</div>
      )}
      <strong className="id-card-name">{card.name || 'নাম নেই'}</strong>
      <p className="id-card-back-meta">
        {card.section} · রোল {card.roll ?? '—'}
      </p>
    </article>
  );
}
export function BasicStudentCards({ sections }: { sections: readonly Section[] }): ReactElement {
  const { brand, error: brandError } = usePrintBrand();
  const [section, setSection] = useState('');
  const [list, setList] = useState<CardList>();
  const [student, setStudent] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<Record<string, boolean>>({});
  const [qrPlacement, setQrPlacement] = useState<QrPlacement>('front');
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const retry = useRef<{ body: string; key: string } | undefined>(undefined);
  const busy = useRef(false);
  useEffect(() => {
    setList(undefined);
    setStudent('');
    setSelected([]);
    setLoaded({});
    if (!section) return;
    const ctrl = new AbortController();
    void fetch(endpoint + '?' + new URLSearchParams({ sectionId: section }).toString(), {
      credentials: 'include',
      cache: 'no-store',
      signal: ctrl.signal,
    })
      .then(async (r) => {
        const v = await readBasicJson<CardList>(r);
        if (!r.ok || !v.ok || !Array.isArray(v.cards)) throw new Error();
        if (!ctrl.signal.aborted) setList(v);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setMessage('কার্ডের তালিকা পাওয়া যায়নি।');
      });
    return () => ctrl.abort();
  }, [section, revision]);
  const card = list?.cards.find((c) => c.studentId === student);
  const preview = list?.cards.filter((c) => selected.includes(c.studentId)) ?? [];
  const ready = (c: Card) =>
    !!c.photoReady && !!c.photoId && !!c.studentNumber && !!c.name && c.roll !== null;
  const canPrint =
    !!brand &&
    preview.length > 0 &&
    preview.every((c) => ready(c) && loaded[c.photoId ?? ''] === true);
  async function upload(body: string): Promise<void> {
    if (retry.current && retry.current.body !== body) {
      setMessage('আগের অনিশ্চিত অনুরোধ পুনরায় যাচাই করুন।');
      return;
    }
    const key = retry.current?.key ?? 'office-photo:' + crypto.randomUUID();
    retry.current = { body, key };
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const value = await readBasicJson<{ ok: boolean; reason?: string }>(response);
      if (response.ok && value.ok) {
        retry.current = undefined;
        setMessage('ছবি সংরক্ষিত হয়েছে।');
        setRevision((x) => x + 1);
      } else {
        if (response.status >= 400 && response.status < 500) retry.current = undefined;
        setMessage(
          value.reason === 'revision-conflict'
            ? 'ছবি ইতিমধ্যে পরিবর্তিত হয়েছে। রিফ্রেশ করুন।'
            : value.reason === 'existing-photo-review'
              ? 'পুরনো সংযুক্ত ছবি আগে অফিস থেকে যাচাই করুন।'
              : 'ছবি সংরক্ষণ করা যায়নি।',
        );
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। একই অনুরোধ পুনরায় যাচাই করুন।');
    }
  }
  async function uploadFile(file: File | undefined): Promise<void> {
    if (!file || !card || busy.current || retry.current) return;
    busy.current = true;
    setPending(true);
    setMessage('');
    try {
      const jpeg = await normalizeCardPhoto(file);
      await upload(
        JSON.stringify({
          sectionId: section,
          studentId: card.studentId,
          expectedPhotoId: card.photoId,
          jpeg,
        }),
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'ছবি প্রস্তুত হয়নি।');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <section className="operator-register basic-id-workspace" lang="bn">
      <h3>শিক্ষার্থীর আইডি কার্ড ও ছবি</h3>
      <p>
        বিদ্যমান শিক্ষার্থী তালিকা থেকে একক বা শ্রেণিভিত্তিক A4 কার্ড। ছবি বা প্রয়োজনীয় তথ্য
        অনুপস্থিত থাকলে প্রিন্ট বন্ধ থাকবে।
      </p>
      <label>
        শ্রেণি-শাখা
        <select
          disabled={pending || !!retry.current}
          value={section}
          onChange={(e) => {
            setSection(e.target.value);
            setMessage('');
          }}
        >
          <option value="">নির্বাচন করুন</option>
          {sections.map((s) => (
            <option value={s.id} key={s.id}>
              {s.label} — {s.year}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={!section || pending || !!retry.current}
        onClick={() => setRevision((x) => x + 1)}
      >
        রিফ্রেশ
      </button>
      {list ? (
        <>
          <label>
            ছবি যোগ / পরিবর্তন
            <select
              value={student}
              disabled={pending || !!retry.current}
              onChange={(e) => setStudent(e.target.value)}
            >
              <option value="">শিক্ষার্থী নির্বাচন করুন</option>
              {list.cards.map((c) => (
                <option key={c.studentId} value={c.studentId}>
                  {c.roll ?? '—'} · {c.name} · {c.photoReady ? 'ছবি আছে' : 'ছবি নেই'}
                </option>
              ))}
            </select>
          </label>
          {card ? (
            <label>
              প্রোফাইল ছবি
              <input
                key={student}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={pending || !!retry.current}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void uploadFile(file);
                }}
              />
            </label>
          ) : null}
          <p>
            মোট {list.cards.length} · প্রিন্টের জন্য প্রস্তুত {list.cards.filter(ready).length} ·
            অসম্পূর্ণ {list.cards.filter((c) => !ready(c)).length}
          </p>
          <button
            type="button"
            disabled={pending || list.cards.length === 0}
            onClick={() => {
              setSelected(list.cards.map((c) => c.studentId));
            }}
          >
            পুরো শাখা নির্বাচন
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setSelected([]);
              setLoaded({});
            }}
          >
            নির্বাচন বাতিল
          </button>
          <div className="operator-register__table">
            <table>
              <thead>
                <tr>
                  <th>প্রিন্ট</th>
                  <th>রোল</th>
                  <th>নাম</th>
                  <th>আইডি</th>
                  <th>ছবি</th>
                </tr>
              </thead>
              <tbody>
                {list.cards.map((c) => (
                  <tr key={c.studentId}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={c.name + ' কার্ড নির্বাচন'}
                        checked={selected.includes(c.studentId)}
                        disabled={pending}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setSelected((v) =>
                            checked ? [...v, c.studentId] : v.filter((id) => id !== c.studentId),
                          );
                          if (!checked && c.photoId)
                            setLoaded((v) => ({ ...v, [c.photoId!]: false }));
                        }}
                      />
                    </td>
                    <td>{c.roll ?? '—'}</td>
                    <td>{c.name}</td>
                    <td>{c.studentNumber ?? '—'}</td>
                    <td>{c.photoReady ? 'প্রস্তুত' : 'অনুপস্থিত'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <fieldset className="id-card-qr-toggle">
            <legend>গেট কিউআর অবস্থান</legend>
            <label>
              <input
                type="radio"
                name="qrPlacement"
                value="front"
                checked={qrPlacement === 'front'}
                onChange={() => setQrPlacement('front')}
              />
              কার্ডের সামনে QR
            </label>
            <label>
              <input
                type="radio"
                name="qrPlacement"
                value="back"
                checked={qrPlacement === 'back'}
                onChange={() => setQrPlacement('back')}
              />
              পেছনের পাতায় QR (ডুপ্লেক্স প্রিন্ট)
            </label>
          </fieldset>
          <button
            type="button"
            disabled={!canPrint || pending}
            onClick={() => {
              if (canPrint) window.print();
            }}
          >
            নির্বাচিত কার্ড প্রিন্ট / PDF ({preview.length})
          </button>
          {preview.length && !canPrint ? (
            <p>নির্বাচিত সব কার্ডের ছবি ও তথ্য সম্পূর্ণ হওয়া এবং ছবি লোড হওয়া প্রয়োজন।</p>
          ) : null}
          {preview.length ? (
            <div className="basic-id-print-sheet" data-ready={canPrint ? 'yes' : 'no'}>
              {preview.map((c) => (
                <StudentIdCard
                  key={c.studentId + ':' + c.photoId}
                  brand={brand}
                  school={list.school}
                  campus={list.campus}
                  card={c}
                  sectionId={section}
                  qrPlacement={qrPlacement}
                  onReady={() => {
                    if (c.photoId) setLoaded((v) => ({ ...v, [c.photoId!]: true }));
                  }}
                  onError={() => {
                    if (c.photoId) setLoaded((v) => ({ ...v, [c.photoId!]: false }));
                  }}
                />
              ))}
              {qrPlacement === 'back' ? (
                <div className="basic-id-print-back-break" aria-label="পেছনের পাতার কিউআর শিট">
                  {preview.map((c) => (
                    <StudentIdCardBack
                      key={c.studentId + ':back'}
                      brand={brand}
                      school={list.school}
                      card={c}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
      <p role="status">{message || brandError}</p>
      {retry.current && !pending ? (
        <button
          type="button"
          onClick={() => {
            if (busy.current || !retry.current) return;
            busy.current = true;
            setPending(true);
            void upload(retry.current.body).finally(() => {
              busy.current = false;
              setPending(false);
            });
          }}
        >
          আগের অনুরোধ পুনরায় যাচাই
        </button>
      ) : null}
    </section>
  );
}
