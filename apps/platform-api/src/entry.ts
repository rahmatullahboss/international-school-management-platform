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
import { handleAuthCorsPreflight, withAuthCorsHeaders } from './auth-logout.js';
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

const worker = {
  async fetch(
    request: Request,
    environment: WorkerEnvironment,
    executionContext: ExecutionContext,
  ): Promise<Response> {
    const allowedOrigins =
      typeof environment.AUTH_ALLOWED_ORIGINS === 'string'
        ? environment.AUTH_ALLOWED_ORIGINS
        : undefined;
    const withCors = (response: Response): Response =>
      withAuthCorsHeaders(response, request, allowedOrigins);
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
