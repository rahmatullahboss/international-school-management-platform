import { describe, expect, it } from 'vitest';
import { buildQrSvgData, encodeQrMatrix } from './qr-svg';

describe('qr-svg deterministic ISO/IEC 18004 encoder', () => {
  it('encodes signed student QR payloads deterministically with finder patterns and quiet zone >= 4', () => {
    const payload = 'v1.STU2026001.9f8e7d6c5b4a3210';
    const m1 = encodeQrMatrix(payload);
    const m2 = encodeQrMatrix(payload);

    expect(m1.version).toBeGreaterThanOrEqual(2);
    expect(m1.size).toBe(17 + m1.version * 4);
    expect(Array.from(m1.modules)).toEqual(Array.from(m2.modules));

    // Top-left finder pattern 7x7 outer ring & 3x3 center
    expect(m1.modules[0]).toBe(1);
    expect(m1.modules[6]).toBe(1);
    expect(m1.modules[3 * m1.size + 3]).toBe(1);
    // Separator around top-left finder must be light (0)
    expect(m1.modules[7 * m1.size + 0]).toBe(0);

    const svg = buildQrSvgData(payload, 2); // enforces minimum quietZone of 4
    expect(svg.size).toBe(m1.size + 8);
    expect(svg.viewBox).toBe(`0 0 ${m1.size + 8} ${m1.size + 8}`);
    expect(svg.path.startsWith('M')).toBe(true);
  });

  it('encodes long kiosk pairing URLs without throwing and rejects payloads > 213 bytes', () => {
    const pairingUrl =
      'https://school.ozzyl.com/gate-scanner#kiosk=' + 'a'.repeat(64);
    const svg = buildQrSvgData(pairingUrl, 4);
    expect(svg.size).toBeGreaterThan(40);
    expect(svg.path.length).toBeGreaterThan(200);

    expect(() => encodeQrMatrix('x'.repeat(220))).toThrow();
  });
});
