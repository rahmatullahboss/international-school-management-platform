import { useEffect, useState, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';
import {
  suggestedGradingPolicy,
  evaluateSchoolGrade,
  validateSchoolGradingPolicy,
  type SchoolGradingPolicy,
  type ComponentScore,
} from './school-grading-policy';

type SavedPolicy = {
  id: string;
  code: string;
  version: number;
  config: SchoolGradingPolicy;
};
type ListReply = { ok: boolean; reason?: string; policies?: SavedPolicy[] };
const endpoint = '/auth/v1/school/grading-policy';
const feedback: Record<string, string> = {
  'revision-conflict': 'অন্য প্রশাসক একই নীতি পরিবর্তন করেছেন। তালিকা রিফ্রেশ করে দেখুন।',
  'permission-denied': 'এই নীতি প্রকাশের অনুমতি নেই।',
  'tenant-admin-required': 'একাধিক ক্যাম্পাসের নীতি কেন্দ্রীয় প্রশাসক নির্ধারণ করবেন।',
  conflict: 'এই পরিবর্তনটি অন্য অনুরোধের সঙ্গে মিলছে।',
  invalid: 'নীতির সব ঘর ও নম্বরের ওজন যাচাই করুন।',
};
const nextCode = (code: string) =>
  code
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/gu, '')
    .slice(0, 20);
export function SchoolGradingPolicySettings(): ReactElement {
  const [policy, setPolicy] = useState<SchoolGradingPolicy>(() => suggestedGradingPolicy());
  const [policies, setPolicies] = useState<SavedPolicy[]>([]);
  const [version, setVersion] = useState(0);
  const [scores, setScores] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void (async () => {
      try {
        const response = await fetch(endpoint, {
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        });
        const result = await readBasicJson<ListReply>(response);
        if (!response.ok || result.ok !== true || !Array.isArray(result.policies))
          throw Error(feedback[result.reason ?? ''] ?? 'গ্রেডিং নীতি লোড হয়নি।');
        if (controller.signal.aborted) return;
        setPolicies(result.policies);
        if (selected) {
          const latest = result.policies.find((item) => item.id === selected);
          if (latest) {
            setPolicy(latest.config);
            setVersion(latest.version);
            setScores({});
          }
        }
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : 'লোড ব্যর্থ হয়েছে।');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [reload, selected]);

  function update(next: Partial<SchoolGradingPolicy>) {
    setPolicy((prev) => ({ ...prev, ...next }));
    setNotice('');
  }
  function loadVersion(id: string) {
    setSelected(id);
    const row = policies.find((item) => item.id === id);
    if (row) {
      setPolicy(row.config);
      setVersion(row.version);
    } else {
      setPolicy(suggestedGradingPolicy());
      setVersion(0);
    }
    setScores({});
    setError('');
  }
  const violations = validateSchoolGradingPolicy(policy);
  const samples: ComponentScore[] = policy.components.map((item) => {
    const raw = scores[item.code]?.trim() ?? '';
    return { code: item.code, max: 100, earned: raw === '' ? null : Number(raw) };
  });
  let preview = '';
  if (!violations.length) {
    try {
      const outcome = evaluateSchoolGrade(policy, samples);
      preview =
        outcome.status === 'incomplete'
          ? 'নমুনা হিসাবের জন্য সব অংশে নম্বর দিন।'
          : `${outcome.percent}% · ${outcome.label} · ${outcome.passing ? 'উত্তীর্ণ' : 'উত্তীর্ণ নয়'}${outcome.gradePoint === null ? '' : ` · GPA point ${outcome.gradePoint}`}`;
    } catch {
      preview = 'প্রদত্ত নম্বরগুলো অংশের পূর্ণমানের মধ্যে দিন।';
    }
  }
  async function publish() {
    if (violations.length || saving || loading) return;
    if (
      !window.confirm(
        'এই নীতির নতুন immutable version প্রকাশ করবেন? পুরোনো পরীক্ষার ফল পরিবর্তন হবে না।',
      )
    )
      return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': 'school-grading:' + crypto.randomUUID(),
        },
        body: JSON.stringify({ action: 'publish', ...policy, expectedVersion: version }),
      });
      const result = await readBasicJson<{
        ok: boolean;
        reason?: string;
        version?: number;
        id?: string;
      }>(response);
      if (!response.ok || !result.ok)
        throw Error(feedback[result.reason ?? ''] ?? 'নীতি প্রকাশ করা যায়নি।');
      setVersion(result.version ?? version + 1);
      setSelected(result.id ?? '');
      setNotice('নতুন version প্রকাশিত হয়েছে। এটি বিদ্যমান ফলাফলে স্বয়ংক্রিয়ভাবে প্রয়োগ হবে না।');
      setReload((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'সংরক্ষণ হয়নি।');
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="school-wizard" aria-label="গ্রেডিং ও GPA নীতি">
      <header className="wizard-header">
        <div>
          <p className="wizard-eyebrow">S05 · Grading policy</p>
          <h2>পরীক্ষা, গ্রেড ও GPA নিয়ম</h2>
          <p>
            প্রতিষ্ঠানের নিয়ম অনুযায়ী গ্রেডিং তৈরি করুন। এগুলো নমুনা সেটিংস, কোনো বোর্ডের
            বাধ্যতামূলক নীতি নয়।
          </p>
        </div>
        <button type="button" disabled={saving} onClick={() => setReload((v) => v + 1)}>
          রিফ্রেশ
        </button>
      </header>
      <p className="wizard-info">
        এখানে প্রকাশিত নিয়ম ভবিষ্যৎ ফলাফল গণনার জন্য প্রস্তুত হবে। বর্তমান Basic পরীক্ষার পুরোনো raw
        marks এবং প্রকাশিত মার্কশিট স্বয়ংক্রিয়ভাবে নতুন নীতিতে বদলাবে না।
      </p>
      {loading ? <p role="status">সংরক্ষিত নীতি লোড হচ্ছে…</p> : null}
      {policies.length > 0 ? (
        <label>
          আগের নীতি থেকে সংস্করণ তৈরি করুন
          <select value={selected} disabled={saving} onChange={(e) => loadVersion(e.target.value)}>
            <option value="">নতুন নীতি</option>
            {policies.map((item) => (
              <option key={item.id} value={item.id}>
                {item.config.name} · {item.code} · v{item.version}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="wizard-fields">
        <label>
          নীতির কোড
          <input
            value={policy.code}
            disabled={saving || version > 0}
            onChange={(e) => update({ code: nextCode(e.target.value) })}
            maxLength={20}
          />
        </label>
        <label>
          নীতির নাম
          <input
            value={policy.name}
            disabled={saving}
            maxLength={120}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        <label>
          মূল্যায়নের ধরন
          <select
            disabled={saving}
            value={policy.mode}
            onChange={(e) => {
              const mode = e.target.value as SchoolGradingPolicy['mode'];
              update({
                mode,
                bands: policy.bands.map((band) => ({
                  ...band,
                  gradePoint: mode === 'qualitative' ? null : (band.gradePoint ?? 0),
                })),
                optionalBonus: mode === 'qualitative' ? null : policy.optionalBonus,
              });
            }}
          >
            <option value="numeric">নম্বর ও GPA</option>
            <option value="qualitative">গুণগত মূল্যায়ন (GPA ছাড়া)</option>
          </select>
        </label>
        <label>
          অনুপস্থিত পরীক্ষার্থীর নম্বর
          <select
            disabled={saving}
            value={policy.missing}
            onChange={(e) => update({ missing: e.target.value as SchoolGradingPolicy['missing'] })}
          >
            <option value="incomplete">অসম্পূর্ণ রাখুন</option>
            <option value="zero">শুধু নথিভুক্ত অনুপস্থিতিতে ০ ধরুন</option>
          </select>
        </label>
      </div>
      <h3>নম্বরের অংশ ও ন্যূনতম পাস</h3>
      <p>লিখিত, MCQ, মৌখিক বা ব্যবহারিক—প্রতিটির ওজনের যোগফল অবশ্যই ১০০% হবে।</p>
      {policy.components.map((part, i) => (
        <div className="wizard-info" key={part.code + '-' + i}>
          <div className="wizard-fields">
            <label>
              কোড
              <input
                value={part.code}
                disabled={saving}
                maxLength={20}
                onChange={(e) => {
                  const components = policy.components.map((x, j) =>
                    j === i ? { ...x, code: nextCode(e.target.value) } : x,
                  );
                  update({ components });
                }}
              />
            </label>
            <label>
              নাম
              <input
                value={part.label}
                disabled={saving}
                maxLength={100}
                onChange={(e) =>
                  update({
                    components: policy.components.map((x, j) =>
                      j === i ? { ...x, label: e.target.value } : x,
                    ),
                  })
                }
              />
            </label>
            <label>
              ওজন %
              <input
                type="number"
                min="0.01"
                max="100"
                step="0.01"
                value={part.weight}
                disabled={saving}
                onChange={(e) =>
                  update({
                    components: policy.components.map((x, j) =>
                      j === i ? { ...x, weight: Number(e.target.value) } : x,
                    ),
                  })
                }
              />
            </label>
            <label>
              ন্যূনতম পাস %
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={part.minimumPass}
                disabled={saving}
                onChange={(e) =>
                  update({
                    components: policy.components.map((x, j) =>
                      j === i ? { ...x, minimumPass: Number(e.target.value) } : x,
                    ),
                  })
                }
              />
            </label>
          </div>
          {policy.components.length > 1 ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => update({ components: policy.components.filter((_, j) => j !== i) })}
            >
              এই অংশ বাদ দিন
            </button>
          ) : null}
        </div>
      ))}
      <button
        type="button"
        disabled={saving || policy.components.length >= 8}
        onClick={() =>
          update({
            components: [
              ...policy.components,
              {
                code: 'NEW' + (policy.components.length + 1),
                label: 'নতুন অংশ',
                weight: 0,
                minimumPass: 0,
              },
            ],
          })
        }
      >
        + নম্বরের অংশ
      </button>

      <h3>গ্রেড সীমা (ছোট থেকে বড়)</h3>
      {policy.bands.map((band, i) => (
        <div className="wizard-info" key={i}>
          <div className="wizard-fields">
            <label>
              গ্রেডের নাম
              <input
                value={band.label}
                disabled={saving}
                maxLength={50}
                onChange={(e) =>
                  update({
                    bands: policy.bands.map((x, j) =>
                      j === i ? { ...x, label: e.target.value } : x,
                    ),
                  })
                }
              />
            </label>
            <label>
              এই গ্রেডের শুরু %
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={band.minPercent}
                disabled={saving || i === 0}
                onChange={(e) =>
                  update({
                    bands: policy.bands.map((x, j) =>
                      j === i ? { ...x, minPercent: Number(e.target.value) } : x,
                    ),
                  })
                }
              />
            </label>
            {policy.mode === 'numeric' ? (
              <label>
                GPA পয়েন্ট
                <input
                  type="number"
                  min="0"
                  max="10"
                  step="0.25"
                  value={band.gradePoint ?? 0}
                  disabled={saving}
                  onChange={(e) =>
                    update({
                      bands: policy.bands.map((x, j) =>
                        j === i ? { ...x, gradePoint: Number(e.target.value) } : x,
                      ),
                    })
                  }
                />
              </label>
            ) : null}
            <label>
              পাস অবস্থা
              <select
                disabled={saving}
                value={band.passing ? 'pass' : 'fail'}
                onChange={(e) =>
                  update({
                    bands: policy.bands.map((x, j) =>
                      j === i ? { ...x, passing: e.target.value === 'pass' } : x,
                    ),
                  })
                }
              >
                <option value="pass">উত্তীর্ণ</option>
                <option value="fail">অনুত্তীর্ণ</option>
              </select>
            </label>
          </div>
          {policy.bands.length > 1 && i > 0 ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => update({ bands: policy.bands.filter((_, j) => j !== i) })}
            >
              গ্রেড বাদ দিন
            </button>
          ) : null}
        </div>
      ))}
      <button
        type="button"
        disabled={saving || policy.bands.length >= 20}
        onClick={() =>
          update({
            bands: [
              ...policy.bands,
              {
                label: 'নতুন গ্রেড ' + (policy.bands.length + 1),
                minPercent: 100,
                gradePoint: policy.mode === 'numeric' ? 0 : null,
                passing: true,
              },
            ],
          })
        }
      >
        + গ্রেড সীমা
      </button>

      {policy.mode === 'numeric' ? (
        <details>
          <summary>চতুর্থ বিষয়ের GPA বোনাস (ঐচ্ছিক)</summary>
          <label>
            <input
              type="checkbox"
              disabled={saving}
              checked={policy.optionalBonus !== null}
              onChange={(e) =>
                update({ optionalBonus: e.target.checked ? { threshold: 2, cap: 3 } : null })
              }
            />
            বোনাস চালু করুন
          </label>
          {policy.optionalBonus ? (
            <div className="wizard-fields">
              <label>
                বোনাস শুরুর পয়েন্ট
                <input
                  type="number"
                  min="0"
                  max="10"
                  step="0.25"
                  value={policy.optionalBonus.threshold}
                  disabled={saving}
                  onChange={(e) =>
                    update({
                      optionalBonus: {
                        ...policy.optionalBonus!,
                        threshold: Number(e.target.value),
                      },
                    })
                  }
                />
              </label>
              <label>
                সর্বোচ্চ বোনাস
                <input
                  type="number"
                  min="0"
                  max="10"
                  step="0.25"
                  value={policy.optionalBonus.cap}
                  disabled={saving}
                  onChange={(e) =>
                    update({
                      optionalBonus: { ...policy.optionalBonus!, cap: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>
          ) : null}
        </details>
      ) : null}
      <h3>উদাহরণ দিয়ে হিসাব দেখুন</h3>
      <div className="wizard-fields">
        {policy.components.map((part) => (
          <label key={part.code}>
            {' '}
            {part.label} (পূর্ণমান ১০০)
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              aria-label={part.label + ' নমুনা নম্বর'}
              value={scores[part.code] ?? ''}
              placeholder="নম্বর"
              onChange={(e) => setScores((prev) => ({ ...prev, [part.code]: e.target.value }))}
            />
          </label>
        ))}
      </div>
      <p role="status" className="wizard-info">
        {violations.length ? violations.join(' ') : preview}
      </p>
      <button
        className="wizard-primary"
        type="button"
        disabled={loading || saving || violations.length > 0}
        onClick={() => void publish()}
      >
        {saving ? 'প্রকাশ হচ্ছে…' : `নতুন গ্রেডিং নীতি প্রকাশ করুন (পরবর্তী v${version + 1})`}
      </button>
      {notice ? <p role="status">{notice}</p> : null}
      {error ? (
        <p role="alert" className="wizard-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
