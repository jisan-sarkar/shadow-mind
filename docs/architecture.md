# Architecture

Status: scaffold.

The monorepo contains `apps/extension`, `apps/server`, `apps/web` and `packages/shared`. Each app depends only on shared contracts, not the other apps' internals.

The extension handles explicitly authorized input collection; the server owns processing, credentials and session state; the web client presents permitted assistance. Start with one server instance and temporary sessions. No database or distributed infrastructure is required initially.

## Deployment

The local Compose scaffold places Caddy in front of the web assets and backend. Public deployment is not enabled; authentication, HTTPS and runtime validation are prerequisites.
