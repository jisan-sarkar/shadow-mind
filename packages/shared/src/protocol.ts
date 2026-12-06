import { PROTOCOL_VERSION, withinWireLimit } from './constants.js';
import { clientEventSchema, serverEventSchema } from './events.js';
import type { ClientEvent, ServerEvent } from './events.js';

export type DecodeError = 'INVALID_MESSAGE' | 'UNSUPPORTED_VERSION' | 'PAYLOAD_TOO_LARGE';
export type DecodeResult<T> = { ok: true; value: T } | { ok: false; error: DecodeError };

// Transports must also bound incoming frames before buffering them.
function parseEnvelope(raw: string): DecodeResult<unknown> {
  if (!withinWireLimit(raw)) return { ok: false, error: 'PAYLOAD_TOO_LARGE' };

  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    return { ok: false, error: 'INVALID_MESSAGE' };
  }

  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    !('version' in value)
  ) {
    return { ok: false, error: 'INVALID_MESSAGE' };
  }
  if (value.version !== PROTOCOL_VERSION) {
    return { ok: false, error: 'UNSUPPORTED_VERSION' };
  }
  return { ok: true, value };
}

export function decodeClientEvent(raw: string): DecodeResult<ClientEvent> {
  const parsed = parseEnvelope(raw);
  if (!parsed.ok) return parsed;
  const result = clientEventSchema.safeParse(parsed.value);
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, error: 'INVALID_MESSAGE' };
}

export function decodeServerEvent(raw: string): DecodeResult<ServerEvent> {
  const parsed = parseEnvelope(raw);
  if (!parsed.ok) return parsed;
  const result = serverEventSchema.safeParse(parsed.value);
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, error: 'INVALID_MESSAGE' };
}
