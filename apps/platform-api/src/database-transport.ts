/**
 * Normalize the transport at the Worker boundary. Downstream services keep the
 * same parameterized PostgreSQL interface and never see provider credentials.
 * When Hyperdrive is selected, a missing binding cannot fall back to a stale URL.
 */
interface TransportBindings {
  readonly DATABASE_TRANSPORT?: unknown;
  readonly DATABASE_HYPERDRIVE?: unknown;
  readonly PROJECTION_HYPERDRIVE?: unknown;
  readonly DATABASE_URL?: string;
  readonly RUNTIME_PROJECTION_DATABASE_URL?: string;
}

function connectionString(binding: unknown): string {
  if (binding === null || typeof binding !== 'object' || !('connectionString' in binding))
    return '';
  const value = binding.connectionString;
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value);
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname ||
      !url.username ||
      !url.pathname.slice(1)
    )
      return '';
    return value;
  } catch {
    return '';
  }
}

export function resolveDatabaseTransport<T extends TransportBindings>(bindings: T): T {
  if (bindings.DATABASE_TRANSPORT === undefined || bindings.DATABASE_TRANSPORT === 'direct')
    return bindings;
  const runtime =
    bindings.DATABASE_TRANSPORT === 'hyperdrive'
      ? connectionString(bindings.DATABASE_HYPERDRIVE)
      : '';
  const projection =
    bindings.DATABASE_TRANSPORT === 'hyperdrive'
      ? connectionString(bindings.PROJECTION_HYPERDRIVE)
      : '';
  return {
    ...bindings,
    DATABASE_URL: runtime,
    RUNTIME_PROJECTION_DATABASE_URL: runtime && runtime === projection ? '' : projection,
  };
}
