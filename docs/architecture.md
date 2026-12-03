# Architecture

See [validation](validation.md) for local runtime results and release gates.

The monorepo contains `apps/extension`, `apps/server`, `apps/web` and `packages/shared`. Each app depends only on shared contracts, not the other apps' internals.

The extension handles explicitly authorized input collection; the server owns processing, credentials and session state; the web client presents permitted assistance. Start with one server instance and temporary sessions. No database or distributed infrastructure is required initially.

## Live input and answers

Speech selects an available caption adapter or an explicitly authorized Chromium tab-audio stream. The offscreen extension document owns the session socket and tracks the Speech authorization separately from the Vision grant. Vision uses a single, locally previewed screenshot from an approved document, which can be different from the Speech document.

The server validates image content and removes metadata before extraction. Audio transcription and visual extraction have separate bounded work queues. Image extraction can run while the same session recognizes or answers a spoken question. A bounded scheduler gives each session one answer stream at a time and reserves capacity for other sessions. It rejects stale queued work and aborts work when its source loses authorization.

The shared question record carries original wording, normalized text, evidence references, confidence, classification and revision. The server keeps incomplete candidates in short-lived fragment state. Related speech and a fresh screenshot can contribute to a single question. The engine uses up to two relevant previous answers and keeps completed cards stable when later clarification changes the question.

The companion receives a snapshot on synchronization and ordered deltas for subsequent changes. It renders up to 100 recent answers under the wire-size budget. Manual and standalone practice protocol clients retain their own lifecycles. Provider credentials stay on the server.

## Deployment

Direct development uses the loopback Fastify backend on port 3000 and Vite on 5173. Local Compose publishes Caddy on loopback port 8080. Private Compose publishes Caddy with TLS on the configured private network interface and keeps Fastify internal. The extension uses a build-time loopback port or exact private HTTPS origin. The viewer uses same-origin HTTP and WebSocket routes. Proxied traffic shares a rate-limit address bucket. [Integration guide](integration.md)
