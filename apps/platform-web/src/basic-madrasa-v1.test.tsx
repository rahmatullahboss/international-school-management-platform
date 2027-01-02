// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BasicDonations } from './basic-donations';
import { BasicHifz } from './basic-hifz';
import { BasicBoarding } from './basic-boarding';
import { BasicNotices } from './basic-notices';
import { resolveModuleLabel } from './offline-fetch-bridge';

let host: HTMLDivElement;
let root: Root;

function mockFetch(payload: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('Madrasa & Universal V1 modules', () => {
  it('resolves Bangla offline module labels for all new V1 endpoints', () => {
    expect(resolveModuleLabel('/auth/v1/finance/donations')).toBe('অনুদান ও লিল্লাহ ফান্ড');
    expect(resolveModuleLabel('/auth/v1/academics/hifz')).toBe('হিফজ ও নাযেরা');
    expect(resolveModuleLabel('/auth/v1/campus/boarding')).toBe('আবাসিক ও খুরুজ');
    expect(resolveModuleLabel('/auth/v1/comms/notices')).toBe('নোটিশ ও SMS');
  });

  it('renders BasicDonations ledger with separate fund summary', async () => {
    mockFetch({
      ok: true,
      date: '2027-01-01',
      donations: [
        {
          id: 'don-1',
          receiptNumber: 'DON-001',
          donorName: 'হাজী আব্দুল করিম',
          donorPhone: '01711000000',
          fundType: 'lillah_boarding',
          amountMinor: '500000',
          paymentMode: 'cash',
          reference: '',
          receivedOn: '2027-01-01',
        },
      ],
    });
    act(() => {
      root.render(<BasicDonations />);
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain('হাজী আব্দুল করিম');
      expect(host.textContent).toContain('লিল্লাহ বোর্ডিং');
    });
  });

  it('renders BasicHifz progress ledger with sabaq and para', async () => {
    mockFetch({
      ok: true,
      date: '2027-01-01',
      students: [{ id: 'stu-1', name: 'আব্দুল্লাহ', number: 'ST-01' }],
      logs: [
        {
          id: 'hifz-1',
          studentId: 'stu-1',
          studentName: 'আব্দুল্লাহ',
          loggedOn: '2027-01-01',
          sabaq: 'সূরা বাকারা ১-১০',
          satSabaq: 'পারা ১',
          amukhta: 'পারা ২',
          completedPara: 5,
          ustazRemarks: 'উত্তম তিলাওয়াত',
        },
      ],
    });
    act(() => {
      root.render(<BasicHifz />);
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain('সূরা বাকারা ১-১০');
      expect(host.textContent).toContain('৫ / ৩০');
    });
  });

  it('renders BasicBoarding room allocation and khuruj tracker', async () => {
    mockFetch({
      ok: true,
      date: '2027-01-01',
      students: [{ id: 'stu-1', name: 'ইউসুফ', sectionName: 'হিফজ-ক' }],
      allocations: [
        {
          id: 'alloc-1',
          studentId: 'stu-1',
          studentName: 'ইউসুফ',
          roomCode: 'কক্ষ ১০১',
          bedCode: 'সিট-৩',
          status: 'active',
          allocatedOn: '2027-01-01',
        },
      ],
      khurujLogs: [
        {
          id: 'kh-1',
          studentId: 'stu-1',
          studentName: 'ইউসুফ',
          guardianName: 'মাওলানা রশিদ',
          guardianPhone: '01712345678',
          reason: 'পারিবারিক অনুষ্ঠান',
          checkedOutAt: '2027-01-01T09:00:00Z',
          expectedReturnAt: null,
          returnedAt: null,
        },
      ],
    });
    act(() => {
      root.render(<BasicBoarding />);
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain('ইউসুফ (হিফজ-ক)');
      expect(host.textContent).toContain('মাওলানা রশিদ');
    });
  });

  it('renders BasicNotices with honest unconfigured SMS banner', async () => {
    mockFetch({
      ok: true,
      date: '2027-01-01',
      smsConfigured: false,
      smsProvider: null,
      notices: [],
    });
    act(() => {
      root.render(<BasicNotices />);
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain('SMS গেটওয়ে কনফিগার করা নেই');
    });
  });
});
