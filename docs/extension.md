# Browser extension MVP

The packaged MV3 extension has been exercised in Chrome with media disabled. See [validation](validation.md) for verified behavior and native media checks still required.

The MV3 extension supports Chrome 116+ and explicitly authorized Google Meet sessions. The popup requires acknowledgement that participants are informed and consent to the permitted assistance and media. Acknowledgement is not proof of consent; do not use for undisclosed assistance or where capture or AI is prohibited.

## Local setup

Set `VITE_SERVER_PORT=3000` (default direct development) or `8080` (Compose gateway) in the extension env file and rebuild. Both HTTP and WebSocket use that exact loopback port. Add the actual installed extension origin `chrome-extension://<extension-id>` to `WS_ALLOWED_ORIGINS` on the server while retaining needed local viewer origins; restart the server after changes. No wildcard origins. `VITE_ENABLE_MEDIA=false` remains the default even though input processing is implemented in source. Enable media only after consent, provider and browser validation. Public HTTPS/WSS and permissions review remain future work. See [integration](integration.md).

Use the popup on the intended Meet tab. The service worker checks the exact origin and active tab, binds a session to the selected tab, and requests a Chrome-issued tab capture stream ID only after explicit activation. The offscreen document holds the temporary credential and WebSocket. Media is never persisted or replayed; the capture client does not retain transcript or answer contents. Chrome's capture indicator and the extension's ON badge indicate active capture. Pause/end releases tracks, audio context and pending frame work. Disconnection, expiry or navigation stops capture; reconnect is explicit and never resumes capture automatically. If end cannot reach the backend, local capture/credentials are cleared immediately; server expiry or disconnect grace still applies.

Audio is mono 16 kHz PCM with a 200 ms worklet buffer; chunks dropped while an earlier send is pending advance the sequence so the backend can discard partial segments on gaps; the stream is routed to speakers to preserve playback. This is tab playback, not speaker-separated audio; it may contain echo or other sounds. One frame can be requested when audio is not active; the temporary tab video stream stops immediately after capture. Frames are scaled to at most 1280x720 and bounded to 512 KiB. Selected visible caption text can be shared explicitly; automatic DOM caption observation is deliberately not implemented because Meet's UI is unstable and hidden captions must not be accessed. No microphone, continuous video recording, broad website access, overlay, or platform restriction bypass.

## Validation required before use

Build and reload the unpacked extension. Open a private authorized test tab, invoke the toolbar popup, acknowledge consent, create a session and pair the companion. Before enabling media, verify tab permission grants, local playback, worklet processing, indicators, pause and termination cleanup, suspension, reconnect, one-shot frames and selected-caption sharing with authorized synthetic fixtures. Extension unit tests cover capture utilities and state gating. Native browser APIs require a separate Chrome check.
