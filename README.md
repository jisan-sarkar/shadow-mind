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

The local build supports consent-based pairing and standalone mock interviews with Behavioral and Technical Communication tracks. Choose **Start mock interview** for quick practice, or open **Coached interview** for answer-dependent follow-ups, a rubric scorecard, and a targeted retry. You can save scores and retry completion in this browser. AI and media are off by default. See [coached interview setup and gates](docs/development.md#v03-coached-interview) and [validation](docs/validation.md).

Use Node.js 24 and the pinned pnpm version. See [development](docs/development.md) and [integration](docs/integration.md) for the direct and Compose setup. [Architecture](docs/architecture.md), [protocol](docs/protocol.md), [extension](docs/extension.md), [web](docs/web.md) and [privacy](docs/privacy.md) describe the current source design.

Use `dev` for development and `main` for stable releases. Run the pilot on loopback.
