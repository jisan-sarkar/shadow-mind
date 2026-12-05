# Local system integration

See [validation](validation.md) for the loopback Compose, Chrome and provider-adapter results.
See [GroqCloud setup and validation](groqcloud.md) for the approved provider configuration and live results.

## Choose one local mode

|                              | Direct development                      | Local Compose           |
| ---------------------------- | --------------------------------------- | ----------------------- |
| Viewer URL                   | `http://127.0.0.1:5173`                 | `http://127.0.0.1:8080` |
| Extension `VITE_SERVER_PORT` | `3000` (default)                        | `8080`                  |
| Backend                      | `127.0.0.1:3000`                        | Internal `server:3000`  |
| HTTP/WS gateway              | Vite proxy for viewer; extension direct | Caddy for both clients  |

Use Node 24 and the pinned pnpm. A reviewed `pnpm-lock.yaml` is required before Docker or full CI checks. Copy `apps/server/.env.example` to `apps/server/.env` and `apps/extension/.env.example` to `apps/extension/.env` when configuring locally. Keep secrets only in the server environment. Do not commit either file. The extension port is a public build-time setting; changing it requires rebuilding/reloading the extension. Direct dev and preview use port 5173 and the server on 3000. Compose requires v2.24+ for the optional env file and binds only 8080 on host loopback; no direct backend publication. It explicitly sets the server's local development environment so loopback origins are allowed by default. Its provider URL refers to the container's own network namespace, not the Docker host. Do not broaden the provider URL policy to reach a host-local provider; use direct development for that case.

## Configure allowed origins

The server requires an exact `WS_ALLOWED_ORIGINS` list for browser REST requests that supply Origin and for all WebSocket upgrades. The name is retained for compatibility. When unset, local development defaults allow the viewer on loopback ports 5173 and 8080; production defaults deny all origins. Set the complete list in `apps/server/.env` when the extension ID is known, for example:

```env
WS_ALLOWED_ORIGINS=http://127.0.0.1:5173,http://127.0.0.1:8080,chrome-extension://<extension-id>
```

Replace the placeholder with the installed 32-character Chrome extension ID before starting the server. Include `localhost` origins only if used. Restart the server (recreate its container for Compose) after changes. No wildcard or permissive CORS. Native REST clients without Origin remain possible and rate-limited; origin is not authentication. Proxy trust is disabled; proxied requests share the proxy IP quota. The Caddy CSP is local-only and must be independently reviewed before any non-loopback deployment.

## Speech and Vision setup

Add approved communication or practice origins using `VITE_APPROVED_CAPTURE_ORIGINS` before building the extension. Use exact HTTPS origins separated by commas. The three supported caption adapters keep their meeting-route checks. Other approved sites use explicit tab audio or one-shot screenshots under Chrome's temporary tab permission.

To enable live Speech, configure `AI_ENABLED`, `AI_MEDIA_ENABLED`, and `AI_LIVE_ENABLED` on the server. Set `AI_STT_MODEL` to enable audio transcription. For Vision, also enable `AI_VISION_ENABLED` and use an image-capable `AI_VISION_MODEL`. If omitted, Vision uses the configured primary chat model. Confirm the model accepts image data URLs, JSON responses and streaming before use.

## Local validation order

1. Run `corepack pnpm install --frozen-lockfile`, then run typecheck, build, unit tests, lint and formatting checks.
2. Start either direct development or Compose with AI/media disabled. Verify `/health`, both REST routes, exact origin handling, single-use pairing, viewer authentication, heartbeat, sync, expiry and end-session cleanup. Health is liveness only, not AI readiness.
3. Build/reload the extension, confirm actual generated permissions and origin, and pair the viewer using an authorized synthetic session. Exercise reconnect and termination; ensure capture is never automatically resumed.
4. Use synthetic provider doubles before selecting a real provider. Review data retention, authorization, costs and model compatibility; enable AI only when approved. Media and vision are independently opt-in; keep them off until capture and consent controls are validated.
5. Validate audio chunk gaps, paused/disconnected capture, one-shot frame disposal, transcript handling, cancellation, browser accessibility, and graceful shutdown. Do not collect actual participant media during validation.

CI requires a frozen lockfile installation and runs synthetic Chromium E2E and the isolated Compose smoke check on development and main branches. The server image retains development dependencies. Production image hardening, TLS, trusted proxies and live provider review remain outstanding.

## Private HTTPS

Use a host on an authenticated private network. Give the approved desktop, phone, and tablet access to that network and its private DNS. Use a trusted certificate whose SAN matches the private DNS hostname. Bind the gateway only to the private network interface and allow port 443 only from approved network members. Keep the backend port internal to Compose.

Set the following shell variables on the host. Supply the real values through your deployment configuration.

```sh
export SHADOW_MIND_HOST=interviews.example.com
export SHADOW_MIND_BIND_IP=100.64.0.10
export SHADOW_MIND_TLS_DIR=/path/to/private/tls
export SHADOW_MIND_SERVER_ENV=/path/to/private/server.env
docker compose -f compose.private.yaml config --quiet
docker compose -f compose.private.yaml up --build -d
```

Keep `tls.crt`, `tls.key`, and the server environment outside the repository. Docker's build context uses a source allowlist. Set `WS_ALLOWED_ORIGINS` in the server environment to the exact HTTPS origin and installed `chrome-extension://<id>`. Fastify uses the proxy address for connection and HTTP limits, so one private gateway shares a 16-socket ceiling across approved devices. Each paired session uses two sockets. Caddy does not expose the Fastify port. Leave media disabled until the consent and provider retention checks are complete.

Build the private extension with `VITE_SERVER_ORIGIN=https://interviews.example.com VITE_ENABLE_MEDIA=true corepack pnpm --filter @shadow-mind/extension build`. Load the resulting extension in the intended profile. From a separate approved device, open `https://interviews.example.com/live` and redeem the one-time pairing code. End the session and verify the viewer credential is revoked.

Deploy the server, companion and extension together for protocol v3. Requests carrying another protocol version are rejected. Live processing logs report aggregate question, STT and visual work and first-text timing after input submission. Use the [release verification procedure](validation.md#full-brd-release-verification) for full browser-to-viewer timing.

## Manage AI providers from the extension

Open **Settings → AI Configuration** in the extension. If the page reports that provider controls are unavailable, the backend is still using environment-only provider configuration. The backend operator must enable managed Settings by configuring `AI_SETTINGS_PATH`, `AI_SETTINGS_KEY` and `AI_ADMIN_TOKEN`. Use an absolute store path inside a dedicated private directory owned by the backend user with mode `0700`. Generate the encryption key and admin token independently using 32 random bytes encoded as unpadded base64url. Set the extension ID's exact `chrome-extension://` origin in `WS_ALLOWED_ORIGINS`. Use the existing loopback or private HTTPS connection.

For Compose, bind-mount that dedicated host directory into the server container and point `AI_SETTINGS_PATH` at the file inside the mount. Give the container's backend user ownership of the private directory. Keep the store, encryption key and admin token outside the source tree. Preserve the store and encryption key together across backend restarts. A disconnected browser or closed session has no effect on saved configuration.

The operator enters the admin token into the Settings tab. The AI Configuration page then presents provider selection, API-key entry, model ID and (for Claude) optional speech-provider settings. Choose a provider, enter a model ID or leave it blank for the provider default, and enter any required keys. **Test Connection** sends synthetic capability probes using the draft settings. **Save Settings** repeats verification and applies the result to new sessions. For a new managed installation, enable `AI_ENABLED=true` and the required media, live and Vision flags. Those flags continue to govern runtime behavior. The operator can configure the provider before creating a session.

Saved provider choices and keys take priority over matching environment defaults. The original environment-only configuration works as a fallback, including custom compatible endpoints. For a managed provider selection, keys may come from an exact match to `AI_BASE_URL` or `AI_FALLBACK_BASE_URL`. Managed settings use the server catalog's model defaults when the model field is empty. Removing a key disables its environment fallback. Use **Reset to environment defaults** to clear the overrides and removal markers. A running session continues to use the provider credentials it started with until the session ends.

For a managed OpenAI-compatible endpoint, set `AI_MANAGED_CUSTOM_ENDPOINT` to the exact API base URL and restart the server. Use HTTPS, or loopback HTTP for local operation. Select **OpenAI**, then **Approved custom endpoint**, and enter its model ID and dedicated API key. The key is bound to that endpoint. The server verifies chat completions and, when enabled, vision compatibility. This managed endpoint supports language and vision. Tab-audio transcription through a custom endpoint can still be configured with the existing server environment settings.

Speech and Vision check their required capabilities before activating. Each check uses synthetic input, and recent successful checks can be reused. Live requests use the selected provider throughout the session. For a configuration error, use **Open Settings** in the extension popup, verify and save the change, then start a new session. For rate limits, timeouts or an outage, retry the same session after the provider recovers.

### Credential cleanup when uninstalling

End active sessions and choose **Remove all saved AI credentials before uninstall** in Settings for this backend. This is backend-wide and disables environment fallback until an administrator resets the configuration. The browser extension can then be removed from Chrome.

If the extension is already gone, stop the backend and use the offline command from a built checkout with the same absolute `AI_SETTINGS_PATH`.

```sh
pnpm --filter @shadow-mind/server purge-ai-credentials --confirm
```

In a private Compose deployment, stop the server service first and run the same built command in a one-off server container with the persistent directory attached.

```sh
docker compose -f compose.private.yaml stop server
docker compose -f compose.private.yaml run --rm --no-deps server node apps/server/dist/settings/purge-ai-credentials.js --confirm
```

The offline command removes the named encrypted store and its recognized temporary files. Remove operator-managed endpoint credentials from `.env` and deployment secret files separately when retiring the backend. Treat backups that retain the encrypted store and its key as credential-bearing. Provider-side key revocation invalidates copies outside Shadow Mind.

The Settings page uses provider names for identification. The packaged OpenAI, Gemini and Claude symbols come from [Simple Icons](https://simpleicons.org/) and identify their respective provider options. GroqCloud is identified by its official name.
