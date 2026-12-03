import { test } from 'vitest';
import assert from 'node:assert/strict';
import { parseZktecoAttendance } from '../../packages/modules/attendance/src/zkteco/transport/zkteco-direct-adms.ts';

const fields = ['synthetic-staff', '2026-11-18 09:00:00'];
const separator = String.fromCharCode(9);
const options = { nowMs: Date.parse('2026-11-20T09:00:00Z') };

test('unknown numeric ZKTeco verification does not authorize attendance', async () => {
  for (const code of ['5', '6', '9', '14', '21', '22', '24']) {
    const standard = [...fields, '0', code, ''].join(separator);
    const qualifiedReverse = [...fields, code, '0', '', '', '', '', '', '', ''].join(separator);
    await assert.rejects(
      parseZktecoAttendance(standard, 'SYNTHETIC-DEVICE', options),
      /Unsupported ATTLOG status\/verification/,
    );
    await assert.rejects(
      parseZktecoAttendance(qualifiedReverse, 'SYNTHETIC-DEVICE', {
        ...options,
        profile: 'verify-first-v241',
      }),
      /Unsupported ATTLOG status\/verification/,
    );
  }
});
