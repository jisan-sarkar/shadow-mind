import { applyLiveDelta } from '../src/live.js';
import { describe, expect, it } from 'vitest';
import {
  LIMITS,
  PROTOCOL_VERSION,
  askActionSchema,
  maxVoiceBytes,
  audioChunkSchema,
  clientEventSchema,
  createPairingRequestSchema,
  createSessionRequestSchema,
  createSessionResponseSchema,
  decodeClientEvent,
  decodeServerEvent,
  healthResponseSchema,
  isEventAllowed,
  pairSessionRequestSchema,
  pairSessionResponseSchema,
  serverEventSchema,
  sessionSnapshotSchema,
  visualFrameSchema,
  withinWireLimit,
} from '../src/index.js';

const id = 'a1223344-5566-4788-89aa-bbccddeeff00';
const token = 'A'.repeat(43); // Test-only syntactically valid token, never a real credential.
const request = { version: PROTOCOL_VERSION, requestId: id };
const audio = {
  format: 'pcm_s16le',
  sampleRate: LIMITS.audioSampleRate,
  channels: 1,
  sequence: 0,
  data: 'AAA=',
};
const snapshot = {
  sessionId: id,
  revision: 0,
  expiresAt: 1_800_000_000_000,
  captureState: 'idle',
  transcripts: [],
  answers: [],
};

describe('Ask upload boundaries', () => {
  it('enforces the decoded voice byte ceiling including base64 padding', () => {
    const voice = (bytes: number) => ({
      type: 'voice',
      authorizedUse: true,
      pcm: Buffer.alloc(bytes).toString('base64'),
    });
    expect(askActionSchema.safeParse(voice(maxVoiceBytes)).success).toBe(true);
    expect(askActionSchema.safeParse(voice(maxVoiceBytes + 2)).success).toBe(false);
  });
});

describe('REST contracts', () => {
  it('shares the liveness response without implying provider readiness', () => {
    expect(healthResponseSchema.safeParse({ status: 'ok' }).success).toBe(true);
    expect(healthResponseSchema.safeParse({ status: 'warming-up' }).success).toBe(false);
    expect(healthResponseSchema.safeParse([{ status: 'ok' }]).success).toBe(false);
  });

  it('distinguishes creating a pairing session from authorizing input', () => {
    const pairing = { version: PROTOCOL_VERSION, intent: 'pair' };
    expect(createPairingRequestSchema.safeParse(pairing).success).toBe(true);
    expect(createSessionRequestSchema.safeParse(pairing).success).toBe(false);
    expect(createPairingRequestSchema.safeParse({ ...pairing, authorizedUse: true }).success).toBe(
      false,
    );
  });

  it('requires acknowledgement of authorized use', () => {
    expect(
      createSessionRequestSchema.safeParse({ version: PROTOCOL_VERSION, authorizedUse: true })
        .success,
    ).toBe(true);
    expect(
      createSessionRequestSchema.safeParse({ version: PROTOCOL_VERSION, authorizedUse: false })
        .success,
    ).toBe(false);
    expect(createSessionRequestSchema.safeParse({ version: PROTOCOL_VERSION }).success).toBe(false);
  });

  it('separates pairing credentials and client roles', () => {
    const creation = {
      sessionId: id,
      role: 'capture',
      token,
      pairingCode: '012345',
      pairingExpiresAt: 1,
      expiresAt: 2,
    };
    expect(createSessionResponseSchema.safeParse(creation).success).toBe(true);
    expect(pairSessionResponseSchema.safeParse(creation).success).toBe(false);
    expect(
      pairSessionResponseSchema.safeParse({ sessionId: id, role: 'viewer', token, expiresAt: 2 })
        .success,
    ).toBe(true);
    expect(
      pairSessionRequestSchema.safeParse({ version: PROTOCOL_VERSION, pairingCode: '012345' })
        .success,
    ).toBe(true);
    expect(
      pairSessionRequestSchema.safeParse({ version: PROTOCOL_VERSION, pairingCode: '01234I' })
        .success,
    ).toBe(false);
  });
});

describe('versioned event decoding', () => {
  it('decodes authenticated connection requests and snapshots', () => {
    const auth = { ...request, type: 'auth', token };
    const reply = { ...request, type: 'auth.ok', role: 'viewer', snapshot };
    expect(decodeClientEvent(JSON.stringify(auth))).toEqual({ ok: true, value: auth });
    expect(decodeServerEvent(JSON.stringify(reply))).toEqual({ ok: true, value: reply });
  });

  it('rejects malformed JSON, wrong versions and oversized strings', () => {
    expect(decodeClientEvent('{')).toEqual({ ok: false, error: 'INVALID_MESSAGE' });
    expect(decodeClientEvent('[]')).toEqual({ ok: false, error: 'INVALID_MESSAGE' });
    expect(decodeClientEvent(JSON.stringify({ ...request, version: 1, type: 'ping' }))).toEqual({
      ok: false,
      error: 'UNSUPPORTED_VERSION',
    });
    expect(decodeClientEvent('x'.repeat(LIMITS.maxWireBytes + 1))).toEqual({
      ok: false,
      error: 'PAYLOAD_TOO_LARGE',
    });
  });

  it('applies the same UTF-8 wire ceiling to requests and responses', () => {
    // JSON permits trailing whitespace, so test the actual serialized envelope boundary.
    const ping = JSON.stringify({ ...request, type: 'ping' });
    const pong = JSON.stringify({ ...request, type: 'pong' });
    const exact = ping.padEnd(LIMITS.maxWireBytes, ' ');
    expect(withinWireLimit(exact)).toBe(true);
    expect(decodeClientEvent(exact).ok).toBe(true);
    const multiByte = '界'.repeat(Math.floor(LIMITS.maxWireBytes / 3) + 1);
    expect(multiByte.length).toBeLessThan(LIMITS.maxWireBytes);
    expect(withinWireLimit(multiByte)).toBe(false);
    for (const [raw, decode] of [
      [ping, decodeClientEvent],
      [pong, decodeServerEvent],
    ] as const) {
      expect(decode(raw + multiByte)).toEqual({ ok: false, error: 'PAYLOAD_TOO_LARGE' });
    }
  });

  it('rejects wrong direction, unknown types and injected fields', () => {
    expect(clientEventSchema.safeParse({ ...request, type: 'unknown' }).success).toBe(false);
    expect(clientEventSchema.safeParse({ ...request, type: 'pong' }).success).toBe(false);
    expect(serverEventSchema.safeParse({ ...request, type: 'auth', token }).success).toBe(false);
    expect(
      clientEventSchema.safeParse({ ...request, type: 'auth', token, role: 'capture' }).success,
    ).toBe(false);
    expect(clientEventSchema.safeParse({ ...request, type: 'ping', sessionId: id }).success).toBe(
      false,
    );
    expect(clientEventSchema.safeParse({ ...request, type: 'auth', token: 'short' }).success).toBe(
      false,
    );
  });

  it('enforces post-authentication role boundaries', () => {
    expect(isEventAllowed('capture', 'input.audio')).toBe(true);
    expect(isEventAllowed('viewer', 'input.audio')).toBe(false);
    expect(isEventAllowed('viewer', 'input.frame')).toBe(false);
    expect(isEventAllowed('viewer', 'capture.state')).toBe(false);
    expect(isEventAllowed('viewer', 'input.manual')).toBe(true);
    expect(isEventAllowed('capture', 'input.manual')).toBe(false);
    expect(isEventAllowed('capture', 'auth')).toBe(false);
    expect(isEventAllowed('viewer', 'session.end')).toBe(true);
  });
});

describe('bounded payloads', () => {
  it('validates audio encoding, size and alignment', () => {
    expect(audioChunkSchema.safeParse(audio).success).toBe(true);
    expect(audioChunkSchema.safeParse({ ...audio, channels: 2 }).success).toBe(false);
    expect(audioChunkSchema.safeParse({ ...audio, data: 'AA==' }).success).toBe(false);
    expect(audioChunkSchema.safeParse({ ...audio, data: '!!!!' }).success).toBe(false);
    const oversized = 'AAAA'.repeat(Math.ceil((LIMITS.maxAudioChunkBytes + 2) / 3));
    expect(audioChunkSchema.safeParse({ ...audio, data: oversized }).success).toBe(false);
    expect(audioChunkSchema.safeParse({ ...audio, sequence: -1 }).success).toBe(false);
  });

  it('rejects unknown image formats and oversized frames', () => {
    expect(visualFrameSchema.safeParse({ mimeType: 'image/svg+xml', data: 'AAA=' }).success).toBe(
      false,
    );
    const oversized = 'AAAA'.repeat(Math.ceil((LIMITS.maxFrameBytes + 1) / 3));
    expect(visualFrameSchema.safeParse({ mimeType: 'image/png', data: oversized }).success).toBe(
      false,
    );
    // Shape validation is not image-content validation; the server must decode safely.
    expect(visualFrameSchema.safeParse({ mimeType: 'image/png', data: 'AAA=' }).success).toBe(true);
  });

  it('rejects blank or oversized text and excessive history', () => {
    expect(
      clientEventSchema.safeParse({ ...request, type: 'input.manual', text: '  ' }).success,
    ).toBe(false);
    expect(
      clientEventSchema.safeParse({
        ...request,
        type: 'input.manual',
        text: 'x'.repeat(LIMITS.maxTextChars + 1),
      }).success,
    ).toBe(false);
    const answer = {
      id,
      question: 'Practice question',
      text: '',
      status: 'streaming',
      timestamp: 0,
    };
    expect(
      sessionSnapshotSchema.safeParse({
        ...snapshot,
        answers: Array(LIMITS.maxHistory + 1).fill(answer),
      }).success,
    ).toBe(false);
    expect(
      serverEventSchema.safeParse({
        version: PROTOCOL_VERSION,
        revision: 1,
        type: 'assistant.started',
        answer: { ...answer, status: 'completed' },
      }).success,
    ).toBe(false);
  });
});

it('applies consecutive live revisions and requests a snapshot for an unfillable gap', () => {
  const snapshot = { revision: 12, armed: true, cards: [], notice: null };
  const card = {
    id: '6f9a3cc9-17d0-42c0-a453-d926e5c057ca',
    question: 'How does an iterator advance?',
    text: 'Call next.',
    status: 'streaming' as const,
    createdAt: 100,
  };
  const delta = {
    fromRevision: 12,
    revision: 13,
    armed: true,
    cards: [card],
    order: [card.id],
    notice: null,
  };
  const updated = applyLiveDelta(snapshot, delta);
  expect(updated?.cards).toEqual([card]);
  expect(applyLiveDelta(updated!, delta)).toBe(updated);
  expect(applyLiveDelta(snapshot, { ...delta, fromRevision: 13, revision: 14 })).toBeUndefined();
  expect(applyLiveDelta(snapshot, { ...delta, cards: [] })).toBeUndefined();
  expect(applyLiveDelta(snapshot, { ...delta, cards: [card, card] })).toBeUndefined();
  expect(applyLiveDelta(snapshot, { ...delta, order: [] })).toBeUndefined();
});
