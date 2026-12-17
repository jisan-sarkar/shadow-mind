import { liveSourceLabels, providerIssueMessage } from '@shadow-mind/shared';
import { RealtimeRequestError } from '../../lib/realtime-error';
import { SessionManager } from '../../session/session-manager';
import type { AnswerNode } from '@shadow-mind/shared/answer-markdown';
import type { WorkerCommand, Reply } from '../../lib/messaging';

// Explicit integration flag; default off while backend rejects media events.
const enabled = import.meta.env.VITE_ENABLE_MEDIA === 'true';
const updates = new BroadcastChannel('shadow-mind-session');
const answers = new BroadcastChannel('shadow-mind-answers');
let badgeKey = '';
let overlayAnswers = new Map<string, { text: string; nodes: AnswerNode[] }>();
let indicator: Promise<boolean> = Promise.resolve(true);
const manager = new SessionManager(
  enabled,
  (status) => {
    updates.postMessage(status);
    const key = JSON.stringify([
      status.phase,
      status.outcome,
      status.capture,
      status.source,
      status.captionsActive,
      Boolean(status.controls?.paused),
      status.visionGrant,
      status.takingScreenshot,
      status.overlayReady,
    ]);
    if (badgeKey === key) return indicator;
    badgeKey = key;
    indicator = chrome.runtime
      .sendMessage({
        target: 'worker-status',
        phase: status.phase,
        outcome: status.outcome,
        paused: Boolean(status.controls?.paused),
        source: status.source,
        captionsActive: status.captionsActive,
        overlayReady: status.overlayReady,
        capture: status.capture,
        visionGrant: status.visionGrant,
        takingScreenshot: status.takingScreenshot,
      })
      .then((shown) => shown === true)
      .catch(() => false)
      .then((shown) => {
        if (!shown && badgeKey === key) badgeKey = '';
        return shown;
      });
    return indicator;
  },
  async ({ tabId, url, documentId }) => {
    const result = await chrome.runtime.sendMessage({
      target: 'read-visible-caption',
      tabId,
      url,
      documentId,
    });
    if (!result?.ok) throw new Error('Caption access ended');
    if (!Array.isArray(result.lines)) throw new Error('Caption access ended');
    return result.lines;
  },
  async (meeting) => {
    const reply = await chrome.runtime.sendMessage({ target: 'confirm-meeting', ...meeting });
    return reply?.ok === true;
  },
  {
    confirmOverlay: async (meeting) => {
      const reply = await chrome.runtime.sendMessage({ target: 'confirm-overlay', ...meeting });
      return reply?.ok === true;
    },
    render: async (meeting, data) => {
      const nextAnswers = new Map<string, { text: string; nodes: AnswerNode[] }>();
      if (data?.visible && data.live?.cards.length) {
        const { answerMarkdown } = await import('@shadow-mind/shared/answer-markdown');
        for (const { id, text } of data.live.cards) {
          const cached = overlayAnswers.get(id);
          nextAnswers.set(
            id,
            cached?.text === text ? cached : { text, nodes: answerMarkdown(text) },
          );
        }
      }
      overlayAnswers = nextAnswers;
      const formatted = data?.visible
        ? {
            ...data,
            sourceLabels: liveSourceLabels,
            formattedAnswers: Object.fromEntries(
              [...nextAnswers].map(([id, { nodes }]) => [id, nodes]),
            ),
          }
        : data && { ...data, live: null };
      return (
        (await chrome.runtime.sendMessage({
          target: 'render-overlay',
          meeting,
          data: formatted,
        })) === true
      );
    },
    openCompanion: async (code, invitation) =>
      (await chrome.runtime.sendMessage({ target: 'open-live-companion', code, invitation })) ===
      true,
    mask: async (meeting) => {
      const reply = await chrome.runtime.sendMessage({ target: 'overlay-mask', meeting });
      if (!reply?.ok) throw new Error('Meeting changed');
      return reply.mask;
    },
  },
  (session, live) => answers.postMessage({ session, live }),
);
chrome.runtime.onMessage.addListener((message, sender, respond: (reply: Reply) => void) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.tab ||
    (sender.url && sender.url !== chrome.runtime.getURL('background.js')) ||
    message?.target !== 'offscreen'
  )
    return false;
  const command = message.command as WorkerCommand;
  if (
    !command ||
    ![
      'status',
      'ask',
      'ask-shortcut',
      'dismiss-question',
      'allow-popup-ask',
      'forget-live-authorization',
      'ask-draft',
      'ask-focus',
      'clear-selection',
      'feed',
      'allow-analysis',
      'analysis-notice',
      'resume-prompt',
      'analysis-image',
      'analysis-selection',
      'attachment-preview',
      'attachment-remove',
      'attachment-submit',
      'toggle-overlay',
      'hide-overlay',
      'create',
      'knowledge-profile',
      'prepare-capture',
      'start',
      'frame',
      'caption',
      'start-captions',
      'pause',
      'end',
      'validate',
      'renew',
      'tab-gone',
      'vision',
      'submit-image',
      'profile',
      'control',
      'open-companion',
      'open-workspace',
      'overlay-ready',
      'refresh-overlay',
      'overlay-action',
      'capture-answer',
      'prepare-live',
      'start-live',
      'cancel-live',
    ].includes(command.type)
  )
    return false;
  const ask =
    command.type === 'ask'
      ? manager.ask(
          command.action,
          command.meeting,
          command.session,
          command.requirePopupAuthorization === true,
        )
      : command.type === 'ask-shortcut'
        ? manager.askShortcut(command.operation, command.session)
        : undefined;
  const task =
    ask?.then((result) => ({ status: manager.status, ...result })) ??
    manager.execute(command).then((status) => ({ status }));
  void task.then(
    async ({ status, ...result }) => {
      const inputs = command.type === 'prepare-live' ? manager.preparedInputs : undefined;
      const preview =
        command.type === 'attachment-preview'
          ? await manager.attachmentPreview(command.id).catch(() => undefined)
          : undefined;
      respond({
        ok: true,
        ...result,
        ...(preview && { preview }),
        status,
        ...(inputs && { inputs }),
        ...(command.type === 'feed' && { live: manager.feed }),
      });
    },
    (error: unknown) =>
      respond({
        ok: false,
        ...(error instanceof RealtimeRequestError && error.providerIssue
          ? {
              message:
                (command.type === 'analysis-image' || command.type === 'attachment-submit') &&
                (error.providerIssue === 'disabled-capability' ||
                  error.providerIssue === 'model-unavailable')
                  ? 'Screenshot analysis requires a vision-capable model. Check AI Configuration in Settings.'
                  : providerIssueMessage[error.providerIssue],
              providerIssue: error.providerIssue,
            }
          : {
              message:
                error instanceof Error &&
                ([
                  'ask',
                  'ask-shortcut',
                  'dismiss-question',
                  'analysis-image',
                  'analysis-selection',
                  'attachment-submit',
                  'attachment-remove',
                  'allow-analysis',
                  'allow-popup-ask',
                  'forget-live-authorization',
                ].includes(command.type) ||
                  [
                    'Vision is busy. Wait briefly and try again.',
                    'Vision could not start. Check the session connection and try again.',
                    'Vision is busy. Wait briefly and share the image again.',
                    'Vision could not accept the screenshot. Check the tab and try again.',
                    'Capture authorization changed. Review permissions and try again.',
                    'Workspace unavailable',
                    'Overlay unavailable',
                    'End capture on the other tab first',
                    'Meeting changed',
                  ].includes(error.message))
                  ? error.message
                  : 'Could not start the action. Check the connection and permissions before trying again.',
            }),
      }),
  );
  return true;
});
window.addEventListener('pagehide', () => {
  manager.dispose();
  updates.close();
  answers.close();
});
