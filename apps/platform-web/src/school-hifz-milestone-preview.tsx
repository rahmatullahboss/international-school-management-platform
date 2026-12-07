import { useMemo, useState, type ReactElement } from 'react';
import {
  buildHifzMilestones,
  hifzOralOutcomes,
  hifzStages,
  labelHifzOralOutcome,
  type HifzUnit,
  type HifzStage,
  type HifzOralOutcome,
} from './school-hifz-milestone';

/** Optional Hifz track configuration preview: no student writes or grade/GPA. */
export function SchoolHifzMilestonePreview(): ReactElement {
  const [unit, setUnit] = useState<HifzUnit>('juz');
  const [stage, setStage] = useState<HifzStage>('new');
  const [first, setFirst] = useState(1);
  const [last, setLast] = useState(10);
  const [batchSize, setBatchSize] = useState(1);
  const [oralOutcome, setOralOutcome] = useState<HifzOralOutcome>('not-assessed');

  const { plan, error } = useMemo(() => {
    try {
      return {
        plan: buildHifzMilestones({ unit, stage, first, last, batchSize }),
        error: '',
      };
    } catch (cause) {
      return {
        plan: undefined,
        error: cause instanceof Error ? cause.message : 'হিফজ পরিকল্পনার তথ্য যাচাই করুন।',
      };
    }
  }, [unit, stage, first, last, batchSize]);

  return (
    <details className="wizard-calendar-preview" data-testid="s10-hifz-milestone-preview">
      <summary>হিফজ মুখস্থ, পুনরাবৃত্তি ও মৌখিক মূল্যায়নের খসড়া</summary>
      <p className="wizard-note">
        এই বিকল্প পরিকল্পনা শুধু হিফজ শিক্ষাধারার জন্য। জুয বা সূরা অনুযায়ী সাবাক, সাম্প্রতিক ও
        পুরোনো পুনরাবৃত্তির ধাপ ঠিক করতে পারবেন।{' '}
        <strong>
          এখানে কোনো শিক্ষার্থীর নাম, শুনানি, নম্বর, GPA বা প্রগ্রেস সংরক্ষণ হচ্ছে না।
        </strong>{' '}
        এটি GPA-ভিত্তিক পরীক্ষার নিয়ম নয়। বাস্তব শিক্ষার্থীভিত্তিক record-এর জন্য আলাদা নিরাপদ
        workflow লাগবে।
      </p>
      <div className="wizard-fields">
        <label>
          গণনার একক
          <select
            value={unit}
            onChange={(event) => {
              const next = event.target.value as HifzUnit;
              setUnit(next);
              setFirst(1);
              setLast(next === 'juz' ? 10 : 20);
            }}
          >
            <option value="juz">জুয / পারা (১–৩০)</option>
            <option value="surah">সূরা (১–১১৪)</option>
          </select>
        </label>
        <label>
          অনুশীলনের ধাপ
          <select value={stage} onChange={(event) => setStage(event.target.value as HifzStage)}>
            {Object.entries(hifzStages).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          শুরু
          <input
            type="number"
            min={1}
            max={unit === 'juz' ? 30 : 114}
            value={first}
            onChange={(event) => setFirst(Number(event.target.value))}
          />
        </label>
        <label>
          শেষ
          <input
            type="number"
            min={1}
            max={unit === 'juz' ? 30 : 114}
            value={last}
            onChange={(event) => setLast(Number(event.target.value))}
          />
        </label>
        <label>
          প্রতি ধাপে এককের সংখ্যা
          <input
            type="number"
            min={1}
            max={10}
            value={batchSize}
            onChange={(event) => setBatchSize(Number(event.target.value))}
          />
        </label>
        <label>
          মৌখিক শুনানির নমুনা অবস্থা
          <select
            value={oralOutcome}
            onChange={(event) => setOralOutcome(event.target.value as HifzOralOutcome)}
          >
            {Object.entries(hifzOralOutcomes).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {plan ? (
        <div className="wizard-info" aria-label="হিফজ অনুশীলনের খসড়া তালিকা">
          <strong>
            {hifzStages[stage]} · {plan.length.toLocaleString('bn-BD')}টি ধাপ
          </strong>
          <p>
            মৌখিক অবস্থার নমুনা: {labelHifzOralOutcome(oralOutcome)}। এটি কেবল rubric প্রদর্শন, সব
            ধাপের মূল্যায়ন হিসেবে গণ্য নয়।
          </p>
          <ol>
            {plan.slice(0, 12).map((item) => (
              <li key={item.sequence}>
                {unit === 'juz' ? 'পারা' : 'সূরা'} {item.first}–{item.last} · মৌখিক মূল্যায়ন এখনো
                হয়নি
              </li>
            ))}
          </ol>
          {plan.length > 12 ? (
            <p>আরও {(plan.length - 12).toLocaleString('bn-BD')}টি ধাপ রয়েছে।</p>
          ) : null}
          <p className="wizard-note">
            গুণগত মৌখিক পর্যবেক্ষণকে নম্বর, পাস/ফেল বা GPA হিসেবে স্বয়ংক্রিয়ভাবে রূপান্তর করা হবে
            না।
          </p>
        </div>
      ) : null}
    </details>
  );
}
