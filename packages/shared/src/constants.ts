export const PROTOCOL_VERSION = 3;

// MVP defaults. The server enforces these limits, not just the clients.
export const LIMITS = {
  pairingCodeLength: 6,
  pairingTtlMs: 5 * 60_000,
  sessionTtlMs: 2 * 60 * 60_000,
  authTimeoutMs: 5_000,
  aiActivationTimeoutMs: 22_000,
  heartbeatIntervalMs: 20_000,
  heartbeatTimeoutMs: 60_000,
  reconnectWindowMs: 60_000,
  // The final attempt must outlast the server's sixty-second stale peer window.
  reconnectDelaysMs: [1500, 3000, 6000, 10000, 20000, 25000],
  maxWireBytes: 1024 * 1024,
  maxTextChars: 4_000,
  maxAnswerChars: 16_000,
  maxDeltaChars: 2_000,
  maxHistory: 20,
  maxTranscriptEntries: 50,
  audioSampleRate: 16_000,
  maxAudioChunkBytes: 6_400,
  maxFrameBytes: 512 * 1024,
  maxFrameWidth: 1280,
  maxFrameHeight: 720,
} as const;

// JSON messages are limited by UTF-8 bytes, not UTF-16 string length.
export function withinWireLimit(raw: string): boolean {
  if (raw.length > LIMITS.maxWireBytes) return false;
  let bytes = 0;
  for (const character of raw) {
    const point = character.codePointAt(0)!;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
    if (bytes > LIMITS.maxWireBytes) return false;
  }
  return true;
}

export const API_PATHS = {
  health: '/health',
  sessions: '/api/sessions',
  endSession: '/api/sessions/end',
  pair: '/api/sessions/pair',
  handoff: '/api/sessions/handoff',
  join: '/api/sessions/join',
  practiceSessions: '/api/practice/sessions',
  websocket: '/ws',
} as const;
