import { readBasicJson } from './basic-json';
import { useQuery } from '@tanstack/react-query';
import { useScopedQueryClient } from './workspace-query';
import {
  useCallback,
  useEffect,
  useState,
  useRef,
  type ReactElement,
  type FormEvent,
  type CSSProperties,
} from 'react';
import {
  setStoredInstitutionMode,
  setStoredUiLocale,
  type ApprovalMode,
  type InstitutionMode,
  type UiLocale,
} from './school-terminology';
import './basic-school-branding.css';
const endpoint = '/auth/v1/school/branding';
export interface PrintBrand {
  ok: true;
  school: string;
  campus: string;
  canEdit: boolean;
  revision: number;
  address: string;
  phone: string;
  email: string;
  schoolCode: string;
  motto: string;
  palette: 'navy' | 'green' | 'maroon' | 'slate';
  inkSaver: boolean;
  logoId: string | null;
  logoJpeg: string | null;
  logoSha256: string | null;
  institutionMode?: InstitutionMode;
  uiLocale?: UiLocale;
  approvalMode?: ApprovalMode;
}
export function brandLogo(brand?: PrintBrand): string | undefined {
  return brand?.logoJpeg
    ? 'data:image/jpeg;base64,' + brand.logoJpeg.replace(/\s/g, '')
    : undefined;
}
export function usePrintBrand() {
  const { client, epoch, enabled, shared } = useScopedQueryClient();
  const key = ['school-branding', epoch] as const;
  const query = useQuery(
    {
      queryKey: key,
      enabled,
      staleTime: shared ? 30_000 : 0,
      gcTime: shared ? 30_000 : 0,
      queryFn: async ({ signal }): Promise<PrintBrand> => {
        const response = await fetch(endpoint, {
          credentials: 'include',
          cache: 'no-store',
          signal,
        });
        const brand = await readBasicJson<PrintBrand>(response);
        if (!response.ok || !brand.ok) throw new Error('স্কুলের প্রিন্ট সেটিংস পাওয়া যায়নি।');
        const src = brandLogo(brand);
        if (src) {
          const image = new Image();
          image.src = src;
          await image.decode();
        }
        return brand;
      },
    },
    client,
  );
  const refresh = useCallback(() => {
    void client.invalidateQueries({ queryKey: ['school-branding', epoch] });
  }, [client, epoch]);
  useEffect(() => {
    if (query.data?.institutionMode) setStoredInstitutionMode(query.data.institutionMode);
  }, [query.data?.institutionMode]);
  return {
    brand: enabled && !query.isError ? query.data : undefined,
    error: query.isError ? 'স্কুলের প্রিন্ট সেটিংস বা লোগো লোড হয়নি।' : '',
    refresh,
  };
}
const colors = { navy: '#17365d', green: '#185a43', maroon: '#792c42', slate: '#384657' };
export function brandStyle(brand?: PrintBrand): CSSProperties {
  return {
    '--school-accent': brand?.inkSaver
      ? '#222222'
      : (colors[brand?.palette ?? 'navy'] ?? colors.navy),
  } as CSSProperties;
}
export function SchoolPrintHeader({
  school,
  campus,
  brand,
  compact = false,
}: {
  school: string;
  campus: string;
  brand?: PrintBrand | undefined;
  compact?: boolean;
}): ReactElement {
  const logo = brandLogo(brand);
  return (
    <div
      className={
        'school-print-identity' +
        (compact ? ' school-print-identity-compact' : '') +
        (brand?.inkSaver ? ' school-print-ink-saver' : '')
      }
      style={brandStyle(brand)}
    >
      {logo ? <img className="school-print-logo" src={logo} alt="বিদ্যালয়ের লোগো" /> : null}
      <div className="school-print-identity-text">
        <strong>{brand?.school ?? school}</strong>
        <span>
          {brand?.campus ?? campus}
          {brand?.schoolCode ? ' · ' + brand.schoolCode : ''}
        </span>
        {!compact && brand?.motto ? <span>{brand.motto}</span> : null}
        {!compact && brand?.address ? <span>{brand.address}</span> : null}
        {!compact && (brand?.phone || brand?.email) ? (
          <span>{[brand.phone, brand.email].filter(Boolean).join(' · ')}</span>
        ) : null}
      </div>
    </div>
  );
}
async function normalizeLogo(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw new Error('JPEG, PNG বা WebP ছবি দিন, সর্বোচ্চ ৮ MB।');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 24000000) throw new Error('ছবি অতিরিক্ত বড়।');
    const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ছবি প্রস্তুত হয়নি।');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.7, 0.5]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.startsWith('data:image/jpeg;base64,') && url.length <= 273090) return url.slice(23);
    }
    throw new Error('ছবি ২০০ KB-এর মধ্যে আনুন।');
  } finally {
    bitmap.close();
  }
}
function BrandEditor({ brand, refresh }: { brand: PrintBrand; refresh: () => void }): ReactElement {
  const [draft, setDraft] = useState(brand);
  const [logo, setLogo] = useState<string | null>('keep');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const retry = useRef<{ body: string; key: string } | undefined>(undefined);
  const busy = useRef(false);
  const preview = { ...draft, logoJpeg: logo === 'keep' ? brand.logoJpeg : logo };
  const field = (
    name: 'address' | 'phone' | 'email' | 'schoolCode' | 'motto',
    label: string,
    max: number,
  ) => (
    <label>
      {label}
      <input
        value={draft[name]}
        maxLength={max}
        disabled={pending || !!retry.current}
        onChange={(e) => setDraft((v) => ({ ...v, [name]: e.target.value }))}
      />
    </label>
  );
  async function save(body: string): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    const key = retry.current?.key ?? 'school-branding:' + crypto.randomUUID();
    retry.current = { body, key };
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
        retry.current = undefined;
        refresh();
        window.dispatchEvent(new Event('school-branding-updated'));
      } else {
        if (r.status >= 400 && r.status < 500) retry.current = undefined;
        setMessage(
          v.reason === 'revision-conflict'
            ? 'সেটিংস পরিবর্তিত হয়েছে। রিফ্রেশ করুন।'
            : 'সেটিংস সংরক্ষণ হয়নি।',
        );
      }
    } catch {
      setMessage('একই অনুরোধ পুনরায় যাচাই করুন।');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (retry.current) return;
    const institutionMode = draft.institutionMode ?? 'school';
    const uiLocale = draft.uiLocale ?? 'bn';
    const approvalMode = draft.approvalMode ?? 'dual';
    setStoredInstitutionMode(institutionMode);
    setStoredUiLocale(uiLocale);
    void save(
      JSON.stringify({
        action: 'save',
        revision: brand.revision,
        address: draft.address.trim(),
        phone: draft.phone.trim(),
        email: draft.email.trim(),
        schoolCode: draft.schoolCode.trim(),
        motto: draft.motto.trim(),
        palette: draft.palette,
        inkSaver: draft.inkSaver,
        logo,
        institutionMode,
        uiLocale,
        approvalMode,
      }),
    );
  }
  return (
    <form onSubmit={submit}>
      <fieldset disabled={!brand.canEdit || pending || !!retry.current}>
        <label>
          স্কুলের লোগো
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                setPending(true);
                void normalizeLogo(file)
                  .then(setLogo)
                  .catch((e: unknown) =>
                    setMessage(e instanceof Error ? e.message : 'তথ্য পাওয়া যায়নি।'),
                  )
                  .finally(() => setPending(false));
              }
            }}
          />
        </label>
        <button type="button" onClick={() => setLogo(null)}>
          লোগো সরান
        </button>
        {field('address', 'স্কুলের ঠিকানা', 240)}
        {field('phone', 'স্কুল অফিস ফোন', 40)}
        {field('email', 'স্কুল অফিস ইমেইল', 120)}
        {field('schoolCode', 'স্কুল কোড / EIIN', 40)}
        {field('motto', 'স্কুলের মূলমন্ত্র', 100)}
        <label>
          প্রিন্টের রং
          <select
            value={draft.palette}
            onChange={(e) =>
              setDraft((v) => ({ ...v, palette: e.target.value as PrintBrand['palette'] }))
            }
          >
            <option value="navy">নেভি ব্লু</option>
            <option value="green">সবুজ</option>
            <option value="maroon">মেরুন</option>
            <option value="slate">স্লেট</option>
          </select>
        </label>
        <label>
          প্রতিষ্ঠানের ধরন (Institution Mode)
          <select
            value={draft.institutionMode ?? 'school'}
            onChange={(e) =>
              setDraft((v) => ({
                ...v,
                institutionMode: e.target.value as InstitutionMode,
              }))
            }
          >
            <option value="school">স্কুল / কলেজ (School)</option>
            <option value="alia_madrasa">আলিয়া মাদ্রাসা (Alia Madrasa)</option>
            <option value="qawmi_madrasa">কওমি / হিফজ মাদ্রাসা (Qawmi &amp; Hifz)</option>
          </select>
        </label>
        <label>
          ডিফল্ট ভাষা (UI Language)
          <select
            value={draft.uiLocale ?? 'bn'}
            onChange={(e) => setDraft((v) => ({ ...v, uiLocale: e.target.value as UiLocale }))}
          >
            <option value="bn">বাংলা (ডিফল্ট)</option>
            <option value="en">English</option>
          </select>
        </label>
        <label>
          অনুমোদন নীতি (Approval Mode)
          <select
            value={draft.approvalMode ?? 'dual'}
            onChange={(e) =>
              setDraft((v) => ({ ...v, approvalMode: e.target.value as ApprovalMode }))
            }
          >
            <option value="dual">দ্বৈত অনুমোদন — Strict Dual-Approval (বড় প্রতিষ্ঠানের জন্য)</option>
            <option value="solo">একক অপারেটর — Single-Operator (ছোট স্কুল/মাদ্রাসার জন্য)</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={draft.inkSaver}
            onChange={(e) => setDraft((v) => ({ ...v, inkSaver: e.target.checked }))}
          />{' '}
          কালি সাশ্রয়ী সাদা-কালো
        </label>
        <div className="school-brand-preview" style={brandStyle(preview)}>
          <SchoolPrintHeader school={brand.school} campus={brand.campus} brand={preview} />
          <p>{preview.motto}</p>
          <h3>প্রিন্ট হেডার প্রিভিউ</h3>
        </div>
        <button type="submit">প্রিন্ট সেটিংস সংরক্ষণ</button>
      </fieldset>
      <p role="status">{message}</p>
      {retry.current && !pending ? (
        <button
          type="button"
          onClick={() => {
            if (retry.current) void save(retry.current.body);
          }}
        >
          আগের অনুরোধ পুনরায় যাচাই
        </button>
      ) : null}
    </form>
  );
}
export function BasicSchoolBranding(): ReactElement {
  const { brand, error, refresh } = usePrintBrand();
  return (
    <section>
      <h3>স্কুলের লোগো ও প্রিন্ট পরিচিতি</h3>
      <p>
        প্রতিটি ক্যাম্পাসের নিজস্ব লোগো, ঠিকানা ও প্রিন্টের রং। নাম পরিবর্তনের জন্য স্কুল পরিচিতি
        ব্যবহার করুন।
      </p>
      <button type="button" onClick={refresh}>
        রিফ্রেশ
      </button>
      {brand ? (
        <BrandEditor key={brand.revision} brand={brand} refresh={refresh} />
      ) : (
        <p role="status">{error || 'লোড হচ্ছে…'}</p>
      )}
    </section>
  );
}
