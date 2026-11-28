import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { LIMITS, pairingCodeSchema } from '@shadow-mind/shared';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class PairingCodes {
  // Pairing codes have less entropy than tokens. A per-process secret prevents
  // offline enumeration from stored digests alone.
  readonly #key = randomBytes(32);

  create(): string {
    return Array.from({ length: LIMITS.pairingCodeLength }, () =>
      ALPHABET.charAt(randomInt(ALPHABET.length)),
    ).join('');
  }

  digest(code: unknown): string | null {
    const parsed = pairingCodeSchema.safeParse(code);
    if (!parsed.success) return null;
    return createHmac('sha256', this.#key).update(parsed.data, 'utf8').digest('hex');
  }
}
