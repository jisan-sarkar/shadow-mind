# Browser extension MVP

See [validation](validation.md) for current Chrome evidence and remaining release checks.

The MV3 extension supports Chrome 116+ with optional caption adapters for Google Meet, Zoom Web App and commercial Teams Web. An approved HTTPS origin can use Chromium tab audio and visible-tab screenshots without a caption adapter. Hosted compatibility is tracked in the [validation record](validation.md).

## Local setup

Set `VITE_SERVER_PORT=3000` (direct development) or `8080` (Compose) and rebuild. Add the installed extension's exact origin to `WS_ALLOWED_ORIGINS`. Keep `VITE_ENABLE_MEDIA=false` until the environment is ready for authorized capture. Add approved HTTPS origins to `VITE_APPROVED_CAPTURE_ORIGINS` at build time. [Integration guide](integration.md)

Pair at `/live` using the six-digit code. Speech and Vision start off. **Speech off** opens an authorization prompt to turn Speech on with visible captions, or with tab audio when captions have no adapter. **Use tab audio** requires separate consent when switching from captions. The extension badge and Chromium capture indicator reflect collection. Tab playback continues while tab audio is collected.

**Vision off** enables the **Share Image** action. Choose an approved visible tab, accept capture authorization and review the local screenshot before sharing. The preview expires after 30 seconds and is discarded when the popup closes. One-shot images use up to 1280×720 and 512 KiB. Speech can continue on a separate document.

Audio and Video can be turned off independently. Video samples the approved tab, and Audio uses tab playback or available captions. Navigation or closure invalidates the affected capture. **Pause session** stops both inputs and interrupts pending generation while keeping the feed, session context, and previous input preferences. **Resume session** requests fresh capture consent in the extension. The popup, overlay, and companion receive the same answer updates. Move or resize the overlay with a pointer or with the arrow keys while its corresponding control is focused. Minimizing or closing the overlay keeps authorized capture active with the browser and extension indicators.

After a connection loss, capture stops and the popup returns to **Create Session**. Start a new session and authorize capture again when the backend is reachable. **Reconnect companion** issues a fresh code when both inputs are off. **End Session** clears session content and revokes both credentials. If the socket cannot confirm cleanup, the extension tries the authenticated HTTP endpoint and reports when the backend remains unreachable.

The offscreen document holds the temporary credential and WebSocket. Tab audio is mono 16 kHz PCM with a 200 ms worklet buffer. Visible-caption polling tracks revisions and submits finalized visible lines. The popup’s **Session actions** menu holds optional session context and the alternate audio action for unreliable captions. The Settings gear opens a separate tab for AI Configuration, Capture, AI Behavior, Keyboard Shortcuts, Appearance, Data & Privacy, and Server & About. The popup, Settings and overlay use a dark appearance. Set the answer text size and default overlay size in Appearance. Web Companion has its own appearance preferences. [Settings](integration.md#manage-ai-providers-from-the-extension)

## On-demand inputs and shortcuts

Open **Keyboard Shortcuts** in extension Settings to see the keys Chrome actually assigned. Chrome’s shortcut settings at `chrome://extensions/shortcuts` let you assign remaining commands or resolve conflicts.

| Suggested shortcut | Action                               |
| ------------------ | ------------------------------------ |
| Alt + Shift + S    | Create, pause, or resume the session |
| Alt + Shift + X    | Analyze a visible-tab screenshot     |
| Alt + Shift + A    | Toggle Audio                         |
| Alt + Shift + V    | Toggle Video                         |

Authorize new or resumed capture in the popup when prompted. Audio and Video shortcuts leave paused sessions paused. End Session, overlay, companion, attachment capture, and selected-text analysis are assignable commands. [Chrome commands documentation](https://developer.chrome.com/docs/extensions/reference/api/commands)

On an approved tab, open the popup and allow on-demand analysis for the session. **Analyze screenshot** sends one capture to the configured vision provider with Video off or on. **Add attachment** keeps up to three captures in temporary extension memory for preview, removal, or a batch with an optional instruction. Each capture is limited to 225 KiB of encoded image bytes. Accepted images are deleted after successful analysis, and unsubmitted images expire after five minutes or clear when the session ends.

Select text on the main approved page and use **Analyze selected text** from the popup, the extension’s selection context menu, or its assignable shortcut. Chrome grants temporary active-tab access on supported invocations. The extension rechecks the active document before sending input. [Chrome active-tab documentation](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)

## Validation required before use

Run the native Chrome fixture described in [development](development.md). Run it with `--headed` to inspect Chrome's toolbar capture indicator alongside the extension badge. Confirm the indicator appears during the sustained phase and disappears on pause. Verify preview, one-shot sharing and source isolation on the intended Chrome installation with authorized synthetic inputs.

Include rapid reloads during activation and navigation during active audio in the privacy rehearsal. Chrome's media stream follows the tab across navigations until the extension stops it. Shadow Mind checks the document before opening native media and again before the first audio upload or each frame upload. Ongoing tab audio relies on the browser's navigation notification to stop capture. [Chrome tabCapture documentation](https://developer.chrome.com/docs/extensions/reference/api/tabCapture)

For the Zoom rehearsal, use a hosted test meeting with browser joining enabled and consent from everyone involved. Pair the viewer, explicitly select tab audio, and confirm a fictional spoken question produces a streamed answer while meeting playback continues. Leave the meeting and confirm capture, its indicators, and the paired session clear. Record the effective meeting URL's origin and route pattern, the Chrome version, and the outcome without storing the meeting ID or transcript. [Zoom browser-joining settings](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0067293)

## Ask AI and answer modes

Ask AI in the popup, overlay, and companion uses the active session’s answer feed. Confirm that the session permits AI assistance. Enter sends the question, Shift+Enter adds a line, and Escape closes a preview. The popup and companion can combine a question, up to three JPEG or PNG screenshots or images, and up to two documents. The popup and overlay can attach selected text and screenshots from an approved active tab. The companion can attach local files. The overlay keeps its composer in a collapsible panel.

PDFs with extractable text, DOCX, UTF-8 text, Markdown, and common source files are supported. Each document is limited to 96 KiB and 14,000 extracted characters. PDFs are limited to 20 pages. The combined WebSocket limit is 1 MiB. If a file exceeds an extraction limit or has no readable text, choose a shorter excerpt. Document parsing runs on the server without writing a copy to disk.

**Record question** asks for microphone permission and records for up to 14 seconds. Stop or cancel it at any point. Stopping sends the short recording to the configured speech provider for transcription. Review and edit the text before sending it to the answer provider. Recording is available in the popup and companion, subject to browser microphone permissions. The capture indicators and authorization for continuous tab Audio are separate.

**Automatic** keeps the existing question detection and response flow. **On-demand** continues authorized capture and waits for **Generate Answer**. The action uses a recent relevant question or visible context. Ask AI is available in either mode. Switching modes keeps the session and existing answers. Answer preferences are synchronized within the session. Set preferences for new sessions in **Settings → Answer preferences**.

**Stop Generation** preserves partial text and cancels the applicable server request. Completed answers can be copied, regenerated, shortened, expanded, simplified, or explained further. Variants stay in the feed alongside the source answer. Regeneration can reuse material from recent Ask AI answers while its temporary copy is available. Retained material expires after five minutes or earlier when the bounded cache fills, and is cleared when the session ends.

Use **Settings → Keyboard Shortcuts** to assign Generate Answer on Demand, Focus Ask AI, Regenerate Last Answer, and Stop Generation. Chrome reports any unassigned keys. [Chrome Commands API](https://developer.chrome.com/docs/extensions/reference/api/commands)

## Conversation and question detection

Use **Answers** or **Transcript** in the popup and companion, and the Transcript switch in the overlay. Interim captions update the same row and finalize when the text settles. The transcript identifies meeting captions and tab audio separately. It labels a speaker as unknown when the authorized capture supplies only text or mixed tab audio. The only “You” label comes from your explicit voice-question recording, and those recordings appear in the session transcript only if you enable their text as session context.

In **On-demand** mode, the interface previews the latest detected question before you generate an answer. **Automatic** mode filters common greetings, acknowledgments, unfinished prompts, and repeated questions. Clear caption questions can go straight to generation. Uncertain prompts, mixed-language input, and speech that may need correction can use the configured model for classification.

When Video is on, it samples the approved tab for context. Shadow Mind asks the vision model for evidence when a detected question refers to the screen. To analyze material on its own, use **Analyze screenshot** or attach screenshots in Ask AI.

Open **Answer preferences → Conversation intelligence** to control detection sensitivity, automatic duplicate filtering, context, formatting, language hints, and video sampling. Transcription language applies to the configured audio provider. It has no effect on captions produced by the meeting platform. Answer language is independent. Leaving transcription set to Automatic uses the provider's default language recognition. [Groq transcription parameters](https://console.groq.com/docs/speech-to-text) · [OpenAI transcription language hints](https://developers.openai.com/api/docs/guides/speech-to-text)

Conversation context stays within the active session. The transcript retains a bounded number of recent entries. Pause clears interim text and pending question detection while preserving finalized history. Ending the session clears the history. Shadow Mind uses input labels and authorized recordings for attribution, with no continuous microphone capture or voiceprints.

## Context profiles and knowledge

Open **Settings → Context → Open Context in companion**. Create a profile with the fields that matter for your use case, set a default if desired, and link documents. Use **No context profile** in the popup to start without profile background or document retrieval. The popup's **Session actions** menu can switch the profile during a session. The overlay and companion show the active profile. An answer records the profile revision used when generation began.

Upload PDF, DOCX, UTF-8 text, Markdown, CSV, or source files up to 256 KB. Extraction accepts up to 20 PDF pages and 32,000 characters. Use **Preview** to verify the text. While editing a profile, **Use as Résumé** and **Use as Job Description** copy the first 14,000 characters to a draft that you can review and edit. A scanned PDF needs searchable text from an OCR tool before upload. Delete or edit any text copied into a profile separately from its original document.

When retrieval is enabled, the server ranks sections from the selected profile's ready, enabled documents. The answer's **Sources** section shows verified reference IDs, excerpts, and the original heading or PDF page when available. Deleting a document removes it from future retrieval and all profile links. Current session answers retain their original citations. An **Open document** action for a deleted source reports that the original is unavailable.

Regeneration uses the current profile and available excerpts. The answer indicates when the profile revision or excerpts have changed since the original.

Global instructions apply to sessions connected to your library. Session instructions are edited from **Session actions** or the companion. The answer follows the explicit request, then session, profile, and global instructions, within the application's authorized-use rules. Keep in mind that relevant excerpts and instructions can reach the configured AI provider. Paired viewers can see the resulting answers and cited excerpts.

## History and usage

Open **Session history** from the popup or **History and Usage** in extension Settings. The companion opens with a short-lived dashboard grant for that tab. Use **Data settings** to opt in to session or usage retention. Both start off, and finalized transcript retention has its own switch. New sessions created from the extension adopt your settings. The history viewer is read-only for capture. **Use in Ask AI** copies the selected answer into a draft for review and consent before sending.

Search by text, date, context profile, model, or input source. Summaries run when you request them. Exports support Markdown, plain text, JSON, and CSV. You can export answers, transcripts, summaries, or usage and choose which metadata to include. Raw audio, frames, screenshots, original uploads, and provider credentials are outside the archive. Deleting local history affects Shadow Mind's archive. Provider and backup retention apply separately.

Usage shows provider-reported tokens when supplied, plus status, elapsed time and time to first text. Unavailable usage or pricing appears as unknown. Add effective-dated USD model prices in **Data settings** to estimate cost. Daily and monthly warnings use the browser's local calendar. The optional hard request limits count attempts, including retries, with the daily limit resetting at UTC midnight.
