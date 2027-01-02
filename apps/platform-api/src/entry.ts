import coreWorkerModule from './index.js';
import { resolveDatabaseTransport } from './database-transport.js';
import { handleAuthLoginRequest } from './auth-login-routes.js';
import { handleSchoolNativeRequest, type SchoolNativeBindings } from './school-native-routes.js';
import { handlePilotOperatorRequest, type PilotOperatorBindings } from './pilot-operator-api.js';
import {
  enforceProductionPreAuthRateLimit,
  type ProductionAuthRateLimitBindings,
} from './production-auth-rate-limit.js';
import { enforceProductionPilotBoundary } from './production-boundary.js';
import {
  enforceProductionDatabaseCredential,
  type ProductionDatabaseCredentialBindings,
} from './production-database-credential.js';
import {
  handleProductionOperatorCommandRequest,
  type ProductionOperatorCommandBindings,
} from './production-operator-command-api.js';
import {
  handleProductionOperatorWorkQueueRequest,
  type ProductionOperatorWorkQueueBindings,
} from './production-operator-work-queue-api.js';
import {
  handleProductionOperatorRouteReadRequest,
  type ProductionOperatorRouteReadBindings,
} from './production-operator-route-read-api.js';
import { handleBasicCashCounter } from './basic-cash-counter-api.js';
import { handleBasicGateScanner } from './basic-gate-scanner-api.js';
import { handleBasicOfficeStudents } from './basic-office-students-api.js';
import {
  CAPACITOR_ALLOWED_ORIGIN,
  CAPACITOR_NATIVE_SESSION_HEADER,
  handleAuthCorsPreflight,
  withAuthCorsHeaders,
} from './auth-logout.js';
import { runtimeInternalErrorResponse } from './runtime-error-boundary.js';

interface WorkerEnvironment
  extends
    PilotOperatorBindings,
    SchoolNativeBindings,
    ProductionAuthRateLimitBindings,
    ProductionDatabaseCredentialBindings,
    ProductionOperatorCommandBindings,
    ProductionOperatorWorkQueueBindings,
    ProductionOperatorRouteReadBindings {
  readonly APP_REGION: string;
  readonly DATABASE_TRANSPORT?: string;
  readonly DATABASE_HYPERDRIVE?: unknown;
  readonly PROJECTION_HYPERDRIVE?: unknown;
  readonly RUNTIME_PROJECTION_DATABASE_URL?: string;
  readonly [key: string]: unknown;
}

interface CoreWorker {
  fetch(
    request: Request,
    environment: WorkerEnvironment,
    executionContext: ExecutionContext,
  ): Response | Promise<Response>;
  scheduled?(
    controller: ScheduledController,
    environment: WorkerEnvironment,
    executionContext: ExecutionContext,
  ): void | Promise<void>;
}

coreWorkerModule.onError(() => runtimeInternalErrorResponse());

const coreWorker = coreWorkerModule as unknown as CoreWorker;

function withCapacitorInboundSessionCookie(request: Request): Request {
  if (request.headers.get('origin') !== CAPACITOR_ALLOWED_ORIGIN) return request;
  const pathname = new URL(request.url).pathname;
  if (pathname.startsWith('/auth/v1/mobile/') || pathname.startsWith('/api/mobile/')) {
    return request;
  }
  const authHeader = request.headers.get('authorization')?.trim() ?? '';
  if (!authHeader.startsWith('Bearer ')) return request;
  const token = authHeader.slice(7).trim();
  if (token.length < 20 || /[\r\n;]/u.test(token)) return request;
  const existingCookie = request.headers.get('cookie') ?? '';
  if (existingCookie.includes('__Host-school_session=')) return request;
  const headers = new Headers(request.headers);
  headers.set(
    'cookie',
    existingCookie ? `${existingCookie}; __Host-school_session=${token}` : `__Host-school_session=${token}`,
  );
  return new Request(request, { headers });
}

function mirrorCapacitorSessionHeader(response: Response, request: Request): Response {
  if (request.headers.get('origin') !== CAPACITOR_ALLOWED_ORIGIN) return response;
  const setCookie = response.headers.get('set-cookie');
  if (!setCookie) return response;
  const match = /(?:^|,\s*)__Host-school_session=([^;\s,]+)/u.exec(setCookie);
  const token = match?.[1]?.trim();
  if (!token || token.length < 20) return response;
  const headers = new Headers(response.headers);
  headers.set(CAPACITOR_NATIVE_SESSION_HEADER, token);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const worker = {
  async fetch(
    incomingRequest: Request,
    environment: WorkerEnvironment,
    executionContext: ExecutionContext,
  ): Promise<Response> {
    const allowedOrigins =
      typeof environment.AUTH_ALLOWED_WEB_ORIGINS === 'string'
        ? environment.AUTH_ALLOWED_WEB_ORIGINS
        : typeof environment.AUTH_ALLOWED_ORIGINS === 'string'
          ? environment.AUTH_ALLOWED_ORIGINS
          : undefined;
    const request = withCapacitorInboundSessionCookie(incomingRequest);
    const withCors = (response: Response): Response =>
      withAuthCorsHeaders(mirrorCapacitorSessionHeader(response, request), request, allowedOrigins);
    try {
      const preflight = handleAuthCorsPreflight(request, allowedOrigins);
      if (preflight !== undefined) return preflight;

      environment = resolveDatabaseTransport(environment);
      const rateLimitResponse = await enforceProductionPreAuthRateLimit(request, environment);
      if (rateLimitResponse !== undefined) return withCors(rateLimitResponse);

      const databaseCredentialResponse = await enforceProductionDatabaseCredential(
        request,
        environment,
      );
      if (databaseCredentialResponse !== undefined) return withCors(databaseCredentialResponse);

      const nativeResponse = await handleSchoolNativeRequest(request, environment);
      if (nativeResponse !== undefined) return withCors(nativeResponse);
      const authResponse = await handleAuthLoginRequest(request, environment);
      if (authResponse !== undefined) return withCors(authResponse);
      const gateScannerResponse = await handleBasicGateScanner(request, environment);
      if (gateScannerResponse !== undefined) return withCors(gateScannerResponse);
      const officeStudentsResponse = await handleBasicOfficeStudents(request, environment);
      if (officeStudentsResponse !== undefined) return withCors(officeStudentsResponse);
      const cashCounterResponse = await handleBasicCashCounter(request, environment);
      if (cashCounterResponse !== undefined) return withCors(cashCounterResponse);
      const productionWorkQueueResponse = await handleProductionOperatorWorkQueueRequest(
        request,
        environment,
      );
      if (productionWorkQueueResponse !== undefined) return withCors(productionWorkQueueResponse);
      const productionRouteReadResponse = await handleProductionOperatorRouteReadRequest(
        request,
        environment,
      );
      if (productionRouteReadResponse !== undefined) return withCors(productionRouteReadResponse);
      const productionOperatorResponse = await handleProductionOperatorCommandRequest(
        request,
        environment,
      );
      if (productionOperatorResponse !== undefined) return withCors(productionOperatorResponse);
      const productionBoundary = enforceProductionPilotBoundary(request, environment);
      if (productionBoundary !== undefined) return withCors(productionBoundary);
      const operatorResponse = await handlePilotOperatorRequest(request, environment);
      if (operatorResponse !== undefined) return withCors(operatorResponse);
      return withCors(await coreWorker.fetch(request, environment, executionContext));
    } catch {
      return withCors(runtimeInternalErrorResponse());
    }
  },

  scheduled(
    controller: ScheduledController,
    environment: WorkerEnvironment,
    executionContext: ExecutionContext,
  ): void | Promise<void> {
    return coreWorker.scheduled?.(
      controller,
      resolveDatabaseTransport(environment),
      executionContext,
    );
  },
};

export default worker;
