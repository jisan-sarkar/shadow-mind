# GroqCloud integration

Shadow Mind uses GroqCloud for this deployment. The server sends chat and vision requests to the Chat Completions SSE endpoint and speech to the Audio Transcriptions endpoint. Captions stay inside the session. Only an explicit practice submission or one-shot visual submission starts generation.

## Configure the backend

Set these values in the ignored `apps/server/.env`. Supply the organization's key in `AI_API_KEY` on the server. Keep it out of Vite variables, extension code and shell command arguments.

```dotenv
AI_BASE_URL=https://api.groq.com/openai/v1
AI_LLM_MODEL=qwen/qwen3.8-27b
AI_STT_MODEL=whisper-large-v3-turbo
AI_TIMEOUT_MS=30000
AI_ENABLED=false
AI_MEDIA_ENABLED=false
AI_VISION_ENABLED=false
```

Qwen 3.8 27B serves both chat and vision and is currently a preview model. Whisper Large V3 Turbo supplies multilingual transcription. Authenticated model discovery on 2026-11-29 returned both IDs as active. Qwen's documented default reasoning effort is `none`. The app uses that default for short coaching, limits the combined output to 1,024 provider completion tokens, and consumes only the final content deltas. The current practice request includes only the submitted text and fixed coaching instructions. [Qwen model card](https://console.groq.com/docs/model/qwen/qwen3.8-27b) · [Groq API reference](https://console.groq.com/docs/api-reference) · [Speech-to-text documentation](https://console.groq.com/docs/speech-to-text)

For a controlled practice-only check, temporarily set `AI_ENABLED=true` in the server process environment. Media also requires `AI_MEDIA_ENABLED=true` and an extension build with `VITE_ENABLE_MEDIA=true`. One-shot vision additionally requires `AI_VISION_ENABLED=true`. Use the exact companion and extension origins for [local integration](integration.md). Revert flags after the session. The extension and companion continue to use the local app endpoints.

## Limits and use

| Capability           | Groq free-plan limits                                                                                                                                     | Shadow Mind behavior                                                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Qwen chat and vision | 30 requests/min, 1,000/day, 8,000 tokens/min, 200,000/day. The model card lists a 131K context window, up to 16,384 output tokens and up to three images. | Manual submissions use one short prompt. Vision sends one normalized JPEG up to 512 KiB and 1280×720 pixels.                                                             |
| Whisper Turbo        | 20 requests/min, 2,000/day, 7,200 audio seconds/hour, 28,800/day. Groq accepts WAV and lists a 25 MB free-plan attachment limit.                          | Mono 16 kHz PCM is uploaded as four-second WAV segments. All-zero segments and incomplete segments are discarded. Quiet or noisy nonzero audio can still be transcribed. |

Quotas apply across the organization and can vary by account. The test responses reported 1,000 daily chat requests, 8,000 chat tokens/min and 2,000 daily transcription requests. An HTTP 429 surfaces a stable retryable notice and inhibits new requests through the affected in-process adapter until the retry window elapses. The adapter interprets Groq's `Retry-After` in seconds, caps the wait at 24 hours and uses five seconds when the header is missing or invalid. No request is retried automatically. The app's request and concurrency limits still apply. [Groq rate limits](https://console.groq.com/docs/rate-limits)

Published metered rates are $0.80 per million Qwen input tokens, $4.00 per million Qwen output tokens and $0.04 per hour of Whisper Turbo audio. For metered usage Groq applies a 10-second billing minimum per audio upload, including a four-second app segment. The shorter app segment keeps transcript updates responsive. No paid upgrade was enabled. [Qwen model card](https://console.groq.com/docs/model/qwen/qwen3.8-27b) · [Speech-to-text documentation](https://console.groq.com/docs/speech-to-text)

## Privacy controls

Groq says it retains usage metadata and generally does not retain inference inputs or outputs. Reliability or abuse investigations can retain customer data for up to 30 days, subject to legal requirements. Groq's organization-level Zero Data Retention control covers both inference endpoints and can change those exceptions. The test key's organization settings were not inspected or changed. `store: false` in the compatible chat request is not a retention control for Groq. Confirm organization settings, consent and platform rules before processing participant data. [Groq data-retention policy](https://console.groq.com/docs/your-data) · [Groq API reference](https://console.groq.com/docs/api-reference)

The server rejects provider redirects and keeps the provider key server-side. The app does not log raw prompts, transcripts, screenshots, credentials or upstream error bodies. Pause and disconnection stop further tab capture and discard partial audio. Cancellation stops local processing and cannot retract payloads already sent to Groq. The server keeps only bounded session state in memory and clears it at session end.

## Live synthetic checks on 2026-11-29

Single-sample client timings include network and queue time. Token counts are provider-reported for the listed calls.

| Check                                            | Status | Observed result                                                                                                                                                                                                                            |
| ------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authenticated model discovery                    | PASS   | HTTP 200. Both configured models were active.                                                                                                                                                                                              |
| Chat Completions SSE                             | PASS   | First content in 268 ms and terminal SSE in 359 ms. The answer correctly explained JavaScript `const`; 44 input and 55 output tokens.                                                                                                      |
| Qwen reasoning compatibility                     | PASS   | Explicit low reasoning was verified in a direct probe. It solved a synthetic ratio exercise and returned separate reasoning and content fields in 383 ms; 80 input and 111 output tokens including 52 reasoning tokens.                    |
| Concurrent calls, invalid input and cancellation | PASS   | Two valid requests overlapped, an unsupported option returned HTTP 400, and an SSE stream was aborted after first content. Deadline and HTTP 429 behavior are covered with local fixtures. Live quota exhaustion was deliberately avoided. |
| English transcription                            | PASS   | Both four-second mono 16 kHz fixtures matched all eight reference words, with no word errors. Clean audio took 501 ms and audio mixed with synthetic noise took 619 ms. These are two samples.                                             |
| Digital silence                                  | PASS   | Direct diagnostic transcription of silence produced “Thank you.” Shadow Mind now drops all-zero PCM segments before calling Groq.                                                                                                          |
| Base64 JPEG vision                               | PASS   | Qwen read the synthetic identifier and correctly recognized the shapes, colors and arrangement. First content in 531 ms and terminal SSE in 594 ms; 1,830 input and 28 output tokens.                                                      |

## Application runtime

A loopback Fastify session drove the live Groq adapters through authenticated capture and viewer WebSockets. Manual practice produced its first delta in 401 ms and finished in 415 ms. PNG vision was normalized to JPEG, produced its first delta in 686 ms and finished in 1,618 ms. An invalid frame failed locally in 3 ms. The paced STT fixture produced a transcript in 1,566 ms from the start of the feed, with 460 ms from the start of the upstream request to response headers. One valid chat, one vision request and one speech upload reached Groq. An invalid frame, an all-zero segment and a repeated caption produced no provider requests. The session test also covered consent rejection, pairing replay, isolation, pause and end.

That one 5.23 s Fastify run used about 1.20 CPU seconds. Process RSS rose from 116 to 154 MiB across the run, including lazy initialization and image decoding. These are spot measurements, and sustained load was not measured.

The full Chrome check used a temporary browser profile, a media-enabled build outside the repository and a locally served synthetic tab. The popup required consent before creating a session. The companion displayed a live streamed answer and accepted cancellation. Selected captions reached the transcript without generating an answer. An explicitly shared frame returned the correct fixture ID. The browser check took about 2.78 s from the share action through completion and cleanup. Synthetic tab speech reached the companion in about 4.49 s from the playback action. The Chrome tab-capture status and extension badge both showed active capture. Pause and a forced WebSocket disconnect released the tracks and cleared the badge. Both clients then reconnected explicitly with capture paused, and ending the session cleared the companion view. The browser toolbar capture icon was not visually inspected.

Both Docker images built. A separate loopback Compose project passed health and origin checks, proxied a live Groq practice answer through Caddy in 391 ms as observed by the client and shut down with exit code 0. The workspace passed 131 unit and integration tests and eight Playwright scenarios, strict frozen installation, typecheck, lint, formatting, all application builds and diff integrity. Persistent flags and the normal extension build were left disabled.

Keep the persistent flags off until the operator has reviewed Groq organization retention settings and the session is authorized. The exact account retention settings, extended native worker suspension, diverse speech/noise conditions and sustained load remain release gates for broader use. Production deployment controls remain outside this local MVP.
