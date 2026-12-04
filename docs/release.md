# Phase 8 release guide

Shadow Mind is a self-hosted companion for authorized live sessions and private interview practice. Use the loopback deployment for local use. Follow the authenticated private HTTPS runbook for cross-device operation. Confirm capture permissions, provider data controls, and retention settings for the intended deployment before processing participant data. [Deployment and provider configuration](integration.md)

## Practice, playback, and meeting review

Open **Session history** from the extension to authorize the companion tab. Select **Practice**, choose an interview category and difficulty, then approve sending the selected profile and any optional resume or job context to the configured language provider. A round can be paused and resumed while its backend is running. Guided practice offers hints and feedback during the round. Simulation holds feedback until you finish. Use **Practice history** to revisit rounds, compare qualitative feedback across attempts, export it, or delete it. Practice retention requires session history to be enabled when the round starts. The archive keeps the questions, submitted answers, and feedback. It omits the initial resume and job-description fields.

With a speech provider configured, **Record answer for transcription** records a short clip. Stop to send it for transcription and review the draft before submitting it. Cancel recording to discard the clip locally. The app does not attach an interview round to tab capture.

Use **Voice playback** on generated answers in the popup, live companion, and history, or **Play answer** in the overlay. Playback uses installed local voices on devices where the browser exposes them. The popup and companion let you select a voice, its language, and a speed for the answer. Playback stops when the current interface detects active or pending session audio. If audio is being shared from another device or tab outside the interface's view, stop that audio before playing an answer.

Open a retained session's **Meeting** view and choose **Generate Meeting Summary**. The server sends a bounded sample of retained transcript excerpts to the configured provider. Review the cited excerpts to verify decisions, commitments, and attribution. Action items cite the transcript when available. You can correct them, add a task manually, mark it complete, copy it, or remove it. The export menu supports meeting reviews in the summary scope and action items in their own scope. Clearing transcripts clears AI meeting reviews and transcript-derived action items.

## Provider capability matrix

| Configuration                      | Text and structured reviews                                                                  | Vision                                                   | Practice transcription                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------- |
| OpenAI-compatible configured model | Text streaming. Structured review depends on JSON output support.                            | Separate configured image-capable model and media flags. | Separate configured transcription endpoint and model.         |
| Managed OpenAI or Groq             | Compatible chat transport. Structured output depends on the selected model.                  | Depends on the chosen model and verified capability.     | Available with a supported configured speech model.           |
| Managed Gemini                     | Native chat transport. Structured output depends on the selected model.                      | Depends on the selected model and verified capability.   | Available with a configured speech model that supports audio. |
| Managed Claude                     | Native streaming chat. Structured review depends on the selected model returning valid JSON. | Depends on the selected model and verified capability.   | Select an independent speech provider.                        |

The provider key stays on the server. Select explicit authorized providers for text and speech. Verify structured reviews on the specific configured model.

## Build and deploy

```sh
pnpm install --frozen-lockfile --strict-peer-dependencies
pnpm validate --full
pnpm audit --audit-level high
pnpm --filter @shadow-mind/extension zip
node scripts/check-extension-build.mjs
```

The extension build leaves an unpacked directory and a Chrome ZIP under `apps/extension/.output`. For a loopback Compose gateway, build with `VITE_SERVER_PORT=8080`. For an approved private gateway, use `VITE_SERVER_ORIGIN` with the exact HTTPS origin. Set `VITE_ENABLE_MEDIA=true` for the build intended for authorized capture. Install the unpacked directory in Chrome's extension manager, then add its exact Chrome origin in the server's allowlist. The CI workflow verifies and archives the ZIP without publishing it.

Use `pnpm compose:up` for the loopback gateway at port 8080. The runtime image installs locked production dependencies and runs as the unprivileged Node user. The private deployment mounts a `knowledge` volume and gives the backend a read-only root filesystem. If using managed provider credentials there, mount a private writable directory for `AI_SETTINGS_PATH` or use a private path within the persistent server volume. Keep provider keys, the settings encryption key, and admin tokens outside build inputs and source control.

The archive migration adds optional fields. Existing Phase 7 session records remain readable. Back up the named volume and the trusted extension profile together before upgrading. Stop writes before backing up or restoring the volume. Restore the volume into a private directory writable by the server user, then verify that the trusted profile opens a retained test record. To roll back to Phase 7, restore a pre-upgrade snapshot if that reader needs access to records rewritten by Phase 8.

## Troubleshooting and release gates

- **Practice or history asks for authorization.** Reopen History from the extension to obtain a dashboard grant.
- **Practice can generate text but has no Record button.** Check the configured speech provider and browser microphone support. Use text or OS dictation while troubleshooting.
- **A local voice is unavailable.** Use a browser and OS with an installed voice exposed as a local service. Check whether session audio is active.
- **A meeting review is unavailable.** Verify that the selected archive contains a retained transcript and that the configured model can produce a valid structured response.
- **The extension connects but a companion does not pair.** Confirm the exact browser origins, endpoint build variables, and gateway health. Rebuild after changing the extension endpoint.

The archive and provider configuration use a single backend. The extension targets Chromium MV3 and depends on Chrome tab-capture and offscreen APIs. Firefox and WebKit are companion-only evaluation targets. Verify the intended provider account, screen-reader speech, hosted meeting routes, and a rehearsal on the intended private network before labelling a stable release.

[Local runtime validation and historical baselines](validation.md) · [Development checks](development.md) · [Privacy](privacy.md)

## Roadmap verification

| Phase                      | Exercised in the release checks                                                                                               | Remaining scope                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 1 · Foundation             | Pairing, credential replay and expiry, live reconnect, provider Settings and process shutdown.                                | Intended private network and account configuration.                                         |
| 2 · Core interface         | Companion, popup, overlay, visible controls and live answer streaming.                                                        | Spoken screen-reader walkthrough on the intended system.                                    |
| 3 · Capture shortcuts      | Native screenshot workflows, ordered batches, preview removal, selection and shortcut settings.                               | Hosted meeting route and permissions rehearsal.                                             |
| 4 · Ask AI                 | Input consent, draft review, synthetic microphone handling, independent input modes, streaming and refinement.                | Target-browser microphone and speech-provider calibration.                                  |
| 5 · Conversation awareness | Synthetic caption updates, question offers, feed synchronization and native capture recovery.                                 | Real meeting language and speaker-attribution quality.                                      |
| 6 · Context                | Native profiles, document previews and grounded excerpts. Compose verifies encrypted library writes.                          | Context quality on the intended approved corpus.                                            |
| 7 · History and usage      | Capture isolation, encrypted retention, owner boundaries, Unicode exports, pricing and routing regressions.                   | Broader routing pools and longer provider-backed load.                                      |
| 8 · Advanced features      | Practice feedback, recoverable question generation, citation checks, action editing, playback state, and hardened deployment. | Real OS voice output, extension upgrade in the distribution channel, and release rehearsal. |

## Audit findings and evidence

| Severity | Finding                                                                                                                               | Correction or release disposition                                                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | The private Compose file omitted persistent history storage and started the gateway before backend readiness.                         | Added the private volume and health gate. A synthetic TLS test verified the retention setting after restart and rejected the old dashboard grant.                                                       |
| High     | The standalone practice API had no current companion workflow, and a failed follow-up could leave the user with only a browser draft. | Added a separate owner-authorized workspace and a transition that keeps submitted answers in server memory. A model error leaves the answer available after a reload while the backend remains running. |
| Medium   | The previous development document described retired practice screens.                                                                 | The current runbook documents the new routes and labels those earlier flows as archived.                                                                                                                |
| Medium   | The configured Groq model exhausted the initial practice feedback budget.                                                             | Tightened the feedback instructions and increased the completion budget. The configured model completed the revised request using fictional input.                                                      |
| Medium   | Model-suggested deadlines and priorities could lack direct support in transcript data.                                                | Action metadata must match the cited transcript text, and unsupported fields remain unspecified. Users review and edit extracted tasks.                                                                 |
| Medium   | CI did not check the packaged extension or gate on dependency advisories.                                                             | Added the ZIP build, manifest checks, artifact upload, and high-severity dependency gate.                                                                                                               |
| Open     | The release environment requires device, network and provider-account validation.                                                     | Verify audible OS speech and screen-reader operation, hosted meeting behavior, and extension upgrades before designating a stable release.                                                              |

The dependency audit found zero advisories in the production and complete workspace dependency sets on 2026-12-04. The extension manifest review confirmed one backend host permission, explicit user-activated capture permissions, no persistent content scripts, and no fixture origins or source maps in the verified release directory. The runtime image contains compiled server and shared packages with frozen production dependencies. No database service or offline schema migration is required.

For the 5-minute synthetic load run, use `pnpm --filter @shadow-mind/server exec tsx tests/load-local.ts 300 --mixed`. The run finished 80 jobs across 16 clients. p95 first text was 818 ms and p95 completion was 1,001 ms. Peak RSS was 156 MiB. Three jobs ran concurrently at peak and cleanup left zero sessions. Image validation throttled 20 fixture submissions. The test used local synthetic providers and does not establish multi-hour production behavior.

The comparable 60-second mixed workload recorded 836 ms p95 first text, 1,019 ms p95 completion, and 135 MiB peak RSS in Phase 8. Phase 7 recorded 838 ms, 1,019 ms, and 149 MiB on the same synthetic workload. The runs started at different baseline RSS values. These results do not attribute a speedup or memory reduction to the code changes.

Local validation passed formatting, lint, type checks, production builds, 324 package tests, 18 Chromium companion scenarios, the native extension suite, and Compose. The configured Groq model completed question generation, meeting review, and qualitative feedback using synthetic content.

The practice page was checked at 360 CSS pixels with visible keyboard focus. Axe-core 4.14.1 reported zero violations for the WCAG A and AA rules exercised on the practice and meeting views. The voice tests exercise controller transitions with synthetic speech output. Spoken screen-reader checks are still a release gate.

| Browser                   | Local validation                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Playwright Chromium       | Full companion and native extension suites.                                                                                  |
| Google Chrome 158         | Exact release ZIP installed, opened, reloaded and uninstalled in an isolated test profile using the DevTools Extensions API. |
| Brave 158                 | Release ZIP smoke test opened and reloaded the popup.                                                                        |
| Firefox                   | Seven companion practice, meeting, playback-control and pairing scenarios.                                                   |
| WPE WebKit                | Seven companion practice, meeting, playback-control and pairing scenarios.                                                   |
| Microsoft Edge and Safari | Product-specific installations remain unverified.                                                                            |

Screen-reader and playback checks that depend on audible audio still require the intended OS and browser. [Chrome extension testing guidance](https://playwright.dev/docs/chrome-extensions)
