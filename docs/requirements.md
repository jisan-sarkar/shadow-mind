# Live Answers requirements

Shadow Mind helps participants in disclosed, permitted AI-assisted interviews see suggested talking points for questions spoken remotely or explicitly shared as visible captions. The operator pairs the extension to a separate website and explicitly enables answering after obtaining consent.

## Scope

- Google Meet, Zoom Web App, and commercial Microsoft Teams on Chromium, with an English-language companion for desktop, phone, and tablet. Hosted rehearsals are required before rollout.
- Visible captions during explicit live activation and speech-to-text fallback when authorized tab audio is available. Collection depends on the visibility and reliability of the captions the meeting client exposes.
- Explicit activation, visible capture controls and permission-aware input availability.
- No microphone capture or permanent raw recordings by default.
- Secure private HTTPS pairing across approved devices, bounded reconnect, visible collection and pause status, in-memory history, and accessible feedback.

## Acceptance

Prove speech and caption paths in native Chromium, verify deduplication and cleanup, and run the 40-case question benchmark and a 30-minute rehearsal before participant rollout. Target p95 first visible answer text within eight seconds of the last spoken word or caption submission in the pilot setup. Respect platform restrictions and assessment rules. See [validation](validation.md) for current evidence and remaining checks.
