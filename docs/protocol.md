# Protocol v1

Status: shared schemas, backend, transport, extension, input/assistant modules and companion UI integrated in source. Full compilation, browser validation and provider connectivity remain pending.

All applications import the public `@shadow-mind/shared` package. Its Zod schemas are the source of truth for message shape and inferred TypeScript types. The protocol supports mock interviews, accessibility and disclosed, permitted assistance with appropriate participant consent. Acknowledging authorized use is not proof of consent. No microphone capture or restriction bypass is included.

## REST and credentials

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/health` | Basic process health |
| POST | `/api/sessions` | `CreateSessionRequest` / `CreateSessionResponse` |
| POST | `/api/sessions/pair` | `PairSessionRequest` / `PairSessionResponse` |

Use HTTPS/WSS outside loopback development. Session creation requires explicit authorized-use acknowledgement. Return an opaque capture token and one-time pairing code; pairing returns a separate viewer token. Tokens are 32 random bytes encoded as unpadded base64url; pairing codes are eight uniformly random characters from the specified alphabet. The server must generate them with a cryptographic RNG, store token/code hashes, consume codes atomically, rate-limit attempts, enforce expiry, and issue no more than one viewer credential per session in v1. Never put tokens in URLs, logs or persistent browser storage. Return `Cache-Control: no-store` for credential-bearing responses. Use `ApiErrorResponse` for application errors without exposing provider or internal error details.

Proposed MVP defaults are five minutes for pairing and two hours for sessions. Pairing expiry cannot exceed session expiry; a session expires regardless of activity. End or expiry invalidates all credentials and clears transient data. The server enforces this; schema validation alone cannot.

## Server session lifecycle (v1)

The server maintains at most 100 active sessions in memory. The creation endpoint returns HTTP 201 and pairing returns HTTP 200. Both accept only JSON requests; they use strict shared schemas and do not use cookies. The creation acknowledgement is mandatory but does not establish actual consent. No media is accepted by these REST routes.

Capture and viewer tokens are stored as SHA-256 digests. Pairing codes are stored as HMAC-SHA-256 digests using a random process-local key. Code lookup and consumption are synchronous, with no asynchronous gap; replay, expiry and unknown codes return the same `PAIRING_UNAVAILABLE` error for well-formed codes. Sessions begin idle. Expiry is checked on access and swept every 30 seconds; shutdown clears the session store. Ending a session invalidates both credentials and removes state. A restarted server cannot recover sessions.

Creation is limited to 10 attempts per remote IP and 60 globally per minute; pairing is limited to 20 per IP and 120 globally per minute. The fixed-window limits include invalid attempts, bound limiter storage and return `RATE_LIMITED` with `Retry-After`. Proxy trust remains disabled, so a reverse proxy may aggregate clients under one address. REST requests carrying an Origin header must match the same exact allowlist as WebSocket upgrades; native clients may omit Origin and are still rate-limited. WebSocket limits and lifecycle checks are implemented in source. Trusted-proxy configuration and deployment validation remain required before remote use. These limits are conservative initial defaults, not a production abuse-prevention guarantee.

## WebSocket transport

Connect to `/ws`. The first JSON text message is `auth` with an opaque token, protocol version and request ID. The server binds role and session from the verified token, never from client-provided metadata. Authenticate within five seconds and allow only one active connection per role; reject a duplicate live connection; reconnect only after the old connection closes. Reject all other events before authentication. Return `auth.ok` with the authoritative session snapshot. Enforce allowed origins and connection/rate limits; do not infer authentication from origin alone. A viewer cannot send captured media or change capture state. Capture cannot send viewer-only manual input. Either authorized role may end its session or cancel an answer.

Each client event has `version: 1`, a UUIDv4 `requestId` and a discriminant `type`. Replies reuse the request ID. Broadcast state changes have monotonically increasing per-session `revision` values and no request ID. Reject unknown fields, wrong-direction events, unknown versions and invalid shapes. Use stable error codes, not sensitive free-form server messages.

| Client event | Server handling |
| --- | --- |
| `auth` | Authenticate, respond `auth.ok` or reject and close |
| `ping` | `pong`; authenticated liveness check |
| `session.sync` | `session.snapshot` with current revision |
| `session.end` | `ack`, then `session.ended` and cleanup |
| `capture.state` | `ack` and `capture.updated` when state changes |
| `input.audio`, `input.caption`, `input.frame` | Validate permissions and active capture, then `ack` or error |
| `input.manual` | Validate viewer session and text, then `ack` or error |
| `assistant.cancel` | `ack` or error; stop generation and emit terminal update |

An `ack` means the request was accepted, not that transcription or generation is complete. Use bounded request-ID deduplication for state-changing actions. Never automatically replay captured media or stale commands. Use application heartbeats every 20 seconds and a 60-second timeout; network disconnects do not authorize continued collection. Capture must stop or pause locally when connectivity is lost, and the server must stop accepting capture input and clear the active flag on capture disconnect. Resume capture only after explicit user action and verified authorization. Reconnect with a valid token within a 60-second grace window; otherwise end the session on capture loss. Viewer disconnect need not stop authorized capture, but must not create unbounded buffers. On reconnect, use the new authoritative snapshot and ignore events from old connections. Ignore revisions already applied and request `session.sync` on gaps; snapshots replace state. Direct `ack`, `error` and `pong` messages do not advance revisions.

### Transport implementation (Section 5)

The proposed gateway uses `@fastify/websocket` with text-only JSON and disables per-message compression. Exact origins must be configured in `WS_ALLOWED_ORIGINS` (comma-separated, no wildcards); development defaults permit the loopback web ports 5173 and 8080. Production defaults to an empty allowlist. Configure the actual installed extension origin and HTTPS web origin before integration. Origin checks are not authentication. A reverse proxy shares its IP bucket unless explicitly trusted in a later deployment configuration.

The gateway bounds upgrades to 30/minute/IP and 240/minute globally, with at most 16 sockets per IP and 256 globally. It limits each socket to 30 messages and 2 MiB per second, a 2 MiB outbound buffer and a 256-entry per-session request-ID ledger for accepted state and input operations. Excessive input closes the connection; a slow consumer disconnects and must synchronize on reconnect. Authentication and heartbeat deadlines are swept every second. The service invalidates credentials and clears snapshots on termination; the gateway emits terminal events before closing, with a bounded close grace. A reconnect never resumes active capture automatically; new capture activation requires a new request ID and explicit user action. Server-side state alone does not establish actual consent.

Authentication, liveness, synchronization, capture-state reporting and termination are available without an AI provider. Input and generation are rejected when their configuration or lifecycle prerequisites are not satisfied. The shared snapshot size ceiling is enforced on outbound messages. Runtime verification remains deferred.

## Input and output

All messages use JSON text for v1; media payloads are bounded base64 strings. Audio is mono signed 16-bit little-endian PCM at 16 kHz, at most 6,400 decoded bytes per chunk (200 ms). The audio sequence starts at zero for each explicit activation and increases; gaps discard the partial segment and are not replayed. Media must come only from authorized sources; never capture the user's microphone. Captions use an utterance UUID and partial/final flag; upsert until final, then treat the final utterance as immutable. The server assigns normalized transcript identity and timestamp. Manual input is for permitted practice/assistance. Visual frames are individual, user-requested authorized images, not continuous screen streaming. Validate actual media signatures, decoding and pixel bounds on the server; MIME declarations and base64 shape do not prove content safety.

The server emits `transcript.updated` and answer events (`assistant.started`, `assistant.delta`, `assistant.finished`). Start an answer with empty text; append bounded deltas until exactly one terminal state (`completed`, `cancelled`, `failed`). Cancel or reject overlapping requests according to the assistant lifecycle; never emit deltas after terminal status. Cap accumulated answer size and retain at most 20 answers and 50 transcript entries in memory. Never forward raw media to the viewer or include media in snapshots. Render answer text as untrusted content; do not execute model output.

## Limits and enforcement

`LIMITS` defines proposed shared defaults. The transport must enforce a 1 MiB UTF-8 byte ceiling before buffering/parsing, including outgoing snapshots. The shared decoder checks JS string length as a secondary guard, not a substitute for byte limits. Evict oldest history to keep serialized snapshots within the ceiling; cap incoming text, decoded media, queue sizes, event rates and provider usage. Acknowledge or reject overloaded requests with `BACKPRESSURE` or `RATE_LIMITED`, drop stale media rather than buffering indefinitely, and preserve control traffic. Never log raw media, credentials or transcript payloads. Server-side lifecycle, authorization, actual consent, retention and rate-limit enforcement must be tested before any use with real participant data.

## Provider integration (Section 7)

No provider is selected by default and no external calls are made unless `AI_ENABLED=true` is configured. Set an operator-controlled `AI_BASE_URL` (including the API prefix, e.g. `/v1`), `AI_LLM_MODEL` and, for HTTPS, `AI_API_KEY`. Only HTTPS or HTTP loopback URLs are accepted, with no embedded credentials, query or fragment; redirects are rejected. Loopback must refer to the server's own network namespace. The adapter uses the OpenAI-compatible Chat Completions SSE and Audio Transcriptions multipart WAV interfaces; specific models and third-party implementations must be verified before use. The chat model must accept streaming, `max_completion_tokens`, `store: false` and, if vision is enabled, image data URLs. The transcription model must accept WAV and JSON output. No external service is silently chosen and no provider is connected during tests. `store: false` is not a provider retention guarantee.

Enable `AI_MEDIA_ENABLED=true` separately only after obtaining appropriate participant consent and reviewing provider processing/retention, pricing, and platform rules. Set `AI_STT_MODEL` for audio. Audio is transcribed in non-overlapping four-second segments; incomplete segments are discarded on pause, disconnect or sequence gaps. This is batch speech recognition, not streaming STT or speaker identification. Only one STT request per session and four globally can run at once. Overloaded completed segments are dropped and rejected; no unbounded queue. Capture pause discards audio and aborts pending transcription; stopping cannot undo already-transmitted data. Captions are explicitly supplied by the user, upserted in memory using a bounded per-session utterance-ID mapping, and never automatically sent to the LLM.

Only explicit manual practice input and an explicitly requested image analysis initiate generation. Manual input includes the submitted text only, not automatically attached transcript or answer history. This preserves user control over what context is shared. Image analysis additionally requires `AI_VISION_ENABLED=true`; decode PNG/JPEG with bounded dimensions (1280x720) and payload size, normalize to JPEG without metadata, then send to the configured vision-capable model. Malformed frames fail without forwarding; ack indicates acceptance for processing, not successful decoding or generation. The server cannot independently prove the capture source or actual consent. Captions and audio never automatically trigger answers. Prompts guide permitted practice and accessibility, not undisclosed assistance; prompts cannot guarantee compliance. Model output is untrusted text, not executable instructions.

Each session has at most one active generation, with a global maximum of four. Provider attempts (including failed attempts) are capped at 20 per minute and 200 per session, plus 60 per minute globally. `AI_TIMEOUT_MS` defaults to 30 seconds per provider request, including body streaming. Cancellation uses abort signals; session end, expiry and shutdown cancel all jobs. Capture disconnect also cancels visual work; ordinary pause stops collection/audio but allows already-requested image analysis to finish. A provider may still have processed or retained data already transmitted. Output is capped by shared delta and history limits, with snapshots kept below the wire ceiling. Finished/failed/cancelled states remain visible while the session is alive; no raw recordings or image history are retained. Disconnects do not automatically replay input.

Keep `VITE_ENABLE_MEDIA=false` until the extension and provider integration pass local validation. The server defaults to disabled media and generation independently. The `sharp` dependency performs bounded image decoding; its native dependency install and approved build script must be reviewed during lockfile generation. No public deployment or use with actual participants before runtime verification, provider retention review and consent controls are validated.
