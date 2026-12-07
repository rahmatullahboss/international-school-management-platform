import { useMemo, useState, type ReactElement } from 'react';
import { formatOperatorMinorAmount } from './production-operator-money';
import { previewFeeCadence, type FeeCadence } from './school-fee-cadence';

type FeeOption = Readonly<{ id: string; name: string; amountMinor: string }>;
const cadenceChoices: readonly { value: FeeCadence; label: string }[] = [
  { value: 'one-time', label: 'এককালীন' },
  { value: 'weekly', label: 'সাপ্তাহিক (পরিকল্পনা মাত্র)' },
  { value: 'monthly', label: 'মাসিক' },
  { value: 'quarterly', label: 'প্রতি তিন মাসে (পরিকল্পনা মাত্র)' },
  { value: 'annually', label: 'বার্ষিক (পরিকল্পনা মাত্র)' },
];

/**
 * Read-only research/preview of requested S07 recurrence options.
 * No form submission, charge posting, saved preference or API call.
 */
export function SchoolFeeCadencePreview({
  feeItems,
  today,
}: {
  feeItems: readonly FeeOption[];
  today: string;
}): ReactElement {
  const [feeItemId, setFeeItemId] = useState('');
  const [frequency, setFrequency] = useState<FeeCadence>('monthly');
  const [startsOn, setStartsOn] = useState(today.slice(0, 7) + '-01');
  const [endsOn, setEndsOn] = useState(today.slice(0, 4) + '-12-31');
  const [dueDays, setDueDays] = useState('10');
  const selected = feeItems.find((item) => item.id === feeItemId);
  const { plan, error } = useMemo(() => {
    if (!selected) return { plan: undefined, error: '' };
    try {
      return {
        plan: previewFeeCadence({
          startsOn,
          endsOn,
          frequency,
          dueDays: dueDays.trim() === '' ? Number.NaN : Number(dueDays),
          amountMinor: selected.amountMinor,
        }),
        error: '',
      };
    } catch (cause) {
      return {
        plan: undefined,
        error: cause instanceof Error ? cause.message : 'ফি পরিকল্পনার তারিখ যাচাই করুন।',
      };
    }
  }, [selected, startsOn, endsOn, frequency, dueDays]);

  return (
    <details className="wizard-calendar-preview" data-testid="s07-fee-cadence-preview">
      <summary>আরও নমনীয় ফি — সময়সূচির খসড়া হিসাব</summary>
      <p className="wizard-note">
        এখানে শুধু সম্ভাব্য ফি ও সময়সূচি দেখা যাবে।{' '}
        <strong>কোনো ফি, দাবি বা ছাড় সংরক্ষণ অথবা শিক্ষার্থীর নামে বিল করা হবে না।</strong> বর্তমান
        signed বিলিং ব্যবস্থায় মাসিক ও এককালীন ফি চালু আছে; সাপ্তাহিক, তিন-মাস অন্তর ও বার্ষিক বিলিং
        এখনো চালু হয়নি।
      </p>
      <p className="wizard-note">
        খসড়ায় শুরুর দিন থেকে তারিখ গণনা হয়। প্রকৃত মাসিক ও এককালীন বিলে মাসভিত্তিক সময়, শিক্ষার্থীর
        যোগ্যতা এবং বিল তৈরির দিনের নিয়ম প্রযোজ্য। খসড়া চূড়ান্ত বিলের নিশ্চয়তা নয়।
      </p>
      {!feeItems.length ? (
        <p className="wizard-note">
          আগে অনুমোদিত ফি খাত তৈরি করুন। খসড়া হিসাব করতে বিদ্যমান ফি খাত প্রয়োজন।
        </p>
      ) : (
        <>
          <div className="wizard-fields">
            <label>
              ফি খাত
              <select value={feeItemId} onChange={(event) => setFeeItemId(event.target.value)}>
                <option value="">নির্বাচন করুন</option>
                {feeItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {formatOperatorMinorAmount('BDT', item.amountMinor)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              সময়সূচি
              <select
                value={frequency}
                onChange={(event) => setFrequency(event.target.value as FeeCadence)}
              >
                {cadenceChoices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              শুরুর দিন
              <input
                type="date"
                value={startsOn}
                onChange={(event) => setStartsOn(event.target.value)}
              />
            </label>
            <label>
              শেষ দিন
              <input
                type="date"
                value={endsOn}
                onChange={(event) => setEndsOn(event.target.value)}
              />
            </label>
            <label>
              নির্ধারিত দিনের পর পরিশোধের শেষ সময়
              <input
                type="number"
                min={0}
                max={365}
                value={dueDays}
                onChange={(event) => setDueDays(event.target.value)}
              />
            </label>
          </div>
          {error ? <p role="alert">{error}</p> : null}
          {plan ? (
            <div className="wizard-info" aria-label="ফি পরিকল্পনার খসড়া সারাংশ">
              <strong>
                এই পরিকল্পনায় {plan.count.toLocaleString('bn-BD')}টি ফি-ঘটনা · প্রতি ঘটনা{' '}
                {formatOperatorMinorAmount('BDT', selected?.amountMinor ?? '')}
              </strong>
              <p>
                একজন শিক্ষার্থীর সম্ভাব্য মোট {formatOperatorMinorAmount('BDT', plan.totalMinor)}।
                এটি শুধু হিসাব; কোনো invoice বা cash collection নয়।
              </p>
              <ul>
                {plan.occurrences.slice(0, 12).map((entry) => (
                  <li key={entry.serviceOn}>
                    {entry.serviceOn} · শেষ সময় {entry.dueOn} ·{' '}
                    {formatOperatorMinorAmount('BDT', entry.amountMinor)}
                  </li>
                ))}
              </ul>
              {plan.occurrences.length > 12 ? (
                <p className="wizard-note">
                  বাকি {(plan.occurrences.length - 12).toLocaleString('bn-BD')}টি ঘটনা সারাংশের
                  মোটের মধ্যে অন্তর্ভুক্ত।
                </p>
              ) : null}
              <p className="wizard-note">
                প্রকৃত বিল তৈরি করতে বিদ্যমান অনুমোদিত ফি বরাদ্দ ও দাবি তৈরির workflow ব্যবহার করুন।
                খসড়া হিসাব নিজে থেকে কোনো বিল তৈরির নির্দেশ দেয় না।
              </p>
            </div>
          ) : null}
        </>
      )}
    </details>
  );
}
