// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolAccountSecurity } from './school-account-security';
import type { ProductionWorkspace } from './production-gateway';

const workspace: ProductionWorkspace = {
  role: 'admin',
  path: '/admin',
  assurance: 'aal1',
  expiresAt: '2026-12-08T12:00:00Z',
  capabilities: [],
};

let host: HTMLDivElement;
let root: Root;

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

describe('Existing native Owner account MFA activation guidance', () => {
  it('explains optional MFA for the original Owner without exposing MFA secret before password verification', async () => {
    const fetchMock = vi.fn((...args: [string, RequestInit?]) => {
      if (args[0] !== '/auth/v1/native/security') throw new Error('Unexpected security endpoint');
      return Promise.resolve(Response.json({ enabled: false }));
    });
    vi.stubGlobal('fetch', fetchMock);
    await act(async () => {
      root.render(<SchoolAccountSecurity workspace={workspace} />);
      await Promise.resolve();
    });
    expect(host.textContent).toContain('AAL2 প্রয়োজন');
    expect(host.textContent).toContain('MFA ছাড়াই প্রকাশ');
    expect(host.textContent).toContain('Component Result');
    expect(host.textContent).toContain('নতুন অ্যাকাউন্ট তৈরি করবে না');
    expect(host.querySelector('input[name="password"][type="password"]')).not.toBeNull();
    expect(host.querySelector('.school-native-key')).toBeNull();
    expect(host.querySelector('input[name="code"]')).toBeNull();
    expect(host.querySelector<HTMLAnchorElement>('a[href="/admin"]')).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = fetchMock.mock.calls[0]?.[1]?.body;
    if (typeof body !== 'string') throw new Error('Missing security status request');
    expect(JSON.parse(body)).toEqual({ action: 'status' });
  });

  it('does not offer enrollment when MFA is already enabled', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(Response.json({ enabled: true })));
    vi.stubGlobal('fetch', fetchMock);
    await act(async () => {
      root.render(<SchoolAccountSecurity workspace={workspace} />);
      await Promise.resolve();
    });
    expect(host.textContent).toContain('Authenticator চালু আছে');
    expect(host.querySelector('form')).toBeNull();
    expect(host.querySelector('.school-native-key')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
