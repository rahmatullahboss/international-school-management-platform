import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';

export interface ConfirmDialogOptions {
  readonly title?: string;
  readonly message: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly tone?: 'primary' | 'danger';
}

export function ConfirmDialog({
  open,
  title = 'নিশ্চিত করুন',
  message,
  confirmLabel = 'নিশ্চিত করুন',
  cancelLabel = 'বাতিল',
  tone = 'primary',
  onConfirm,
  onCancel,
}: ConfirmDialogOptions & {
  readonly open: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): ReactElement | null {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    (tone === 'danger' ? cancelRef.current : confirmRef.current)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
      } else if (event.key === 'Tab') {
        const focusables = [cancelRef.current, confirmRef.current].filter(
          (el): el is HTMLButtonElement => el !== null,
        );
        if (focusables.length < 2) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [open, tone, onCancel]);

  if (!open) return null;

  return (
    <div
      className="management-confirm-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="management-confirm-title"
      aria-describedby="management-confirm-desc"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className="management-confirm-dialog">
        <h2 id="management-confirm-title">{title}</h2>
        <p id="management-confirm-desc">{message}</p>
        <div className="management-confirm-actions">
          <button ref={cancelRef} type="button" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button ref={confirmRef} type="button" data-tone={tone} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function useConfirmDialog(): {
  confirm: (options: string | ConfirmDialogOptions) => Promise<boolean>;
  dialog: ReactElement | null;
} {
  const [state, setState] = useState<{
    options: ConfirmDialogOptions;
    resolve: (ok: boolean) => void;
  } | null>(null);

  const confirm = useCallback((input: string | ConfirmDialogOptions): Promise<boolean> => {
    const options: ConfirmDialogOptions = typeof input === 'string' ? { message: input } : input;
    return new Promise<boolean>((resolve) => {
      setState({ options, resolve });
    });
  }, []);

  const handleClose = useCallback((accepted: boolean) => {
    setState((current) => {
      if (current) current.resolve(accepted);
      return null;
    });
  }, []);

  const dialog = state ? (
    <ConfirmDialog
      open
      {...state.options}
      onConfirm={() => handleClose(true)}
      onCancel={() => handleClose(false)}
    />
  ) : null;

  return { confirm, dialog };
}
