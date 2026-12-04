// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceQueries, useScopedQueryClient } from './workspace-query';
import type { ProductionWorkspace } from './production-gateway';

const { resolveWorkspace } = vi.hoisted(() => ({ resolveWorkspace: vi.fn() }));
vi.mock('./production-gateway', () => ({ resolveProductionWorkspace: resolveWorkspace }));

const workspace: ProductionWorkspace = {
  role: 'admin',
  path: '/admin',
  assurance: 'aal2',
  expiresAt: '2099-01-01T00:00:00Z',
  capabilities: ['sis.office.register'],
};

function Task() {
  const { client, epoch } = useScopedQueryClient();
  const [draft, setDraft] = useState('initial');
  return (
    <div>
      <p>protected task</p>
      <p>{draft}</p>
      <button
        onClick={() => {
          setDraft('old draft');
          client.setQueryData(['summary', epoch], 'old school data');
        }}
      >
        edit
      </button>
      <p>{client.getQueryData<string>(['summary', epoch])}</p>
    </div>
  );
}

async function flush(action: () => void): Promise<void> {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}

describe('workspace query lifecycle', () => {
  let host: HTMLDivElement;
  let root: Root;
  let visibility: DocumentVisibilityState;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    resolveWorkspace.mockReset();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await flush(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  async function mount() {
    await flush(() =>
      root.render(
        <WorkspaceQueries workspace={workspace}>
          <Task />
        </WorkspaceQueries>,
      ),
    );
  }
  async function changeVisibility(next: DocumentVisibilityState) {
    visibility = next;
    await flush(() => document.dispatchEvent(new Event('visibilitychange')));
  }
  it('removes old task and cached values before revalidation and remounts only fresh state', async () => {
    let finish: (result: { state: 'current'; workspace: ProductionWorkspace }) => void = () => {};
    resolveWorkspace.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await mount();
    await flush(() => host.querySelector('button')?.click());
    expect(host.textContent).toContain('old draft');
    await changeVisibility('hidden');
    expect(host.textContent).not.toContain('protected task');
    await changeVisibility('visible');
    expect(host.textContent).not.toContain('protected task');
    await flush(() => finish({ state: 'current', workspace }));
    expect(host.textContent).toContain('protected task');
    expect(host.textContent).toContain('initial');
    expect(host.textContent).not.toContain('old draft');
    expect(host.textContent).not.toContain('old school data');
  });
  it('fails closed on permission changes without displaying the old task', async () => {
    resolveWorkspace.mockResolvedValue({
      state: 'current',
      workspace: { ...workspace, capabilities: [] },
    });
    await mount();
    await changeVisibility('hidden');
    await changeVisibility('visible');
    expect(host.textContent).not.toContain('protected task');
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/app');
  });
  it('cannot reopen the protected task if logout wins an in-flight verification', async () => {
    let finish: (result: { state: 'current'; workspace: ProductionWorkspace }) => void = () => {};
    resolveWorkspace.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await mount();
    await changeVisibility('hidden');
    await changeVisibility('visible');
    await flush(() => window.dispatchEvent(new Event('school-session-ending')));
    await flush(() => finish({ state: 'current', workspace }));
    expect(host.textContent).not.toContain('protected task');
    expect(host.textContent).toContain('লগ আউট হচ্ছে');
    await changeVisibility('hidden');
    await changeVisibility('visible');
    expect(resolveWorkspace).toHaveBeenCalledTimes(1);
  });
});
