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
  | { readonly ok: false; readonly code: 'not-configured' | 'invalid-message' | 'delivery-failed' };

export async function sendSchoolMail(
  bindings: SchoolMailBindings,
  message: SchoolMailMessage,
  transport: typeof fetch = fetch,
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
      redirect: 'error',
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
    if (!response.ok) return { ok: false, code: 'delivery-failed' };
    const data: unknown = await response.json();
    if (
      typeof data !== 'object' ||
      data === null ||
      !('id' in data) ||
      typeof data.id !== 'string' ||
      !data.id.trim()
    ) {
      return { ok: false, code: 'delivery-failed' };
    }
    return { ok: true, messageId: data.id };
  } catch {
    return { ok: false, code: 'delivery-failed' };
  }
}
