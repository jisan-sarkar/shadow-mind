# Shadow Mind

Shadow Mind pairs a Chromium extension with a web companion for consented live sessions where AI assistance is permitted. It supports explicit tab audio, visible captions, screenshots, and Ask AI. The companion includes separate interview practice, searchable session history, meeting reviews, and usage analytics. [Product refinement and verification](docs/refinement.md) · [Release guide](docs/release.md)

## Quick Start

Install Node.js 24 and pnpm 10.15.0, then run from the repository root:

```sh
pnpm dev
```

The first run installs missing workspace dependencies and Playwright Chromium. The command starts the backend, companion, and extension development server, then opens [Live Answers](http://127.0.0.1:5173/live) in an isolated browser with the extension loaded. Press **Ctrl+C** to close the browser and services. Use `pnpm dev --no-browser` for a browser-free run and the unpacked extension path. AI and capture are opt-in. Configure them before an authorized session. [AI and capture setup](docs/integration.md#speech-and-vision-setup)

| Command                                                                    | Use                                                                                                                    |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `pnpm bootstrap`                                                           | Install or check dependencies and provision Chromium ahead of time.                                                    |
| `pnpm dev:server`, `pnpm dev:web`, `pnpm dev:extension`, `pnpm dev:shared` | Run one workspace component.                                                                                           |
| `pnpm build`, `pnpm test`                                                  | Build production artifacts or run workspace tests.                                                                     |
| `pnpm test:e2e`, `pnpm test:native`, `pnpm test:compose`                   | Run companion, native extension, or Compose integration checks.                                                        |
| `pnpm validate`                                                            | Run formatting, lint, types, builds, workspace tests, and companion E2E. Add `--full` for native Chromium and Compose. |
| `pnpm compose:up`, `pnpm compose:logs`, `pnpm compose:down`                | Start, inspect, or stop the local Docker Compose stack on port 8080.                                                   |
| `pnpm clean`                                                               | Remove generated build and test artifacts while services are stopped.                                                  |

## Workspace

| Path              | Responsibility                                                |
| ----------------- | ------------------------------------------------------------- |
| `apps/extension`  | Authorized browser-tab input collection and session controls  |
| `apps/server`     | Session credentials, WebSocket state and opt-in AI processing |
| `apps/web`        | Responsive companion viewer and explicit practice requests    |
| `packages/shared` | Shared protocol, contracts and runtime validation             |
| `packages/ui`     | React Ask AI composer and answer controls for browser clients |

## Development status

Open the companion and pair with the extension. Start the session in the extension after getting participant consent. Tab audio, caption sharing, and automatic answering are opt-in. See [Live Answers setup and release checks](docs/development.md#live-speech-and-vision) and [validation](docs/validation.md).

Use Node.js 24 and the pinned pnpm version. See [development](docs/development.md) and [integration](docs/integration.md) for the direct and Compose setup. [Architecture](docs/architecture.md), [protocol](docs/protocol.md), [extension](docs/extension.md), [web](docs/web.md) and [privacy](docs/privacy.md) describe the current source design.

Use `dev` for development and `main` for stable releases. Use loopback for development and the [private HTTPS runbook](docs/integration.md#private-https) for cross-device release verification.

Manage providers, appearance and credential cleanup from the extension Settings tab. [Backend setup and uninstall cleanup](docs/integration.md#manage-ai-providers-from-the-extension)
