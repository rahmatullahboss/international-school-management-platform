import { describe, expect, it, vi } from 'vitest';

import { sendSchoolMail } from './school-mail.js';

const bindings = { RESEND_API_KEY: 'fixture', RESEND_FROM_EMAIL: 'School <test@example.com>' };
const message = {
  to: 'teacher@example.com',
  subject: 'School invitation',
  text: 'Invitation text',
  idempotencyKey: 'invitation/test/1',
};

describe('school transactional mail', () => {
  it('fails closed without a configured sender or credential', async () => {
    const transport = vi.fn<typeof fetch>();
    expect(await sendSchoolMail({}, message, transport)).toEqual({
      ok: false,
      code: 'not-configured',
    });
    expect(await sendSchoolMail({ RESEND_API_KEY: 'fixture' }, message, transport)).toEqual({
      ok: false,
      code: 'not-configured',
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it('uses the configured sender and idempotency key', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'mail-1' }));
    expect(await sendSchoolMail(bindings, message, transport)).toEqual({
      ok: true,
      messageId: 'mail-1',
    });
    expect(transport).toHaveBeenCalledWith('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: 'Bearer fixture',
        'Content-Type': 'application/json',
        'Idempotency-Key': message.idempotencyKey,
      },
      body: JSON.stringify({
        from: bindings.RESEND_FROM_EMAIL,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
    });
  });

  it('preserves the Workers global fetch receiver by default', async () => {
    const original = globalThis.fetch;
    try {
      vi.stubGlobal('fetch', function (this: typeof globalThis) {
        if (this !== globalThis) throw new TypeError('Illegal invocation');
        return Promise.resolve(Response.json({ id: 'bound-mail' }));
      });
      expect(await sendSchoolMail(bindings, message)).toEqual({
        ok: true,
        messageId: 'bound-mail',
      });
    } finally {
      vi.stubGlobal('fetch', original);
    }
  });

  it('rejects a provider redirect without following it', async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(null, { status: 307, headers: { Location: 'https://example.com/redirect' } }),
      );
    expect(await sendSchoolMail(bindings, message, transport)).toEqual({
      ok: false,
      code: 'delivery-failed',
      reason: 'provider-rejected',
      status: 307,
    });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0]?.[1]?.redirect).toBe('manual');
  });

  it('rejects recipient injection before contacting Resend', async () => {
    const transport = vi.fn<typeof fetch>();
    expect(
      await sendSchoolMail(bindings, { ...message, to: 'a@b.com,c@d.com' }, transport),
    ).toEqual({
      ok: false,
      code: 'invalid-message',
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it('sanitizes provider rejection, malformed response and network failure', async () => {
    const transport = vi.fn<typeof fetch>();
    transport.mockResolvedValueOnce(Response.json({ message: 'private data' }, { status: 429 }));
    transport.mockResolvedValueOnce(Response.json({}));
    transport.mockRejectedValueOnce(new Error('private data'));
    expect(await sendSchoolMail(bindings, message, transport)).toEqual({
      ok: false,
      code: 'delivery-failed',
      reason: 'provider-rejected',
      status: 429,
    });
    expect(await sendSchoolMail(bindings, message, transport)).toEqual({
      ok: false,
      code: 'delivery-failed',
      reason: 'invalid-response',
    });
    expect(await sendSchoolMail(bindings, message, transport)).toEqual({
      ok: false,
      code: 'delivery-failed',
      reason: 'transport-error',
    });
  });
});
