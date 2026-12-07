import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { Setup } from './basic-school-setup';
import { readWizardSetup, writeWizardSetup } from './school-wizard-data';
import {
  applySchoolYearSectionRollover,
  planSchoolYearSectionRollover,
  type RolloverInput,
} from './school-year-section-rollover';

/**
 * Explicit S06 structural setup. No student/enrollment/staff/attendance/fee write.
 * Every new section passes through the existing signed school.basic.section API.
 */
export function SchoolYearSectionRollover({
  setup,
  onUpdated,
}: {
  setup: Setup;
  onUpdated: (setup: Setup) => void;
}): ReactElement {
  const [sourceYearId, setSourceYearId] = useState('');
  const [targetYearId, setTargetYearId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);

  const sourceYear = setup.years.find((year) => year.id === sourceYearId);
  const targetYear = setup.years.find((year) => year.id === targetYearId);
  const sourceTerm = setup.terms.find(
    (term) => term.yearId === sourceYearId && term.endsOn === sourceYear?.endsOn,
  );
  const targetTerm = setup.terms.find(
    (term) => term.yearId === targetYearId && term.startsOn === targetYear?.startsOn,
  );
  const selection: RolloverInput = {
    sourceYearId,
    sourceTermId: sourceTerm?.id ?? '',
    targetYearId,
    targetTermId: targetTerm?.id ?? '',
  };

  let plan: ReturnType<typeof planSchoolYearSectionRollover> | undefined;
  let warning = '';
  if (sourceYear && targetYear) {
    try {
      plan = planSchoolYearSectionRollover(setup, selection);
    } catch (cause) {
      warning =
        cause instanceof Error ? cause.message : 'শাখার কাঠামো স্থানান্তরের আগে তথ্য যাচাই করুন।';
    }
  }

  async function apply(): Promise<void> {
    if (busy || !plan?.toCreate.length || !setup.canSetup || !setup.singleCampus) return;
    if (
      !window.confirm(
        `আগের শিক্ষাবর্ষের ${plan.toCreate.length}টি শাখার কাঠামো নতুন বছরের প্রথম টার্মে কপি করবেন?\n\nকোনো শিক্ষার্থী, ভর্তি, শিক্ষক, উপস্থিতি, ফলাফল, রুটিন বা ফি স্থানান্তর করা হবে না। মাঝপথে ব্যর্থ হলে পুনরায় চালাতে পারবেন।`,
      )
    )
      return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await applySchoolYearSectionRollover(
        selection,
        () => readWizardSetup(controller.signal),
        (payload) => writeWizardSetup('section', payload, controller.signal),
        onUpdated,
      );
      if (!controller.signal.aborted) {
        const next = planSchoolYearSectionRollover(result, selection);
        setMessage(
          `শাখার কাঠামো যাচাই সম্পন্ন। মোট ${next.total}টি শাখা নতুন টার্মে পাওয়া গেছে। শিক্ষার্থী/শিক্ষক/ফি অপরিবর্তিত।`,
        );
      }
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          (cause instanceof Error ? cause.message : 'শাখা সংরক্ষণ হয়নি।') +
            ' আগে সংরক্ষিত শাখা অপরিবর্তিত থাকবে; আবার চালালে শুধু অনুপস্থিত শাখা যোগ হবে।',
        );
    } finally {
      if (current.current === controller) current.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <details className="wizard-calendar-preview wizard-rollover">
      <summary>নতুন শিক্ষাবর্ষে আগের শাখার কাঠামো পুনর্ব্যবহার করুন</summary>
      <p className="wizard-note">
        এটি শুধু শাখার নাম, শ্রেণি, মূল বিষয় ও ধারণক্ষমতা নতুন টার্মে কপি করবে। শিক্ষার্থী
        ভর্তি/প্রমোশন, শিক্ষক নিয়োগ, হাজিরা, ফলাফল, রুটিন ও হিসাব কখনো স্বয়ংক্রিয়ভাবে বদলাবে না।
        নতুন শিক্ষাবর্ষ ও তার প্রথম টার্ম আগে সংরক্ষণ করতে হবে।
      </p>
      {!setup.canSetup || !setup.singleCampus ? (
        <p className="wizard-note" role="alert">
          এই কাজের জন্য অনুমোদিত এক-ক্যাম্পাস School Setup account প্রয়োজন।
        </p>
      ) : setup.years.length < 2 ? (
        <p className="wizard-note">
          অন্তত দুটি সংরক্ষিত শিক্ষাবর্ষ থাকলে শাখা-কাঠামো স্থানান্তর করা যাবে।
        </p>
      ) : (
        <>
          <div className="wizard-fields">
            <label>
              আগের শিক্ষাবর্ষ
              <select
                value={sourceYearId}
                disabled={busy}
                onChange={(event) => {
                  setSourceYearId(event.target.value);
                  setTargetYearId('');
                  setError('');
                  setMessage('');
                }}
              >
                <option value="">নির্বাচন করুন</option>
                {setup.years.map((year) => (
                  <option key={year.id} value={year.id}>
                    {year.name} ({year.startsOn} – {year.endsOn})
                  </option>
                ))}
              </select>
            </label>
            <label>
              নতুন শিক্ষাবর্ষ
              <select
                value={targetYearId}
                disabled={busy || !sourceYear}
                onChange={(event) => {
                  setTargetYearId(event.target.value);
                  setError('');
                  setMessage('');
                }}
              >
                <option value="">নির্বাচন করুন</option>
                {setup.years
                  .filter((year) => Boolean(sourceYear && year.startsOn > sourceYear.endsOn))
                  .map((year) => (
                    <option key={year.id} value={year.id}>
                      {year.name} ({year.startsOn} – {year.endsOn})
                    </option>
                  ))}
              </select>
            </label>
          </div>
          {warning ? (
            <p className="wizard-note" role="alert">
              {warning}
            </p>
          ) : null}
          {plan ? (
            <div className="wizard-info" aria-label="শিক্ষাবর্ষের শাখা স্থানান্তর পরিকল্পনা">
              <strong>
                আগের টার্ম: {sourceTerm?.name} · নতুন প্রথম টার্ম: {targetTerm?.name}
              </strong>
              <p>
                মোট {plan.total.toLocaleString('bn-BD')}টি শাখা · আগে থেকেই আছে{' '}
                {plan.existing.toLocaleString('bn-BD')}টি · নতুন কপি হবে{' '}
                {plan.toCreate.length.toLocaleString('bn-BD')}টি
              </p>
              {plan.toCreate.length ? (
                <ul>
                  {plan.toCreate.slice(0, 12).map((item) => (
                    <li key={item.sourceSectionId}>
                      {item.name} — ধারণক্ষমতা {item.payload.capacity}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>নতুন টার্মে সব শাখা আগে থেকেই রয়েছে; নতুন কোনো শাখা তৈরি হবে না।</p>
              )}
              {plan.toCreate.length > 12 ? (
                <p className="wizard-note">
                  আরও {(plan.toCreate.length - 12).toLocaleString('bn-BD')}টি শাখা কপি হবে।
                </p>
              ) : null}
              <button
                type="button"
                disabled={busy || !plan.toCreate.length}
                onClick={() => void apply()}
              >
                {busy ? 'শাখা যাচাই ও সংরক্ষণ হচ্ছে…' : 'শুধু শাখার কাঠামো কপি করুন'}
              </button>
            </div>
          ) : null}
          {busy ? <p role="status">প্রতিটি শাখা আলাদাভাবে সংরক্ষণ ও পুনরায় যাচাই হচ্ছে…</p> : null}
          {message ? <p role="status">{message}</p> : null}
          {error ? <p role="alert">{error}</p> : null}
        </>
      )}
    </details>
  );
}
