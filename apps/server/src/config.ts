import { z } from 'zod';

const integerEnv = (min: number, max: number) =>
  z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(min).max(max));

const envSchema = z.object({
  HOST: z.string().trim().min(1).max(255).default('127.0.0.1'),
  PORT: integerEnv(1, 65535).default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SHUTDOWN_TIMEOUT_MS: integerEnv(1000, 30000).default(10000),
});

export function loadConfig(environment: NodeJS.ProcessEnv = process.env) {
  const parsed = envSchema.safeParse(environment);
  if (!parsed.success) {
    // Never include rejected values or provider credentials in startup errors.
    const fields = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new Error(`Invalid server configuration: ${fields.join(', ')}`);
  }
  const env = parsed.data;
  return {
    host: env.HOST,
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    logLevel: env.LOG_LEVEL,
    shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_MS,
  };
}

export type ServerConfig = ReturnType<typeof loadConfig>;
