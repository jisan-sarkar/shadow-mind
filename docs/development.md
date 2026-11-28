# Development

Use Node.js 24 and the pnpm version pinned in the root package manifest. Develop on `dev`; reserve `main` for stable releases.

## Setup and checks (deferred until local validation)

Run `pnpm install` to generate a real lockfile. Review any blocked dependency build scripts before granting approval. Commit the generated lockfile and use `pnpm install --frozen-lockfile` for reproducible installs afterward.

Use `pnpm typecheck`, `pnpm build`, `pnpm lint` and `pnpm format:check` to validate the workspace. Run `pnpm test` after implementing the test suites; empty placeholder suites are expected to fail rather than report false success. The E2E configuration expects a local web server when implemented tests are run.

## Development commands

From the workspace root, use `pnpm dev:server`, `pnpm dev:web` or `pnpm dev:extension` in separate terminals. Each builds the shared package before starting its application. Run `pnpm dev:shared` in an additional terminal while editing shared contracts. Restart consuming applications if needed after shared changes.

The shared package exports built JavaScript and declaration files from `dist/`. Use `.js` specifiers in relative imports inside the shared package and server. Applications import the public package entry point, not its source files. Keep provider secrets in server-only environment variables; extension and web build variables are public.

The Dockerfile requires a real lockfile. The local Compose setup is not a production deployment.

Fixtures contain only fictional or synthetic data. `sample-speech.wav` is a synthetic tone placeholder, not speech suitable for transcription accuracy tests. Replace it with consented synthetic speech for those tests.
