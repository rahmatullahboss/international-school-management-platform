// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useConfirmDialog } from './confirm-dialog';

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

function Harness({ onResult }: { onResult: (ok: boolean) => void }) {
  const { confirm, dialog } = useConfirmDialog();
  return (
    <div>
      <button
        type="button"
        onClick={() => {
          void confirm({ message: 'ফেরত অনুমোদন করবেন?', tone: 'danger' }).then(onResult);
        }}
      >
        Open
      </button>
      {dialog}
    </div>
  );
}

describe('ConfirmDialog', () => {
  it('opens an accessible alertdialog and resolves true on confirm', async () => {
    const onResult = vi.fn();
    act(() => {
      root.render(<Harness onResult={onResult} />);
    });
    const openBtn = host.querySelector('button')!;
    act(() => {
      openBtn.click();
    });
    const dialog = host.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('ফেরত অনুমোদন করবেন?');

    const confirmBtn = host.querySelector<HTMLButtonElement>('button[data-tone="danger"]')!;
    act(() => {
      confirmBtn.click();
    });
    await vi.waitFor(() => {
      expect(onResult).toHaveBeenCalledWith(true);
    });
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('resolves false when Escape key is pressed', async () => {
    const onResult = vi.fn();
    act(() => {
      root.render(<Harness onResult={onResult} />);
    });
    act(() => {
      host.querySelector('button')!.click();
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await vi.waitFor(() => {
      expect(onResult).toHaveBeenCalledWith(false);
    });
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
  });
});
