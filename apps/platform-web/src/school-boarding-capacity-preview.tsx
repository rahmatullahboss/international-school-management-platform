import { useMemo, useState, type ReactElement } from 'react';
import { summarizeBoardingCapacity, type BoardingRoomDraft } from './school-boarding-capacity';

/** S11: simple optional local planner, not a live hostel/bed assignment system. */
export function SchoolBoardingCapacityPreview(): ReactElement {
  const [rooms, setRooms] = useState<BoardingRoomDraft[]>([]);
  const [serial, setSerial] = useState(1);
  const { summary, error } = useMemo(() => {
    try {
      return { summary: summarizeBoardingCapacity(rooms), error: '' };
    } catch (cause) {
      return {
        summary: undefined,
        error: cause instanceof Error ? cause.message : 'আবাসিক কক্ষের সংখ্যা যাচাই করুন।',
      };
    }
  }, [rooms]);

  function change(index: number, field: keyof BoardingRoomDraft, value: string): void {
    setRooms((current) =>
      current.map((room, i) =>
        i === index
          ? {
              ...room,
              [field]: field === 'code' ? value : Number(value),
            }
          : room,
      ),
    );
  }

  return (
    <details className="wizard-calendar-preview" data-testid="s11-boarding-capacity-preview">
      <summary>ঐচ্ছিক আবাসিক ব্যবস্থা — কক্ষ ও শয্যার পরিকল্পনা</summary>
      <p className="wizard-note">
        আবাসিক প্রতিষ্ঠান চাইলে কক্ষের ধারণক্ষমতা, দখল, সংরক্ষিত ও মেরামতের শয্যার পরিকল্পনা এখানে
        দেখতে পারবে। <strong>এটি শুধু এই পৃষ্ঠায় অস্থায়ী খসড়া।</strong>
        কোনো বাস্তব শিক্ষার্থী/অভিভাবক তথ্য, হোস্টেল বরাদ্দ, খাবার বা ফি সংরক্ষণ হচ্ছে না। প্রকৃত
        বরাদ্দে নিরাপদ অনুমতি, অভিভাবকের দায়িত্ব, পৃথক room/bed identity এবং audit workflow প্রয়োজন।
      </p>
      <div className="wizard-link-row">
        <button
          type="button"
          disabled={rooms.length >= 50}
          onClick={() => {
            setRooms((current) => [
              ...current,
              {
                code: 'ROOM-' + serial,
                beds: 4,
                occupied: 0,
                reserved: 0,
                outOfService: 0,
              },
            ]);
            setSerial((n) => n + 1);
          }}
        >
          অস্থায়ী খসড়ায় কক্ষ যোগ করুন
        </button>
      </div>
      {rooms.map((room, i) => (
        <fieldset key={i} className="wizard-info">
          <legend>কক্ষ {i + 1}</legend>
          <div className="wizard-fields">
            <label>
              কক্ষ কোড
              <input
                value={room.code}
                maxLength={20}
                onChange={(event) => change(i, 'code', event.target.value)}
              />
            </label>
            <label>
              মোট শয্যা
              <input
                type="number"
                min={1}
                max={50}
                value={room.beds}
                onChange={(event) => change(i, 'beds', event.target.value)}
              />
            </label>
            <label>
              দখলকৃত শয্যা
              <input
                type="number"
                min={0}
                max={50}
                value={room.occupied}
                onChange={(event) => change(i, 'occupied', event.target.value)}
              />
            </label>
            <label>
              সংরক্ষিত শয্যা
              <input
                type="number"
                min={0}
                max={50}
                value={room.reserved}
                onChange={(event) => change(i, 'reserved', event.target.value)}
              />
            </label>
            <label>
              মেরামত/ব্যবহার অনুপযোগী
              <input
                type="number"
                min={0}
                max={50}
                value={room.outOfService}
                onChange={(event) => change(i, 'outOfService', event.target.value)}
              />
            </label>
          </div>
          <button
            type="button"
            onClick={() => setRooms((current) => current.filter((_, pos) => pos !== i))}
          >
            শুধু খসড়া থেকে কক্ষ বাদ দিন
          </button>
        </fieldset>
      ))}
      {error ? <p role="alert">{error}</p> : null}
      {summary ? (
        <div className="wizard-info" aria-label="আবাসিক শয্যা সক্ষমতার খসড়া সারাংশ">
          {rooms.length === 0 ? (
            <p>খসড়ায় কোনো কক্ষ যোগ করা হয়নি।</p>
          ) : (
            <>
              <strong>
                {summary.rooms.toLocaleString('bn-BD')}টি কক্ষ · মোট{' '}
                {summary.beds.toLocaleString('bn-BD')}টি শয্যা
              </strong>
              <p>
                দখলে {summary.occupied.toLocaleString('bn-BD')} · সংরক্ষিত{' '}
                {summary.reserved.toLocaleString('bn-BD')} · মেরামতে{' '}
                {summary.outOfService.toLocaleString('bn-BD')} · খালি{' '}
                {summary.available.toLocaleString('bn-BD')}টি
              </p>
              <p>পূর্ণ/অনুপলব্ধ কক্ষ {summary.fullRooms.toLocaleString('bn-BD')}টি।</p>
            </>
          )}
          <p className="wizard-note">
            এটি কোনো বাস্তব আবাসিক বরাদ্দ বা প্রতিষ্ঠানের আর্থিক হিসাব নয়। আবাসিক ফি নির্ধারণ করতে
            বিদ্যমান অনুমোদিত Billing workflow প্রয়োজন।
          </p>
        </div>
      ) : null}
    </details>
  );
}
