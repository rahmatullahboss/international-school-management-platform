import { useEffect, useState } from 'react';

export type InstitutionMode = 'school' | 'alia_madrasa' | 'qawmi_madrasa';
export type UiLocale = 'bn' | 'en';
export type ApprovalMode = 'dual' | 'solo';

const LOCALE_STORAGE_KEY = 'ozzyl.school.uiLocale';
const MODE_STORAGE_KEY = 'ozzyl.school.institutionMode';

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors.
    }
  }
}

export function normalizeInstitutionMode(value: unknown): InstitutionMode {
  if (value === 'alia_madrasa' || value === 'qawmi_madrasa' || value === 'school') {
    return value;
  }
  return 'school';
}

export function normalizeUiLocale(value: unknown): UiLocale {
  return value === 'en' ? 'en' : 'bn';
}

export function normalizeApprovalMode(value: unknown): ApprovalMode {
  return value === 'solo' ? 'solo' : 'dual';
}

export function getStoredUiLocale(): UiLocale {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(LOCALE_STORAGE_KEY) : null;
    if (stored === 'en' || stored === 'bn') return stored;
  } catch {
    // Ignore storage access failures.
  }
  return 'bn';
}

export function setStoredUiLocale(locale: UiLocale): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    }
  } catch {
    // Ignore storage access failures.
  }
  notify();
}

export function getStoredInstitutionMode(): InstitutionMode {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(MODE_STORAGE_KEY) : null;
    return normalizeInstitutionMode(stored);
  } catch {
    return 'school';
  }
}

export function setStoredInstitutionMode(mode: InstitutionMode): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(MODE_STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage access failures.
  }
  notify();
}

export function subscribeUiPreferences(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useUiLocale(defaultLocale?: UiLocale): [UiLocale, (next: UiLocale) => void] {
  const [locale, setLocale] = useState<UiLocale>(() => {
    try {
      const stored =
        typeof localStorage !== 'undefined' ? localStorage.getItem(LOCALE_STORAGE_KEY) : null;
      if (stored === 'bn' || stored === 'en') return stored;
    } catch {
      // Ignore storage failures.
    }
    return defaultLocale ?? 'bn';
  });

  useEffect(() => {
    return subscribeUiPreferences(() => {
      setLocale(getStoredUiLocale());
    });
  }, []);

  const update = (next: UiLocale) => {
    setStoredUiLocale(next);
    setLocale(next);
  };

  return [locale, update];
}

export function useInstitutionMode(brandMode?: InstitutionMode): InstitutionMode {
  const [stored, setStored] = useState<InstitutionMode>(() => getStoredInstitutionMode());
  useEffect(() => {
    if (brandMode) {
      setStoredInstitutionMode(brandMode);
      setStored(brandMode);
    }
  }, [brandMode]);
  useEffect(() => {
    return subscribeUiPreferences(() => {
      setStored(getStoredInstitutionMode());
    });
  }, []);
  return brandMode ?? stored;
}

export interface SchoolTerminology {
  readonly institution: string;
  readonly institutionModeLabel: string;
  readonly classLabel: string;
  readonly sectionLabel: string;
  readonly headLabel: string;
  readonly studentLabel: string;
  readonly studentsLabel: string;
  readonly teacherLabel: string;
  readonly guardianLabel: string;
  readonly dashboard: string;
  readonly operationsTitle: string;
  readonly quickSearch: string;
  readonly signOut: string;
  readonly menu: string;
  readonly hideMenu: string;
  readonly showMenu: string;
  readonly online: string;
  readonly offline: string;
  readonly home: string;
  readonly accountSecurity: string;
  readonly takeAttendance: string;
  readonly collectFee: string;
  readonly newStudent: string;
}

export function getTerminology(
  mode: InstitutionMode = 'school',
  locale: UiLocale = 'bn',
): SchoolTerminology {
  const isMadrasa = mode === 'alia_madrasa' || mode === 'qawmi_madrasa';
  if (locale === 'en') {
    return {
      institution: isMadrasa ? 'Madrasa' : 'School',
      institutionModeLabel:
        mode === 'qawmi_madrasa'
          ? 'Qawmi & Hifz Madrasa'
          : mode === 'alia_madrasa'
            ? 'Alia Madrasa'
            : 'School',
      classLabel: isMadrasa ? 'Jamaat / Dept' : 'Class',
      sectionLabel: 'Section',
      headLabel: isMadrasa ? 'Muhtamim / Super' : 'Head Teacher',
      studentLabel: isMadrasa ? 'Talib-e-Ilm / Student' : 'Student',
      studentsLabel: isMadrasa ? 'Talib-e-Ilm' : 'Students',
      teacherLabel: isMadrasa ? 'Ustaz / Teacher' : 'Teacher',
      guardianLabel: 'Guardian',
      dashboard: 'Dashboard',
      operationsTitle: isMadrasa ? 'Madrasa Operations' : 'School Operations',
      quickSearch: 'Quick search',
      signOut: 'Sign out',
      menu: 'Menu',
      hideMenu: 'Hide menu',
      showMenu: 'Show menu',
      online: 'Online',
      offline: 'Offline',
      home: 'Home',
      accountSecurity: 'Account Security',
      takeAttendance: 'Take Attendance',
      collectFee: 'Collect Fee',
      newStudent: isMadrasa ? 'New Talib-e-Ilm' : 'New Student',
    };
  }
  return {
    institution: isMadrasa ? 'মাদ্রাসা' : 'স্কুল',
    institutionModeLabel:
      mode === 'qawmi_madrasa'
        ? 'কওমি ও হিফজ মাদ্রাসা'
        : mode === 'alia_madrasa'
          ? 'আলিয়া মাদ্রাসা'
          : 'স্কুল',
    classLabel: isMadrasa ? 'জামাত / বিভাগ' : 'শ্রেণি',
    sectionLabel: 'শাখা',
    headLabel: isMadrasa ? 'মুহতামিম / সুপার' : 'প্রধান শিক্ষক',
    studentLabel: isMadrasa ? 'তালেবে এলেম / শিক্ষার্থী' : 'শিক্ষার্থী',
    studentsLabel: isMadrasa ? 'তালেবে এলেম' : 'শিক্ষার্থী',
    teacherLabel: isMadrasa ? 'উস্তাদ / শিক্ষক' : 'শিক্ষক',
    guardianLabel: 'অভিভাবক',
    dashboard: 'ড্যাশবোর্ড',
    operationsTitle: isMadrasa ? 'মাদ্রাসা কার্যক্রম' : 'স্কুল কার্যক্রম',
    quickSearch: 'দ্রুত খুঁজুন',
    signOut: 'লগ আউট',
    menu: 'মেনু',
    hideMenu: 'মেনু লুকান',
    showMenu: 'মেনু দেখুন',
    online: 'অনলাইন',
    offline: 'অফলাইন',
    home: 'হোম',
    accountSecurity: 'অ্যাকাউন্ট নিরাপত্তা',
    takeAttendance: 'হাজিরা নিন',
    collectFee: 'ফি আদায়',
    newStudent: isMadrasa ? 'নতুন তালেবে এলেম' : 'নতুন শিক্ষার্থী',
  };
}
