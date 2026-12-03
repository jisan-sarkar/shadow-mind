import type { ProviderIssue } from '@shadow-mind/shared';
import { AppError } from '../lib/errors.js';
import { ProviderRequestRejected } from './types.js';

export function providerFailure(error: unknown): ProviderIssue {
  if (error instanceof AppError && error.providerIssue) return error.providerIssue;
  if (error instanceof ProviderRequestRejected) {
    switch (error.status) {
      case 401:
        return 'invalid-key';
      case 402:
        return 'billing';
      case 403:
        return 'provider-access';
      case 400:
      case 404:
      case 422:
        return 'model-unavailable';
    }
  }
  if (error instanceof AppError && error.code === 'RATE_LIMITED') return 'rate-limit';
  if (error instanceof Error && error.name === 'TimeoutError') return 'timeout';
  if (error instanceof SyntaxError || (error instanceof Error && error.name === 'ZodError'))
    return 'model-unavailable';
  return 'provider-unavailable';
}

export function providerError(issue: ProviderIssue) {
  return new AppError(issue === 'rate-limit' ? 'RATE_LIMITED' : 'PROVIDER_UNAVAILABLE', issue);
}
