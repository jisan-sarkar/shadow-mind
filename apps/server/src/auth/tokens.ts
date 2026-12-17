import { createHash, randomBytes } from 'node:crypto';
import { tokenSchema } from '@shadow-mind/shared';

export function createToken(): string {
  return randomBytes(32).toString('base64url');
}

// High-entropy opaque credentials need only a one-way digest for indexed lookup.
export function tokenDigest(token: unknown): string | null {
  const parsed = tokenSchema.safeParse(token);
  if (!parsed.success) return null;
  return createHash('sha256').update(parsed.data, 'utf8').digest('hex');
}
