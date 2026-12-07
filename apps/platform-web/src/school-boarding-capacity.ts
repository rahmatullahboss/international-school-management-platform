/**
 * S11 optional boarding *capacity planning only*.
 * No resident/guardian/medical identity, hostel allocations, meal orders or fees.
 * Existing residential-catering domain remains the system of record when wired.
 */
export type BoardingRoomDraft = Readonly<{
  code: string;
  beds: number;
  occupied: number;
  reserved: number;
  outOfService: number;
}>;

export type BoardingCapacitySummary = Readonly<{
  rooms: number;
  beds: number;
  occupied: number;
  reserved: number;
  outOfService: number;
  available: number;
  fullRooms: number;
}>;

const CODE = /^[A-Z0-9][A-Z0-9._-]{0,19}$/u;

export function summarizeBoardingCapacity(
  rooms: readonly BoardingRoomDraft[],
): BoardingCapacitySummary {
  if (rooms.length > 50)
    throw Error('একবারে সর্বোচ্চ ৫০টি কক্ষের পরিকল্পনা দেখুন।');
  const codes = new Set<string>();
  const result = {
    rooms: rooms.length,
    beds: 0,
    occupied: 0,
    reserved: 0,
    outOfService: 0,
    available: 0,
    fullRooms: 0,
  };
  for (const room of rooms) {
    if (!room || typeof room.code !== 'string') throw Error('কক্ষের কোড সঠিক নয়।');
    const code = room.code.toUpperCase();
    if (!CODE.test(code) || codes.has(code))
      throw Error('প্রতিটি কক্ষের কোড অনন্য ও নিরাপদ হতে হবে।');
    codes.add(code);
    if (
      !Number.isSafeInteger(room.beds) ||
      room.beds < 1 ||
      room.beds > 50 ||
      ![room.occupied, room.reserved, room.outOfService].every(
        (value) => Number.isSafeInteger(value) && value >= 0 && value <= 50,
      )
    )
      throw Error('প্রতি কক্ষের শয্যা ও ব্যবহারসংখ্যা ০–৫০ সীমায় দিন।');
    const used = room.occupied + room.reserved + room.outOfService;
    if (used > room.beds)
      throw Error('কক্ষের ধারণক্ষমতার বেশি দখল/সংরক্ষণ/মেরামত একসঙ্গে হতে পারে না।');
    const free = room.beds - used;
    result.beds += room.beds;
    result.occupied += room.occupied;
    result.reserved += room.reserved;
    result.outOfService += room.outOfService;
    result.available += free;
    if (free === 0) result.fullRooms++;
  }
  return result;
}
