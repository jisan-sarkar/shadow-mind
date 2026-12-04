import type { ApiErrorResponse, ErrorCode, ProviderIssue } from '@shadow-mind/shared';
import type { FastifyInstance } from 'fastify';

const errorDefaults = {
  INVALID_MESSAGE: { status: 400, retryable: false },
  UNSUPPORTED_VERSION: { status: 400, retryable: false },
  UNAUTHENTICATED: { status: 401, retryable: false },
  FORBIDDEN: { status: 403, retryable: false },
  SESSION_UNAVAILABLE: { status: 404, retryable: false },
  PAIRING_UNAVAILABLE: { status: 404, retryable: false },
  NO_ANSWER_CONTEXT: { status: 409, retryable: false },
  ATTACHMENT_INVALID: { status: 400, retryable: false },
  ATTACHMENT_EXPIRED: { status: 409, retryable: false },
  VOICE_EMPTY: { status: 400, retryable: false },
  INVALID_STATE: { status: 409, retryable: false },
  RATE_LIMITED: { status: 429, retryable: true },
  USAGE_LIMIT: { status: 429, retryable: false },
  PAYLOAD_TOO_LARGE: { status: 413, retryable: false },
  BACKPRESSURE: { status: 503, retryable: true },
  PROVIDER_UNAVAILABLE: { status: 503, retryable: true },
  INTERNAL_ERROR: { status: 500, retryable: false },
} as const satisfies Record<ErrorCode, { status: number; retryable: boolean }>;

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly providerIssue?: ProviderIssue,
  ) {
    super(code);
    this.name = 'AppError';
  }
}

type HttpError = { status: number; body: ApiErrorResponse };

function response(code: ErrorCode, status: number = errorDefaults[code].status): HttpError {
  return { status, body: { error: { code, retryable: errorDefaults[code].retryable } } };
}

export function normalizeError(error: unknown): HttpError {
  if (error instanceof AppError) {
    const normalized = response(error.code);
    if (error.providerIssue) {
      normalized.body.error.providerIssue = error.providerIssue;
      normalized.body.error.retryable = ['rate-limit', 'timeout', 'provider-unavailable'].includes(
        error.providerIssue,
      );
    }
    return normalized;
  }
  const status =
    typeof error === 'object' && error !== null && 'statusCode' in error
      ? error.statusCode
      : undefined;

  switch (status) {
    case 401:
      return response('UNAUTHENTICATED');
    case 403:
      return response('FORBIDDEN');
    case 409:
      return response('INVALID_STATE');
    case 413:
      return response('PAYLOAD_TOO_LARGE');
    case 429:
      return response('RATE_LIMITED');
    case 400:
    case 404:
    case 405:
    case 408:
    case 415:
    case 422:
      return response('INVALID_MESSAGE', status);
    default:
      return response('INTERNAL_ERROR');
  }
}

export function registerErrorHandlers(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const { status, body } = normalizeError(error);
    // Log only stable codes and server-generated correlation IDs, never raw errors.
    if (status >= 500) {
      request.log.error(
        { event: 'request.failed', code: body.error.code, status },
        'Request failed',
      );
    }
    return reply.code(status).send(body);
  });

  app.setNotFoundHandler((_request, reply) => {
    const { status, body } = response('INVALID_MESSAGE', 404);
    return reply.code(status).send(body);
  });
}
