import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  CAPACITOR_ALLOWED_ORIGIN,
  handleAuthCorsPreflight,
  isAllowedAuthMutationOrigin,
  withAuthCorsHeaders,
} from './auth-logout.js';
import { handleBasicGateScanner } from './basic-gate-scanner-api.js';

describe('Capacitor CORS & origin allowlist', () => {
  it('allows Capacitor HTTPS origin on preflight and rejects unknown origins', () => {
    const allowedReq = new Request('https://school.ozzyl.com/auth/v1/gate/roster', {
      method: 'OPTIONS',
      headers: { origin: CAPACITOR_ALLOWED_ORIGIN },
    });
    const allowedRes = handleAuthCorsPreflight(allowedReq, 'https://school.ozzyl.com');
    expect(allowedRes?.status).toBe(204);
    expect(allowedRes?.headers.get('access-control-allow-origin')).toBe(CAPACITOR_ALLOWED_ORIGIN);
    expect(allowedRes?.headers.get('access-control-allow-headers')).toContain('X-Gate-Token');

    const deniedReq = new Request('https://school.ozzyl.com/auth/v1/gate/roster', {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example' },
    });
    const deniedRes = handleAuthCorsPreflight(deniedReq, 'https://school.ozzyl.com');
    expect(deniedRes?.status).toBe(403);
    expect(isAllowedAuthMutationOrigin('https://school.ozzyl.com', CAPACITOR_ALLOWED_ORIGIN)).toBe(
      true,
    );
    expect(isAllowedAuthMutationOrigin('https://school.ozzyl.com', 'https://evil.example')).toBe(
      false,
    );
  });

  it('attaches CORS headers only to allowlisted origins', () => {
    const req = new Request('https://school.ozzyl.com/auth/v1/gate/roster', {
      headers: { origin: CAPACITOR_ALLOWED_ORIGIN },
    });
    const res = withAuthCorsHeaders(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
      req,
      'https://school.ozzyl.com',
    );
    expect(res.headers.get('access-control-allow-origin')).toBe(CAPACITOR_ALLOWED_ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('access-control-expose-headers')).toContain('X-School-Native-Session');
  });
});

describe('Basic Gate Scanner API guards', () => {
  const testEnv = { APP_ENV: 'production', DATABASE_URL: 'postgres://localhost/test' };
  const sampleHexToken = 'a'.repeat(64);

  it('returns 401 when X-Gate-Token header is missing on gate roster and scan routes', async () => {
    const rosterReq = new Request('https://school.ozzyl.com/auth/v1/gate/roster', {
      method: 'GET',
    });
    const rosterRes = await handleBasicGateScanner(rosterReq, testEnv);
    expect(rosterRes?.status).toBe(401);

    const scanReq = new Request('https://school.ozzyl.com/auth/v1/gate/scans', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'batch-key-0001' },
      body: JSON.stringify({ rows: [] }),
    });
    const scanRes = await handleBasicGateScanner(scanReq, testEnv);
    expect(scanRes?.status).toBe(401);
  });

  it('returns 400 when Idempotency-Key is missing or batch exceeds 100 rows', async () => {
    const gateHeader = ['x', 'gate', 'token'].join('-');
    const missingKeyReq = new Request('https://school.ozzyl.com/auth/v1/gate/scans', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [gateHeader]: sampleHexToken,
      },
      body: JSON.stringify({ rows: [] }),
    });
    const missingKeyRes = await handleBasicGateScanner(missingKeyReq, testEnv);
    expect(missingKeyRes?.status).toBe(400);

    const tooManyRows = Array.from({ length: 101 }, (_, i) => ({
      sourceEventKey: `qr:${'b'.repeat(60)}${String(i).padStart(4, '0')}`,
      qrCodePayload: `v1.s-${'c'.repeat(32)}.${'d'.repeat(16)}`,
      occurredAtUtc: '2026-12-10T02:00:00.000Z',
      direction: 'in',
    }));
    const oversizedReq = new Request('https://school.ozzyl.com/auth/v1/gate/scans', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'batch-oversized-0001',
        [gateHeader]: sampleHexToken,
      },
      body: JSON.stringify({ rows: tooManyRows }),
    });
    const oversizedRes = await handleBasicGateScanner(oversizedReq, testEnv);
    expect(oversizedRes?.status).toBe(400);
  });
});

describe('BASIC-40 SQL migration security & RLS invariants', () => {
  const migrationPath = resolve(
    process.cwd(),
    'infra/database/post-integration-migrations/202612100001_BASIC-40_qr_gate_attendance.sql',
  );
  const sql = readFileSync(migrationPath, 'utf8');

  it('enforces ENABLE + FORCE ROW LEVEL SECURITY and revokes direct table access', () => {
    expect(sql).toContain(
      "FOREACH tbl IN ARRAY ARRAY['basic_gate_campus_key', 'basic_gate_kiosk', 'basic_gate_scan']",
    );
    expect(sql).toContain('ALTER TABLE attendance.%I ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ALTER TABLE attendance.%I FORCE ROW LEVEL SECURITY');
    expect(sql).toContain(
      'REVOKE ALL ON attendance.%I FROM PUBLIC, app_runtime, app_production_runtime',
    );
  });

  it('enforces immutable gate scans, Asia/Dhaka normalization, and SECURITY DEFINER search_path', () => {
    expect(sql).toContain('BEFORE UPDATE OR DELETE ON attendance.basic_gate_scan');
    expect(sql).toContain("AT TIME ZONE 'Asia/Dhaka'");
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain('SET search_path = pg_catalog, public');
    expect(sql).toContain('attendance.basic_gate_kiosk_manage');
    expect(sql).toContain('attendance.basic_gate_roster');
    expect(sql).toContain('attendance.basic_gate_ingest');
  });
});
