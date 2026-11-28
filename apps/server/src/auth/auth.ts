import { isEventAllowed } from '@shadow-mind/shared';
import type { ClientEventType, Role } from '@shadow-mind/shared';
import { AppError } from '../lib/errors.js';
import type { AuthenticatedSession, SessionService } from '../sessions/session.service.js';

// Called by the future transport on every privileged operation, not just at
// connection establishment. Role and session come exclusively from the credential.
export function authorize(
  sessions: SessionService,
  token: unknown,
  event: ClientEventType,
): AuthenticatedSession {
  const identity = sessions.authenticate(token);
  if (!isEventAllowed(identity.role, event)) throw new AppError('FORBIDDEN');
  return identity;
}

export function requireRole(identity: AuthenticatedSession, role: Role): void {
  if (identity.role !== role) throw new AppError('FORBIDDEN');
}
