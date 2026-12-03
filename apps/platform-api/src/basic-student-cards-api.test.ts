import { describe, expect, it } from 'vitest';
import {
  decodeCardJpeg,
  handleBasicOfficeStudents,
  validCardUpload,
} from './basic-office-students-api.js';
// Synthetic plain gray 16x16 JPEG.
const jpeg =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKoAH//Z';
const id = '96000000-0000-4000-8000-000000000015';
const url = 'https://web.example.test/auth/v1/office/student-cards';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: 'x'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
const payload = { sectionId: id, studentId: id, expectedPhotoId: null, jpeg };
const post = (body: unknown, origin = 'https://web.example.test') =>
  new Request(url, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'idempotency-key': 'card-test-0001' },
    body: JSON.stringify(body),
  });
describe('Private student card HTTP contract', () => {
  it('only accepts bounded JPEGs and exact authorized identifiers', () => {
    expect(decodeCardJpeg(jpeg)).toBeDefined();
    expect(validCardUpload(payload)).toBe(true);
    expect(validCardUpload({ ...payload, tenantId: id })).toBe(false);
    expect(validCardUpload({ ...payload, jpeg: btoa('<svg/>') })).toBe(false);
    expect(decodeCardJpeg(btoa(String.fromCharCode(255, 216, 255, 217)))).toBeUndefined();
    expect(decodeCardJpeg(jpeg.slice(0, -4))).toBeUndefined();
    const oversized = Uint8Array.from(atob(jpeg), (c) => c.charCodeAt(0));
    const sof = oversized.findIndex((b, i) => b === 255 && oversized[i + 1] === 192);
    oversized[sof + 5] = 255;
    expect(decodeCardJpeg(btoa(String.fromCharCode(...oversized)))).toBeUndefined();
  });
  it('rejects unauthenticated reads and writes and malformed scopes', async () => {
    expect(
      (await handleBasicOfficeStudents(new Request(url + '?sectionId=' + id), env))?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicOfficeStudents(
          new Request(url + '?sectionId=' + id + '&studentId=' + id + '&photoId=' + id),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicOfficeStudents(
          new Request(url + '?sectionId=' + id + '&photoId=' + id),
          env,
        )
      )?.status,
    ).toBe(400);
    expect((await handleBasicOfficeStudents(post(payload), env))?.status).toBe(401);
    expect(
      (await handleBasicOfficeStudents(post(payload, 'https://evil.example.test'), env))?.status,
    ).toBe(403);
    expect(
      (await handleBasicOfficeStudents(post({ ...payload, jpeg: 'not-image' }), env))?.status,
    ).toBe(400);
    expect(
      (
        await handleBasicOfficeStudents(post(payload), {
          ...env,
          RUNTIME_MUTATION_SOURCE: 'memory',
        })
      )?.status,
    ).toBe(503);
  });
});
