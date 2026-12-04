// Editable suggestions only. No database writes, fees, or curriculum claims.
export const subjectPresets = [
  { code: 'BN', name: 'বাংলা' },
  { code: 'EN', name: 'ইংরেজি' },
  { code: 'MATH', name: 'গণিত' },
  { code: 'SCI', name: 'বিজ্ঞান' },
  { code: 'ICT', name: 'তথ্য ও যোগাযোগ প্রযুক্তি' },
  { code: 'SOC', name: 'সামাজিক বিজ্ঞান' },
] as const;

type Year = { id: string; startsOn: string; endsOn: string };
export function schoolSetupDefaults(date: string, years: readonly Year[], termCount: number) {
  const year = date.slice(0, 4);
  const firstYear = years.length === 0;
  const onlyYear = years.length === 1 ? years[0] : undefined;
  return {
    year: firstYear
      ? {
          code: 'AY-' + year,
          name: year + ' শিক্ষাবর্ষ',
          startsOn: year + '-01-01',
          endsOn: year + '-12-31',
        }
      : undefined,
    term:
      onlyYear && termCount === 0
        ? { code: 'T1', name: 'প্রথম টার্ম', startsOn: onlyYear.startsOn, endsOn: onlyYear.endsOn }
        : undefined,
    curriculum: { code: 'GENERAL', name: 'সাধারণ পাঠ্যক্রম' },
    program: {
      code: 'SCHOOL',
      name: 'সাধারণ স্কুল প্রোগ্রাম',
      grades: '1, 2, 3, 4, 5, 6, 7, 8, 9, 10',
    },
    policy: { code: 'DAILY', name: '1' },
    capacity: 40,
  };
}
export function singleChoice(items: readonly { id: string }[]): string {
  return items.length === 1 ? (items[0]?.id ?? '') : '';
}
