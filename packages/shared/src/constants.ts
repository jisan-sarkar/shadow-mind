export const PROTOCOL_VERSION = 1;

// MVP defaults. The server enforces these limits, not just the clients.
export const LIMITS = {
  pairingCodeLength: 8,
  pairingTtlMs: 5 * 60_000,
  sessionTtlMs: 2 * 60 * 60_000,
  authTimeoutMs: 5_000,
  heartbeatIntervalMs: 20_000,
  heartbeatTimeoutMs: 60_000,
  reconnectWindowMs: 60_000,
  maxWireBytes: 1024 * 1024,
  maxTextChars: 4_000,
  maxAnswerChars: 16_000,
  maxDeltaChars: 2_000,
  maxHistory: 20,
  maxTranscriptEntries: 50,
  audioSampleRate: 16_000,
  maxAudioChunkBytes: 6_400,
  maxFrameBytes: 512 * 1024,
} as const;

export const API_PATHS = {
  health: '/health',
  sessions: '/api/sessions',
  pair: '/api/sessions/pair',
  practiceSessions: '/api/practice/sessions',
  websocket: '/ws',
} as const;
