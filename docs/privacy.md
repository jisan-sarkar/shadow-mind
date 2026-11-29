# Privacy

Pairing, credential revocation and viewer storage behavior have been exercised with synthetic sessions. See [GroqCloud](groqcloud.md) for its documented inference retention and the organization settings to confirm before processing participant data.

Only process media for disclosed, authorized sessions with appropriate participant consent. Respect browser and platform capture restrictions and assessment rules. Provide visible start, pause and stop controls, release capture resources at termination, and avoid retaining raw recordings or sensitive transcript logs by default.

AI providers and media collection are disabled by default; explicit practice input and explicitly requested image analysis are the only generation triggers. Media and credentials are not persisted by design; only the theme preference is saved by the viewer. Data already sent to a provider cannot be recalled by cancellation. Before use, verify provider data retention, credentials, authentication, expiry and capture shutdown in actual browser tests. Do not deploy publicly before security and privacy controls are validated.
