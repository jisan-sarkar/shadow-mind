# Browser extension MVP

See [validation](validation.md) for current Chrome evidence and remaining release checks.

The MV3 extension supports Chrome 116+ and explicitly authorized Google Meet sessions. The popup requires acknowledgement that participants are informed and consent to the permitted assistance and media. Acknowledgement is not proof of consent; do not use for undisclosed assistance or where capture or AI is prohibited.

## Local setup

Set `VITE_SERVER_PORT=3000` (default direct development) or `8080` (Compose gateway) in the extension env file and rebuild. Both HTTP and WebSocket use that exact loopback port. Add the actual installed extension origin `chrome-extension://<extension-id>` to `WS_ALLOWED_ORIGINS` on the server while retaining needed local viewer origins; restart the server after changes. No wildcard origins. `VITE_ENABLE_MEDIA=false` remains the default even though input processing is implemented in source. Enable media only after consent, provider and browser validation. Public HTTPS/WSS and permissions review remain future work. See [integration](integration.md).

Use the popup on the intended Meet tab. The service worker checks the exact origin and active tab, and requests a Chrome-issued stream ID only after an explicit activation. Each start or share action belongs to the current session and tab. Pause, end, disconnection, expiry and bound-tab navigation or closure invalidate pending capture actions. Late media streams are stopped and are never submitted. Chrome's capture indicator and the extension's ON badge show active capture. Reconnect is explicit and requires a fresh click to start capture. If a reconnect credential is revoked, create a new authorized session.

The offscreen document holds the temporary credential and WebSocket. The pairing code is removed when the server reports redemption, including after reconnect. Media is never persisted or replayed. When audio is stopped because of a provider error or a rate limit, the popup shows the reason. A continuous non-silent stream can use the shared 200-call session budget in roughly 13 minutes, sooner when the same session also uses practice or vision requests.

Audio is mono 16 kHz PCM with a 200 ms worklet buffer; chunks dropped while an earlier send is pending advance the sequence so the backend can discard partial segments on gaps; the stream is routed to speakers to preserve playback. This is tab playback, not speaker-separated audio; it may contain echo or other sounds. One frame can be requested when audio is not active; the temporary tab video stream stops immediately after capture. Frames are scaled to at most 1280x720 and bounded to 512 KiB. Selected visible caption text can be shared explicitly; automatic DOM caption observation is deliberately not implemented because Meet's UI is unstable and hidden captions must not be accessed. No microphone, continuous video recording, broad website access, overlay, or platform restriction bypass.

## Validation required before use

Run the native Chrome fixture described in [development](development.md). Run it with `--headed` to inspect Chrome's toolbar capture indicator alongside the extension badge. Confirm the indicator appears during the sustained phase and disappears on pause. Verify one-shot frames and selected-caption sharing on the intended Chrome installation with authorized synthetic inputs.
