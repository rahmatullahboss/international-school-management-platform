/**
 * Provider-agnostic Bangladesh SMS Gateway Adapter.
 * Supports BulkSMSBD, Alpha SMS (sms.net.bd), and SSL Wireless via environment secrets.
 * Fails honestly with `unconfigured` when credentials are absent — never fabricates live delivery.
 */

export type BdSmsProvider = 'bulksmsbd' | 'alphasms' | 'sslwireless';

export interface BdSmsGatewayEnv {
  readonly SMS_GATEWAY_PROVIDER?: string | undefined;
  readonly SMS_GATEWAY_API_KEY?: string | undefined;
  readonly SMS_GATEWAY_SENDER_ID?: string | undefined;
  readonly SMS_GATEWAY_ENDPOINT?: string | undefined;
}

export interface BdSmsGatewayConfig {
  readonly configured: boolean;
  readonly provider?: BdSmsProvider;
  readonly endpoint?: string;
  readonly senderId?: string;
  readonly apiKey?: string;
}

export interface BdSmsDispatchResult {
  readonly ok: boolean;
  readonly status: 'sent' | 'failed' | 'unconfigured';
  readonly provider: BdSmsProvider | 'unconfigured';
  readonly recipient: string;
  readonly providerCode: string;
  readonly reason?: string;
}

const DEFAULT_ENDPOINTS: Readonly<Record<BdSmsProvider, string>> = {
  bulksmsbd: 'https://bulksmsbd.net/api/smsapi',
  alphasms: 'https://api.sms.net.bd/sendsms',
  sslwireless: 'https://smsplus.sslwireless.com/api/v3/send-sms',
};

export function normalizeBangladeshPhone(input: string): string | undefined {
  const digits = input.replace(/\D/g, '');
  if (/^8801[3-9]\d{8}$/.test(digits)) return digits;
  if (/^01[3-9]\d{8}$/.test(digits)) return '88' + digits;
  return undefined;
}

export function resolveBdSmsConfig(env: BdSmsGatewayEnv): BdSmsGatewayConfig {
  const rawProvider = (env.SMS_GATEWAY_PROVIDER ?? '').trim().toLowerCase();
  const apiKey = (env.SMS_GATEWAY_API_KEY ?? '').trim();
  const senderId = (env.SMS_GATEWAY_SENDER_ID ?? '').trim();
  const customEndpoint = (env.SMS_GATEWAY_ENDPOINT ?? '').trim();

  if (
    (rawProvider !== 'bulksmsbd' && rawProvider !== 'alphasms' && rawProvider !== 'sslwireless') ||
    !apiKey ||
    !senderId
  ) {
    return { configured: false };
  }

  return {
    configured: true,
    provider: rawProvider,
    apiKey,
    senderId,
    endpoint: customEndpoint || DEFAULT_ENDPOINTS[rawProvider],
  };
}

export async function sendBangladeshSms(
  env: BdSmsGatewayEnv,
  recipientRaw: string,
  message: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BdSmsDispatchResult> {
  const config = resolveBdSmsConfig(env);
  const recipient = normalizeBangladeshPhone(recipientRaw);
  if (!recipient) {
    return {
      ok: false,
      status: 'failed',
      provider: config.provider ?? 'unconfigured',
      recipient: recipientRaw,
      providerCode: 'invalid-phone',
      reason: 'invalid-bd-phone',
    };
  }
  if (!config.configured || !config.provider || !config.endpoint || !config.apiKey || !config.senderId) {
    return {
      ok: false,
      status: 'unconfigured',
      provider: 'unconfigured',
      recipient,
      providerCode: 'sms-gateway-unconfigured',
      reason: 'sms-gateway-unconfigured',
    };
  }

  const trimmed = message.trim();
  if (!trimmed || trimmed.length > 1000) {
    return {
      ok: false,
      status: 'failed',
      provider: config.provider,
      recipient,
      providerCode: 'invalid-message',
      reason: 'invalid-message',
    };
  }

  try {
    let response: Response;
    if (config.provider === 'bulksmsbd') {
      const params = new URLSearchParams({
        api_key: config.apiKey,
        type: 'text',
        number: recipient,
        senderid: config.senderId,
        message: trimmed,
      });
      response = await fetchImpl(config.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });
    } else if (config.provider === 'alphasms') {
      const params = new URLSearchParams({
        api_key: config.apiKey,
        msg: trimmed,
        to: recipient,
        sender_id: config.senderId,
      });
      response = await fetchImpl(config.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });
    } else {
      response = await fetchImpl(config.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          api_token: config.apiKey,
          sid: config.senderId,
          msisdn: recipient,
          sms: trimmed,
          csms_id: 'ozzyl-' + Date.now(),
        }),
      });
    }

    if (!response.ok) {
      return {
        ok: false,
        status: 'failed',
        provider: config.provider,
        recipient,
        providerCode: `http-${response.status}`,
        reason: 'gateway-http-error',
      };
    }

    return {
      ok: true,
      status: 'sent',
      provider: config.provider,
      recipient,
      providerCode: `http-${response.status}`,
    };
  } catch {
    return {
      ok: false,
      status: 'failed',
      provider: config.provider,
      recipient,
      providerCode: 'network-error',
      reason: 'gateway-network-error',
    };
  }
}
