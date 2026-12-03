// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ManagementTaskBoundary } from './management-task-boundary';

function Broken(): never {
  throw new Error('fixture render failure');
}

it('keeps navigation available on a failed task and resets only on a new destination', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(
        <>
          <nav>Persistent navigation</nav>
          <ManagementTaskBoundary key="failed" home="/admin">
            <Broken />
          </ManagementTaskBoundary>
        </>,
      );
      await Promise.resolve();
    });
    expect(host.textContent).toContain('Persistent navigation');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('এই পৃষ্ঠাটি খোলা যায়নি');
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/admin');
    await act(async () => {
      root.render(
        <>
          <nav>Persistent navigation</nav>
          <ManagementTaskBoundary key="healthy" home="/admin">
            <p>Next authorized task</p>
          </ManagementTaskBoundary>
        </>,
      );
      await Promise.resolve();
    });
    expect(host.textContent).toContain('Next authorized task');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
    host.remove();
    errors.mockRestore();
    vi.unstubAllGlobals();
  }
});
