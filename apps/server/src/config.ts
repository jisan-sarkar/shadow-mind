import { isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

const integerEnv = (min: number, max: number) =>
  z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(min).max(max));

const localOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
];

function validOrigin(value: string): boolean {
  if (/^chrome-extension:\/\/[a-p]{32}$/.test(value)) return true;
  try {
    const url = new URL(value);
    return (
      url.origin === value &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    );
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
  KNOWLEDGE_DIRECTORY: z.string().refine(isAbsolute).optional(),
  AI_ENABLED: z.enum(['true', 'false']).default('false'),
  AI_MEDIA_ENABLED: z.enum(['true', 'false']).default('false'),
  AI_VISION_ENABLED: z.enum(['true', 'false']).default('false'),
  AI_LIVE_ENABLED: z.enum(['true', 'false']).default('false'),
  AI_BASE_URL: z.string().max(2048).optional(),
  AI_API_KEY: z.string().max(4096).optional(),
  AI_LLM_MODEL: z.string().trim().min(1).max(128).optional(),
  AI_VISION_MODEL: z.string().trim().min(1).max(128).optional(),
  AI_STT_MODEL: z.string().trim().min(1).max(128).optional(),
  AI_ROUTING_LIGHT_MODEL: z.string().trim().min(1).max(128).optional(),
  AI_ROUTING_LIGHT_MAX_CHARS: integerEnv(2000, 150000).default(12000),
  AI_FALLBACK_BASE_URL: z.string().max(2048).optional(),
  AI_FALLBACK_API_KEY: z.string().max(4096).optional(),
  AI_FALLBACK_LLM_MODEL: z.string().trim().min(1).max(128).optional(),
  AI_FALLBACK_STT_MODEL: z.string().trim().min(1).max(128).optional(),
  AI_MANAGED_CUSTOM_ENDPOINT: z.string().max(2048).optional(),
  AI_SETTINGS_PATH: z.string().min(1).optional(),
  AI_SETTINGS_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
  AI_ADMIN_TOKEN: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43,128}$/)
    .optional(),
  AI_TIMEOUT_MS: integerEnv(1000, 60000).default(30000),
});

function providerUrl(raw: string | undefined, key: string | undefined, field: string): string {
  try {
    if (!raw) throw new Error();
    const url = new URL(raw);
    if (url.username || url.password || url.search || url.hash) throw new Error();
    if (url.protocol === 'https:') {
      if (!key?.trim()) throw new Error();
    } else if (
      url.protocol !== 'http:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    ) {
      throw new Error();
    }
    return url.toString().replace(/\/+$/, '');
  } catch {
    throw new Error(`Invalid server configuration: ${field}`);
  }
}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env) {
  const parsed = envSchema.safeParse(environment);
  if (!parsed.success) {
    // Never include rejected values or provider credentials in startup errors.
    const fields = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new Error(`Invalid server configuration: ${fields.join(', ')}`);
  }
  const env = parsed.data;
  const origins =
    env.WS_ALLOWED_ORIGINS === undefined
      ? env.NODE_ENV === 'production'
        ? []
        : localOrigins
      : env.WS_ALLOWED_ORIGINS.split(',')
          .map((origin) => origin.trim())
          .filter(Boolean);
  if (origins.length > 32 || origins.some((origin) => !validOrigin(origin))) {
    throw new Error('Invalid server configuration: WS_ALLOWED_ORIGINS');
  }
  const enabled = env.AI_ENABLED === 'true';
  const media = env.AI_MEDIA_ENABLED === 'true';
  const vision = env.AI_VISION_ENABLED === 'true';
  const live = env.AI_LIVE_ENABLED === 'true';
  if ((!enabled && (media || vision)) || (vision && !media)) {
    throw new Error(
      'Invalid server configuration: AI_ENABLED, AI_MEDIA_ENABLED, AI_VISION_ENABLED',
    );
  }
  if (live && (!enabled || !media))
    throw new Error(
      'Invalid server configuration: AI_LIVE_ENABLED requires AI_ENABLED and AI_MEDIA_ENABLED',
    );
  let ai: {
    baseUrl: string;
    apiKey: string;
    llmModel: string;
    sttModel: string | null;
    visionModel: string;
    media: boolean;
    vision: boolean;
    live: boolean;
    timeoutMs: number;
    routing?: { model: string; maxInputCharacters: number };
    fallback: {
      baseUrl: string;
      apiKey: string;
      llmModel: string | null;
      sttModel: string | null;
    } | null;
  } | null = null;
  const managed = env.AI_SETTINGS_PATH
    ? { path: env.AI_SETTINGS_PATH, key: env.AI_SETTINGS_KEY, admin: env.AI_ADMIN_TOKEN }
    : null;
  if (
    managed &&
    (!isAbsolute(managed.path) ||
      !managed.key ||
      Buffer.from(managed.key, 'base64url').length !== 32 ||
      !managed.admin ||
      managed.admin === managed.key)
  )
    throw new Error(
      'Invalid server configuration: AI_SETTINGS_PATH, AI_SETTINGS_KEY, AI_ADMIN_TOKEN',
    );
  const customEndpoint =
    managed && env.AI_MANAGED_CUSTOM_ENDPOINT
      ? providerUrl(env.AI_MANAGED_CUSTOM_ENDPOINT, 'managed', 'AI_MANAGED_CUSTOM_ENDPOINT')
      : null;
  const loadEnvironmentProvider = () => {
    const baseUrl = providerUrl(env.AI_BASE_URL, env.AI_API_KEY, 'AI_BASE_URL or AI_API_KEY');
    if (!env.AI_LLM_MODEL) throw new Error('Invalid server configuration: AI_LLM_MODEL');
    const fallback =
      env.AI_FALLBACK_LLM_MODEL || env.AI_FALLBACK_STT_MODEL
        ? {
            baseUrl: providerUrl(
              env.AI_FALLBACK_BASE_URL,
              env.AI_FALLBACK_API_KEY,
              'AI_FALLBACK_BASE_URL or AI_FALLBACK_API_KEY',
            ),
            apiKey: env.AI_FALLBACK_API_KEY ?? '',
            llmModel: env.AI_FALLBACK_LLM_MODEL ?? null,
            sttModel: env.AI_FALLBACK_STT_MODEL ?? null,
          }
        : null;
    return {
      baseUrl,
      apiKey: env.AI_API_KEY ?? '',
      llmModel: env.AI_LLM_MODEL,
      sttModel: env.AI_STT_MODEL ?? null,
      visionModel: env.AI_VISION_MODEL ?? env.AI_LLM_MODEL,
      media,
      vision,
      live,
      timeoutMs: env.AI_TIMEOUT_MS,
      fallback,
      ...(env.AI_ROUTING_LIGHT_MODEL && {
        routing: {
          model: env.AI_ROUTING_LIGHT_MODEL,
          maxInputCharacters: env.AI_ROUTING_LIGHT_MAX_CHARS,
        },
      }),
    };
  };
  if (enabled && !managed) ai = loadEnvironmentProvider();
  else if (enabled && env.AI_BASE_URL && env.AI_LLM_MODEL) {
    try {
      ai = loadEnvironmentProvider();
    } catch {
      // Unusable fallback credentials must not prevent a managed configuration from loading.
    }
  }
  const environmentKeys: { baseUrl: string; apiKey: string }[] = [];
  if (managed) {
    for (const [url, apiKey] of [
      [env.AI_BASE_URL, env.AI_API_KEY],
      [env.AI_FALLBACK_BASE_URL, env.AI_FALLBACK_API_KEY],
    ]) {
      if (!url || !apiKey) continue;
      try {
        environmentKeys.push({ baseUrl: providerUrl(url, apiKey, 'AI_BASE_URL'), apiKey });
      } catch {
        // Managed adapters only inherit usable credentials for an exact provider endpoint.
      }
    }
  }
  return {
    ai,
    managed,
    customEndpoint,
    environmentKeys,
    aiPolicy: { enabled, media, vision, live, timeoutMs: env.AI_TIMEOUT_MS },
    wsAllowedOrigins: [...new Set(origins)],
    host: env.HOST,
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    logLevel: env.LOG_LEVEL,
    shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    knowledgeDirectory: env.KNOWLEDGE_DIRECTORY ?? join(homedir(), '.shadow-mind', 'knowledge'),
  };
}

export type ServerConfig = ReturnType<typeof loadConfig>;
