import { describe, expect, it, vi } from 'vitest';
import {
  normalizeBangladeshPhone,
  resolveBdSmsConfig,
  sendBangladeshSms,
} from './bd-sms-gateway.js';

describe('Bangladesh SMS Gateway Adapter', () => {
  it('normalizes valid Bangladeshi mobile numbers and rejects invalid ones', () => {
    expect(normalizeBangladeshPhone('01712-345678')).toBe('8801712345678');
    expect(normalizeBangladeshPhone('+880 1812 345678')).toBe('8801812345678');
    expect(normalizeBangladeshPhone('01234567890')).toBeUndefined();
    expect(normalizeBangladeshPhone('12345')).toBeUndefined();
  });

  it('fails honestly with unconfigured status when gateway secrets are missing', async () => {
    expect(resolveBdSmsConfig({}).configured).toBe(false);
    const result = await sendBangladeshSms({}, '01712345678', 'আগামীকাল ছুটি');
    expect(result.ok).toBe(false);
    expect(result.status).toBe('unconfigured');
    expect(result.reason).toBe('sms-gateway-unconfigured');
  });

  it('dispatches via configured BulkSMSBD endpoint when credentials are present', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ response_code: 202 }), { status: 200 }),
    );
    const result = await sendBangladeshSms(
      {
        SMS_GATEWAY_PROVIDER: 'bulksmsbd',
        SMS_GATEWAY_API_KEY: 'test-key',
        SMS_GATEWAY_SENDER_ID: 'OZZYL',
      },
      '01712345678',
      'পরীক্ষার রুটিন প্রকাশিত হয়েছে।',
      fetchMock,
    );
    expect(result.ok).toBe(true);
    expect(result.status).toBe('sent');
    expect(result.provider).toBe('bulksmsbd');
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
