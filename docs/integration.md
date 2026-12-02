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

Update the server before distributing an extension that sends automatic captions. Older extension builds can still submit selected captions to the updated server. Live processing logs report aggregated work and first-text timing after transcript submission. Use the [release verification procedure](validation.md#full-brd-release-verification) for full browser-to-viewer timing.
