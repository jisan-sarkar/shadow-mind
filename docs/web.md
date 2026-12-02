# Companion web application

Open the companion at `/live`. The root URL redirects there. Choose **Connect** in the Shadow Mind extension, enter its six-digit pairing code in the companion, and choose **Connect** or press Enter. Each code can be used once. After a refresh, use **Reconnect companion** in the extension to obtain a fresh code and recover the session.

The companion displays the newest authorized answer at the top. Scroll down to read earlier responses and choose **Jump to latest** to return to the newest one. Answers stream into the feed as they are generated. The viewer supports safe Markdown, including tables and code blocks. Use the extension to start, pause, or resume capture with participant consent.

The companion uses same-origin `/api/sessions/pair` and `/ws`. Vite development and preview forward these routes and `/health` to the local backend on port 3000. The local Caddy gateway on 8080 serves production-built assets and proxies backend routes. Use HTTP and WS on loopback and HTTPS and WSS for other hosts. [Integration guide](integration.md)

Viewer credentials and answers are held in memory. During an interruption, the viewer keeps the answers it has received and attempts to reconnect. It restores the server snapshot after reconnecting. Capture stays paused until explicitly restarted in the extension. When the session expires or access is revoked, the pairing screen replaces the feed.

**Disconnect** requests confirmation before ending the shared session and clearing temporary content. If the companion loses its connection before it can confirm the end, it clears the local view and directs you to choose **End** or **Disconnect** in the extension.

The interface follows the system appearance or an existing saved theme preference. It provides visible keyboard focus, a skip link, status announcements, and a scrollable reading area across viewport sizes. [Validation guide](validation.md)
