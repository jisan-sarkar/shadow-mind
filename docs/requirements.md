# Live Answers requirements

Shadow Mind helps participants in disclosed, permitted AI-assisted interviews, accessibility sessions and collaborative practice get guidance for spoken, captioned and explicitly shared visual questions. The operator pairs the extension to a separate website and explicitly enables answering after obtaining consent.

## Scope

- Google Meet, Zoom Web App, and commercial Microsoft Teams on Chromium, with an English-language companion for desktop, phone, and tablet. Hosted rehearsals are required before rollout.
- Visible captions during explicit live activation and speech-to-text fallback when authorized tab audio is available. Collection depends on the visibility and reliability of the captions the meeting client exposes.
- Independent Speech and Vision activation, visible capture controls and permission-aware input availability.
- Reviewable, one-shot screenshots from approved browser tabs, with diagrams, code and equations treated as untrusted reference evidence.
- Generic tab audio and screenshot sharing on configured, deployment-approved HTTPS origins.
- No microphone capture or permanent raw recordings by default.
- Secure private HTTPS pairing across approved devices, bounded reconnect, visible collection and pause status, in-memory history, and accessible feedback.

## Acceptance

Prove speech and caption paths in native Chromium, verify deduplication and cleanup, and run the 40-case question benchmark and a 30-minute rehearsal before participant rollout. Target p95 first visible answer text within eight seconds of the last spoken word, caption submission or confirmed screenshot share in the pilot setup. Respect platform restrictions and assessment rules. See [validation](validation.md) for current evidence and remaining checks.
