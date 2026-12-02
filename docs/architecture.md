# Architecture

See [validation](validation.md) for local runtime results and release gates.

The monorepo contains `apps/extension`, `apps/server`, `apps/web` and `packages/shared`. Each app depends only on shared contracts, not the other apps' internals.

The extension handles explicitly authorized input collection; the server owns processing, credentials and session state; the web client presents permitted assistance. Start with one server instance and temporary sessions. No database or distributed infrastructure is required initially.

## Deployment

Direct development uses the loopback Fastify backend on port 3000 and Vite on 5173. Local Compose publishes Caddy on loopback port 8080. Private Compose publishes Caddy with TLS on the configured private network interface and keeps Fastify internal. The extension uses a build-time loopback port or exact private HTTPS origin. The viewer uses same-origin HTTP and WebSocket routes. Proxied traffic shares a rate-limit address bucket. [Integration guide](integration.md)
