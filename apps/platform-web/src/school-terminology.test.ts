import { describe, expect, it } from 'vitest';
import {
  getTerminology,
  normalizeApprovalMode,
  normalizeInstitutionMode,
  normalizeUiLocale,
} from './school-terminology';

describe('school-terminology', () => {
  it('returns school terminology in Bangla by default', () => {
    const t = getTerminology('school', 'bn');
    expect(t.institution).toBe('স্কুল');
    expect(t.classLabel).toBe('শ্রেণি');
    expect(t.headLabel).toBe('প্রধান শিক্ষক');
    expect(t.studentLabel).toBe('শিক্ষার্থী');
  });

  it('returns Alia and Qawmi Madrasa terminology in Bangla and English', () => {
    const bn = getTerminology('qawmi_madrasa', 'bn');
    expect(bn.institution).toBe('মাদ্রাসা');
    expect(bn.classLabel).toBe('জামাত / বিভাগ');
    expect(bn.headLabel).toBe('মুহতামিম / সুপার');
    expect(bn.studentLabel).toBe('তালেবে এলেম / শিক্ষার্থী');

    const en = getTerminology('alia_madrasa', 'en');
    expect(en.institution).toBe('Madrasa');
    expect(en.classLabel).toBe('Jamaat / Dept');
    expect(en.headLabel).toBe('Muhtamim / Super');
    expect(en.studentLabel).toBe('Talib-e-Ilm / Student');
  });

  it('normalizes unknown mode, locale, and approval values safely', () => {
    expect(normalizeInstitutionMode('invalid')).toBe('school');
    expect(normalizeInstitutionMode('qawmi_madrasa')).toBe('qawmi_madrasa');
    expect(normalizeUiLocale('fr')).toBe('bn');
    expect(normalizeUiLocale('en')).toBe('en');
    expect(normalizeApprovalMode('anything')).toBe('dual');
    expect(normalizeApprovalMode('solo')).toBe('solo');
  });
});
