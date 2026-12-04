import { createHttpDatabase } from '@school/database';
import { beginOidcLogin, completeOidcLogin, OidcProviderCache } from '@school/policy';

import {
  resolveAuthenticatedBrowserSessionContext,
  resolveAuthProviderConfiguration,
  resolveAuthProviderEndpointOrigins,
  resolveAuthReadiness,
  type AuthBindings,
} from './auth-boundary.js';
import { DurableAuthStore, DurableOidcProviderCacheStore } from './auth-durable-store.js';
import {
  parseOidcCallbackIngress,
  parseOidcLoginIngress,
  type OidcCallbackIngress,
  type OidcLoginIngress,
} from './auth-oidc-ingress.js';
import { DatabaseWorkspaceStore, type DatabaseWorkspaceRole } from './database-workspace-store.js';

export interface AuthLoginBindings extends AuthBindings {
  readonly APP_ENV: string;
  readonly AUTH_NATIVE_ENABLED?: string;
  readonly DATABASE_URL?: string;
}

interface AuthLoginRuntime {
  readonly provider: {
    readonly configuration: NonNullable<ReturnType<typeof resolveAuthProviderConfiguration>>;
    readonly authorizationResponseIssuerParameterSupported: boolean;
  };
  readonly clientSecret: string;
  readonly transactionSecret: string;
  readonly sessionSecret: string;
  readonly store: DurableAuthStore;
  readonly cache: OidcProviderCache;
}

const workspaceByRole: Readonly<Record<DatabaseWorkspaceRole, string>> = {
  admin: '/admin',
  teacher: '/teacher',
  guardian: '/family',
  student: '/student',
  admissions: '/admissions',
  finance: '/finance',
  support: '/support',
  staff: '/staff',
};

function configuredValue(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized === undefined || normalized === '' ? undefined : normalized;
}

function strongSecret(value: string | undefined): value is string {
  return value !== undefined && value.length >= 32;
}

function hasDurableLoginConfiguration(environment: AuthLoginBindings): boolean {
  return (
    configuredValue(environment.DATABASE_URL) !== undefined &&
    environment.OIDC_PROVIDER_CACHE_SOURCE === 'database' &&
    environment.AUTH_TRANSACTION_REPLAY_SOURCE === 'database' &&
    environment.AUTH_MEMBERSHIP_SOURCE === 'database' &&
    environment.AUTH_SESSION_REGISTRY_SOURCE === 'database' &&
    configuredValue(environment.OIDC_CLIENT_SECRET) !== undefined &&
    strongSecret(configuredValue(environment.AUTH_TRANSACTION_SECRET)) &&
    strongSecret(configuredValue(environment.AUTH_SESSION_SECRET)) &&
    resolveAuthProviderConfiguration(environment) !== undefined &&
    resolveAuthProviderEndpointOrigins(environment) !== undefined
  );
}

function jsonResponse(body: unknown, status: number, headers?: Headers): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('content-type', 'application/json; charset=utf-8');
  responseHeaders.set('cache-control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

function failureResponse(code: string, message: string, status = 503, headers?: Headers): Response {
  return jsonResponse({ error: { code, message } }, status, headers);
}

function exactStaticProviderMatch(
  discovered: AuthLoginRuntime['provider']['configuration'],
  configured: AuthLoginRuntime['provider']['configuration'],
): boolean {
  return (
    discovered.issuer === configured.issuer &&
    discovered.clientId === configured.clientId &&
    discovered.authorizationEndpoint === configured.authorizationEndpoint &&
    discovered.tokenEndpoint === configured.tokenEndpoint &&
    discovered.jwksUri === configured.jwksUri &&
    discovered.redirectUri === configured.redirectUri
  );
}

async function resolveRuntime(
  environment: AuthLoginBindings,
): Promise<AuthLoginRuntime | Response> {
  if (!hasDurableLoginConfiguration(environment)) {
    return failureResponse('oidc_login_unavailable', 'OIDC login is not configured.');
  }

  const configured = resolveAuthProviderConfiguration(environment);
  const allowedOrigins = resolveAuthProviderEndpointOrigins(environment);
  const databaseUrl = configuredValue(environment.DATABASE_URL);
  const clientSecret = configuredValue(environment.OIDC_CLIENT_SECRET);
  const transactionSecret = configuredValue(environment.AUTH_TRANSACTION_SECRET);
  const sessionSecret = configuredValue(environment.AUTH_SESSION_SECRET);
  if (
    configured === undefined ||
    allowedOrigins === undefined ||
    databaseUrl === undefined ||
    clientSecret === undefined ||
    transactionSecret === undefined ||
    sessionSecret === undefined
  ) {
    return failureResponse('oidc_login_unavailable', 'OIDC login is not configured.');
  }

  const database = createHttpDatabase(databaseUrl);
  const store = new DurableAuthStore(database);
  const cache = new OidcProviderCache({
    store: new DurableOidcProviderCacheStore(database),
    allowedEndpointOrigins: allowedOrigins,
  });
  const discovery = await cache.resolveDiscovery({
    issuer: configured.issuer,
    clientId: configured.clientId,
    redirectUri: configured.redirectUri,
  });
  if (!discovery.ok) {
    return failureResponse(discovery.code, discovery.message);
  }
  if (!exactStaticProviderMatch(discovery.provider.configuration, configured)) {
    return failureResponse(
      'oidc_provider_endpoint_changed',
      'OIDC provider endpoints do not match the reviewed configuration.',
    );
  }

  return {
    provider: discovery.provider,
    clientSecret,
    transactionSecret,
    sessionSecret,
    store,
    cache,
  };
}

async function workspaceResponse(
  request: Request,
  environment: AuthLoginBindings,
): Promise<Response> {
  const databaseUrl = configuredValue(environment.DATABASE_URL);
  if (
    databaseUrl === undefined ||
    environment.AUTH_SESSION_REGISTRY_SOURCE !== 'database' ||
    !strongSecret(configuredValue(environment.AUTH_SESSION_SECRET))
  ) {
    return failureResponse('workspace_unavailable', 'The authenticated workspace is unavailable.');
  }

  const database = createHttpDatabase(databaseUrl);
  const store = new DurableAuthStore(database);
  const session = await resolveAuthenticatedBrowserSessionContext(
    environment,
    request.headers.get('cookie') ?? undefined,
    (sessionId) => store.isSessionActive(sessionId),
  );
  if (!session.ok) return failureResponse(session.code, session.message, session.status);

  let workspace;
  try {
    workspace = await new DatabaseWorkspaceStore(database).resolve(session.context.sessionId);
  } catch {
    return failureResponse('workspace_unavailable', 'The authenticated workspace is unavailable.');
  }
  if (workspace === undefined) {
    return failureResponse(
      'workspace_role_ambiguous',
      'The authenticated account does not resolve to one workspace.',
      409,
    );
  }

  return jsonResponse(
    {
      schemaVersion: 1,
      workspace: {
        role: workspace.role,
        path: workspaceByRole[workspace.role],
        assurance: session.context.assurance,
        expiresAt: session.context.expiresAt,
        capabilities: workspace.capabilities,
      },
    },
    200,
  );
}

export async function handleAuthLoginRequest(
  request: Request,
  environment: AuthLoginBindings,
): Promise<Response | undefined> {
  const url = new URL(request.url);
  if (
    environment.APP_ENV === 'production' &&
    environment.AUTH_NATIVE_ENABLED === 'true' &&
    (url.pathname === '/auth/v1/login' || url.pathname === '/auth/v1/callback')
  ) {
    // A configured native school password/JWT login must not re-enable an external sign-in flow.
    return failureResponse('external_login_disabled', 'Use the native school login.', 410);
  }

  if (url.pathname === '/auth/v1/readiness') {
    if (request.method !== 'GET')
      return failureResponse('method_not_allowed', 'Method not allowed.', 405);
    const readiness = resolveAuthReadiness(environment);
    return jsonResponse(
      {
        ...readiness,
        loginEnabled:
          !(environment.APP_ENV === 'production' && environment.AUTH_NATIVE_ENABLED === 'true') &&
          readiness.state === 'provider-test-ready' &&
          hasDurableLoginConfiguration(environment),
      },
      200,
    );
  }

  if (url.pathname === '/auth/v1/workspace') {
    if (request.method !== 'GET')
      return failureResponse('method_not_allowed', 'Method not allowed.', 405);
    return workspaceResponse(request, environment);
  }

  if (url.pathname !== '/auth/v1/login' && url.pathname !== '/auth/v1/callback') {
    return undefined;
  }
  if (request.method !== 'GET')
    return failureResponse('method_not_allowed', 'Method not allowed.', 405);

  let ingress:
    | { readonly route: 'login'; readonly value: OidcLoginIngress }
    | { readonly route: 'callback'; readonly value: OidcCallbackIngress };
  if (url.pathname === '/auth/v1/login') {
    const parsed = parseOidcLoginIngress(url);
    if (!parsed.ok) {
      return failureResponse('oidc_request_invalid', 'The OIDC request is invalid.', 400);
    }
    ingress = { route: 'login', value: parsed.value };
  } else {
    const parsed = parseOidcCallbackIngress(url);
    if (!parsed.ok) {
      return failureResponse('oidc_request_invalid', 'The OIDC request is invalid.', 400);
    }
    ingress = { route: 'callback', value: parsed.value };
  }

  const runtime = await resolveRuntime(environment);
  if (runtime instanceof Response) return runtime;
  const configuration = {
    provider: runtime.provider,
    clientSecret: runtime.clientSecret,
    transactionSecret: runtime.transactionSecret,
    sessionSecret: runtime.sessionSecret,
  };

  if (ingress.route === 'login') {
    const result = await beginOidcLogin({
      configuration,
      ...(ingress.value.returnTo === undefined ? {} : { returnTo: ingress.value.returnTo }),
    });
    if (!result.ok) return failureResponse(result.code, result.message, result.status);
    const headers = new Headers({
      location: result.authorizationUrl,
      'cache-control': 'no-store',
    });
    headers.append('set-cookie', result.setCookie);
    return new Response(null, { status: 302, headers });
  }

  const result = await completeOidcLogin({
    configuration,
    callback: ingress.value,
    cookieHeader: request.headers.get('cookie') ?? undefined,
    dependencies: {
      consumeTransaction: (transactionId, providerIssuer, expiresAt) =>
        runtime.store.consumeTransaction(transactionId, providerIssuer, expiresAt),
      resolveMembership: (identity, selection) =>
        runtime.store.resolveMembership(identity, selection),
      registerSession: (claims) => runtime.store.registerSession(claims),
      resolveSigningKeys: async (providerConfiguration, forceRefresh) => {
        const keys = await runtime.cache.resolveJwks({
          configuration: providerConfiguration,
          ...(forceRefresh ? { forceRefresh: true } : {}),
        });
        return keys.ok
          ? { ok: true as const, jwks: keys.jwks }
          : { ok: false as const, code: keys.code, message: keys.message };
      },
    },
  });

  if (!result.ok) {
    const headers = new Headers();
    headers.append('set-cookie', result.setCookie);
    return failureResponse(result.code, result.message, result.status, headers);
  }

  const headers = new Headers({
    location: result.redirectTo,
    'cache-control': 'no-store',
  });
  for (const cookie of result.setCookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
}
