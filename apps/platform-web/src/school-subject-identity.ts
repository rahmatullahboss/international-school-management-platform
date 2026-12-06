import { subjectKey } from './school-wizard-presets';

/**
 * The canonical course key is unique across a tenant, not just a curriculum.
 * Scope generated codes to the curriculum and normalized subject name. Existing
 * persisted course IDs/codes are deliberately never rewritten.
 */
export async function generatedSubjectCode(curriculumId: string, name: string): Promise<string> {
  const key = subjectKey(name);
  if (!curriculumId.trim() || !key) throw new Error('পাঠ্যক্রম ও বিষয়ের নাম প্রয়োজন।');
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([curriculumId, key])),
  );
  const suffix = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
  return 'SUB-' + suffix;
}
