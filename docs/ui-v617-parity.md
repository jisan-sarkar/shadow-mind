# V6.17 UI parity — implementation preflight

Status: Batches 00 and 01 approved by owner; Batch 01 applicable CI checks passed. Batch 02 implementation and verification active. Batch 03 remains unapproved. No full visual parity sign-off.

## Current scope — extension UI/UX only (owner direction)

This section supersedes the earlier full-stack implementation scope and backend acceptance gates below. The approved V6.17 HTML remains the frozen design reference.

- Implement extension popup, settings, in-tab overlay and extension-owned browser-facing controls batch by batch, using the exact effective HTML markup, CSS, icons, copy, layout and interaction states as the visual reference. Review responsive states at matching viewport sizes.
- Preserve the existing backend, API contracts, session transport, persistence, capture permissions and Web Companion application. Do not introduce new server-side session or invitation features as part of this UI pass.
- Where a V6.17 screen depends on an unavailable backend capability (such as independent session creation or a reusable invitation/QR), implement the presentation and validate it with clearly isolated synthetic UI fixtures. Do not present fake connection success, fabricated invitations, or simulated capture as live functionality. Keep unsupported live actions gated until integration is separately requested.
- The extension-owned Web Companion launch and sharing controls are in scope; redesign of the standalone Web Companion web application and its joining workflow is deferred.
- Prioritize exact rendered UI/UX and existing functional regression checks. Full backend integration and new multi-device end-to-end workflows are not prerequisites for this visual pass. Record visual differences, unsupported interactions and actual test results; do not claim exact parity without matched evidence.
- Continue on the integration branch targeting dev. No changes to main, no merge or deployment without approval.

## Batch 00 — refreshed preflight evidence (owner approval pending)

- Verified the frozen standalone and implementation-pack V6.17 SHA-256: `5a132da1fc6c8c5d9945f0da9bf15c7a14ac8b7fd65d7b8a9a0fa81b2d79f72d`. Rendered unmodified HTML with Chromium 144.0.7559.96 on Linux, en-US, UTC, dark, DPR 1, reduced motion, fixed synthetic time and blurred focus.
- Captured 78 reference images with zero rendering errors and 5,182 element records (computed styles, text and geometry): all 18 popup states at both 420 and 320 CSS pixels, 18 disclosure/dialog states, 16 Settings views including About & Help at desktop/mobile widths, all seven overlay modes, and browser illustration. Review-only controls are excluded from product parity. Standalone joined Web Companion and backend integration remain deferred per owner direction.
- Audited existing production locations using the source map below and collected 14 dev-baseline screenshots from CI artifact 15930426721, 42 Batch 02 candidate screenshots from artifact 15947386251, and 26 latest candidate screenshots from artifact 15948730509. The downloadable preflight evidence archive contains the reference render script, image and measurement manifests, original CI images and diagnostic comparison.
- Verified dev remains `44b4fc09b89c1845bc09c94ffca618304d57d6b4`; main remains `55e9c00c60970da5d61474ce26684996f43eec9e`; separate Stage 3 PR #1 is still draft/open/unmerged. Candidate PR #3 targets dev, contains extension UI/test/docs only, and was neither merged nor deployed. This preflight completion changes documentation only.
- Latest CI 47556505355: typecheck, dependency audit, build, unit/component tests, lint, synthetic browser integration, formatting and three platform workspace jobs passed. Isolated V6.17 session UI check failed: reference header is 56px at both widths, actual candidate is 76px at 320px. At 420px candidate overall height equals reference (555.1875px), but diagnostic comparison shows typography and spacing differences. Native test failed expecting Create session after connection loss; candidate shows Couldn’t create session / Try again. Earlier video availability failure remains unresolved. Compose and package verification skipped. These are candidate implementation gaps, not baseline success claims.

Preflight deliverables are ready for owner review: frozen reference, state inventory, actual CI baseline, source mapping, discrepancy register and reproducible comparison method. Same-environment actual/reference capture is still mandatory before any individual UI batch is approved. The local full build is blocked by environment/toolchain limitations; CI captures are diagnostic until matched conditions are established. No claim of pixel parity. Owner has approved the preflight. Complete Batch 01 alone and require its own visual/interaction gate before Batch 02. All candidate Batches 01–03 remain unapproved.

## Mandatory sequential completion gate (owner direction)

No further implementation batches may begin until the earliest outstanding batch is closed. Existing work for Batches 01–03 is retained as unapproved candidate changes, not as completed batches. The scope remains extension UI/UX only; backend-dependent presentation is tested with isolated fixtures, without changing backend contracts or fabricating live state.

A batch is complete only when every in-scope state and interaction is enumerated, implemented, rendered in the same Chromium version, OS/font environment, device scale, viewport, data and focus state as the frozen V6.17 reference, and reviewed against the original effective HTML/CSS/JS. Capture both actual and reference surfaces (not surrounding browser or review UI), compare screenshots, computed styles, geometry, icons, wording and layout, and verify keyboard/focus, overflow, responsiveness, disclosure and error interactions. Record every discrepancy and correct it before sign-off. No arbitrary visual tolerance or unsupported percentage of parity. Browser-owned surfaces retain their native presentation. Run applicable automated UI and regression checks, document any unrelated failures separately, and require user approval before starting the next batch. Do not merge incomplete or failing work.

Current gate: Batch 02 — owner approved Batch 01 and applicable foundation CI checks passed. Batches 02–03 are committed but unapproved. Batch 04 and later must not begin until Batch 00, then 01, then 02, then 03 have each met their gate. The Batch 02 CI artifact 15947386251 contains 42 screenshots, including ready at 420px and 320px, checking, setup and AI unavailable. Side-by-side review showed differences in text metrics, focus presentation and spacing; the reference and actual were captured in different browser environments and the actual ready screenshot retained focus after an Escape interaction, so these captures are diagnostic only, not a pixel-level verdict. Direct V6.17 inspection confirmed heading/brand letter spacing of -0.015em, profile label line height 1.45, select weight 550, helper top margin 2px; corrections were committed. Latest Batch 03 CI 47555926068 failed lint (navigator global in fixture runner) and formatting before browser checks. Corrections committed; rerun required.

## Frozen reference and branch

- Approved HTML SHA-256: `5a132da1fc6c8c5d9945f0da9bf15c7a14ac8b7fd65d7b8a9a0fa81b2d79f72d`. Standalone upload and implementation-pack copy match.
- Baseline dev commit: `44b4fc09b89c1845bc09c94ffca618304d57d6b4`.
- Integration branch: `ui-v617/integration`; all future PRs target dev, never main.
- V6.17 effective CSS/JS wins over historical batches; exclude simulation controls and mock transports from production.
- Preserve existing features, secure credentials, capture consent and browser-managed UI. No merge or deployment without approval and passing required gates.

## Evidence

- [Dev CI baseline](https://github.com/jisan-sarkar/shadow-mind/actions/runs/47513482995): typecheck, build, unit/component tests, lint, synthetic browser integration and formatting passed. Native Chromium integration failed waiting for the Screenshot quality combobox; Compose and Chrome package verification were skipped.
- [Stage 3 draft PR #1](https://github.com/jisan-sarkar/shadow-mind/pull/1): remains open and unmerged; its head is `9e2c1e167a2f89d5657a5c1336b29a82185b9d77`. CI failed typecheck and formatting. It contains potentially reusable owner/session service and authorization changes, gated by VITE_INDEPENDENT_LIVE, but no complete secure guest invitation or recovery workflow. Do not merge or cherry-pick wholesale.
- Chromium rendered 37 reference screenshots: 18 popup lifecycle states at 420px, four at 320px, seven settings views (including Privacy and Troubleshooting), seven overlay modes, one browser illustration. Retrieved 14 actual screenshots from CI artifact 15930426721. A downloadable evidence pack was produced outside the repository. Screenshots use differing viewports and fixtures, so comparison is qualitative, not pixel parity. No matched production screenshot suite or new workspace tests ran locally: GitHub DNS unavailable in execution sandbox, Node 22 installed rather than 24, pnpm missing. Reference HTML rendered via set_content; no real session backend tested.

## Implementation scope and source map

| Batch | Scope                             | Initial production locations                                                                                                                                     |
| ----- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01    | Foundation                        | packages/shared/ui-tokens.css; apps/extension/assets/foundation.css, styles.css; options/styles.css                                                              |
| 02    | Before connection                 | apps/extension/entrypoints/popup/App.tsx; lib/api.ts; background.ts                                                                                              |
| 03    | Independent session and share     | extension/session/session-manager.ts, session-state.ts; components/PairingCode.tsx; server/src/sessions; server/src/realtime/gateway.ts; shared/src/contracts.ts |
| 04    | Connected popup                   | extension/entrypoints/popup/App.tsx; components/AnalysisTools.tsx; packages/ui/src/ConversationFeed.tsx                                                          |
| 05    | Ask AI and feed                   | packages/ui/src/AskComposer.tsx, ConversationFeed.tsx, AnswerActions.tsx, ask.css; extension/components/RecentAnswers.tsx                                        |
| 06    | Session options and authorization | popup/App.tsx; extension/capture; background.ts; shared/src/live-controls.ts                                                                                     |
| 07    | AI Configuration                  | packages/ui/src/AiConfiguration.tsx, ai-configuration.css; extension/options/App.tsx; server/src/settings                                                        |
| 08    | Capture settings                  | extension/components/CaptureSettings.tsx; lib/capture-preferences.ts                                                                                             |
| 09    | AI Behavior                       | packages/ui/src/AnswerBehavior.tsx; extension/options/App.tsx                                                                                                    |
| 10    | Shortcuts                         | extension/components/ShortcutSettings.tsx; lib/commands.ts; wxt.config.ts                                                                                        |
| 11    | Preferences                       | extension/options/App.tsx; lib/theme.ts; shared/src/appearance.ts; packages/ui/src/AnswerVoice.tsx                                                               |
| 12    | Supporting interfaces             | extension/options/App.tsx; packages/ui/src/ServerStatus.tsx                                                                                                      |
| 13    | In-tab overlay                    | extension/capture/meeting-overlay.ts; lib/messaging.ts                                                                                                           |
| 14    | Browser-level                     | extension/entrypoints/background.ts; wxt.config.ts; tests/native/chrome.ts                                                                                       |
| 15    | Joined Web Companion              | apps/web/src/pages/LivePage.tsx; components/PairingForm.tsx; session/SessionProvider.tsx; router.tsx; server session/realtime                                    |
| 16    | Integration and final parity      | tests/e2e; tests/native; server, extension, shared and web test suites; .github/workflows/ci.yml                                                                 |

Paths abbreviated by application where clear. This is an initial map, not exhaustive component-level audit.

## Confirmed gaps

- Dark token palette aligns substantially; control dimensions, interaction states and composition still require measured comparison.
- Setup popup uses legacy copy, action order and controls; independent Session Ready and direct secure sharing not present in dev.
- Settings nav and support hierarchy differ; capture presets are horizontal rather than stacked; AI Behavior answer mode is a select rather than segmented controls; preferences use selects rather than visual cards; shortcuts differ in grouping and spacing.
- Joined Web Companion still uses pairing form. Overlay, authorization, all secondary states and real native behavior require matched test fixtures.
- Existing admin authorization must remain intact; do not remove it to mimic the prototype.

## Acceptance gates

For every batch, use matching synthetic data/state, Chromium version, OS/font, device scale, viewport and crop excluding review chrome. Compare screenshots and computed CSS geometry, colors, text, control order, scroll, focus, responsive behavior and interactions. Record exact differences; do not count nonmatching states as pixel comparisons. Test 420px and 320px popup, desktop and narrow settings, overlay presets and mobile/desktop joined web. Test all lifecycle, error, authorization, cancellation, revocation, reconnect, guest/owner and native browser paths. Never weaken security or accessibility to match a simulation.

Run applicable pnpm format:check, lint, typecheck, test, build, test:e2e, test:native and test:compose using Node 24 and pnpm 10.15.0 with frozen lockfile. Resolve the existing native CI failure and establish comparable fixture-based production captures before claiming batch parity. Preserve the baseline and report real results; approval required before advancement or merge.

## Batches 01–02: implementation status

- Batch 01 foundation CI (47553606031): typecheck, build, unit/component tests, lint, browser integration, and all three workspace-command jobs passed. Native capture settings and advanced preference checks advanced past the original stale selector failure; native execution subsequently failed at a pre-existing invalid two-argument Playwright viewport call. Documentation table formatting also failed. Both issues have been corrected on the integration branch; revalidation required.
- Batch 02 implements five pre-session readiness states and keyboard-accessible profile selection on the existing health/capability/catalog APIs. No simulated profiles, capture changes, or new session transport. The current catalog does not expose descriptions or built-in starter profiles; these and distinct support destinations remain parity gaps. A configured capability is not proof of a live provider request succeeding. Session creation and post-session screens remain Batch 03 scope.
- The full app cannot be built locally in this execution environment. Latest branch CI and matched screenshots remain required; do not treat these changes as an approved parity gate or merge to dev.

## Batch 03 — session surfaces (UI-only pass)

- Rendered the unchanged V6.17 HTML in Chromium and measured the reference: Session Ready is 420 × 555.1875 CSS pixels; header 56px; launch actions 42px; QR 144px (132px at 320px width); the creation and failure panels are 293px and 264px high at 420px width, respectively. Reference SHA remains unchanged.
- Ported the session header, creating/failure views, launcher, invitation panel, and share dialog. Existing production pairing is preserved. Session Ready is accessible through Session actions after an actual live companion connection. Without a real invitation, the production share surface displays an unavailable QR placeholder and disables copying. No changes to server, transport, credentials or capture authorization.
- Isolated React fixture: `apps/extension/tests/fixtures/session-ready.html` uses a reserved .invalid URL and matching QR, not a real invitation. New Chromium check `node tests/native/session-ready-ui.mjs` runs in CI, asserts geometry, disclosure, copy, cancellation and retry interactions, and collects screenshots. The native test also asserts the real gated share surface.
- The previous Batch 02 run 47554564689 passed typecheck/build/lint/unit/synthetic integration and advanced into native video tests, which failed expecting Video · On while the web viewer showed unavailable. This is not resolved by the visual-only work. Applied the observed formatting corrections. Latest CI and matched screenshot comparison are still required; no exact parity sign-off. Disconnection/reconnection presentation and end-session confirmation remain review items for the later lifecycle/connected popup pass.

## Batch 01 — design foundation (owner review gate active)

- Batch 00 approved. V6.17 remains frozen. Corrected common typography, spacing/radius tokens, form field dimensions, link styling, icon targets, keyboard focus, disabled and interaction states, and reduced motion. Removed the popup font shorthand that silently reset normal button weight. Settings and shadow-overlay shared primitive styling was corrected without changing session/capture logic or the web companion. No new implementation batch started.
- Local matched-browser reference uses the complete CSS of the original unchanged HTML. Actual control fixture uses exact committed shared-token blob `fd2dd45928d4cccd6c46baaa736a12959d4d9d5b` and foundation blob `a3f03632c6320a5c1f2be1eb51ab92303c2003cc`, verified by Git object hashes. The popup and Settings fixtures at 420/320px yielded 116 matching control-state measurements (23 computed properties per measurement) and zero differing RGB pixels in four default screenshot pairs. This is evidence for isolated foundation primitives, not the whole production cascade or real overlay.
- Added test-only V6.17 reference CSS and dedicated `node tests/native/foundation-ui.mjs` check loading the actual popup and Settings stylesheet cascades in the same browser. CI records screenshots and measurement differences. Observe its result, review the overlay foundation and applicable regressions, and resolve discrepancies before approval. Full local WXT build remains unavailable because of the local toolchain/network limitations. No unverified 100% parity claim. Existing later-batch failures remain separate and are not waived for release.

## Batch 01 closure and Batch 02 verification

- Owner approved Batch 01 visual parity. Run 47560722708 confirmed 210 control-state comparisons, 39 additional contract groups, typecheck, build, unit/component tests, lint, synthetic browser integration, formatting and platform workspace checks passed. The separate Batch 03 session-ready/native regression failures remain release blockers. No remaining applicable foundation failure was observed.
- Batch 02 changes align the pre-session header, logo, icon targets, control dimensions, profile-list grouping, keyboard focus and readiness disclosure with the original HTML. Existing server/configuration checks and session commands are retained. Local extension UI preference remembers the selected profile; it is validated against the current catalog before use. Initial catalog lookup is resolved before presenting Ready; failed catalog lookup cannot silently create with a different context.
- The original full V6.17 HTML is stored as a test-only text fixture, and the Batch 02 runner checks its SHA-256 against the frozen handoff. It renders the actual prototype and isolated production React component, compares 10 states at 420/320px, geometry, computed styles and screenshot equality, and exercises keyboard navigation, profile selection, menus and retry. CI run 47562024030 is the first dedicated Batch 02 verification run. No exact match is asserted before observed results and discrepancy resolution.
- The existing backend catalog lacks the reference starter classification and descriptions. Live UI shows genuine catalog choices and General assistance; synthetic starter metadata is restricted to the isolated fixture. Live readiness copy must not claim a verified provider outage when only configuration could not be checked. The prototype's simulated-readiness note is replaced by a truthful live note. About & Help currently opens existing Settings support; the final supporting interface is in Batch 12. These intentional capability-dependent differences must be recorded, not passed off as live backend integration. No backend changes, no main/dev changes, no merge or deploy.
