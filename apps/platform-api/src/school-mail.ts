// Transactional delivery boundary. Adapted from HMS src/lib/email.ts; no identity or role grants.
export interface SchoolMailBindings {
  readonly RESEND_API_KEY?: string;
  readonly RESEND_FROM_EMAIL?: string;
}

export interface SchoolMailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly idempotencyKey: string;
}

export type SchoolMailResult =
  | { readonly ok: true; readonly messageId: string }
  | { readonly ok: false; readonly code: 'not-configured' | 'invalid-message' | 'delivery-failed'; readonly reason?: 'provider-rejected' | 'invalid-response' | 'transport-error'; readonly status?: number };

export async function sendSchoolMail(
  bindings: SchoolMailBindings,
  message: SchoolMailMessage,
  transport: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<SchoolMailResult> {
  const apiKey = bindings.RESEND_API_KEY?.trim();
  const from = bindings.RESEND_FROM_EMAIL?.trim();
  if (!apiKey || !from) return { ok: false, code: 'not-configured' };

  if (
    !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/u.test(message.to) ||
    !message.subject.trim() ||
    !message.text.trim() ||
    !/^[a-zA-Z0-9._:/-]{1,256}$/u.test(message.idempotencyKey)
  ) {
    return { ok: false, code: 'invalid-message' };
  }

  try {
    const response = await transport('https://api.resend.com/emails', {
      method: 'POST',
      // Supported by the existing Workers compatibility date; 3xx is rejected below.
      // Never follow redirects carrying credentials or the email payload.
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': message.idempotencyKey,
      },
      body: JSON.stringify({
        from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
    });
    if (!response.ok) {
      // Only numeric provider status is logged; response bodies may contain private data.
      console.warn('school-mail-provider-rejected', { status: response.status });
      return { ok: false, code: 'delivery-failed', reason: 'provider-rejected', status: response.status };
    }
    const data: unknown = await response.json();
    if (
      typeof data !== 'object' ||
      data === null ||
      !('id' in data) ||
      typeof data.id !== 'string' ||
      !data.id.trim()
    ) {
      console.warn('school-mail-invalid-response');
      return { ok: false, code: 'delivery-failed', reason: 'invalid-response' };
    }
    return { ok: true, messageId: data.id };
  } catch {
    console.warn('school-mail-transport-error');
    return { ok: false, code: 'delivery-failed', reason: 'transport-error' };
  }
}
