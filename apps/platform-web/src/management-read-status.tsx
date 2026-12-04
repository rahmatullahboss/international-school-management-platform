import type { ReactElement } from 'react';

/** A read failure is distinct from an empty authorized result and from mutation feedback. */
export function ManagementReadStatus({
  loading,
  error,
  empty,
  onRetry,
}: {
  loading: boolean;
  error: string;
  empty?: string | undefined;
  onRetry?: (() => void) | undefined;
}): ReactElement | null {
  if (loading)
    return (
      <p className="management-read-status" role="status">
        তথ্য লোড হচ্ছে…
      </p>
    );
  if (error)
    return (
      <div className="management-read-status" role="alert">
        <p>{error}</p>
        {onRetry ? (
          <button type="button" onClick={onRetry}>
            আবার চেষ্টা করুন
          </button>
        ) : null}
      </div>
    );
  return empty ? (
    <p className="management-read-status" role="status">
      {empty}
    </p>
  ) : null;
}
