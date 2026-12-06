import { API_PATHS } from '@shadow-mind/shared';
import type { HealthResponse } from '@shadow-mind/shared';
import type { FastifyInstance } from 'fastify';

// Liveness only: does not imply provider or session readiness.
export function registerHealth(app: FastifyInstance): void {
  app.get(API_PATHS.health, async (): Promise<HealthResponse> => ({ status: 'ok' }));
}
