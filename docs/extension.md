# Browser extension MVP

See [validation](validation.md) for current Chrome evidence and remaining release checks.

The MV3 extension supports Chrome 116+ with optional caption adapters for Google Meet, Zoom Web App and commercial Teams Web. An approved HTTPS origin can use Chromium tab audio and visible-tab screenshots without a caption adapter. Hosted compatibility is tracked in the [validation record](validation.md).

## Local setup

Set `VITE_SERVER_PORT=3000` (direct development) or `8080` (Compose) and rebuild. Add the installed extension's exact origin to `WS_ALLOWED_ORIGINS`. Keep `VITE_ENABLE_MEDIA=false` until the environment is ready for authorized capture. Add approved HTTPS origins to `VITE_APPROVED_CAPTURE_ORIGINS` at build time. [Integration guide](integration.md)

Pair at `/live` using the six-digit code. Speech and Vision start off. **Speech off** opens an authorization prompt to turn Speech on with visible captions, or with tab audio when captions have no adapter. **Use tab audio** requires separate consent when switching from captions. The extension badge and Chromium capture indicator reflect collection. Tab playback continues while tab audio is collected.

**Vision off** enables the **Share Image** action. Choose an approved visible tab, accept capture authorization and review the local screenshot before sharing. The preview expires after 30 seconds and is discarded when the popup closes. One-shot images use up to 1280×720 and 512 KiB. Speech can continue on a separate document.

Turn either capability off independently. Navigation or closure invalidates the affected capture. **Pause all** stops both capabilities while keeping the paired feed. Network recovery restores the connection and requires fresh authorization. **Reconnect companion** issues a fresh code when both inputs are off. **End** clears session content and revokes both credentials.

The offscreen document holds the temporary credential and WebSocket. Tab audio is mono 16 kHz PCM with a 200 ms worklet buffer. Visible-caption polling tracks revisions and submits finalized visible lines. The popup’s **Session actions** menu holds optional session context and the alternate audio action for unreliable captions. The Settings gear opens a separate tab for AI credentials, appearance and release links. [Settings](integration.md#manage-ai-providers-from-the-extension)

## Validation required before use

Run the native Chrome fixture described in [development](development.md). Run it with `--headed` to inspect Chrome's toolbar capture indicator alongside the extension badge. Confirm the indicator appears during the sustained phase and disappears on pause. Verify preview, one-shot sharing and source isolation on the intended Chrome installation with authorized synthetic inputs.

Include rapid reloads during activation and navigation during active audio in the privacy rehearsal. Chrome's media stream follows the tab across navigations until the extension stops it. Shadow Mind checks the document before opening native media and again before the first audio upload or each frame upload. Ongoing tab audio relies on the browser's navigation notification to stop capture. [Chrome tabCapture documentation](https://developer.chrome.com/docs/extensions/reference/api/tabCapture)

For the Zoom rehearsal, use a hosted test meeting with browser joining enabled and consent from everyone involved. Pair the viewer, explicitly select tab audio, and confirm a fictional spoken question produces a streamed answer while meeting playback continues. Leave the meeting and confirm capture, its indicators, and the paired session clear. Record the effective meeting URL's origin and route pattern, the Chrome version, and the outcome without storing the meeting ID or transcript. [Zoom browser-joining settings](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0067293)
