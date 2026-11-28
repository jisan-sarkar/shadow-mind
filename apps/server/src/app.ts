import Fastify from 'fastify';
import { registerHealth } from './routes/health.js';

export function buildApp() {
  const app = Fastify({ logger: true });
  registerHealth(app);
  return app;
}
