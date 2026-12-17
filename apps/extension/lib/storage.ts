// MVP keeps all session state in memory. Do not persist tokens, pairing codes,
// media, transcripts or answers in chrome.storage or browser local storage.
export const SESSION_STORAGE_POLICY = 'memory-only' as const;
