# Privacy

Pairing, credential revocation and viewer storage behavior have been exercised with synthetic sessions. See [GroqCloud](groqcloud.md) for its documented inference retention and the organization settings to confirm before processing participant data.

Only process media for disclosed, authorized sessions with appropriate participant consent. Respect browser and platform capture restrictions and assessment rules. Provide visible start, pause and stop controls, release capture resources at termination, and avoid retaining raw recordings or sensitive transcript logs by default.

AI providers and media collection are disabled by default. Quick Practice drafts stay in browser memory until the participant explicitly requests a debrief. The server sends those answers with the matching questions and rubric. Session end and expiry clear local drafts and server feedback. A reload discards browser drafts and credentials immediately, and the server clears an authenticated standalone session after its reconnect window expires. Cancellation cannot recall data already sent to a provider. Check retention for the pilot account before enabling live feedback and keep the pilot on loopback.

In a coached interview, submitted answers stay in the server's temporary round state. An explicit AI follow-up sends the current answer, an AI scorecard sends the reviewed round, and an AI retry sends the revised answer. Ending or expiring the round clears the submitted answers and written feedback. Reload clears browser state immediately and the server clears the round when the reconnect window expires.

**Save progress** stores only dates, rubric and track metadata, scoring source, scores and retry completion in IndexedDB for the current browser profile and origin. It omits answers, excerpts, written feedback, and credentials. The app prunes entries older than 90 days when progress is next read or written and retains up to 100 entries. Participants can delete one entry or clear the whole history.
