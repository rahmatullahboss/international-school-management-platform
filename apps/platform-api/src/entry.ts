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
import { handleBasicOfficeStudents } from './basic-office-students-api.js';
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
    try {
      environment = resolveDatabaseTransport(environment);
      const rateLimitResponse = await enforceProductionPreAuthRateLimit(request, environment);
      if (rateLimitResponse !== undefined) return rateLimitResponse;

      const databaseCredentialResponse = await enforceProductionDatabaseCredential(
        request,
        environment,
      );
      if (databaseCredentialResponse !== undefined) return databaseCredentialResponse;

      const nativeResponse = await handleSchoolNativeRequest(request, environment);
      if (nativeResponse !== undefined) return nativeResponse;
      const authResponse = await handleAuthLoginRequest(request, environment);
      if (authResponse !== undefined) return authResponse;
      const officeStudentsResponse = await handleBasicOfficeStudents(request, environment);
      if (officeStudentsResponse !== undefined) return officeStudentsResponse;
      const cashCounterResponse = await handleBasicCashCounter(request, environment);
      if (cashCounterResponse !== undefined) return cashCounterResponse;
      const productionWorkQueueResponse = await handleProductionOperatorWorkQueueRequest(
        request,
        environment,
      );
      if (productionWorkQueueResponse !== undefined) return productionWorkQueueResponse;
      const productionRouteReadResponse = await handleProductionOperatorRouteReadRequest(
        request,
        environment,
      );
      if (productionRouteReadResponse !== undefined) return productionRouteReadResponse;
      const productionOperatorResponse = await handleProductionOperatorCommandRequest(
        request,
        environment,
      );
      if (productionOperatorResponse !== undefined) return productionOperatorResponse;
      const productionBoundary = enforceProductionPilotBoundary(request, environment);
      if (productionBoundary !== undefined) return productionBoundary;
      const operatorResponse = await handlePilotOperatorRequest(request, environment);
      if (operatorResponse !== undefined) return operatorResponse;
      return await coreWorker.fetch(request, environment, executionContext);
    } catch {
      return runtimeInternalErrorResponse();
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
