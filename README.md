# Shadow Mind

A TypeScript monorepo for mock interviews, accessibility workflows and explicitly authorized AI-assisted practice. Only use with appropriate participant consent and where capture and assistance are permitted.

## Workspace

| Path              | Responsibility                                                |
| ----------------- | ------------------------------------------------------------- |
| `apps/extension`  | Authorized browser-tab input collection and session controls  |
| `apps/server`     | Session credentials, WebSocket state and opt-in AI processing |
| `apps/web`        | Responsive companion viewer and explicit practice requests    |
| `packages/shared` | Shared protocol, contracts and runtime validation             |

## Development status

The local MVP supports consent-based pairing and session control. Workspace, synthetic browser and loopback container checks are documented in [validation](docs/validation.md). AI and media collection are off by default. Native media, live provider compatibility and production deployment remain release gates.

Use Node.js 24 and the pinned pnpm version. See [development](docs/development.md) and [integration](docs/integration.md) for the direct and Compose setup. [Architecture](docs/architecture.md), [protocol](docs/protocol.md), [extension](docs/extension.md), [web](docs/web.md) and [privacy](docs/privacy.md) describe the current source design.

Use `dev` for development and `main` for stable releases. Do not expose this local MVP publicly.
