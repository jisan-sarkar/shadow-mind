# Browser extension MVP

See [validation](validation.md) for current Chrome evidence and remaining release checks.

The MV3 extension accepts explicitly authorized Google Meet, Zoom Web App, and commercial Teams Web meeting pages in Chrome 116+. The popup requires acknowledgement that participants are informed and consent to the permitted assistance and media. Hosted compatibility is tracked in the [validation record](validation.md).

## Local setup

Set `VITE_SERVER_PORT=3000` (default direct development) or `8080` (Compose gateway) in the extension env file and rebuild. Both HTTP and WebSocket use that exact loopback port. Add the actual installed extension origin `chrome-extension://<extension-id>` to `WS_ALLOWED_ORIGINS` on the server while retaining needed local viewer origins; restart the server after changes. No wildcard origins. `VITE_ENABLE_MEDIA=false` remains the default even though input processing is implemented in source. Enable media only after consent, provider and browser validation. Public HTTPS/WSS and permissions review remain future work. See [integration](integration.md).

Choose **Connect** to pair with the companion before or after opening a meeting. The popup shows a six-digit code until it expires or is redeemed. It reports Connected after the authenticated viewer initializes. Open the intended meeting tab and choose **Start session**. The popup requires participant consent for the selected source and binds it to that Chrome document. It starts with visible captions, then offers an explicit switch to tab audio when captions stay unavailable. The extension badge identifies capture, and Chrome shows its tab-audio indicator when applicable.

**Pause** stops collection while retaining the connection. **Resume** checks the bound document, source, and authorization again. Reloading or leaving that meeting document ends the session. A connection interruption pauses capture. For a refreshed companion, **Reconnect companion** issues a new code and revokes the old viewer token while keeping the session history. **End** clears temporary content and both credentials. **Disconnect** closes an unused pairing or a recovery connection.

The offscreen document owns the temporary credential and WebSocket. The popup receives status updates and derives countdowns and elapsed time locally. Tab-audio activity uses a brief signal level computed locally. Caption activity appears once a new finalized caption has been received. Media is never persisted or replayed. The popup reports skipped audio and transient transcription errors. Settings holds connection diagnostics, source selection, and the explicit selected-text and frame tools for the Manual workspace.

Audio is mono 16 kHz PCM with a 200 ms worklet buffer. Tab playback continues and can include other sounds. Visible caption polling establishes a baseline, tracks revisions locally, and sends only subsequent finalized lines. Captions outside a scroll panel's visible area are excluded. One-shot frames are bounded to 1280×720 and 512 KiB.

## Validation required before use

Run the native Chrome fixture described in [development](development.md). Run it with `--headed` to inspect Chrome's toolbar capture indicator alongside the extension badge. Confirm the indicator appears during the sustained phase and disappears on pause. Verify one-shot frames and selected-caption sharing on the intended Chrome installation with authorized synthetic inputs.

Include rapid reloads during activation and navigation during active audio in the privacy rehearsal. Chrome's media stream follows the tab across navigations until the extension stops it. Shadow Mind checks the document before opening native media and again before the first audio upload or each frame upload. Ongoing tab audio relies on the browser's navigation notification to stop capture. [Chrome tabCapture documentation](https://developer.chrome.com/docs/extensions/reference/api/tabCapture)

For the Zoom rehearsal, use a hosted test meeting with browser joining enabled and consent from everyone involved. Pair the viewer, explicitly select tab audio, and confirm a fictional spoken question produces a streamed answer while meeting playback continues. In Manual workspace, try **Share selected text** in extension Settings if Zoom offers selectable captions. Leave the meeting and confirm capture, its indicators, and the paired session clear. Record the effective meeting URL's origin and route pattern, the Chrome version, and the outcome without storing the meeting ID or transcript. [Zoom browser-joining settings](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0067293)
