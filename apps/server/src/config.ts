import { z } from 'zod';

const integerEnv = (min: number, max: number) =>
  z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(min).max(max));

const localOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:8080', 'http://127.0.0.1:8080'];

function validOrigin(value: string): boolean {
  if (/^chrome-extension:\/\/[a-p]{32}$/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.origin === value && (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)));
  } catch {
    return false;
  }
}

const envSchema = z.object({
  HOST: z.string().trim().min(1).max(255).default('127.0.0.1'),
  PORT: integerEnv(1, 65535).default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  WS_ALLOWED_ORIGINS: z.string().max(4096).optional(),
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
  const origins = env.WS_ALLOWED_ORIGINS === undefined
    ? (env.NODE_ENV === 'production' ? [] : localOrigins)
    : env.WS_ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean);
  if (origins.length > 32 || origins.some((origin) => !validOrigin(origin))) {
    throw new Error('Invalid server configuration: WS_ALLOWED_ORIGINS');
  }
  return {
    wsAllowedOrigins: [...new Set(origins)],
    host: env.HOST,
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    logLevel: env.LOG_LEVEL,
    shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_MS,
  };
}

export type ServerConfig = ReturnType<typeof loadConfig>;
