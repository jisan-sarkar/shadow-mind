# Architecture

Status: initial source integration; runtime validation pending.

The monorepo contains `apps/extension`, `apps/server`, `apps/web` and `packages/shared`. Each app depends only on shared contracts, not the other apps' internals.

The extension handles explicitly authorized input collection; the server owns processing, credentials and session state; the web client presents permitted assistance. Start with one server instance and temporary sessions. No database or distributed infrastructure is required initially.

## Deployment

Direct development uses the loopback Fastify backend on port 3000 and Vite on 5173. Local Compose uses a single published loopback Caddy gateway on 8080, with Fastify reachable only on the Compose network. The extension selects port 3000 or 8080 at build time; the viewer uses same-origin HTTP and WebSocket routes in either mode. No trusted proxy is configured, so proxied traffic shares one address bucket. Public deployment, TLS, production-grade isolation and runtime validation remain pending.
