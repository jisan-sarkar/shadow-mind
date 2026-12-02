# Shadow Mind

Shadow Mind pairs a Chromium extension with a separate Live Answers website for consented interviews where AI assistance is permitted. The extension accepts Google Meet, Zoom Web App, and commercial Microsoft Teams meeting routes. It can collect explicitly enabled visible captions or authorized tab audio. The server detects English interview questions and streams suggested answers to the paired website. See the [validation record](docs/validation.md) for hosted compatibility and release status.

## Workspace

| Path              | Responsibility                                                |
| ----------------- | ------------------------------------------------------------- |
| `apps/extension`  | Authorized browser-tab input collection and session controls  |
| `apps/server`     | Session credentials, WebSocket state and opt-in AI processing |
| `apps/web`        | Responsive companion viewer and explicit practice requests    |
| `packages/shared` | Shared protocol, contracts and runtime validation             |

## Development status

Open **Live Answers**, pair with the extension, and explicitly enable answering. Tab audio, caption sharing, and automatic answering are opt-in. The companion also has standalone Quick Practice and Coached Interview. See [Live Answers setup and release checks](docs/development.md#v04-live-answers) and [validation](docs/validation.md).

Use Node.js 24 and the pinned pnpm version. See [development](docs/development.md) and [integration](docs/integration.md) for the direct and Compose setup. [Architecture](docs/architecture.md), [protocol](docs/protocol.md), [extension](docs/extension.md), [web](docs/web.md) and [privacy](docs/privacy.md) describe the current source design.

Use `dev` for development and `main` for stable releases. Use loopback for development and the [private HTTPS runbook](docs/integration.md#private-https) for cross-device release verification.
