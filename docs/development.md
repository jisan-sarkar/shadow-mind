# Development

Use Node.js 24 and the pnpm version pinned in the root package manifest. Develop on `dev`; reserve `main` for stable releases.

## Live Speech and Vision

Use a permitted, consented Google Meet, Zoom Web App, or commercial Teams Web session. Use loopback for development and private HTTPS for cross-device verification. Confirm all configured providers’ retention controls before sending participant audio or captions. Set `AI_ENABLED=true`, `AI_MEDIA_ENABLED=true`, and `AI_LIVE_ENABLED=true` in server configuration. Set the chat and transcription provider options. Use an extension build with `VITE_ENABLE_MEDIA=true` and configure its exact origin. [Integration guide](integration.md)

1. Open the extension and choose **Connect**, then enter the six-digit code in the companion. You can pair before joining a meeting.
2. Open the authorized meeting tab, turn on platform captions, and choose **Speech off** to start authorization in the extension. Read and confirm the capture consent. Shadow Mind waits for visible captions. If captions stay unavailable, choose **Use tab audio** and confirm audio consent. The source switch pauses captions first.
3. Check the companion for the question and streamed answer. Choose **Speech on** to stop Speech. Choose **Vision off** to enable the share action, then confirm each **Share Image** request. Either capability can stay on while the other is off. After a companion refresh, choose **Reconnect companion** in the extension and use its fresh code to recover the same session. **End** in the extension or confirmed **Disconnect** in the companion clears the session and pairing.

Run `pnpm test:native` with ports 3000 and 5173 available for the local synthetic end-to-end check. With an approved AI account configured, run `pnpm --filter @shadow-mind/shared build` and then `AI_ENABLED=true pnpm --filter @shadow-mind/server exec node --env-file-if-exists=.env --import tsx tests/evaluate-live.ts --live` for the 40-fixture model check. It measures detection and first text after transcript submission. Also run a 30-minute rehearsal with the intended provider and measure end-to-end time from the last spoken word or submitted caption to visible answer text. Verify audio and caption deduplication, pause, reconnect, expiry, provider failures, and spoken screen-reader output. Record only aggregate counts and timings.

From `apps/server`, run `pnpm exec node --env-file=.env --import tsx tests/evaluate-vision.ts --live` with the intended provider enabled for Vision. The runner sends only generated fictional screenshots and synthetic caption prompts. It checks exact recognized question meaning, evidence correlation, and rejection of unreadable or incomplete inputs. The runner checks speech and image correlation, retains exact grounding requirements for key details, and reports aggregate response and extraction timings plus provider-reported token counts. Report configured-provider results separately from synthetic load measurements.

## Workspace checks

Run `corepack pnpm install --frozen-lockfile` from the workspace root. Review dependency changes before regenerating the lockfile. Keep the `spawn-sync` install script blocked.

Use `pnpm typecheck`, `pnpm build`, `pnpm lint`, `pnpm format:check` and `pnpm test` to validate the workspace. CI requires the lockfile on both `dev` and `main`. Run `corepack pnpm exec playwright install chromium` and `corepack pnpm test:e2e`. Playwright starts fixture services on loopback ports 3010 and 5180.

- Run `pnpm test:native` with ports 3000 and 5173 free to check the actual Chromium extension. It uses an ephemeral browser profile, synthetic meetings at the three supported origins, and in-process providers. It checks tab tracks, opt-in visible captions, the extension badge, worker suspension, connection loss cleanup and expiry. The default sustained capture lasts 65 seconds. Pass `--headed` to inspect the toolbar indicator visually.
- Native Chromium uses a test-only fake audio output device in both headed and headless runs. Synthetic audio starts only during authorized tab-audio checks and resets when those checks stop. The fixture also stops on page exit and after three minutes. Normal browser and screen reader audio use their regular output devices.
- Run `pnpm test:compose` to mirror the CI container check. It creates an isolated Compose project on loopback port 18080, disables external providers, checks the proxy and session cleanup, then removes the stack. Set `SHADOW_MIND_SMOKE_PORT` when 18080 is occupied.
- Run `pnpm --filter @shadow-mind/server exec tsx tests/load-local.ts 60` after building shared to check the local socket and generation limits. Use `1800 --mixed` for the 30-minute mixed Speech and Vision regression. Add `--live` after the duration to exercise simultaneous Live Answers sessions. Both commands report completion latency, peak process RSS, and backpressure responses using synthetic providers.

For screen reader QA, use an authorized synthetic session at desktop and 360 px viewport widths. Verify the skip link, pairing fields and failure notice, focus on the workspace after pairing, answer status and the Jump to latest button. Check a streamed and completed synthetic answer with sound enabled in the screen reader.

## v0.2 mock interview pilot

These instructions apply to the archived v0.2 frontend.

Use the reviewed `dev` commit whose workspace and Compose checks passed. Record `git rev-parse HEAD` with the aggregate pilot results so the tested build can be reproduced.

1. Start the loopback stack with `pnpm compose:up` and open `http://127.0.0.1:8080`. Choose **Start mock interview**. For direct development, run `pnpm dev:server` and `pnpm dev:web` in separate terminals and open `http://127.0.0.1:5173`.
2. Rehearse both tracks with fictional answers and the default provider-disabled setup. Verify that the participant can review all three responses, use the checklist and end the interview. On the intended machine, confirm that the keyboard and screen reader reach the questions, review, feedback controls and end confirmation. Rehearse the feedback announcements for start, completion and failure with a synthetic provider.
3. Before enabling live text feedback, verify the retention setting for the provider account that owns the actual pilot key and brief each participant on what is sent and how to stop. Get consent before each session. Configure the server using the [GroqCloud setup](groqcloud.md). Enable `AI_ENABLED=true` for the pilot and keep `AI_MEDIA_ENABLED=false` and `AI_VISION_ENABLED=false`. Use fictional or non-sensitive examples. Turn live processing off after the pilot.
4. Run five invited sessions. Ask each participant to choose a track, answer all three questions, review their responses and identify one specific change to try next time without facilitator intervention. AI feedback is optional and requires a separate **Generate feedback** action. End each interview and verify that responses and feedback disappear.

Record aggregate counts only. Include the number of participants, unassisted completions with a specific next step, sessions where participants found the feedback useful, and failures by category. Keep names, answers, credentials and recordings out of the results. The pilot passes when at least four of five complete the flow with a specific next step, with zero session-isolation or cleanup failures. Stop on consent withdrawal or an isolation or cleanup failure. Fix and rerun affected scenarios before widening access.

## v0.3 coached interview

These instructions apply to the archived v0.3 frontend.

Start the loopback stack as above and open **Start mock interview → Coached interview**. Run both tracks with AI disabled before rehearsing live text. Every round has three core questions and two follow-ups. Use an area button for a follow-up, self-score the responses, then revise the answer for the weakest rubric dimension. **Save progress** stores scores and retry completion on that browser and origin. Use the progress page to delete individual attempts or clear all history.

From the root, build shared with `pnpm --filter @shadow-mind/shared build`. With the intended provider configured and approved for fictional inputs, run the 20-case quality check using `AI_ENABLED=true AI_MEDIA_ENABLED=false AI_VISION_ENABLED=false pnpm --filter @shadow-mind/server exec node --env-file-if-exists=.env --import tsx tests/evaluate-coaching.ts --live`. The runner sends only built-in fictional inputs and reports aggregate results. It passes when at least 18 rounds have scores within one point of all three expected rubric scores. Responses with unsupported evidence are rejected before scoring. The runner spaces requests and allows up to four cooldowns on rate-limit responses.

Finish the five-person v0.2 pilot before inviting v0.3 participants. Verify the intended provider account retention and the full coached flow with spoken screen-reader output on the intended setup. After local and hosted checks pass, run a ten-person local beta. Record aggregate results only. Release when at least eight complete the coached round and targeted retry without facilitator intervention and identify one concrete improvement, with zero isolation or cleanup failures.

## Paired-session rehearsal

Run 3–5 consented sessions on the loopback build. Use a mock interview or an accessibility exercise that permits the selected assistance. Rehearse with synthetic inputs first. Before participant data is processed, confirm the visible capture indicator and screen reader checks on the pilot setup. Verify the retention policy in GroqCloud Data Controls for the organization that owns the pilot API key and confirm it covers the endpoints in use. Record the setting and date without saving any key or participant data.

1. Tell everyone what will be shared, where it will be sent, and how to stop. Get agreement before creating the session. Start with a fictional prompt and enable captions or tab audio after participants agree to that source.
2. Ask the operator to create a session and pair the companion. Time setup from opening the popup to a connected viewer. Ask the participant to say one practice question and describe whether the answer helped.
3. If the session includes capture, ask the operator to show how they can tell capture is active and how they stop it. Confirm the indicator clears after pause. End the session and confirm the companion clears.
4. Record the results below using a session number. Keep participant names, pairing codes, prompts, transcripts and recordings out of pilot notes.

| Session | Setup time | Paired first try | Capture status understood | Guidance useful (1–5) | Blocking issue |
| ------- | ---------- | ---------------- | ------------------------- | --------------------- | -------------- |
| 01      |            |                  |                           |                       |                |

Stop the session if anyone withdraws consent or capture status becomes unclear. Fix any capture, consent, access or cleanup blocker before another participant tries the affected flow. After the first 3–5 sessions, prioritize the issues that blocked tasks or recurred.

## Development commands

Run `pnpm dev` from the workspace root. It supervises all components and one isolated Chromium profile. The default ports are 3000 for the backend, 5173 for the companion, and 5174 for WXT. The combined command uses the configured loopback backend port and adds local pairing origins only in memory. Restart it after changing environment files.

Use `pnpm dev:server`, `pnpm dev:web`, or `pnpm dev:extension` to work on one app. These commands can run side by side. Use `pnpm dev:shared` for the standalone shared watcher. Root launchers refuse duplicate components and report occupied ports. Use Ctrl+C to stop a run. The standalone extension keeps its configured endpoint. For a manually loaded extension, including with `--no-browser`, add its exact origin to the backend allowlist.

Use `pnpm validate` for local checks, or `pnpm validate --full` for the native and Compose checks as well. Stop the direct dev stack before native testing on its default ports. First-run Chromium installs may require operating-system libraries on Linux. Playwright prints the appropriate system dependency instructions when it cannot launch.

The shared package exports built JavaScript and declaration files from `dist/`. Use `.js` specifiers in relative imports inside the shared package and server. Applications import the public package entry point, not its source files. Keep provider secrets in server-only environment variables; extension and web build variables are public.

## Backend foundation

The backend validates `HOST`, `PORT`, `NODE_ENV`, `LOG_LEVEL` and `SHUTDOWN_TIMEOUT_MS` at startup. The default listener is loopback-only (`127.0.0.1:3000`). Copy `apps/server/.env.example` to `apps/server/.env` and edit trusted local configuration. The server package `dev` and `start` scripts use Node’s optional env-file loading; Compose reads the same optional file with explicit local host/port/environment overrides. Existing process environment takes precedence for direct execution. `GET /health` is liveness only, not readiness.

HTTP JSON requests normally have a 16 KiB limit and a 15-second request-receive timeout. The separately authorized practice voice endpoint allows a bounded 14-second mono PCM clip. API errors use the shared error envelope; unknown routes return HTTP 404 with `INVALID_MESSAGE` because the current protocol has no separate not-found code. Request IDs are generated by the server, and request logging is disabled by default. Log only allowlisted operational metadata. Never log raw credentials, media, transcripts, error messages or stacks.

SIGINT and SIGTERM initiate a bounded Fastify close. The local validation includes session and WebSocket cleanup, credential checks, rate limiting and origin enforcement. HTTPS and trusted-proxy configuration are not implemented for public deployment. Do not expose the local MVP publicly. To run the foundation tests after installing dependencies and building shared, use `pnpm --filter @shadow-mind/server exec vitest run tests/foundation.test.ts`.

The Dockerfile requires a real lockfile. Compose v2.24+ uses an optional server env file, a process health check and a single loopback Caddy gateway. See [integration](integration.md) for endpoint and origin configuration. The runtime image contains the server and shared builds plus their locked production dependencies. The private deployment mounts persistent storage, waits for backend health, and runs the backend with a read-only root. See the [release guide](release.md).

Fixtures contain only fictional or synthetic data. `sample-speech.wav` is a synthetic tone placeholder, not speech suitable for transcription accuracy tests. Replace it with consented synthetic speech for those tests.

## Knowledge storage

The server stores a versioned, encrypted library per extension credential. It uses a private directory owned by the server process with mode 0700 and files with mode 0600. The default is `~/.shadow-mind/knowledge` for the server user. Set `KNOWLEDGE_DIRECTORY` to an absolute path for a different location. The Compose service mounts the `knowledge` named volume at its default path. Back up that volume and the trusted browser profile together. Removing the browser's library credential makes its encrypted server data inaccessible through the app. The storage format assumes a single server writer per directory.

Existing installations create the library on the first write. Existing sessions, credentials, and temporary attachments require no migration. Library management requires the exact allowlisted extension origin. A paired viewer credential grants access to the active answer feed and cited excerpts. Browsing and mutating the library require its separate credential.

Document parsing reuses the bounded PDF/DOCX worker and permits two simultaneous ingestions. Restart-interrupted uploads can be retried. Retrieval uses an in-memory keyword index for ready documents, refreshed through document replacement and deletion. Profile links organize the library directly. The server passes at most four ranked excerpts and 2,800 excerpt characters before the shared context budget is applied. The budget uses character-based estimates and holds extra room for current attachments.

## History storage and routing

History uses versioned encrypted manifests and separate encrypted session files under `KNOWLEDGE_DIRECTORY/history`. With Compose, the existing `knowledge` volume also holds these files. Existing knowledge files and provider settings use their existing formats. Enabling history creates the archive on first write. A backend restart invalidates dashboard grants and marks unfinalized archives as interrupted. To roll back, deploy the previous server and clients together and retain the private volume for a later upgrade.

The archive keeps up to 60 sessions, 250 answers and 600 finalized transcript segments per session, and 2,000 usage attempts per library. Checkpoints merge stable IDs from the live feed every five seconds. Search reads the encrypted index for metadata and opens records individually for content matches. Expiry is evaluated during access and periodic cleanup of loaded libraries. A dormant library is pruned when its credential is next used. Back up the private volume and trusted browser profile together.

Fixed-model routing is the default. For the environment-configured compatible provider, `AI_ROUTING_LIGHT_MODEL` authorizes a text and streaming alternative on the primary endpoint. Verify that model and set `AI_ROUTING_LIGHT_MAX_CHARS` for its usable input budget before enabling automatic routing. Balanced favors the primary for complex requests. Speed can use the configured alternative within its limits. The lower-cost preference requires effective pricing for both models. Structured requests and images use their configured primary or vision path. Existing explicitly configured fallbacks can take over before text starts streaming.

The diagnostic logs remain structured and content-free. Request timing uses monotonic clocks in the backend. Provider attempts, speech, and processing have distinct request types. The dashboard labels pricing as a local estimate and preserves the pricing entry used at collection time.
