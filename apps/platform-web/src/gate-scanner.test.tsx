// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  dhakaMonthDay,
  extractKioskTokenFromHash,
  GateScannerPage,
} from './gate-scanner';
import { DEFAULT_ANDROID_APK_URL, resolveAndroidApkDownloadUrl } from './native-runtime';
import { StudentIdCard, StudentIdCardBack } from './basic-student-cards';
import { listGateScans, resetOfflineLocalDbForTests } from './offline-local-db';

async function flushTicks(count = 6): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('GateScannerPage & Student ID QR', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
    resetOfflineLocalDbForTests();
    localStorage.clear();
    window.history.replaceState(null, '', '/gate-scanner');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('extracts valid kiosk credentials from URL hash and rejects short values', () => {
    expect(extractKioskTokenFromHash('#kiosk=abcdefghijklmnop1234')).toBe('abcdefghijklmnop1234');
    expect(extractKioskTokenFromHash('#kiosk=short')).toBeNull();
    expect(extractKioskTokenFromHash('')).toBeNull();
  });

  it('pairs via URL hash, strips hash, verifies valid & birthday QR offline, and rejects forged QR', async () => {
    const todayMd = dhakaMonthDay();
    const validQr = 'v1.STU001.1122334455667788';
    window.history.replaceState(null, '', '/gate-scanner#kiosk=validkioskcredential123456');

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/auth/v1/gate/roster')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              schoolName: 'আদর্শ বিদ্যালয়',
              campusName: 'মূল ক্যাম্পাস',
              kioskLabel: 'প্রধান গেট',
              people: [
                {
                  qrCodePayload: validQr,
                  personId: '00000000-0000-4000-8000-000000000001',
                  personType: 'student',
                  name: 'তানভীর আহমেদ',
                  roll: 5,
                  sectionLabel: 'ষষ্ঠ শ্রেণি · ক',
                  birthMonthDay: todayMd,
                  photoId: null,
                  photoVersion: null,
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json', etag: '"v1"' } },
          ),
        );
      }
      if (url.includes('/auth/v1/gate/scans')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ ok: true, accepted: 1, replayed: 0, rejected: [] }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(new Response('not found', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    act(() => {
      root.render(<GateScannerPage />);
    });
    await flushTicks(8);

    expect(container.textContent).toContain('আদর্শ বিদ্যালয়');
    expect(window.location.hash).toBe('');

    const input = container.querySelector<HTMLInputElement>('input[aria-label="ম্যানুয়াল QR কোড"]');
    expect(input).not.toBeNull();
    const form = input!.closest('form')!;

    const setInputValue = (el: HTMLInputElement, value: string) => {
      Reflect.set(HTMLInputElement.prototype, 'value', value, el);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    act(() => {
      setInputValue(input!, validQr);
    });
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushTicks(8);

    expect(container.textContent).toContain('তানভীর আহমেদ');
    expect(container.textContent).toContain('শুভ জন্মদিন!');

    const queued = await listGateScans();
    expect(queued.length).toBe(1);
    expect(queued[0]?.personId).toBe('00000000-0000-4000-8000-000000000001');

    // Forged QR must show invalid card banner
    act(() => {
      setInputValue(input!, 'v1.STU001.forged0000000000');
    });
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushTicks(6);
    expect(container.textContent).toContain('অবৈধ কার্ড');
  });

  it('renders signed QR SVG on StudentIdCard front and StudentIdCardBack duplex sheet', () => {
    const card = {
      studentId: 's-1',
      name: 'সুমাইয়া ইসলাম',
      studentNumber: 'STU-2026-01',
      roll: 1,
      section: 'সপ্তম শ্রেণি',
      year: '2026',
      photoId: null,
      photoReady: false,
      qrCodePayload: 'v1.STU202601.aabbccddeeff0011',
    };
    act(() => {
      root.render(
        <StudentIdCard
          school="আদর্শ বিদ্যালয়"
          campus="মূল ক্যাম্পাস"
          card={card}
          sectionId="sec-1"
          qrPlacement="front"
          onReady={() => {}}
          onError={() => {}}
        />,
      );
    });
    expect(container.querySelector('svg[aria-label="সুমাইয়া ইসলাম-এর গেট কিউআর কোড"]')).not.toBeNull();

    act(() => {
      root.render(<StudentIdCardBack school="আদর্শ বিদ্যালয়" card={card} />);
    });
    expect(container.textContent).toContain('গেট হাজিরা কিউআর');
    expect(container.querySelector('svg[aria-label="সুমাইয়া ইসলাম-এর গেট কিউআর কোড"]')).not.toBeNull();
  });

  it('exposes the GitHub Releases Android APK download URL for web browsers', () => {
    expect(resolveAndroidApkDownloadUrl()).toBe(DEFAULT_ANDROID_APK_URL);
    expect(DEFAULT_ANDROID_APK_URL).toContain('/releases/download/android-latest/ozzyl-school-android.apk');
  });
});
