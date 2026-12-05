import { useEffect, useState } from 'react';
import { readBasicJson } from './basic-json';
type SetupRead = {
  ok: true;
  canSetup: boolean;
  years: unknown[];
  terms: unknown[];
  curricula: unknown[];
  courses: unknown[];
  sections: unknown[];
  staff: { loginLinked: boolean }[];
  assignments: unknown[];
  dailyPolicyId: string | null;
  financeReady: boolean;
};
export function setupSteps(data: SetupRead) {
  return [
    {
      label: 'শিক্ষাবর্ষ ও টার্ম',
      ready: data.years.length > 0 && data.terms.length > 0,
      href: '/admin/settings',
    },
    {
      label: 'শ্রেণি, শাখা ও বিষয়',
      ready: data.curricula.length > 0 && data.courses.length > 0 && data.sections.length > 0,
      href: '/admin/settings',
    },
    { label: 'প্রাথমিক হিসাব', ready: data.financeReady, href: '/admin/finance-setup' },
    {
      label: 'কর্মচারীর লগইন',
      ready: data.staff.some((s) => s.loginLinked),
      href: '/admin/invitations',
    },
    {
      label: 'শিক্ষক বরাদ্দ ও হাজিরা নীতি',
      ready: data.assignments.length > 0 && data.dailyPolicyId !== null,
      href: '/admin/settings',
    },
  ];
}
export function SchoolSetupChecklist({ allowed }: { allowed: readonly string[] }) {
  const [state, setState] = useState<SetupRead>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    void fetch('/auth/v1/school/setup', {
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const result = await readBasicJson<SetupRead>(response);
        if (
          !response.ok ||
          !result.ok ||
          !result.canSetup ||
          ![
            result.years,
            result.terms,
            result.curricula,
            result.courses,
            result.sections,
            result.staff,
            result.assignments,
          ].every(Array.isArray) ||
          typeof result.financeReady !== 'boolean'
        )
          throw new Error('setup unavailable');
        if (!controller.signal.aborted) setState(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState(undefined);
          setFailed(true);
        }
      });
    return () => controller.abort();
  }, [revision]);
  const steps = state ? setupSteps(state).filter((step) => allowed.includes(step.href)) : [];
  if (state && steps.every((step) => step.ready)) return null;
  return (
    <section className="management-dashboard-finance management-setup-checklist">
      <header>
        <h2>স্কুল চালুর প্রস্তুতি</h2>
        <a href="/admin/settings">স্কুল সেটিংস</a>
      </header>
      {failed ? (
        <>
          <p role="status">সেটআপের অবস্থা পাওয়া যায়নি।</p>
          <button
            className="management-summary-action"
            type="button"
            onClick={() => setRevision((v) => v + 1)}
          >
            পুনরায় চেষ্টা করুন
          </button>
        </>
      ) : state ? (
        <>
          <p>
            {steps.filter((step) => step.ready).length}/{steps.length} প্রাথমিক ধাপ প্রস্তুত।
            অসম্পূর্ণ কাজ থেকে আবার শুরু করতে পারবেন।
          </p>
          <progress
            className="management-setup-progress"
            aria-label="স্কুল সেটআপ অগ্রগতি"
            value={steps.filter((step) => step.ready).length}
            max={steps.length || 1}
          />
          <ol>
            {steps.map((step) => (
              <li key={step.label} data-ready={step.ready}>
                <span className="setup-task-label">
                  <span aria-hidden="true">{step.ready ? '✓' : '○'}</span> {step.label}
                </span>
                <span>{step.ready ? 'প্রাথমিক তথ্য আছে' : 'সেটআপ প্রয়োজন'}</span>
              </li>
            ))}
          </ol>
          <a className="management-setup-continue" href="/admin/settings">
            সেটআপ চালিয়ে যান →
          </a>
        </>
      ) : (
        <p role="status">সেটআপের অবস্থা লোড হচ্ছে…</p>
      )}
    </section>
  );
}
