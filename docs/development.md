# Development

Use Node.js 24 and the pnpm version pinned in the root package manifest. Develop on `dev`; reserve `main` for stable releases.

Generate and commit a real `pnpm-lock.yaml` using `pnpm install` once registry access is available. Then verify installation, type checking and builds. Placeholder tests are not passing functional tests. The E2E configuration expects a local web server when implemented tests are run.

The Dockerfile requires a real lockfile. The local Compose setup is not a production deployment.

Fixtures contain only fictional or synthetic data. `sample-speech.wav` is a synthetic tone placeholder, not speech suitable for transcription accuracy tests. Replace it with consented synthetic speech for those tests.
