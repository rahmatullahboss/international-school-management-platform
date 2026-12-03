import { createHttpDatabase } from '@school/database';

import {
  resolveAuthenticatedBrowserSessionContext,
  type AuthBindings,
  type AuthenticatedBrowserSessionContextResult,
} from './auth-boundary.js';
import { DurableAuthStore } from './auth-durable-store.js';
import {
  DatabaseOperatorRouteReadStore,
  type DatabaseOperatorRouteRead,
  type ProductionOperatorReadRoute,
} from './database-operator-route-read-store.js';
import { DatabaseWorkspaceStore, type DatabaseWorkspaceRole } from './database-workspace-store.js';

export interface ProductionOperatorRouteReadBindings extends AuthBindings {
  readonly APP_ENV: string;
  readonly DATABASE_URL?: string;
}

interface ProductionOperatorRouteReadDependencies {
  readonly resolveSession: (
    environment: ProductionOperatorRouteReadBindings,
    cookieHeader: string | undefined,
  ) => Promise<AuthenticatedBrowserSessionContextResult>;
  readonly resolveWorkspaceRole: (
    databaseUrl: string,
    sessionId: string,
  ) => Promise<DatabaseWorkspaceRole | undefined>;
  readonly resolveRouteRead: (
    databaseUrl: string,
    sessionId: string,
    route: ProductionOperatorReadRoute,
  ) => Promise<DatabaseOperatorRouteRead | undefined>;
}

const supportedRoutes = new Set<ProductionOperatorReadRoute>([
  '/admissions/interviews',
  '/finance/invoices',
  '/finance/cashier',
]);

function isSupportedRoute(value: string | null): value is ProductionOperatorReadRoute {
  return value !== null && supportedRoutes.has(value as ProductionOperatorReadRoute);
}

function expectedRole(route: ProductionOperatorReadRoute): 'admissions' | 'finance' {
  return route === '/admissions/interviews' ? 'admissions' : 'finance';
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function errorResponse(code: string, message: string, status: number): Response {
  return jsonResponse({ error: { code, message } }, status);
}

function configuredValue(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized === undefined || normalized === '' ? undefined : normalized;
}

function strongSecret(value: string | undefined): boolean {
  return value !== undefined && value.length >= 32;
}

function configured(environment: ProductionOperatorRouteReadBindings): string | undefined {
  const databaseUrl = configuredValue(environment.DATABASE_URL);
  if (
    environment.APP_ENV !== 'production' ||
    databaseUrl === undefined ||
    environment.AUTH_SESSION_REGISTRY_SOURCE !== 'database' ||
    environment.AUTH_PERMISSION_SOURCE !== 'database' ||
    !strongSecret(configuredValue(environment.AUTH_SESSION_SECRET))
  ) {
    return undefined;
  }
  return databaseUrl;
}

const defaultDependencies: ProductionOperatorRouteReadDependencies = {
  async resolveSession(environment, cookieHeader) {
    const databaseUrl = configuredValue(environment.DATABASE_URL);
    if (databaseUrl === undefined) {
      return {
        ok: false,
        status: 503,
        code: 'session_registry_unavailable',
        message: 'The browser session registry is unavailable.',
      };
    }
    const store = new DurableAuthStore(createHttpDatabase(databaseUrl));
    return resolveAuthenticatedBrowserSessionContext(environment, cookieHeader, (sessionId) =>
      store.isSessionActive(sessionId),
    );
  },
  async resolveWorkspaceRole(databaseUrl, sessionId) {
    const workspace = await new DatabaseWorkspaceStore(createHttpDatabase(databaseUrl)).resolve(
      sessionId,
    );
    return workspace?.role;
  },
  async resolveRouteRead(databaseUrl, sessionId, route) {
    return new DatabaseOperatorRouteReadStore(createHttpDatabase(databaseUrl)).resolve(
      sessionId,
      route,
    );
  },
};

export async function handleProductionOperatorRouteReadRequest(
  request: Request,
  environment: ProductionOperatorRouteReadBindings,
  dependencies: ProductionOperatorRouteReadDependencies = defaultDependencies,
): Promise<Response | undefined> {
  const url = new URL(request.url);
  if (url.pathname !== '/auth/v1/operator/route-read') return undefined;
  if (environment.APP_ENV !== 'production') return undefined;
  if (request.method !== 'GET') {
    return errorResponse('method_not_allowed', 'Method not allowed.', 405);
  }

  const route = url.searchParams.get('route');
  if (!isSupportedRoute(route) || url.searchParams.getAll('route').length !== 1) {
    return errorResponse('operator_route_read_invalid', 'The requested route is invalid.', 400);
  }

  const databaseUrl = configured(environment);
  if (databaseUrl === undefined) {
    return errorResponse('operator_route_read_unavailable', 'The route data is unavailable.', 503);
  }

  const session = await dependencies.resolveSession(
    environment,
    request.headers.get('cookie') ?? undefined,
  );
  if (!session.ok) {
    return errorResponse(session.code, session.message, session.status);
  }

  let workspaceRole: DatabaseWorkspaceRole | undefined;
  try {
    workspaceRole = await dependencies.resolveWorkspaceRole(databaseUrl, session.context.sessionId);
  } catch {
    return errorResponse('operator_route_read_unavailable', 'The route data is unavailable.', 503);
  }
  const role = expectedRole(route);
  if (workspaceRole !== role) {
    return errorResponse('operator_route_read_denied', 'No route data is available.', 403);
  }

  let result: DatabaseOperatorRouteRead | undefined;
  try {
    result = await dependencies.resolveRouteRead(databaseUrl, session.context.sessionId, route);
  } catch {
    return errorResponse('operator_route_read_unavailable', 'The route data is unavailable.', 503);
  }
  if (result === undefined || result.role !== role || result.route !== route) {
    return errorResponse('operator_route_read_denied', 'No route data is available.', 403);
  }

  return jsonResponse(result, 200);
}
