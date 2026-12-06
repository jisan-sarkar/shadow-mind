import { AnswerActions, AnswerSources, AnswerVoice, PopupAskIcon } from '@shadow-mind/ui';
import type { AskRequest } from '@shadow-mind/ui';
import { liveSourceLabels } from '@shadow-mind/shared';
import { createElement, memo, useLayoutEffect, useRef, useState } from 'react';
import { answerMarkdown } from '@shadow-mind/shared/answer-markdown';
import type { AnswerNode } from '@shadow-mind/shared/answer-markdown';
import type { LiveSnapshot } from '@shadow-mind/shared';
import { ConnectedEmptyFeed } from './ConnectedPopup';

function nodeText(node: AnswerNode): string {
  return typeof node === 'string' ? node : node.children.map(nodeText).join('');
}

function CodeBlock({ node }: { node: Exclude<AnswerNode, string> }) {
  const [notice, setNotice] = useState('');
  return (
    <div className="b05-code">
      <div>
        <span>Code</span>
        <button
          type="button"
          aria-label="Copy code block"
          title="Copy code"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(nodeText(node));
              setNotice('Copied.');
            } catch {
              setNotice('Could not copy code.');
            }
          }}
        >
          <PopupAskIcon name="copy" />
        </button>
      </div>
      <pre tabIndex={0}>{elements(node.children)}</pre>
      {notice && <small role="status">{notice}</small>}
    </div>
  );
}

function elements(nodes: AnswerNode[]) {
  return nodes.map((node, key): React.ReactNode => {
    if (typeof node === 'string') return node;
    if (node.tag === 'hr' || node.tag === 'br') return createElement(node.tag, { key });
    if (node.tag === 'pre') return <CodeBlock key={key} node={node} />;
    if (node.tag === 'table')
      return (
        <div key={key} className="b05-table" tabIndex={0} role="region" aria-label="Answer table">
          <table>{elements(node.children)}</table>
        </div>
      );
    return createElement(
      node.tag,
      {
        key,
        className: node.className,
        ...(node.href && { href: node.href, target: '_blank', rel: 'noopener noreferrer' }),
      },
      elements(node.children),
    );
  });
}

const Answer = memo(function Answer({
  id,
  question,
  text,
  createdAt,
  source,
  attachmentCount,
  status,
  documentCount,
  parentId,
  knowledgeProfile,
  knowledgeSources,
  knowledgeUnavailable,
  knowledgeContextChanged,
  request,
  disabled,
  audioBlocked,
  onRetry,
}: LiveSnapshot['cards'][number] & {
  request?: AskRequest | undefined;
  disabled?: boolean | undefined;
  audioBlocked?: boolean | undefined;
  onRetry?: ((question: string) => void) | undefined;
}) {
  const date = new Date(createdAt);
  return (
    <li className="recent-answer b05-answer" data-answer-id={id}>
      <div className="b05-answer-top">
        <p className={'answer-meta ' + (status === 'cancelled' ? 'interrupted' : status)}>
          {!Number.isNaN(date.getTime()) && (
            <time dateTime={date.toISOString()}>
              {date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </time>
          )}
          {source && <> · {liveSourceLabels[source]}</>}
          {attachmentCount && attachmentCount > 1 ? ` · ${attachmentCount} attachments` : ''}
          {documentCount ? ` · ${documentCount} document${documentCount === 1 ? '' : 's'}` : ''}
          {parentId && ' · Answer variant'}
          {status === 'streaming' && ' · Generating…'}
          {status === 'failed' && ' · Failed'}
          {status === 'cancelled' && ' · Interrupted'}
        </p>
        {request && (
          <AnswerActions
            popupStyle
            card={{ id, question, text, status, createdAt }}
            request={request}
            disabled={disabled}
            voice={
              status === 'completed' && (
                <AnswerVoice
                  text={text}
                  audioBlocked={Boolean(audioBlocked)}
                  summaryLabel="Play answer"
                />
              )
            }
          />
        )}
      </div>
      <h3 dir="auto">{question}</h3>
      {(text || status === 'streaming') && (
        <div className="markdown b05-markdown" dir="auto">
          {elements(answerMarkdown(text))}
          {status === 'streaming' && (
            <span className="b05-stream-cursor" aria-hidden="true">
              ▍
            </span>
          )}
        </div>
      )}
      {status === 'failed' && (
        <>
          <div className="b05-answer-error" role="status">
            <PopupAskIcon name="info" />
            <span>Generation failed. Your question is preserved.</span>
          </div>
          {onRetry && (
            <button
              className="b05-retry"
              type="button"
              disabled={disabled}
              onClick={() => onRetry(question)}
            >
              <PopupAskIcon name="refresh" /> Retry answer
            </button>
          )}
        </>
      )}
      {status === 'cancelled' && (
        <div className="b05-interrupted">Generation stopped · Partial answer preserved.</div>
      )}
      <AnswerSources
        profile={knowledgeProfile}
        sources={knowledgeSources}
        unavailable={knowledgeUnavailable}
        changed={knowledgeContextChanged}
        open={(id) =>
          void chrome.tabs
            .create({
              url: chrome.runtime.getURL('options.html') + '#knowledge-document=' + id,
            })
            .catch(() => {})
        }
      />
      {!request && status === 'completed' && (
        <AnswerVoice text={text} audioBlocked={Boolean(audioBlocked)} />
      )}
    </li>
  );
});

export default function RecentAnswers({
  live,
  request,
  disabled,
  audioBlocked,
  onRetry,
}: {
  live: LiveSnapshot | null;
  request?: AskRequest;
  disabled?: boolean;
  audioBlocked?: boolean;
  onRetry?: (question: string) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [atLatest, setAtLatest] = useState(true);
  const anchor = useRef<{ id: string; offset: number } | undefined>(undefined);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !element.clientHeight) return;
    if (atLatest) {
      element.scrollTop = 0;
      return;
    }
    const saved = anchor.current;
    const card =
      saved &&
      Array.from(element.querySelectorAll<HTMLElement>('[data-answer-id]')).find(
        (item) => item.dataset.answerId === saved.id,
      );
    if (saved && card)
      element.scrollTop +=
        card.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.offset;
  }, [live, atLatest]);

  return (
    <section className="recent-answers" aria-label="Recent answers">
      <div className="row b05-feed-row">
        {!atLatest && (
          <button
            className="quiet b05-jump"
            aria-label="Jump to latest"
            onClick={() => {
              setAtLatest(true);
              if (viewport.current) viewport.current.scrollTop = 0;
              viewport.current?.focus({ preventScroll: true });
            }}
          >
            <PopupAskIcon name="jump" /> Latest
          </button>
        )}
      </div>
      <div
        className="recent-scroll"
        tabIndex={0}
        role="region"
        aria-label="Live answers"
        ref={viewport}
        onScroll={({ currentTarget }) => {
          if (currentTarget.clientHeight === 0) return;
          const latest = currentTarget.scrollTop < 12;
          setAtLatest(latest);
          const top = currentTarget.getBoundingClientRect().top;
          const card = Array.from(
            currentTarget.querySelectorAll<HTMLElement>('[data-answer-id]'),
          ).find((item) => item.getBoundingClientRect().bottom > top);
          anchor.current =
            !latest && card?.dataset.answerId
              ? { id: card.dataset.answerId, offset: card.getBoundingClientRect().top - top }
              : undefined;
        }}
      >
        {live?.cards.length ? (
          <ol>
            {[...live.cards]
              .sort((a, b) => b.createdAt - a.createdAt)
              .map((card) => (
                <Answer
                  key={card.id}
                  {...card}
                  request={request}
                  disabled={Boolean(
                    disabled || live.cards.some((item) => item.status === 'streaming'),
                  )}
                  audioBlocked={audioBlocked}
                  onRetry={onRetry}
                />
              ))}
          </ol>
        ) : (
          <ConnectedEmptyFeed paused={Boolean(disabled)} />
        )}
      </div>
    </section>
  );
}
