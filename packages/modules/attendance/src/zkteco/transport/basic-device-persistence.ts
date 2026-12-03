import { getZktecoAdmsDomainIdentity, formatZktecoHandshake } from './zkteco-direct-adms';
import { parseZktecoVerifiedScans, type ZktecoVerifiedScan } from './zkteco-auto-scans';
import type { AdmsFieldOrder } from '../domain/auto-attendance-policy';
type DeviceIdentity = {
  ok: true;
  id: string;
  fieldOrder: AdmsFieldOrder;
  vendor255AsFace: boolean;
};
type CommitReceipt = { ok: true; batchId: string; accepted: number; replayed: number };
type Denial = { ok: false; reason: string };
export interface DevicePersistence {
  identity(alias: string, serial: string, capability: string): Promise<DeviceIdentity | Denial>;
  ingest(
    alias: string,
    serial: string,
    capability: string,
    device: DeviceIdentity,
    rows: readonly ZktecoVerifiedScan[],
  ): Promise<CommitReceipt | Denial>;
}
export interface DeviceQuery {
  query<T>(sql: string, parameters: readonly unknown[]): Promise<readonly T[]>;
}
/** Instantiate only with a dedicated qualified device-service credential, not the browser DB role. */
export function createBasicDevicePersistence(db: DeviceQuery): DevicePersistence {
  return {
    async identity(alias, serial, capability) {
      const rows = await db.query<{ value: DeviceIdentity | Denial }>(
        'SELECT attendance.basic_device_identity($1::text,$2::text,$3::text) AS value',
        [alias, serial, capability],
      );
      if (rows.length !== 1 || !rows[0]?.value) return { ok: false, reason: 'unavailable' };
      return rows[0].value;
    },
    async ingest(alias, serial, capability, device, scans) {
      const rows = await db.query<{ value: CommitReceipt | Denial }>(
        'SELECT attendance.basic_device_ingest($1::text,$2::text,$3::text,$4::uuid,$5::text,$6::boolean,$7::jsonb) AS value',
        [
          alias,
          serial,
          capability,
          device.id,
          device.fieldOrder,
          device.vendor255AsFace,
          JSON.stringify(scans),
        ],
      );
      if (rows.length !== 1 || !rows[0]?.value) return { ok: false, reason: 'unavailable' };
      return rows[0].value;
    },
  };
}
type Result = { status: 200 | 400 | 403 | 503; body: string };
/** Code-only handler: no public routes or real device activation. TLS/proxy identity and
 * bounded request body must be verified by the future commissioned transport.
 * Never include device capability, PIN, or raw body in error or log messages.
 */
export async function handleBasicDevice(
  input: {
    enabled: boolean;
    httpsVerified: boolean;
    hostname: string;
    suffix: string;
    serial: string;
    kind: 'handshake' | 'attlog';
    body?: string;
    nowMs?: number;
  },
  store: DevicePersistence,
): Promise<Result> {
  if (!input.enabled || !input.httpsVerified) return { status: 403, body: 'DENIED' };
  const host = getZktecoAdmsDomainIdentity(input.hostname, input.suffix);
  if (!host || !/^[A-Za-z0-9._-]{1,80}$/.test(input.serial)) return { status: 403, body: 'DENIED' };
  try {
    const device = await store.identity(host.tenantId, input.serial, host.domainToken);
    if (!device.ok) return { status: 403, body: 'DENIED' };
    if (input.kind === 'handshake')
      return { status: 200, body: formatZktecoHandshake(input.serial) };
    if (input.kind !== 'attlog' || typeof input.body !== 'string')
      return { status: 400, body: 'INVALID' };
    let scans: ZktecoVerifiedScan[];
    try {
      scans = await parseZktecoVerifiedScans(input.body, input.serial, {
        fieldOrder: device.fieldOrder,
        vendor255AsFace: device.vendor255AsFace,
        ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {}),
      });
    } catch {
      return { status: 400, body: 'INVALID' };
    }
    const receipt = await store.ingest(
      host.tenantId,
      input.serial,
      host.domainToken,
      device,
      scans,
    );
    if (
      !receipt.ok ||
      !receipt.batchId ||
      !Number.isInteger(receipt.accepted) ||
      !Number.isInteger(receipt.replayed) ||
      receipt.accepted < 0 ||
      receipt.replayed < 0 ||
      receipt.accepted + receipt.replayed !== scans.length
    )
      return { status: 503, body: 'RETRY' };
    return { status: 200, body: 'OK' };
  } catch {
    return { status: 503, body: 'RETRY' };
  }
}
