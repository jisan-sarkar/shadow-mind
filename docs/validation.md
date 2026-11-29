# MVP validation and static audit

Status: source review and test authoring only. No dependency installation, real provider, real media, Chromium extension runtime, Docker or functional tests executed in Section 10. The reviewed source base is dev commit `112e182c564c5da3e13c329ecf35835315ff51c0`.

## Test scope

- Shared protocol: strict schema decoding, direction and role checks, size limits.
- Backend: session creation and expiry, hashed credentials, replay, origin validation, WebSocket authentication/heartbeat/rate limits, input limits, synthetic STT/LLM, image normalization, cancellation, history and cleanup.
- Extension: permitted-origin and state gating, PCM and caption helpers, mocked track and audio graph cleanup. Native browser capture behavior and packaging are NOT covered by these unit tests.
- Viewer: pairing, cancellation, escaped rendering, revisioned updates, bounded histories, synthetic UI-to-server integration.
- Playwright: Chromium viewer using real loopback HTTP/WS and a synthetic capture-role client. Four spec files cover consent/pairing/replay, manual generation and cancellation, explicit reconnection, refresh and end-session cleanup. No actual camera, mic, tab capture, participant data or external AI provider.

## Run only after local setup

1. Generate and review the genuine lockfile with the pinned Node 24/pnpm toolchain. Run `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint` and `pnpm format:check`. Fix failures; do not bypass gates.
2. Stop services on ports 3000 and 5173. Install the Chromium test browser (`pnpm exec playwright install chromium`); on Linux install required OS libraries as appropriate. Run `pnpm test:e2e` from the root. The script builds shared first; Playwright launches the synthetic backend and Vite and refuses to reuse existing servers. The fixture ignores server .env and never creates a real provider. The synthetic caption test is not a real media test. Browser traces, screenshots and videos remain off.
3. Build the MV3 extension and inspect the actual manifest, offscreen path, permissions and sender identity. Test user-initiated capture with synthetic/consented data only after provider and consent checks. Verify browser capture indicators, playback, worklet, navigation, suspension, pause, stop and expiry. A browser runtime failure blocks release.
4. Validate `docker compose config`, the Caddy configuration and frozen-lockfile container builds/health/shutdown. Review provider endpoint compatibility, timeouts and retention independently before enabling any real provider. Check keyboard-only operation and accessibility at mobile/desktop widths.

## Static findings addressed in this patch

- Narrow the initial answer type to the literal streaming event contract.
- Bound SSE record size before parsing and reject malformed JSON/choices after the terminal choice.
- Clear temporary concatenated PCM after WAV conversion and reject replayed sequence data without retaining the rejected buffer.
- Release tracks before audio-graph teardown and reject ended tracks at activation.
- Recover viewer snapshot races with up to three sync attempts without rolling back revision or replaying inputs.
- Replace empty browser test specs and make the CI browser gate conditional on a genuine lockfile.

## Outstanding release gates

The source inventory and major contracts/lifecycle paths were reviewed; static review is not an exhaustive security audit. Dependency resolution, type compatibility, formatter/linter compliance and dependency vulnerability audit remain unverified. Runtime concurrency, native extension APIs, cross-browser behavior, Docker, resource consumption and provider compatibility remain unmeasured. Keep AI/media disabled for actual use until these gates and consent/privacy review pass. No public deployment or production-readiness claim. Session-scoped credentials are not a user-account authentication system. Existing local proxy IP aggregation and fixed-window quotas remain intentionally conservative. No external service was selected and no lockfile was invented.
