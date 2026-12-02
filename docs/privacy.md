# Privacy

Pairing, credential revocation and viewer storage behavior have been exercised with synthetic sessions. See [GroqCloud](groqcloud.md) for its documented inference retention and the organization settings to confirm before processing participant data.

Only process media for disclosed, authorized sessions with appropriate participant consent. Respect browser and platform capture restrictions and assessment rules. Provide visible start, pause and stop controls, release capture resources at termination, and avoid retaining raw recordings or sensitive transcript logs by default.

AI providers and media collection are disabled by default. Generation requires explicit manual input, a standalone debrief request, or an explicitly requested image analysis. Standalone drafts stay in browser memory until the participant explicitly submits their three answers for debrief. The server sends those answers with the matching questions and rubric. Session end and expiry clear local drafts and server feedback. A reload discards browser drafts and credentials immediately; the server clears an authenticated standalone session after its reconnect window expires. Only the theme preference is saved by the viewer. Cancellation cannot recall data already sent to a provider. Check retention for the pilot account before enabling live feedback and keep the pilot on loopback.
