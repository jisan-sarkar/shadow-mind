import { LIMITS, PROTOCOL_VERSION } from './constants.js';
import { clientEventSchema, serverEventSchema } from './events.js';
import type { ClientEvent, ServerEvent } from './events.js';

export type DecodeError = 'INVALID_MESSAGE' | 'UNSUPPORTED_VERSION' | 'PAYLOAD_TOO_LARGE';
export type DecodeResult<T> = { ok: true; value: T } | { ok: false; error: DecodeError };

// Transport must impose the same UTF-8 byte ceiling before buffering/parsing.
// This environment-independent guard bounds JS string size as a second check.
function parseEnvelope(raw: string): DecodeResult<unknown> {
  if (raw.length > LIMITS.maxWireBytes) return { ok: false, error: 'PAYLOAD_TOO_LARGE' };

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
