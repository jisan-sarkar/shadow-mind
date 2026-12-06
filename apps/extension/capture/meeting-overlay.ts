import type { OverlayRender } from '../lib/messaging';
import type { AnswerNode } from '@shadow-mind/shared/answer-markdown';

// Chrome serializes this function for execution in the approved document's isolated world.
export function renderMeetingOverlay(data: OverlayRender | null): boolean {
  type Bounds = { x: number; y: number; width: number; height: number };
  type Panel = {
    host: HTMLElement;
    body: HTMLElement;
    transcript: HTMLElement;
    showingTranscript: boolean;
    transcriptButton: HTMLButtonElement;
    feedCount: HTMLElement;
    toolsRow: HTMLElement;
    feedHeader: HTMLElement;
    endConfirm: HTMLElement;
    attachmentPreview: HTMLElement;
    setDraft: (text: string) => void;
    restoreDraft: (text: string) => void;
    clearSensitive: () => void;
    questionPreview: HTMLElement;
    section: HTMLElement;
    status: HTMLElement;
    captureStatus: HTMLElement;
    audioStatus: HTMLElement;
    videoStatus: HTMLElement;
    feedback: HTMLElement;
    screenshot: HTMLButtonElement;
    composer: HTMLDetailsElement;
    textarea: HTMLTextAreaElement;
    send: HTMLButtonElement;
    stop: HTMLButtonElement;
    generate: HTMLButtonElement;
    mode: HTMLSelectElement;
    attach: HTMLButtonElement;
    selected: HTMLButtonElement;
    authorized: HTMLInputElement;
    attachments: HTMLElement;
    focus: number;
    request: (
      control: HTMLButtonElement | HTMLSelectElement,
      action: unknown,
      complete?: (analysisId?: string) => void,
    ) => void;
    updateSend: () => void;
    settleAsk: () => void;
    restoreScroll: () => void;
    refreshNavigation: () => void;
    current: OverlayRender;
    analyze: HTMLButtonElement;
    pause: HTMLButtonElement;
    audio: HTMLButtonElement;
    video: HTMLButtonElement;
    jump: HTMLButtonElement;
    prefs: OverlayRender['appearance'];
    collapsed: boolean;
    expanded: boolean;
    clearExpansion: () => void;
    setCollapsed: (collapsed: boolean) => void;
    fit: () => void;
    dispose: () => void;
    playback?: { id: string; stop: () => void };
  };
  const scope = globalThis as typeof globalThis & {
    shadowMindPanel?: Panel;
    shadowMindGeometry?: Bounds;
    shadowMindOverlayReset?: string | undefined;
    shadowMindOverlaySize?: string | undefined;
    shadowMindExpanded?: boolean | undefined;
    shadowMindBeforeExpand?: Bounds | undefined;
    shadowMindLastRect?: Bounds;
    shadowMindMaskUntil?: number;
  };
  let panel = scope.shadowMindPanel;
  function maskPrevious(host: HTMLElement) {
    if (host.style.display !== 'block') return;
    const { x, y, width, height } = host.getBoundingClientRect();
    scope.shadowMindLastRect = { x, y, width, height };
    scope.shadowMindMaskUntil = performance.now() + 400;
  }
  if (!data || (panel && panel.current.session !== data.session)) {
    if (panel) {
      maskPrevious(panel.host);
      panel.dispose();
      panel.host.remove();
      delete scope.shadowMindPanel;
      panel = undefined;
    }
    if (!data) return true;
  }
  if (!panel) {
    if (!document.documentElement) return false;
    const host = document.createElement('div');
    host.style.cssText =
      'all:initial!important;position:fixed!important;z-index:2147483646!important;display:none!important;';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; }
      section {
        color-scheme: dark;
        --bg: #141821; --panel: #1d222e; --soft: #282e3c;
        --ink: #e5e7eb; --muted: #a3adbd; --border: #353b49;
        --control-border: #68748a; --control: #282e3c; --hover: #282e3c; --focus: #bac5ff;
        --accent: #a5b4fc; --accent-hover: #bac5ff; --accent-active: #8e9de8;
        --on-accent: #171b29; --success: #4ade80; --danger: #f87171;
        --pressed: #343b4b; --selected: #253b35;
        --radius: 8px; --control-radius: 8px; --panel-radius: 12px; --dialog-radius: 16px;
        --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px;
        --space-6: 24px; --space-8: 32px;
        --font-body: 14px; --font-label: 13px; --font-support: 12px;
        --font-component: 16px; --font-section: 18px; --font-page: 24px;
        --control-height: 42px; --compact-height: 32px; --primary-height: 42px;
        --answer-size: 1rem;
        --warning: #fbbf24; --canvas: #141821;
        display: flex; flex-direction: column; gap: 6px;
        block-size: 100%; min-width: 0; overflow: auto; overscroll-behavior: contain;
        padding: 10px; border: 1px solid var(--control-border); border-radius: 12px;
        background: var(--panel); color: var(--ink); font: 14px/1.5 system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        box-shadow: 0 8px 24px #0005;
        scrollbar-width: thin; scrollbar-color: var(--control-border) var(--panel);
      }
      section[data-collapsed="true"] { block-size: auto; }
      section > :not(.feed) { flex: none; min-width: 0; }
      header { padding-bottom: 4px; }
      header strong { font-size: 14px; font-weight: 650; }
      header .brand-mark { color: var(--accent); flex: none; font-size: 16px; }
      .status-row { display: flex; gap: 5px 12px; flex-wrap: wrap; align-items: center;
        font-size: 12px; color: var(--muted); }
      .capture-status { color: var(--success); font-weight: 600; }
      .capture-status[data-paused="true"] { color: var(--warning); }
      .capture-status[data-idle="true"] { color: var(--muted); }
      .capture-status::before { content: ''; display: inline-block; width: 7px; height: 7px;
        margin-inline-end: 6px; border-radius: 50%; background: currentColor; }
      .session-tools { font-size: 12px; }
      .session-tools summary, .composer summary, .answer-actions summary, .answer-sources summary {
        color: var(--muted); cursor: pointer; padding: 3px 2px; overflow-wrap: anywhere; }
      summary:hover { color: var(--ink); }
      :where(button, a, input, select, textarea, summary, [tabindex]):focus-visible {
        outline: 2px solid var(--focus) !important; outline-offset: 2px !important; }
      .session-tools nav { padding-block: 6px; }
      footer { border-top: 1px solid var(--border); padding-top: 4px; }
      footer button { font-size: 12px; min-height: 30px; padding: 4px 6px; }
      header button { font-size: 12px; min-height: 30px; padding: 4px 6px; }
      .session-tools button, .ask-actions button, .answer-actions button {
        min-height: 32px; font-size: 12px; padding: 4px 7px;
      }
      .notice { color: var(--muted); font-size: 12px; line-height: 1.5; border-radius: 8px; }
      .empty-feed { display: block; padding: 10px 4px; }
      section[data-answer-size="small"] { --answer-size: .875rem; }
      section[data-answer-size="large"] { --answer-size: 1.125rem; }
      header, nav, footer { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; flex: none; }
      header strong { margin-inline-end: auto; }
      header span, small, .meta { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
      button, input, select, textarea {
        font: inherit; color: var(--ink); min-width: 0; max-width: 100%;
      }
      button { font-weight: 550; border: 1px solid var(--control-border); border-radius: 8px;
        background: var(--panel); min-height: 38px; padding: 8px 12px;
        cursor: pointer; overflow-wrap: anywhere; box-shadow: none;
        transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease; }
      button:hover:not(:disabled) { background: var(--soft); border-color: var(--control-border); }
      button:active:not(:disabled) { background: var(--pressed); }
      button:disabled { opacity: .48; cursor: not-allowed; }
      button[aria-busy="true"]:not(:disabled) { cursor: progress; }
      button.primary, .composer .send-answer {
        background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 650;
      }
      button.primary:hover:not(:disabled), .composer .send-answer:hover:not(:disabled) {
        background: var(--accent-hover); border-color: var(--accent-hover); color: var(--on-accent);
      }
      button.primary:active:not(:disabled), .composer .send-answer:active:not(:disabled) {
        background: var(--accent-active); border-color: var(--accent-active); color: var(--on-accent);
      }
      button.primary:disabled, .composer .send-answer:disabled {
        background: var(--border); border-color: var(--border); color: #8792a4; opacity: 1;
      }
      button.quiet, button.icon {
        border-color: transparent; background: transparent; color: var(--muted);
      }
      button.quiet:hover:not(:disabled), button.icon:hover:not(:disabled) {
        background: var(--soft); border-color: transparent; color: var(--ink);
      }
      button.danger { border-color: var(--danger); color: var(--danger); background: transparent; }
      button.danger:hover:not(:disabled) {
        background: #f8717114; border-color: var(--danger); color: var(--danger);
      }
      button.icon {
        display: grid; place-items: center; width: 32px; height: 32px;
        min-width: 32px; min-height: 32px; padding: 0;
      }
      button svg:not(.brand-mark) {
        flex-shrink: 0; width: 18px; height: 18px; stroke-linecap: round; stroke-linejoin: round;
      }
      .session-tools button[aria-pressed] {
        display: flex; align-items: center; gap: 4px; padding: 5px; text-align: left;
      }
      .session-tools button[aria-pressed="true"] {
        color: var(--success); border-color: var(--success); background: var(--selected);
      }
      input[type="checkbox"], input[type="radio"] { accent-color: var(--accent); }
      input:not([type="checkbox"], [type="radio"]), select, textarea {
        width: 100%; min-height: 40px; padding: 9px 11px;
        border: 1px solid var(--control-border); border-radius: 8px;
        background: var(--bg); outline: none;
      }
      textarea { min-height: 76px; resize: vertical; }
      input::placeholder, textarea::placeholder { color: #8792a4; opacity: 1; }
      a { color: var(--accent); text-decoration: none; }
      a:hover { text-decoration: underline; }
      .composer { flex: 0 0 auto; margin: 0; font: inherit; border: 1px solid var(--border);
        border-radius: 8px; padding: 4px 7px; }
      .composer[open] { display: grid; flex: 0 1 auto; gap: 4px; min-height: 3rem; max-height: 45%; overflow: auto; }
      .composer textarea { box-sizing: border-box; width: 100%; min-height: 2.8em; max-height: 6.5em;
        resize: vertical; font: inherit; color: inherit; background: transparent;
        border: 1px solid var(--border); border-radius: 8px; padding: 4px; }
      .field label { font-size: 11px; font-weight: 650; color: var(--ink); }
      .composer label { font-size: 12px; line-height: 1.4; }
      .transcript-row { margin-block: 5px; white-space: pre-wrap; overflow-wrap: anywhere; }
      .transcript-row em { opacity: .8; }
      .question-preview { font-size: .85em; overflow-wrap: anywhere; }
      .ask-actions, .attachments { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
      .attachments img { width: 46px; height: 32px; object-fit: contain; }
      .answer-actions button { margin: 3px; }
      .session-tools select { min-height: 34px; padding: 4px 7px; font-size: 12px; }
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after { scroll-behavior: auto !important; animation-duration: .01ms !important; transition: none !important; }
      }
      .move { touch-action: none; cursor: move; user-select: none; }
      .resize { touch-action: none; cursor: nwse-resize; user-select: none; margin-inline-start: auto; }
      .feed { flex: 1 1 0; min-width: 0; min-height: min(75px, 20vh); overflow: auto;
        overscroll-behavior: contain; padding: 8px; border: 1px solid var(--border);
        border-radius: 8px; background: var(--canvas);
        scrollbar-width: thin; scrollbar-color: var(--control-border) var(--canvas); }
      .feed article { min-width: 0; }
      .feed small, .status-row { overflow-wrap: anywhere; }
      .session-tools button, .ask-actions button { max-width: 100%; }
      .session-tools nav select { min-width: 0; }
      .feed h2 { line-height: 1.4; margin-bottom: 6px; }
      .feed .markdown p { margin-block: 5px; }
      .feed .markdown ul, .feed .markdown ol { padding-inline-start: 1.25em; }
      [hidden] { display: none !important; }
      [role="status"]:empty { display: none; }
      article + article { border-top: 1px solid var(--border); margin-top: 10px; padding-top: 8px; }
      h2 { font-size: 14px; margin: 0 0 3px; }
      h3, h4, h5, h6 { font-size: 1em; }
      p { margin: 3px 0; overflow-wrap: anywhere; }
      .markdown { font-size: var(--answer-size); overflow-wrap: anywhere; }
      .markdown pre { overflow: auto; max-width: 100%; padding: 6px; border-radius: 6px; background: var(--control); }
      .markdown table { display: block; max-width: 100%; overflow: auto; border-collapse: collapse; }
      .markdown td, .markdown th { border: 1px solid var(--border); padding: 4px; min-width: 4rem; }
      .markdown blockquote { margin-inline: 0; border-inline-start: 2px solid var(--border); padding-inline-start: 8px; }
      .markdown a, .code-keyword { color: var(--accent); }
      .code-comment { color: var(--muted); }
      .code-number, .code-string { color: var(--success); }
      .notice, h2 { overflow-wrap: anywhere; }
      /* Batch 13 initial reference window chrome. */
      section { padding: 0; gap: 0; background: var(--bg); overflow: auto; }
      header { min-height: 42px; padding: 4px 8px; border-bottom: 1px solid var(--border); gap: 2px; flex-wrap: nowrap; }
      header strong { font-size: 13px; white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
      header button.icon { width: 28px; min-width: 28px; height: 30px; min-height: 30px; padding: 4px; }
      header .brand-mark { width: 24px; height: 24px; display: grid; place-items: center; }
      .status-row { padding: 7px 10px; border-bottom: 1px solid var(--border); gap: 7px; line-height: 1.3; }
      section > .session-tools, section > .notice, section > .question-preview, section > .composer { margin: 6px 8px; }
      .feed { margin: 0 8px; }
      .b13-tools-row { display: flex; align-items: flex-start; gap: 6px; padding: 7px 8px; }
      .b13-tools-row > details { flex: 1; min-width: 0; }
      .b13-tools-row > button { min-height: 32px; font-size: 12px; padding: 4px 8px; }
      .session-tools nav { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 5px; }
      .session-tools nav select, .session-tools nav button:last-child { grid-column: 1/-1; }
      .b13-feed-header { display: flex; align-items: center; gap: 4px; padding: 0 8px 6px; flex-wrap: wrap; }
      .b13-feed-header button { min-height: 30px; padding: 3px 7px; font-size: 12px; border-color: transparent; background: transparent; }
      .b13-feed-header button[aria-pressed='true'] { border-color: var(--border); color: var(--accent); background: var(--soft); }
      .b13-count { margin-inline-start: auto; }
      .feed { border: 0; background: transparent; padding: 4px 2px; }
      .b13-answer { border-bottom: 1px solid var(--border); padding-bottom: 8px; }
      .b13-answer h2 { font-size: var(--answer-size); font-weight: 600; }
      .b13-answer .meta { font-size: 12px; color: var(--muted); }
      .b13-answer[data-state='failed'] .meta, .b13-answer[data-state='cancelled'] .meta { color: var(--warning); }
      .b13-retry { min-height: 32px; font-size: 12px; }
      .b13-code { border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--control); }
      .b13-code > button { float: right; min-height: 26px; font-size: 12px; padding: 2px 6px; }
      .b13-code pre { clear: both; margin: 0; }
      .composer { border-radius: 12px; background: var(--panel); }
      .composer textarea { min-height: 26px; max-height: 98px; resize: none; border: 0; padding: 2px 3px; line-height: 22px; }
      .b13-consent { display: flex; gap: 6px; align-items: flex-start; color: var(--muted); }
      .b13-consent input { flex: none; }
      .ask-actions { justify-content: flex-end; }
      .b13-input-tools { min-width: 0; }
      .b13-input-tools > summary { cursor: pointer; font-size: 12px; border: 1px solid var(--control-border); border-radius: 6px; padding: 5px; }
      .b13-input-tools[open] { flex-basis: 100%; display: grid; gap: 4px; padding: 4px; border: 1px solid var(--border); border-radius: 8px; }
      .b13-input-tools button { text-align: left; background: transparent; border: 0; }
      .b13-chip { display: inline-flex; align-items: center; gap: 3px; border: 1px solid var(--border); border-radius: 6px; }
      .b13-chip button { padding: 3px; min-height: 30px; border: 0; }
      .b13-attachment-preview { display: grid; gap: 6px; }
      .b13-attachment-preview img { max-width: 100%; max-height: 100px; object-fit: contain; }
      .b13-confirm { margin: 6px 8px; padding: 10px; border: 1px solid var(--control-border); border-radius: 8px; background: var(--panel); }
      .b13-confirm p { font-size: 12px; color: var(--muted); }
      .b13-confirm button { margin: 4px 4px 0 0; min-height: 32px; }
      footer .danger-text { color: var(--danger); }
      section[data-narrow='true'] .b13-count { display: none; }
      section[data-narrow='true'] .session-tools nav { grid-template-columns: minmax(0,1fr); }
      section[data-narrow='true'] header strong { font-size: 12px; }
      footer { padding: 4px 8px; }
      section[data-collapsed='true'] { block-size: auto; }
      section[data-collapsed='true'] > .notice, section[data-collapsed='true'] > button { display: none; }
      /* V6.17 overlay: independent scrolling content and framed answer feed. */
      section { overflow: hidden; }
      header { height: 42px; }
      header .brand-mark { margin-right: 4px; }
      .capture-status { display: flex; flex: 1; align-items: center; gap: 5px; font-weight: 400; }
      .capture-status::before { flex: none; margin-inline-end: 0; }
      .b13-input-status { font-size: 11px; white-space: nowrap; }
      .status-row > span:last-child:not(:empty) { flex-basis: 100%; }
      section > .b13-body { display: flex; flex: 1; flex-direction: column; gap: 6px; padding: 8px;
        min-height: 0; overflow: auto; scrollbar-width: thin; }
      .b13-body > :not(.b13-feed-panel) { flex: none; min-width: 0; }
      .b13-tools-row { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 5px; padding: 0; }
      .b13-tools-row > details { display: contents; }
      .session-tools:not([open]) nav { display: none; }
      .session-tools > summary, .composer > summary { display: flex; align-items: center; gap: 5px;
        list-style: none; min-height: 32px; padding: 4px 7px; font-size: 12px; color: var(--ink); }
      .session-tools > summary { grid-row: 1; grid-column: 1; border: 1px solid var(--control-border);
        border-radius: 8px; background: var(--panel); }
      .session-tools > summary::-webkit-details-marker, .composer > summary::-webkit-details-marker { display: none; }
      .session-tools > summary svg, .composer > summary svg { width: 18px; height: 18px; flex: none; }
      .session-tools > summary svg:last-child, .composer > summary svg:last-child { margin-left: auto; }
      details[open] > summary svg:last-child { transform: rotate(180deg); }
      .b13-tools-row > button { grid-row: 1; grid-column: 2; }
      .session-tools nav { grid-row: 2; grid-column: 1/-1; padding: 8px; background: var(--panel);
        border: 1px solid var(--border); border-radius: 8px; gap: 5px; }
      .session-tools nav label { grid-column: 1/-1; font-size: 12px; }
      .session-tools nav button { display: flex; align-items: center; gap: 4px; text-align: left;
        white-space: normal; padding: 5px; }
      .b13-question { display: flex; gap: 6px; align-items: center; padding: 6px 8px;
        background: var(--panel); border-radius: 8px; }
      .b13-question:has(> button[hidden]) { display: none; }
      .b13-question .question-preview { flex: 1; min-width: 0; margin: 0; overflow: hidden;
        text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
      .b13-question button { min-height: 30px; font-size: 12px; padding: 5px; }
      .b13-feed-panel { display: flex; flex: 1 0 122px; min-height: 122px; flex-direction: column;
        overflow: hidden; border: 1px solid var(--border); border-radius: 12px; background: var(--bg); }
      .b13-feed-header { flex: none; gap: 5px; padding: 0 6px; background: var(--panel); align-items: center; }
      .b13-feed-header button { min-height: 32px; padding: 5px 6px; font-size: 13px; border: 0;
        border-radius: 0; }
      .b13-feed-header button[aria-pressed='true'] { background: transparent; box-shadow: inset 0 -2px var(--accent); }
      .b13-count { font-size: 11px; }
      .b13-feed-panel .feed { margin: 0; flex: 1; min-height: 0; padding: 10px; }
      .b13-answer { margin: 0 0 10px; padding: 0 0 10px; border-top: 0; }
      .b13-answer:last-child { border-bottom: 0; margin-bottom: 0; }
      .b13-body .composer { margin: 0; padding: 0 5px 5px; border-radius: 8px; }
      .b13-body .composer:not([open]) { padding: 0; }
      .b13-body .composer[open] { max-height: none; overflow: visible; }
      .b13-body .notice { margin: 0; }
      .b13-body .b13-confirm { margin: 0; }
      footer { padding: 2px 6px; gap: 3px; flex-wrap: nowrap; }
      footer button { display: flex; align-items: center; gap: 4px; }
      footer button:first-child { margin-right: auto; }
      footer .resize { width: 30px; min-width: 30px; height: 30px; min-height: 30px; flex: none; }
      section[data-narrow='true'] header button.icon { width: 26px; min-width: 26px; }
      section[data-narrow='true'] .status-row { font-size: 11px; padding: 6px; gap: 4px; }
      section[data-narrow='true'] .b13-input-status { font-size: 10px; }
      section[data-narrow='true'] .b13-body { padding: 6px; }
      section[data-collapsed='true'] header strong { font-size: 12px; }
      section[data-collapsed='true'] header button.icon { width: 28px; min-width: 28px; height: 28px; min-height: 28px; }
      /* Answer-first glass surface. Never apply opacity to text or capture controls. */
      section {
        --overlay-opacity: .85;
        --answer-size: 14px;
        background: rgb(20 24 33 / var(--overlay-opacity));
        backdrop-filter: blur(5px);
        box-shadow: 0 8px 24px #0004;
      }
      section[data-answer-size='small'] { --answer-size: 13px; }
      section[data-answer-size='large'] { --answer-size: 18px; }
      header { height: 44px; min-height: 44px; padding: 4px 8px; }
      header .brand-mark { width: 20px; height: 20px; margin-right: 2px; flex: none; }
      header strong { font-size: 12px; }
      header button.icon { width: 26px; min-width: 26px; }
      header .capture-pause { min-height: 30px; font-size: 11px; padding: 3px 6px; }
      .status-row { padding: 5px 10px; font-size: 11px; gap: 4px 8px; }
      .capture-status { flex: 1; font-weight: 500; }
      section > .b13-body { padding: 8px 10px; gap: 5px; }
      .b13-feed-panel { background: transparent; border: 0; border-radius: 0; flex: 1 1 100px; min-height: 100px; }
      .b13-feed-header { background: transparent; padding: 4px 0 0; gap: 4px; border-top: 1px solid var(--border); }
      .b13-feed-header button { font-size: 11px; min-height: 28px; border-radius: 5px; padding: 3px 6px; }
      .b13-feed-header button[aria-pressed='true'] { box-shadow: none; }
      .b13-feed-header .history-arrow { font-size: 17px; min-width: 30px; }
      .b13-feed-header .copy-current { margin-left: auto; }
      .b13-count { margin-inline-start: 0; font-variant-numeric: tabular-nums; }
      .b13-feed-panel .feed { padding: 2px 1px 4px; }
      .b13-answer { border: 0; margin: 0; padding: 0; }
      .b13-answer h2 { font-size: 14px; line-height: 1.4; background: #ffffff0b; border-radius: 7px; padding: 8px; margin-bottom: 8px; }
      .b13-answer .meta { font-size: 10px; margin: 2px 0 4px; }
      .b13-answer .markdown { line-height: 1.5; }
      .b13-answer .markdown > :first-child { margin-top: 0; }
      .b13-body .composer { background: rgb(20 24 33 / .45); }
      .b13-tools-row { display: block; }
      .b13-tools-row > details { display: block; }
      .session-tools > summary { background: transparent; min-height: 28px; font-size: 11px; border-color: transparent; }
      .session-tools[open] nav { margin-top: 4px; }
      .b13-body > .notice { font-size: 11px; }
      footer { padding: 2px 6px; }
      footer button { min-height: 28px; font-size: 11px; }
      section[data-collapsed='true'] .status-row { border-bottom: 0; }

      /* Adaptive answer reader: natural content height, with an internal scroll cap. */
      section {
        position: relative; block-size: auto; min-height: 0; border-radius: 10px;
        overflow: hidden;
      }
      header { padding: 4px 10px; gap: 4px; touch-action: none; cursor: move; }
      header strong { flex: 0 1 auto; margin-inline-end: 0; }
      header .capture-status {
        flex: 1 0 auto; min-width: 0; font-size: 11px; white-space: nowrap;
        margin-left: 4px;
      }
      header .capture-status::before { width: 6px; height: 6px; }
      header button.icon { cursor: pointer; width: 28px; min-width: 28px; }
      header .capture-pause { padding: 4px; }
      section > .b13-body {
        flex: 0 1 auto; min-height: 0; overflow: hidden; padding: 8px 12px 10px; gap: 4px;
      }
      .b13-feed-panel { flex: 0 1 auto; min-height: 0; }
      .b13-feed-panel .feed { flex: 0 1 auto; min-height: 0; padding: 0; }
      .b13-answer { margin: 0; padding: 0; }
      .b13-answer h2 {
        font-size: var(--answer-size); padding: 0; background: transparent;
        color: var(--accent); margin: 0 0 8px; white-space: normal; overflow-wrap: anywhere;
      }
      .b13-answer .meta { display: none; }
      .b13-answer[data-state='failed'] .meta,
      .b13-answer[data-state='cancelled'] .meta,
      .b13-answer[data-state='streaming'] .meta { display: block; }
      .b13-answer .answer-actions, .b13-answer .b13-retry { display: none; }
      .b13-answer .markdown > :last-child { margin-bottom: 0; }
      .b13-feed-header { flex: none; margin-top: 6px; padding: 3px 18px 0 0; }
      .b13-feed-header .copy-current { width: 28px; min-width: 28px; margin-left: auto; }
      .b13-feed-header .copy-current svg { width: 15px; height: 15px; }
      .b13-feed-header .history-arrow { min-width: 28px; }
      .b13-feed-header .b13-count { display: inline; }
      .empty-feed { padding: 4px 0 8px; text-align: center; font-size: 12px; }
      .b13-body > .notice { margin: 0; padding: 0; }
      .b13-question { background: transparent; padding: 0; }
      .b13-question:has(> .question-preview:not([hidden])) { display: flex; }
      .b13-question .question-preview { white-space: normal; overflow-wrap: anywhere; }
      .b13-stop { font-size: 11px; min-height: 28px; padding: 3px 6px; }
      .adaptive-resize {
        position: absolute; right: 2px; bottom: 2px;
        width: 20px !important; min-width: 20px !important;
        height: 20px; min-height: 20px !important; padding: 1px;
      }
      .adaptive-resize svg { width: 13px; height: 13px; }
      section[data-collapsed='true'] .adaptive-resize { display: none; }
      section[data-collapsed='true'] header { border-bottom: 0; }
      section[data-narrow='true'] header { padding-inline: 6px; gap: 2px; }
    `;
    const section = document.createElement('section');
    section.setAttribute('aria-label', 'Shadow Mind Live Answers');
    const header = document.createElement('header');
    const title = document.createElement('strong');
    title.textContent = 'Shadow Mind';
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    status.className = 'notice';
    const captureStatus = document.createElement('span');
    captureStatus.className = 'capture-status';
    captureStatus.setAttribute('role', 'status');
    const audioStatus = document.createElement('span');
    audioStatus.className = 'b13-input-status';
    const videoStatus = document.createElement('span');
    videoStatus.className = 'b13-input-status';
     const content = document.createElement('div');
    content.className = 'b13-body';
    const feedPanel = document.createElement('div');
    feedPanel.className = 'b13-feed-panel';
    const questionRow = document.createElement('div');
    questionRow.className = 'b13-question';
    const toolsRow = document.createElement('div');
    toolsRow.className = 'b13-tools-row';
    const sessionTools = document.createElement('details');
    sessionTools.className = 'session-tools';
    const toolsLabel = document.createElement('summary');
    toolsLabel.textContent = 'Session controls';
    const nav = document.createElement('nav');
    nav.setAttribute('aria-label', 'Session controls');
    sessionTools.append(toolsLabel, nav);
    const feedHeader = document.createElement('div');
    feedHeader.className = 'b13-feed-header';
    const feedCount = document.createElement('small');
    feedCount.className = 'b13-count';
    const footer = document.createElement('footer');
    const feedback = document.createElement('p');
    feedback.className = 'notice';
    feedback.setAttribute('role', 'status');
    const body = document.createElement('div');
    body.className = 'feed';
    body.tabIndex = 0;
    body.setAttribute('role', 'region');
    body.setAttribute('aria-label', 'Live answers');
    const transcript = document.createElement('div');
    transcript.className = 'feed';
    transcript.setAttribute('role', 'region');
    transcript.setAttribute('aria-label', 'Transcript');
    transcript.tabIndex = 0;
    transcript.hidden = true;
    const questionPreview = document.createElement('p');
    questionPreview.className = 'question-preview';
    questionPreview.dir = 'auto';
    questionPreview.hidden = true;

    function button(text: string, click?: (button: HTMLButtonElement) => void) {
      const control = document.createElement('button');
      control.type = 'button';
      control.textContent = text;
      if (click) control.addEventListener('click', () => click(control));
      return control;
    }
    function request(
      control: HTMLButtonElement | HTMLSelectElement,
      action: unknown,
      complete?: (analysisId?: string) => void,
    ) {
      if (
        !created.current.visible ||
        !created.current.session ||
        control.disabled ||
        control.getAttribute('aria-busy') === 'true'
      )
        return;
      const session = created.current.session;
      control.setAttribute('aria-busy', 'true');
      if (control === mode) mode.disabled = true;
      feedback.textContent = '';
      void chrome.runtime
        .sendMessage({
          target: 'meeting-overlay',
          session,
          action,
          authorizedUse: created.authorized.checked,
        })
        .then((ok) => {
          if (!created.current.visible || created.current.session !== session || !host.isConnected)
            return;
          const analysisId =
            ok && typeof ok === 'object' && typeof ok.analysisId === 'string'
              ? ok.analysisId
              : undefined;
          if (ok !== true && !analysisId)
            feedback.textContent =
              typeof ok === 'string' ? ok : 'Could not complete the action. Check the extension.';
          else if (complete) complete(analysisId);
          else if (
            action &&
            typeof action === 'object' &&
            (('enabled' in action && action.enabled) ||
              ('type' in action && action.type === 'resume'))
          )
            feedback.textContent = 'Authorize capture in the extension.';
        })
        .catch(() => {
          if (created.current.visible && created.current.session === session && host.isConnected)
            feedback.textContent = 'Could not reach the extension.';
        })
        .finally(() => {
          control.removeAttribute('aria-busy');
          if (control === send) updateSend();
          if (control === mode) {
            mode.value = created.current.controls?.answerPreferences?.mode ?? 'automatic';
            mode.disabled = Boolean(created.current.controls?.paused);
          }
        });
    }
    const close = button('Close', (control) => request(control, 'close'));
    close.setAttribute('aria-label', 'Close overlay');
    const minimize = button('Minimize', () => setCollapsed(!created.collapsed));
    function setCollapsed(collapsed: boolean) {
      maskPrevious(host);
      created.collapsed = collapsed;
      setIcon(
        minimize,
        collapsed ? 'chevron' : 'minus',
        collapsed ? 'Restore overlay' : 'Minimize overlay',
      );
      expand.hidden = collapsed;
      minimize.setAttribute('aria-expanded', String(!collapsed));
      section.dataset.collapsed = String(collapsed);
      content.hidden = footer.hidden = collapsed;
      resize.hidden = collapsed;
      if (collapsed) {
        endConfirm.hidden = true;
        attachmentPreview.hidden = true;
        moreInput.open = false;
        created.playback?.stop();
      }
      body.hidden = collapsed || created.showingTranscript;
      transcript.hidden = collapsed || !created.showingTranscript;
      questionPreview.hidden = collapsed || !questionPreview.textContent;
      fit();
      if (!collapsed) restoreScroll();
    }
    minimize.setAttribute('aria-expanded', 'true');
    const glyphs = {
      move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
      minus: 'M5 12h14',
      restore: 'M7 9h10v10H7zM10 9V5h10v10h-3',
      expand: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4',
      close: 'M6 6l12 12M18 6 6 18',
      chevron: 'm6 9 6 6 6-6',
      sliders: 'M4 7h16M4 17h16M8 4v6M16 14v6',
      audio:
        'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3M8 22h8',
      video: 'M3 5h13v14H3zM16 9l5-3v12l-5-3',
      pause: 'M8 5v14M16 5v14',
      play: 'M8 5v14l11-7z',
      resize: 'M20 4v16H4M20 10 10 20M20 16l-4 4',
      copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
      check: 'M5 12l4 4L19 6',
      overlay: 'M3 4h18v16H3zM12 10h9v10',
      message: 'M4 4h16v13H9l-5 4z',
      screenshot: 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5',
      attachment: 'm8 12 7-7a3 3 0 0 1 4 4l-9 9a5 5 0 0 1-7-7l8-8',
      refresh: 'M20 7v5h-5M20 12a8 8 0 0 0-14-5L4 9M4 17v-5h5M4 12a8 8 0 0 0 14 5l2-2',
    };
    function makeIcon(icon: keyof typeof glyphs) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.75');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', glyphs[icon]);
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.append(path);
      return svg;
    }
    function setIcon(control: HTMLButtonElement, icon: keyof typeof glyphs, label: string) {
      control.replaceChildren(makeIcon(icon));
      control.classList.add('icon');
      control.setAttribute('aria-label', label);
      control.title = label;
    }
     setIcon(close, 'close', 'Close overlay');
    setIcon(minimize, 'minus', 'Minimize overlay');
    const resize = button('Resize');
    setIcon(resize, 'resize', 'Resize overlay width');
    resize.classList.add('adaptive-resize');
    toolsLabel.replaceChildren(makeIcon('sliders'), 'Session controls', makeIcon('chevron'));
    const expand = button('Expand overlay', () => {
      maskPrevious(host);
      if (created.expanded) {
        scope.shadowMindGeometry = scope.shadowMindBeforeExpand ?? clamp(bounds());
        clearExpansion();
      } else {
        const prior = clamp(bounds());
        scope.shadowMindBeforeExpand = { ...prior };
        scope.shadowMindGeometry = clamp({
          ...prior,
          width: Math.max(prior.width, 520),
          height: Math.max(prior.height, 540),
        });
        scope.shadowMindExpanded = true;
        created.expanded = true;
        setIcon(expand, 'restore', 'Restore previous size');
      }
      fit();
      restoreScroll();
    });
    function clearExpansion() {
      created.expanded = false;
      delete scope.shadowMindExpanded;
      delete scope.shadowMindBeforeExpand;
      setIcon(expand, 'expand', 'Expand overlay');
    }
    setIcon(
      expand,
      scope.shadowMindExpanded ? 'restore' : 'expand',
      scope.shadowMindExpanded ? 'Restore previous size' : 'Expand overlay',
    );
    const reset = button('Reset position & size', () => {
      maskPrevious(host);
      delete scope.shadowMindGeometry;
      clearExpansion();
      fit();
    });
    const pause = button('Pause', (control) =>
      request(control, { type: created.pause.dataset.action }),
    );
    setIcon(pause, 'pause', 'Pause session');
    pause.classList.add('capture-pause');
    const audio = button('Audio', (control) =>
      request(control, {
        type: 'audio',
        enabled:
          control.getAttribute('aria-pressed') !== 'true' && control.dataset.pending !== 'true',
      }),
    );
    const video = button('Video', (control) =>
      request(control, {
        type: 'vision',
        enabled:
          control.getAttribute('aria-pressed') !== 'true' && control.dataset.pending !== 'true',
      }),
    );
    const screenshot = button('Capture and answer', (control) => request(control, 'capture'));
    const analyze = button('Analyze screenshot', (control) => {
      if (!created.current.analysisAllowed) {
        request(control, 'open-popup', () => {
          feedback.textContent = 'Review on-demand analysis permission in the popup, then retry.';
        });
        return;
      }
      request(control, 'analyze-visible');
    });
    const composer = document.createElement('details');
    composer.className = 'composer';
    const summary = document.createElement('summary');
    summary.textContent = 'Ask AI';
    const textarea = document.createElement('textarea');
    textarea.placeholder = 'Ask a question or follow-up…';
    textarea.setAttribute('aria-label', 'Ask AI');
    textarea.maxLength = 4000;
    textarea.rows = 2;
    textarea.value = data.askDraft ?? '';
    const consent = document.createElement('label');
    const authorized = document.createElement('input');
    authorized.type = 'checkbox';
    consent.append(
      authorized,
      ' Everyone has consented and the session permits AI assistance. Text and captured inputs go to the configured AI provider.',
    );
    const attachments = document.createElement('div');
    attachments.className = 'attachments';
    const attachmentPreview = document.createElement('div');
    attachmentPreview.className = 'b13-attachment-preview';
    attachmentPreview.hidden = true;
    const actions = document.createElement('div');
    actions.className = 'ask-actions';
    consent.className = 'b13-consent';
    let submitted: { id: string; draft: string } | undefined;
    function settleAsk() {
      if (!submitted) return;
      const card = created.current.live?.cards.find(({ id }) => id === submitted?.id);
      if (!card || card.status === 'streaming') return;
      if (card.status === 'completed') {
        if (textarea.value === submitted.draft) textarea.value = '';
      } else {
        feedback.textContent = 'Generation did not complete. Your draft is available to retry.';
      }
      submitted = undefined;
      updateSend();
    }
    function submit(control: HTMLButtonElement) {
      if (send.disabled) return;
      const draft = textarea.value;
      const text = draft.trim() || 'Analyze the attached material.';
      request(
        control,
        { type: 'submit', authorizedUse: true, input: { text, images: [], documents: [] } },
        (analysisId) => {
          if (analysisId) {
            submitted = { id: analysisId, draft };
            settleAsk();
          } else {
            feedback.textContent = 'Submission was not confirmed. Your draft is preserved.';
          }
          updateSend();
        },
      );
      updateSend();
    }
    function updateSend() {
      const material = created.current;
      const busy = Boolean(
        submitted ||
        send.getAttribute('aria-busy') === 'true' ||
        material.live?.cards.some(({ status }) => status === 'streaming'),
      );
      textarea.disabled = Boolean(material.controls?.paused || busy);
      if (material.controls?.paused) moreInput.open = false;
      authorized.disabled = Boolean(material.controls?.paused);
      generate.disabled = Boolean(
        material.controls?.paused || busy || !material.live?.conversation?.candidate,
      );
      for (const control of created.body.querySelectorAll<HTMLButtonElement>('[data-retry]'))
        control.disabled = Boolean(material.controls?.paused || busy || textarea.value.trim());
      summary.replaceChildren(
        makeIcon('message'),
        !composer.open && textarea.value.trim() ? 'Ask AI · Draft' : 'Ask AI',
        makeIcon('chevron'),
      );
      for (const control of created.body.querySelectorAll<HTMLButtonElement>('[data-refine]'))
        control.disabled = Boolean(material.controls?.paused || busy);
      send.disabled =
        Boolean(material.controls?.paused || busy) ||
        send.getAttribute('aria-busy') === 'true' ||
        !authorized.checked ||
        Boolean(
          material.live?.cards.some(
            ({ status, source }) =>
              status === 'streaming' && (source === 'ask' || source === 'on-demand'),
          ),
        ) ||
        !(textarea.value.trim() || material.askAttachments?.length || material.askSelection);
      selected.disabled =
        material.captureAvailable === false ||
        Boolean(material.controls?.paused || busy) ||
        !authorized.checked;
      attach.disabled = selected.disabled || (material.askAttachments?.length ?? 0) >= 3;
      for (const control of attachments.querySelectorAll<HTMLButtonElement>('[data-remove]'))
        control.disabled = Boolean(material.controls?.paused || busy);
    }
    const attach = button('Attach screenshot', (control) => request(control, 'ask-attachment'));
    const selected = button('Attach selection', (control) => request(control, 'ask-selection'));
    const moreInput = document.createElement('details');
    moreInput.className = 'b13-input-tools';
    const moreLabel = document.createElement('summary');
    moreLabel.textContent = 'More input tools';
    const reviewPermissions = button('Review permissions', () => {
      moreInput.open = false;
      authorized.focus({ preventScroll: true });
    });
    const popupInput = button('Files and microphone in popup', (control) =>
      request(control, 'open-popup'),
    );
    moreInput.append(moreLabel, selected, reviewPermissions, popupInput);
    moreInput.addEventListener('toggle', () => {
      if (moreInput.open) (selected.disabled ? reviewPermissions : selected).focus();
    });
    moreInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && moreInput.open) {
        event.preventDefault();
        event.stopPropagation();
        moreInput.open = false;
        moreLabel.focus();
      }
    });
    const send = button('Send', submit);
    send.className = 'send-answer';
    const stop = button('Stop Generation', (control) => {
      const card =
        created.current.live?.cards.find(
          ({ status, source }) =>
            status === 'streaming' && (source === 'ask' || source === 'on-demand'),
        ) ?? created.current.live?.cards.find(({ status }) => status === 'streaming');
      if (card) request(control, { type: 'stop', answerId: card.id });
    });
    function reviewConsent() {
      feedback.textContent = 'Open the extension popup to review consent and generate an answer.';
    }
    const generate = button('Generate Answer', (control) => {
      if (!authorized.checked) {
        reviewConsent();
        return;
      }
      request(control, { type: 'generate', authorizedUse: true });
    });
    generate.className = 'primary';
    stop.className = 'quiet b13-stop';
    const modeLabel = document.createElement('label');
    modeLabel.textContent = 'Answer mode';
    modeLabel.htmlFor = 'b13-answer-mode';
    const mode = document.createElement('select');
    mode.id = 'b13-answer-mode';
    mode.setAttribute('aria-label', 'Answer mode');
    for (const [value, label] of [
      ['automatic', 'Automatic'],
      ['on-demand', 'On-demand'],
    ] as const) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      mode.append(option);
    }
    mode.addEventListener('change', () => {
      request(mode, {
        type: 'answer-preferences',
        preferences: {
          length: 'balanced',
          tone: 'professional',
          language: '',
          programmingLanguage: '',
          ...created.current.controls?.answerPreferences,
          mode: mode.value,
        },
      });
    });
    authorized.addEventListener('change', updateSend);
    function publishDraft() {
      if (!created.current.visible || !created.current.session) return;
      textarea.style.height = 'auto';
      textarea.style.height = Math.min(98, Math.max(26, textarea.scrollHeight)) + 'px';
      updateSend();
      void chrome.runtime
        .sendMessage({
          target: 'meeting-overlay',
          session: created.current.session,
          action: { type: 'ask-draft', draft: textarea.value },
        })
        .catch(() => {});
    }
    function setDraft(text: string) {
      textarea.value = text;
      publishDraft();
    }
    function restoreDraft(text: string) {
      textarea.value = text;
      textarea.style.height = 'auto';
      updateSend();
    }
    function clearSensitive() {
      submitted = undefined;
      textarea.value = '';
      authorized.checked = false;
      summary.replaceChildren(makeIcon('message'), 'Ask AI', makeIcon('chevron'));
      questionPreview.textContent = '';
      questionPreview.hidden = true;
      status.textContent = '';
      captureStatus.textContent = '';
      audioStatus.replaceChildren();
      videoStatus.replaceChildren();
      feedCount.textContent = '';
      selectedAnswer = displayedAnswer = undefined;
      scroll.answers.top = scroll.transcript.top = 0;
      scroll.answers.following = scroll.transcript.following = true;
      moreInput.open = false;
      updateSend();
    }
    textarea.addEventListener('input', publishDraft);
    composer.addEventListener('toggle', () => {
      if (!composer.open) {
        moreInput.open = false;
        attachmentPreview.hidden = true;
      } else {
        textarea.style.height = 'auto';
        textarea.style.height = Math.min(98, Math.max(26, textarea.scrollHeight)) + 'px';
      }
      updateSend();
    });
    composer.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (
        event.target !== textarea ||
        event.key !== 'Enter' ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      event.preventDefault();
      submit(send);
    });
    actions.append(attach, moreInput, send);
    composer.append(summary, attachments, attachmentPreview, textarea, consent, actions);
    function selectFeed(showTranscript: boolean) {
      created.showingTranscript = showTranscript;
      transcriptButton.setAttribute('aria-pressed', String(showTranscript));
      answersButton.setAttribute('aria-pressed', String(!showTranscript));
      transcript.hidden = created.collapsed || !showTranscript;
      body.hidden = created.collapsed || showTranscript;
      refreshNavigation();
      restoreScroll();
      (showTranscript ? transcript : body).focus({ preventScroll: true });
    }
    const transcriptButton = button('Transcript', () => selectFeed(true));
    const answersButton = button('Answers', () => selectFeed(false));
    answersButton.hidden = true;
    transcriptButton.setAttribute('aria-pressed', 'false');
    answersButton.setAttribute('aria-pressed', 'true');
    const copyTranscript = button('Copy transcript', () => {
      const entries = created.current.live?.conversation?.entries ?? [];
      const text = entries
        .filter((entry) => entry.final)
        .map((entry) => entry.text)
        .join('\n');
      if (!text) return;
      void navigator.clipboard.writeText(text).then(
        () => {
          feedback.textContent = 'Transcript copied.';
        },
        () => {
          feedback.textContent = 'Could not copy transcript.';
        },
      );
    });
    copyTranscript.hidden = true;
    transcript.append(copyTranscript);
    const scroll = {
      answers: { top: 0, following: true },
      transcript: { top: 0, following: true },
    };
    let selectedAnswer: string | undefined;
    let displayedAnswer: string | undefined;
    function orderedCards() {
      return [...(created.current.live?.cards ?? [])].sort((a, b) => b.createdAt - a.createdAt);
    }
    function navigate(delta: number) {
      const cards = orderedCards();
      const index = Math.max(0, cards.findIndex(({ id }) => id === displayedAnswer));
      const nextIndex = Math.max(0, Math.min(cards.length - 1, index + delta));
      selectedAnswer = nextIndex === 0 ? undefined : cards[nextIndex]?.id;
      displayedAnswer = undefined;
      scroll.answers.top = 0;
      scroll.answers.following = true;
      refreshNavigation();
      restoreScroll();
    }
    const previous = button('‹', () => navigate(1));
    previous.className = 'history-arrow';
    previous.setAttribute('aria-label', 'Previous answer');
    previous.title = 'Previous answer';
    const next = button('›', () => navigate(-1));
    next.className = 'history-arrow';
    next.setAttribute('aria-label', 'Next answer');
    next.title = 'Next answer';
    let copyTimer: ReturnType<typeof setTimeout> | undefined;
    const copyCurrent = button('Copy', () => {
      const card = orderedCards().find(({ id }) => id === displayedAnswer);
      if (!card?.text) return;
      void navigator.clipboard.writeText(card.text).then(
        () => {
          setIcon(copyCurrent, 'check', 'Answer copied');
          clearTimeout(copyTimer);
          copyTimer = setTimeout(() => setIcon(copyCurrent, 'copy', 'Copy current answer'), 1500);
        },
        () => {
          feedback.textContent = 'Could not copy this answer.';
        },
      );
    });
    setIcon(copyCurrent, 'copy', 'Copy current answer');
    copyCurrent.classList.add('copy-current');
    function refreshNavigation() {
      const cards = orderedCards();
      if (selectedAnswer && !cards.some(({ id }) => id === selectedAnswer))
        selectedAnswer = undefined;
      if (
        !selectedAnswer &&
        displayedAnswer &&
        displayedAnswer !== cards[0]?.id &&
        !scroll.answers.following &&
        cards.some(({ id }) => id === displayedAnswer)
      )
        selectedAnswer = displayedAnswer;
      const index = Math.max(0, cards.findIndex(({ id }) => id === selectedAnswer));
      const card = cards[index];
      displayedAnswer = card?.id;
      for (const article of body.querySelectorAll<HTMLElement>('article[data-card]'))
        article.hidden = article.dataset.card !== displayedAnswer;
      const isTranscript = created.showingTranscript;
      answersButton.hidden = transcriptButton.hidden = true;
      previous.hidden = next.hidden = feedCount.hidden = isTranscript || cards.length < 2;
      copyCurrent.hidden = isTranscript || !card?.text;
      feedHeader.hidden = cards.length < 2 && !card?.text;
      previous.disabled = index >= cards.length - 1;
      next.disabled = index === 0;
      copyCurrent.disabled = !card?.text;
      feedCount.textContent = isTranscript
        ? (created.current.live?.conversation?.entries.length ?? 0) + ' entries'
        : cards.length
          ? cards.length - index + ' / ' + cards.length
          : '0 answers';
      if (created.playback && created.playback.id !== displayedAnswer)
        created.playback.stop();
    }
    function restoreScroll() {
      if (created.collapsed || !created.current.visible) return;
      const feed = created.showingTranscript ? transcript : body;
      const state = created.showingTranscript ? scroll.transcript : scroll.answers;
      feed.scrollTop = state.following
        ? created.showingTranscript
          ? feed.scrollHeight
          : 0
        : state.top;
      jump.hidden = created.showingTranscript
        ? feed.scrollHeight - feed.clientHeight - feed.scrollTop < 28
        : !selectedAnswer;
    }
    const jump = button('Latest', () => {
      const state = created.showingTranscript ? scroll.transcript : scroll.answers;
      state.following = true;
      if (!created.showingTranscript) {
        selectedAnswer = displayedAnswer = undefined;
        refreshNavigation();
      }
      restoreScroll();
      (created.showingTranscript ? transcript : body).focus({ preventScroll: true });
    });
    jump.setAttribute('aria-label', 'Jump to latest');
    jump.title = 'Jump to latest';
    jump.hidden = true;
    for (const [feed, state] of [
      [body, scroll.answers],
      [transcript, scroll.transcript],
    ] as const) {
      feed.addEventListener('scroll', () => {
        if (created.collapsed || feed.hidden || !created.current.visible) return;
        state.top = feed.scrollTop;
        state.following =
          feed === transcript
            ? feed.scrollHeight - feed.clientHeight - feed.scrollTop < 28
            : feed.scrollTop < 12;
        jump.hidden = feed === transcript ? state.following : !selectedAnswer;
      });
    }

    function viewport(): Bounds {
      const visible = window.visualViewport;
      return {
        x: visible?.offsetLeft ?? 0,
        y: visible?.offsetTop ?? 0,
        width: visible?.width ?? innerWidth,
        height: visible?.height ?? innerHeight,
      };
    }
    function bounds(): Bounds {
      const screen = viewport();
      const size = created.prefs?.overlaySize;
      const width = Math.max(
        1,
        Math.min(screen.width - 24, size === 'compact' ? 300 : size === 'large' ? 480 : 360),
      );
      return scope.shadowMindGeometry ?? {
        x: screen.x + screen.width - width - 12,
        y: screen.y + 12,
        width,
        height: 440,
      };
    }
    function clamp(box: Bounds): Bounds {
      const screen = viewport();
      const width = Math.min(Math.max(Math.min(screen.width, 280), box.width), 600, screen.width);
      // Keep enough room for an answer even when the panel is dragged down.
      const minHeight = Math.min(180, screen.height);
      return {
        x: Math.max(screen.x, Math.min(screen.x + screen.width - width, box.x)),
        y: Math.max(screen.y, Math.min(screen.y + screen.height - minHeight, box.y)),
        width,
        height: 440,
      };
    }
    function fit() {
      const box = clamp(bounds());
      const screen = viewport();
      if (created.collapsed) {
        const width = Math.min(box.width, 280);
        box.x += box.width - width;
        box.width = width;
      }
      for (const [key, value] of Object.entries({ width: box.width, left: box.x, top: box.y })) {
        if (host.style.getPropertyValue(key) !== `${value}px`)
          host.style.setProperty(key, `${value}px`, 'important');
      }
      section.dataset.narrow = String(box.width < 340);
      host.style.setProperty('height', 'auto', 'important');
      const cap = Math.max(1, Math.min(440, screen.y + screen.height - box.y));
      host.style.setProperty('max-height', `${cap}px`, 'important');
      section.style.maxHeight = `${cap}px`;
    }
    function saveGeometry() {
      if (!created.current.visible || !created.current.session || !scope.shadowMindGeometry) return;
      const { x, y, width } = scope.shadowMindGeometry;
      // Persist presentation preferences only, never session content or page URL.
      void chrome.runtime
        .sendMessage({
          target: 'meeting-overlay',
          session: created.current.session,
          action: 'save-geometry',
          geometry: {
            x,
            y,
            width: Math.max(280, width),
            overlaySize: created.prefs?.overlaySize ?? 'medium',
            overlayReset: created.current.overlayReset,
          },
        })
        .catch(() => {});
    }
    function adjust(control: HTMLElement, mode: 'move' | 'resize') {
      control.classList.add(mode);
      control.title =
        mode === 'move'
          ? 'Drag header to move, or focus and use arrow keys'
          : 'Resize width using the pointer or left and right arrow keys';
      function update(start: Bounds, dx: number, dy: number) {
        maskPrevious(host);
        scope.shadowMindGeometry = clamp(
          mode === 'move'
            ? { ...start, x: start.x + dx, y: start.y + dy }
            : { ...start, width: start.width + dx },
        );
        fit();
        restoreScroll();
      }
      let pointer: { id: number; x: number; y: number; box: Bounds } | undefined;
      control.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        if (mode === 'move' && event.target instanceof Element && event.target.closest('button'))
          return;
        pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, box: clamp(bounds()) };
        control.setPointerCapture(event.pointerId);
        control.focus({ preventScroll: true });
        event.preventDefault();
      });
      control.addEventListener('pointermove', (event) => {
        if (pointer?.id === event.pointerId)
          update(pointer.box, event.clientX - pointer.x, event.clientY - pointer.y);
      });
      control.addEventListener('lostpointercapture', () => {
        if (pointer) saveGeometry();
        pointer = undefined;
      });
      control.addEventListener('keydown', (event) => {
        if (event.target !== control) return;
        const dx = event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16 : 0;
        const dy =
          mode === 'move'
            ? event.key === 'ArrowUp'
              ? -16
              : event.key === 'ArrowDown'
                ? 16
                : 0
            : 0;
        if (!dx && !dy) return;
        event.preventDefault();
        event.stopPropagation();
        update(clamp(bounds()), dx, dy);
        saveGeometry();
      });
    }

    const observer = new MutationObserver(() => {
      if (host.isConnected) return;
      created.dispose();
      delete scope.shadowMindPanel;
      void chrome.runtime
        .sendMessage({
          target: 'meeting-overlay',
          session: created.current.session,
          action: 'close',
        })
        .catch(() => {});
    });
    const openPopup = button('Open popup', (control) => request(control, 'open-popup'));
    const end = button('End session', () => {
      endConfirm.hidden = false;
      cancelEnd.focus();
    });
    end.className = 'quiet danger-text';
    const endConfirm = document.createElement('div');
    endConfirm.className = 'b13-confirm';
    endConfirm.hidden = true;
    endConfirm.setAttribute('role', 'group');
    endConfirm.setAttribute('aria-label', 'Confirm end session');
    const endTitle = document.createElement('strong');
    endTitle.textContent = 'End session?';
    const endCopy = document.createElement('p');
    endCopy.textContent = 'Capture will stop and connected viewers will disconnect.';
    const cancelEnd = button('Cancel', () => {
      endConfirm.hidden = true;
      end.focus();
    });
    const confirmEnd = button('End session', (control) => request(control, 'end-session'));
    confirmEnd.setAttribute('aria-label', 'Confirm end session');
    confirmEnd.className = 'danger';
    endConfirm.append(endTitle, endCopy, cancelEnd, confirmEnd);
    endConfirm.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        endConfirm.hidden = true;
        end.focus();
      }
    });
    const created: Panel = {
      host,
      body,
      transcript,
      showingTranscript: false,
      transcriptButton,
      feedCount,
      toolsRow,
      feedHeader,
      endConfirm,
      attachmentPreview,
      setDraft,
      restoreDraft,
      clearSensitive,
      questionPreview,
      section,
      status,
      captureStatus,
      audioStatus,
      videoStatus,
      feedback,
      screenshot,
      composer,
      textarea,
      send,
      stop,
      generate,
      mode,
      attach,
      selected,
      authorized,
      attachments,
      focus: 0,
      request,
      updateSend,
      settleAsk,
      restoreScroll,
      refreshNavigation,
      current: data,
      analyze,
      pause,
      audio,
      video,
      jump,
      prefs: data.appearance,
      collapsed: false,
      expanded: Boolean(scope.shadowMindExpanded),
      clearExpansion,
      setCollapsed,
      fit,
      dispose: () => {
        clearTimeout(copyTimer);
        created.playback?.stop();
        observer.disconnect();
        window.removeEventListener('resize', fit);
        window.visualViewport?.removeEventListener('resize', fit);
        window.visualViewport?.removeEventListener('scroll', fit);
      },
    };
    header.tabIndex = 0;
    adjust(header, 'move');
    adjust(resize, 'resize');
    const mark = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    mark.setAttribute('class', 'brand-mark');
    mark.setAttribute('viewBox', '0 0 64 64');
    mark.setAttribute('aria-hidden', 'true');
    const markBackground = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    for (const [key, value] of Object.entries({
      width: '64',
      height: '64',
      rx: '18',
      fill: '#f1f1f2',
    }))
      markBackground.setAttribute(key, value);
    const markPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    markPath.setAttribute('d', 'M32 12 52 32 32 52 12 32Z M32 22 22 32 32 42 42 32Z');
    markPath.setAttribute('fill', '#242425');
    markPath.setAttribute('fill-rule', 'evenodd');
    mark.append(markBackground, markPath);
    header.append(mark, title, captureStatus, pause, minimize, close);
    toolsRow.append(sessionTools);
    const screenshotAttachment = button('Screenshot attachment', () => {
      composer.open = true;
      if (!authorized.checked) reviewConsent();
      else if (!attach.disabled) attach.click();
      else feedback.textContent = 'Review the attachment limit or wait for the current answer.';
    });
    screenshotAttachment.prepend(makeIcon('attachment'), ' ');
    reset.prepend(makeIcon('refresh'), ' ');
    reset.className = 'quiet';
    nav.append(audio, video, analyze, screenshotAttachment, screenshot, modeLabel, mode, reset);
    feedHeader.append(previous, feedCount, next, jump, copyCurrent);
    footer.append(openPopup, end);
    openPopup.className = 'quiet';
    openPopup.prepend(makeIcon('overlay'), ' ');
    questionRow.append(questionPreview, generate);
    feedPanel.append(body, feedHeader);
    content.append(status, feedback, questionRow, feedPanel, stop);
    section.append(header, content, resize);
    header.setAttribute('aria-label', 'Move overlay with arrow keys');
    root.append(style, section);
    document.documentElement.append(host);
    observer.observe(document.documentElement, { childList: true });
    window.addEventListener('resize', fit);
    window.visualViewport?.addEventListener('resize', fit);
    window.visualViewport?.addEventListener('scroll', fit);
    panel = created;
    scope.shadowMindPanel = panel;
  }
  if (
    scope.shadowMindOverlaySize !== data.appearance?.overlaySize ||
    scope.shadowMindOverlayReset !== data.overlayReset
  ) {
    maskPrevious(panel.host);
    delete scope.shadowMindGeometry;
    panel.clearExpansion();
  }
  scope.shadowMindOverlayReset = data.overlayReset;
  scope.shadowMindOverlaySize = data.appearance?.overlaySize;
  if (!scope.shadowMindGeometry && data.overlayGeometry)
    scope.shadowMindGeometry = { ...data.overlayGeometry, height: 440 };
  panel.prefs = data.appearance;
  panel.section.dataset.theme = 'dark';
  panel.section.dataset.answerSize = data.appearance?.answerSize ?? 'medium';
  panel.section.style.setProperty(
    '--overlay-opacity',
    String((data.appearance?.overlayOpacity ?? 85) / 100),
  );
  if (!data.visible) maskPrevious(panel.host);
  panel.host.style.setProperty('display', data.visible ? 'block' : 'none', 'important');
  const wasVisible = panel.current.visible;
  panel.current = data;
  if (!data.visible) {
    panel.playback?.stop();
    panel.body.replaceChildren();
    for (const element of panel.transcript.querySelectorAll('.transcript-row')) element.remove();
    const copy = panel.transcript.querySelector('button');
    if (copy) copy.hidden = true;
    panel.feedback.textContent = '';
    panel.attachmentPreview.replaceChildren();
    panel.attachmentPreview.hidden = true;
    panel.attachments.replaceChildren();
    delete panel.attachments.dataset.items;
    panel.endConfirm.hidden = true;
    panel.clearSensitive();
    return true;
  }
  if (!wasVisible) panel.restoreDraft(data.askDraft ?? '');
  panel.fit();
  panel.settleAsk();
  const audioBlocked = data.audio || data.controls?.audio === 'authorization';
  if (audioBlocked) panel.playback?.stop();
  const paused = Boolean(data.controls?.paused);
  panel.mode.value = data.controls?.answerPreferences?.mode ?? 'automatic';
  panel.mode.disabled = paused || panel.mode.getAttribute('aria-busy') === 'true';
  // On-demand generation is initiated in the popup, not from the reader.
  panel.generate.hidden = true;
  panel.generate.disabled =
    paused ||
    !data.live?.conversation?.candidate ||
    Boolean(data.live?.cards.some(({ status }) => status === 'streaming'));
  panel.feedCount.textContent = panel.showingTranscript
    ? (data.live?.conversation?.entries.length ?? 0) + ' entries'
    : (data.live?.cards.length ?? 0) + ' answers';
  panel.stop.hidden = !data.live?.cards.some(({ status }) => status === 'streaming');
  panel.updateSend();
  const attachmentKey = JSON.stringify([
    data.askSelection ?? false,
    (data.askAttachments ?? []).map(({ id }) => id),
  ]);
  if (panel.attachments.dataset.items !== attachmentKey) {
    panel.attachments.dataset.items = attachmentKey;
    panel.attachments.replaceChildren();
    panel.attachmentPreview.replaceChildren();
    panel.attachmentPreview.hidden = true;
    for (const [index, item] of (data.askAttachments ?? []).entries()) {
      const img = document.createElement('img');
      img.src = item.thumbnail;
      img.alt = `Screenshot attachment ${index + 1}`;
      const itemView = document.createElement('span');
      itemView.className = 'b13-chip';
      const preview = document.createElement('button');
      preview.type = 'button';
      preview.setAttribute('aria-label', 'Preview screenshot ' + (index + 1));
      preview.append(img);
      preview.addEventListener('click', () => {
        const enlarged = img.cloneNode(true) as HTMLImageElement;
        const label = document.createElement('small');
        label.textContent = 'Screenshot thumbnail · Review full image in the popup';
        const close = document.createElement('button');
        close.type = 'button';
        close.textContent = 'Close preview';
        close.addEventListener('click', () => {
          panel!.attachmentPreview.hidden = true;
          preview.focus();
        });
        panel!.attachmentPreview.replaceChildren(label, enlarged, close);
        panel!.attachmentPreview.hidden = false;
        close.focus();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove screenshot ${index + 1}`);
      remove.addEventListener('click', () =>
        panel!.request(remove, { type: 'remove-ask-attachment', id: item.id }),
      );
      remove.dataset.remove = 'true';
      itemView.append(preview, remove);
      panel.attachments.append(itemView);
    }
    if (data.askSelection) {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.textContent = 'Remove selection';
      clear.dataset.remove = 'true';
      clear.addEventListener('click', () => panel!.request(clear, 'clear-selection'));
      panel.attachments.append('Selected text attached ', clear);
    }
  }
  panel.updateSend();
  // Ask AI lives in the toolbar popup; focus requests must not expand this reader.
  const conversation = data.live?.conversation;
  const candidate = panel.mode.value === 'on-demand' ? conversation?.candidate?.text : undefined;
  panel.questionPreview.textContent = candidate
    ? `${candidate} · Generate from the extension popup.`
    : '';
  panel.questionPreview.hidden = !candidate;
  const transcriptEntries = conversation?.entries ?? [];
  const transcript = panel.transcript;
  const rows = new Map(
    [...transcript.querySelectorAll<HTMLElement>('.transcript-row')].map((row) => [
      row.dataset.id,
      row,
    ]),
  );
  const current = new Set(transcriptEntries.map(({ id }) => id));
  for (const [id, row] of rows) if (!id || !current.has(id)) row.remove();
  const copyTranscript = transcript.querySelector('button');
  if (copyTranscript) copyTranscript.hidden = !transcriptEntries.some(({ final }) => final);
  for (const [index, entry] of transcriptEntries.entries()) {
    const row = rows.get(entry.id) ?? document.createElement('div');
    if (!row.parentElement) {
      row.className = 'transcript-row';
      row.dataset.id = entry.id;
      row.append(document.createElement('small'), document.createElement('p'));
    }
    const reading = new Date(entry.timestamp).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    });
    const source =
      entry.source === 'caption'
        ? 'Meeting captions'
        : entry.source === 'voice'
          ? 'Voice question'
          : 'Tab audio';
    const metadata = [
      reading,
      source,
      entry.speaker === 'you' ? 'You' : 'Unknown speaker',
      entry.question ? 'Question' : '',
      entry.final ? '' : 'Interim',
    ]
      .filter(Boolean)
      .join(' · ');
    if (row.firstElementChild!.textContent !== metadata)
      row.firstElementChild!.textContent = metadata;
    const content = row.lastElementChild as HTMLElement;
    if (content.textContent !== entry.text) content.textContent = entry.text;
    content.dir = 'auto';
    content.style.fontStyle = entry.final ? 'normal' : 'italic';
    if (transcript.children[index + 1] !== row)
      transcript.insertBefore(row, transcript.children[index + 1] ?? null);
  }
  const status = [
    ...(panel.showingTranscript && conversation?.transcription === 'transcribing'
      ? ['Transcribing…']
      : panel.showingTranscript && conversation?.transcription === 'unavailable'
        ? ['Transcription unavailable']
        : conversation?.waiting
          ? ['Waiting for question completion…']
          : []),
     ...(data.capturing
      ? ['Processing screenshot']
      : data.analyzing
        ? ['Analyzing input…']
        : data.notice
          ? [data.notice]
          : []),
  ].join(' · ');
  const captureStatus = paused
    ? 'Paused'
    : data.audio
      ? data.vision
        ? 'Audio + video'
        : 'Listening'
      : data.vision
        ? 'Video on'
        : 'Ready';
  panel.audioStatus.hidden = panel.videoStatus.hidden = paused;
  panel.audioStatus.textContent = `Audio ${data.audio ? 'on' : 'off'}`;
  panel.videoStatus.textContent = `Video ${data.vision ? 'on' : 'off'}`;
  if (panel.captureStatus.textContent !== captureStatus)
    panel.captureStatus.textContent = captureStatus;
  panel.captureStatus.dataset.paused = String(paused);
  panel.captureStatus.dataset.idle = String(!data.audio && !data.vision && !paused);
  if (panel.status.textContent !== status) panel.status.textContent = status;
  panel.captureStatus.title = paused
    ? 'Capture paused'
    : `Audio ${data.audio ? 'on' : 'off'} · Video ${data.vision ? 'on' : 'off'}`;
  panel.captureStatus.setAttribute('aria-label', panel.captureStatus.title);
  panel.pause.hidden =
    !paused &&
    !data.audio &&
    !data.vision &&
    data.controls?.audio !== 'authorization' &&
    data.controls?.vision !== 'authorization';
  if (panel.pause.dataset.action !== (paused ? 'resume' : 'pause')) {
    panel.pause.replaceChildren();
    const pauseIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    pauseIcon.setAttribute('viewBox', '0 0 24 24');
    pauseIcon.setAttribute('fill', 'none');
    pauseIcon.setAttribute('stroke', 'currentColor');
    pauseIcon.setAttribute('stroke-width', '1.75');
    pauseIcon.setAttribute('aria-hidden', 'true');
    const pausePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pausePath.setAttribute('d', paused ? 'M8 5v14l11-7z' : 'M8 5v14M16 5v14');
    pauseIcon.append(pausePath);
    panel.pause.append(pauseIcon);
    panel.pause.setAttribute('aria-label', paused ? 'Resume session' : 'Pause session');
    panel.pause.title = paused ? 'Resume session' : 'Pause session';
  }
  panel.section.dataset.paused = String(paused);
  panel.pause.dataset.action = paused ? 'resume' : 'pause';
  for (const { button, label, active, state } of [
    { button: panel.audio, label: 'Audio', active: data.audio, state: data.controls?.audio },
    { button: panel.video, label: 'Video', active: data.vision, state: data.controls?.vision },
  ]) {
    button.disabled = paused;
    const pending = state === 'authorization';
    button.textContent = `${label} · ${active ? 'On' : pending ? 'Authorize' : 'Off'}`;
    button.dataset.pending = String(pending);
    button.setAttribute('aria-pressed', String(active));
  }
  const captureAvailable = data.captureAvailable !== false;
  panel.audio.disabled ||= !captureAvailable;
  panel.video.disabled ||= !captureAvailable;
  panel.screenshot.disabled = !captureAvailable || paused || !data.vision || data.capturing;
  panel.screenshot.textContent = 'Analyze video frame';
  panel.analyze.textContent = data.analysisAllowed
    ? 'Analyze screenshot'
    : 'Authorize screenshot analysis';
  panel.analyze.disabled = !captureAvailable || paused || Boolean(data.analyzing);
  panel.attach.disabled ||= !captureAvailable;
  panel.selected.disabled ||= !captureAvailable;
  panel.analyze.title = data.analysisAllowed
    ? (data.shortcut ?? '')
    : 'Review on-demand analysis permission in the popup.';

  function appendMarkdown(parent: HTMLElement, nodes: AnswerNode[]) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        parent.append(document.createTextNode(node));
        continue;
      }
      const element = document.createElement(node.tag);
      if (node.className) element.className = node.className;
      if (element instanceof HTMLAnchorElement && node.href) {
        element.href = node.href;
        element.rel = 'noopener noreferrer';
        element.target = '_blank';
      }
      if (element.tagName === 'PRE') element.tabIndex = 0;
      appendMarkdown(element, node.children);
      if (element.tagName === 'PRE') {
        const block = document.createElement('div');
        block.className = 'b13-code';
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.textContent = 'Copy code';
        copy.setAttribute('aria-label', 'Copy code block');
        copy.addEventListener('click', () => {
          void navigator.clipboard.writeText(element.textContent ?? '').then(
            () => {
              panel!.feedback.textContent = 'Code copied.';
            },
            () => {
              panel!.feedback.textContent = 'Could not copy code.';
            },
          );
        });
        block.append(copy, element);
        parent.append(block);
      } else parent.append(element);
    }
  }
  const cards = [...(data.live?.cards ?? [])].sort((a, b) => b.createdAt - a.createdAt);
  const shown = new Set(cards.map(({ id }) => id));
  const entries = new Map<string, HTMLElement>();
  for (const child of Array.from(panel.body.children) as HTMLElement[]) {
    const id = child.dataset.card;
    if (id && shown.has(id)) entries.set(id, child);
    else {
      if (panel.playback?.id === id) panel.playback?.stop();
      child.remove();
    }
  }
  for (const [index, card] of cards.entries()) {
    const article = entries.get(card.id) ?? document.createElement('article');
    if (!entries.has(card.id)) {
      article.dataset.card = card.id;
      const meta = document.createElement('p');
      meta.className = 'meta';
      const answer = document.createElement('div');
      answer.className = 'markdown';
      const question = document.createElement('h2');
      question.dir = 'auto';
      answer.dir = 'auto';
      article.className = 'b13-answer';
      article.append(meta, question, answer);
    }
    const [meta, question, answer] = Array.from(article.children) as HTMLElement[];
    if (question!.textContent !== card.question) question!.textContent = card.question;
    const metadata = [
      new Date(card.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
      card.source ? (data.sourceLabels?.[card.source] ?? '') : '',
      card.attachmentCount && card.attachmentCount > 1 ? `${card.attachmentCount} attachments` : '',
      card.documentCount ? `${card.documentCount} documents` : '',
      card.parentId ? 'Answer variant' : '',
      card.knowledgeProfile ? `Context profile · ${card.knowledgeProfile.name}` : '',
      card.knowledgeUnavailable ? 'Knowledge library unavailable' : '',
      card.knowledgeContextChanged ? 'Profile or source excerpts changed' : '',
      card.status === 'streaming'
        ? 'Generating…'
        : card.status === 'failed'
          ? 'Answer unavailable'
          : card.status === 'cancelled'
            ? 'Answer interrupted'
            : '',
    ]
      .filter(Boolean)
      .join(' · ');
    if (meta!.textContent !== metadata) meta!.textContent = metadata;
    if (answer!.dataset.text !== card.text) {
      answer!.replaceChildren();
      const formatted = data.formattedAnswers?.[card.id];
      if (formatted) appendMarkdown(answer!, formatted);
      else answer!.textContent = card.text;
      answer!.dataset.text = card.text;
    }
    const sources = card.knowledgeSources ?? [];
    if (sources.length && !article.querySelector('.answer-sources')) {
      const details = document.createElement('details');
      details.className = 'answer-sources';
      const label = document.createElement('summary');
      label.textContent = `Sources (${sources.length})`;
      const list = document.createElement('ol');
      for (const source of sources) {
        const row = document.createElement('li');
        const name = document.createElement('strong');
        name.textContent = `${source.id} · ${source.name} · ${source.section}`;
        const excerpt = document.createElement('p');
        excerpt.dir = 'auto';
        excerpt.textContent = source.excerpt;
        row.append(name, excerpt);
        list.append(row);
      }
      details.append(label, list);
      article.append(details);
    } else if (!sources.length) article.querySelector('.answer-sources')?.remove();
    article.dataset.state = card.status;
    if (card.status !== 'completed') article.querySelector('.answer-actions')?.remove();
    if (card.status === 'failed' || card.status === 'cancelled') {
      if (!article.querySelector('.b13-retry')) {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'b13-retry';
        retry.dataset.retry = 'true';
        retry.textContent = 'Review question to retry';
        retry.addEventListener('click', () => {
          if (panel!.textarea.value.trim() || panel!.current.controls?.paused) return;
          panel!.composer.open = true;
          panel!.setDraft(card.question);
          panel!.textarea.focus({ preventScroll: true });
          panel!.feedback.textContent =
            'Review the question and any attachments before sending again.';
        });
        article.append(retry);
      }
    } else article.querySelector('.b13-retry')?.remove();
    if (card.status === 'completed' && !article.querySelector('.answer-actions')) {
      const actions = document.createElement('details');
      actions.className = 'answer-actions';
      const label = document.createElement('summary');
      label.textContent = 'Answer actions';
      actions.append(label);
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = 'Copy';
      copy.addEventListener('click', () => {
        void navigator.clipboard.writeText(card.text).then(
          () => {
            panel!.feedback.textContent = 'Copied.';
          },
          () => {
            panel!.feedback.textContent = 'Could not copy this answer.';
          },
        );
      });
      actions.append(copy);
      if (typeof speechSynthesis !== 'undefined' && card.text.trim()) {
        const play = document.createElement('button');
        const pauseVoice = document.createElement('button');
        const stopVoice = document.createElement('button');
        const voiceStatus = document.createElement('span');
        play.type = pauseVoice.type = stopVoice.type = 'button';
        play.textContent = 'Play answer';
        play.className = 'play-answer';
        pauseVoice.textContent = 'Pause playback';
        stopVoice.textContent = 'Stop playback';
        pauseVoice.hidden = stopVoice.hidden = true;
        voiceStatus.setAttribute('role', 'status');
        const current = panel;
        play.addEventListener('click', () => {
          if (current.current.audio || current.current.controls?.audio === 'authorization') return;
          let voices: SpeechSynthesisVoice[];
          try {
            voices = speechSynthesis.getVoices().filter(({ localService }) => localService);
          } catch {
            voiceStatus.textContent = 'Local speech playback is unavailable.';
            return;
          }
          const voice =
            voices.find(({ lang }) => lang === document.documentElement.lang) ?? voices[0];
          if (!voice) {
            voiceStatus.textContent = 'No local speech voice is available.';
            return;
          }
          current.playback?.stop();
          const utterance = new SpeechSynthesisUtterance(card.text);
          utterance.voice = voice;
          utterance.lang = voice.lang;
          const done = (message: string) => {
            if (current.playback?.stop !== stop) return;
            delete current.playback;
            pauseVoice.hidden = stopVoice.hidden = true;
            play.textContent = 'Play answer';
            voiceStatus.textContent = message;
          };
          const stop = () => {
            done('Playback stopped.');
            try {
              speechSynthesis.cancel();
            } catch {
              /* A failed speech engine must not prevent overlay teardown. */
            }
          };
          utterance.onend = () => done('Playback complete.');
          utterance.onerror = () => done('Playback is unavailable.');
          current.playback = { id: card.id, stop };
          pauseVoice.textContent = 'Pause playback';
          pauseVoice.hidden = stopVoice.hidden = false;
          play.textContent = 'Replay answer';
          voiceStatus.textContent = 'Playing answer.';
          try {
            speechSynthesis.speak(utterance);
          } catch {
            done('Playback is unavailable.');
          }
        });
        pauseVoice.addEventListener('click', () => {
          if (current.playback?.id !== card.id) return;
          if (speechSynthesis.paused) {
            speechSynthesis.resume();
            pauseVoice.textContent = 'Pause playback';
            voiceStatus.textContent = 'Playing answer.';
          } else {
            speechSynthesis.pause();
            pauseVoice.textContent = 'Resume playback';
            voiceStatus.textContent = 'Playback paused.';
          }
        });
        stopVoice.addEventListener('click', () => {
          if (current.playback?.id === card.id) current.playback.stop();
        });
        actions.append(play, pauseVoice, stopVoice, voiceStatus);
      }
      for (const [operation, label] of [
        ['regenerate', 'Regenerate'],
        ['shorten', 'Shorten'],
        ['expand', 'Expand'],
        ['simplify', 'Simplify'],
        ['explain', 'Explain further'],
      ]) {
        const control = document.createElement('button');
        control.type = 'button';
        control.textContent = label!;
        control.dataset.refine = 'true';
        control.addEventListener('click', () => {
          if (!panel!.authorized.checked) {
            panel!.composer.open = true;
            panel!.authorized.focus({ preventScroll: true });
            panel!.feedback.textContent =
              'Confirm consent in Ask AI before requesting AI assistance.';
            return;
          }
          panel!.request(control, {
            type: 'refine',
            answerId: card.id,
            operation,
            authorizedUse: true,
          });
        });
        actions.append(control);
      }
      article.append(actions);
    }
    const play = article.querySelector<HTMLButtonElement>('.play-answer');
    if (play) {
      play.disabled = audioBlocked;
      play.title = audioBlocked ? 'Turn session audio off before playing answers.' : '';
    }
    if (panel.body.children[index] !== article)
      panel.body.insertBefore(article, panel.body.children[index] ?? null);
  }
  if (!cards.length) {
    const empty = document.createElement('small');
    empty.className = 'empty-feed';
    empty.textContent = paused
      ? 'Session paused. Your answers will remain here.'
      : data.audio || data.vision
        ? 'Waiting for your next question…'
        : 'Ready. Ask AI from the extension popup.';
    panel.body.replaceChildren(empty);
  }
  panel.transcript.querySelector('.b13-transcript-empty')?.remove();
  if (!transcriptEntries.length) {
    const empty = document.createElement('small');
    empty.className = 'empty-feed b13-transcript-empty';
    empty.textContent = paused
      ? 'Session paused. Your transcript is preserved.'
      : 'No transcript yet. Authorized audio or captions will appear here.';
    panel.transcript.append(empty);
  }
  panel.updateSend();
  panel.refreshNavigation();
  panel.fit();
  panel.restoreScroll();
  return true;
}

export function meetingOverlayMask() {
  type Bounds = { x: number; y: number; width: number; height: number };
  const scope = globalThis as typeof globalThis & {
    shadowMindPanel?: { host: HTMLElement };
    shadowMindMaskUntil?: number;
    shadowMindLastRect?: Bounds;
  };
  const host = scope.shadowMindPanel?.host;
  const current = host?.style.display === 'block' ? host.getBoundingClientRect() : undefined;
  const previous =
    (scope.shadowMindMaskUntil ?? 0) >= performance.now() ? scope.shadowMindLastRect : undefined;
  const box = current ?? previous;
  if (!box || !innerWidth || !innerHeight) return null;
  const earlier = previous ?? box;
  const x = Math.max(0, Math.min(box.x, earlier.x) - 2);
  const y = Math.max(0, Math.min(box.y, earlier.y) - 2);
  const right = Math.min(innerWidth, Math.max(box.x + box.width, earlier.x + earlier.width) + 2);
  const bottom = Math.min(
    innerHeight,
    Math.max(box.y + box.height, earlier.y + earlier.height) + 2,
  );
  if (right <= x || bottom <= y) return null;
  return {
    x: x / innerWidth,
    y: y / innerHeight,
    width: (right - x) / innerWidth,
    height: (bottom - y) / innerHeight,
  };
}
