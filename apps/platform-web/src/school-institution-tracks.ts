import type { Setup } from './basic-school-setup';
import { institutionPresets, subjectKey } from './school-wizard-presets';
import type { WizardCommand } from './school-wizard-data';

export type InstitutionTrackResult = {
  state: Setup;
  curriculum: Setup['curricula'][number];
  created: boolean;
  suggestedGrades: string[];
};

/** Each education track reuses one canonical curriculum; no second institution
 * or student master is created. Names are editable presets, not official syllabi. */
export async function addInstitutionTrack(
  current: Setup,
  presetId: string,
  customName: string,
  save: WizardCommand,
): Promise<InstitutionTrackResult> {
  if (!current.canSetup || !current.singleCampus)
    throw Error('প্রতিষ্ঠানের শিক্ষাধারা পরিবর্তনের অনুমতি নেই।');

  const preset = institutionPresets.find((candidate) => candidate.id === presetId);
  const name = (preset?.name ?? customName).normalize('NFKC').trim().replace(/\s+/gu, ' ');
  if (
    !name ||
    name.length > 160 ||
    [...name].some((character) => {
      const point = character.codePointAt(0) ?? 0;
      return point < 32 || point === 127;
    })
  )
    throw Error('শিক্ষাধারার নাম ১–১৬০ অক্ষরে লিখুন।');
  const existing = current.curricula.find((item) => subjectKey(item.name) === subjectKey(name));
  if (existing)
    return {
      state: current,
      curriculum: existing,
      created: false,
      suggestedGrades: preset ? [...preset.grades] : [],
    };

  const bytes = new TextEncoder().encode(JSON.stringify(['school-track', subjectKey(name)]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const code =
    'TRK-' +
    Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 32);
  const state = await save('curriculum', { code, name, startsOn: current.date });
  const curriculum = state.curricula.find((item) => subjectKey(item.name) === subjectKey(name));
  if (!curriculum) throw Error('শিক্ষাধারা সংরক্ষণ যাচাই করা যায়নি। পুনরায় চেষ্টা করুন।');

  return { state, curriculum, created: true, suggestedGrades: preset ? [...preset.grades] : [] };
}
