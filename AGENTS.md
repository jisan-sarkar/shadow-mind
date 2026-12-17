# Development guidelines

Shadow Mind is a TypeScript monorepo for consent-based mock interviews, accessibility, and authorized AI-assisted sessions.

## Architecture

- Keep extension, server, and web applications independently runnable.
- Keep shared contracts framework-independent; derive types from validation schemas where practical.
- The server owns session state and AI provider credentials. Do not import application internals across workspace boundaries.
- Prefer small modules, explicit interfaces, and vertical slices over speculative abstractions.

## Code conventions

- Use kebab-case for non-component modules, PascalCase for React components and camelCase for variables and functions.
- Use public exports from `@shadow-mind/shared`; use explicit `.js` relative import specifiers in NodeNext packages.
- Validate untrusted inputs at boundaries. Use stable error codes and avoid logging private payloads.
- Keep dependency changes intentional; do not approve arbitrary dependency install scripts.

## Safety and privacy

- Require explicit activation, appropriate participant consent, and visible capture controls.
- Respect platform restrictions and assessment rules; do not implement capture or restriction bypasses.
- Do not request microphone capture for the planned MVP or retain raw recordings by default.
- Never commit secrets or sensitive transcripts. Use synthetic test fixtures.

## Workflow

- Develop on `dev`; keep `main` for stable releases.
- Use Conventional Commits and focused changes.
- Use strict TypeScript, ESLint, Prettier, and automated tests for implemented behavior.
- Run relevant checks before marking work complete. Do not claim unimplemented features or passing tests.
