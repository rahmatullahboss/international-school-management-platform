import { describe, it, expect, vi } from 'vitest';
import {
  handleBasicDevice,
  createBasicDevicePersistence,
  type DevicePersistence,
} from '../../packages/modules/attendance/src/zkteco/transport/basic-device-persistence';
const capability = 'a'.repeat(32);
const id = '99300000-0000-4000-8000-000000000019';
const input = {
  enabled: true,
  httpsVerified: true,
  hostname: 'zk-qa-school-' + capability + '.device.example.test',
  suffix: 'device.example.test',
  serial: 'QA-SN',
  kind: 'attlog' as const,
  body: 'QA01\t2026-12-02 08:00:00\t0\t1',
  nowMs: Date.parse('2026-12-02T04:00:00Z'),
};
const identity = {
  ok: true as const,
  id,
  fieldOrder: 'status-first' as const,
  vendor255AsFace: false,
};
describe('Code-only device persistence', () => {
  it('fails closed before querying a disabled or untrusted transport', async () => {
    const identityMock = vi.fn(() => Promise.resolve(identity));
    const ingestMock = vi.fn(() =>
      Promise.resolve({ ok: true as const, batchId: id, accepted: 1, replayed: 0 }),
    );
    const store: DevicePersistence = { identity: identityMock, ingest: ingestMock };
    expect((await handleBasicDevice({ ...input, enabled: false }, store)).status).toBe(403);
    expect((await handleBasicDevice({ ...input, httpsVerified: false }, store)).status).toBe(403);
    expect(
      (await handleBasicDevice({ ...input, hostname: 'wrong.example.test' }, store)).status,
    ).toBe(403);
    expect(identityMock).not.toHaveBeenCalled();
  });
  it('parses qualified scans and acknowledges only complete committed counts', async () => {
    const ingestMock = vi.fn(() =>
      Promise.resolve({ ok: true as const, batchId: id, accepted: 1, replayed: 0 }),
    );
    const store: DevicePersistence = {
      identity: vi.fn(() => Promise.resolve(identity)),
      ingest: ingestMock,
    };
    expect(await handleBasicDevice(input, store)).toEqual({ status: 200, body: 'OK' });
    expect(ingestMock).toHaveBeenCalledWith('qa-school', 'QA-SN', capability, identity, [
      expect.objectContaining({
        enrollmentCode: 'QA01',
        machineStatus: '0',
        verificationMethod: 'fingerprint',
        occurredAtUtc: '2026-12-02T02:00:00.000Z',
      }),
    ]);
    expect((await handleBasicDevice({ ...input, body: 'invalid' }, store)).status).toBe(400);
    const replay: DevicePersistence = {
      ...store,
      ingest: vi.fn(() => Promise.resolve({ ok: true, batchId: id, accepted: 0, replayed: 1 })),
    };
    expect((await handleBasicDevice(input, replay)).status).toBe(200);
    const partial: DevicePersistence = {
      ...store,
      ingest: vi.fn(() => Promise.resolve({ ok: true, batchId: id, accepted: 0, replayed: 0 })),
    };
    expect((await handleBasicDevice(input, partial)).status).toBe(503);
    const failure: DevicePersistence = {
      ...store,
      ingest: vi.fn(() => Promise.reject(Error('fixture write failure'))),
    };
    expect(await handleBasicDevice(input, failure)).toEqual({ status: 503, body: 'RETRY' });
  });
  it('calls only parameterised private database functions', async () => {
    const db = { query: vi.fn(() => Promise.resolve([{ value: identity }])) };
    const store = createBasicDevicePersistence(db as never);
    expect(await store.identity('qa-school', 'QA-SN', capability)).toEqual(identity);
    expect(db.query).toHaveBeenCalledWith(
      'SELECT attendance.basic_device_identity($1::text,$2::text,$3::text) AS value',
      ['qa-school', 'QA-SN', capability],
    );
  });
});
