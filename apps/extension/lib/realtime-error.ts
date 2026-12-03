import type { ProviderIssue } from '@shadow-mind/shared';

export class RealtimeRequestError extends Error {
  constructor(
    code: string,
    readonly providerIssue?: ProviderIssue,
  ) {
    super(code);
  }
}
