import { AnswerActions, AnswerSources, AnswerVoice, PopupAskIcon, useSingleAnswerReader } from '@shadow-mind/ui';
import type { AskRequest } from '@shadow-mind/ui';
import { liveSourceLabels } from '@shadow-mind/shared';
import { createElement, memo, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { answerMarkdown } from '@shadow-mind/shared/answer-markdown';
import type { AnswerNode } from '@shadow-mind/shared/answer-markdown';
import type { LiveSnapshot } from '@shadow-mind/shared';
import { ConnectedEmptyFeed, ConnectedIcon } from './ConnectedPopup';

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
  reader,
}: LiveSnapshot['cards'][number] & {
  request?: AskRequest | undefined;
  disabled?: boolean | undefined;
  audioBlocked?: boolean | undefined;
  onRetry?: ((question: string) => void) | undefined;
  reader?: { viewport: RefObject<HTMLDivElement | null>; navigation: ReactNode } | undefined;
}) {
  const date = new Date(createdAt);
  const meta = (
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
  );
  const actions = (
    <>{request && (
          <AnswerActions
            popupStyle
            compact={Boolean(reader)}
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
        )}</>
  );
  const content = (
    <>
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
    </>
  );
  if (reader) {
    return (
      <article className="b05-answer b07-answer" data-answer-id={id}>
        <div className="recent-scroll b07-answer-body" ref={reader.viewport} tabIndex={0} role="region" aria-label="Live answers">
          {content}
        </div>
        <div className="b07-answer-footer">
          {meta}
          <div className="b07-answer-controls">{request ? actions : text && <button className="quiet" type="button" aria-label="Copy answer" onClick={() => void navigator.clipboard.writeText(text).catch(() => {})}><PopupAskIcon name="copy" /></button>}{reader.navigation}</div>
        </div>
      </article>
    );
  }
  return (
    <li className="recent-answer b05-answer" data-answer-id={id}>
      <div className="b05-answer-top">{meta}{actions}</div>
      {content}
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


type ReaderProps = {
  live: LiveSnapshot | null;
  request?: AskRequest;
  disabled?: boolean;
  audioBlocked?: boolean;
  onRetry?: (question: string) => void;
};

// Selection is by immutable answer ID, not index: streamed updates and newly
// inserted answers must not replace an older answer while it is being read.
export function SingleAnswerReader({ live, request, disabled, audioBlocked, onRetry }: ReaderProps) {
  const { cards, index, card, unread, viewport, select } = useSingleAnswerReader(live);
  return (
    <section className="b07-reader" aria-label="Recent answers">
      <div className="b07-reader-heading">
        <span>{card ? index === 0 ? 'Latest answer' : 'Previous answer' : 'Answers'}</span>
        {unread && (
          <button className="quiet" type="button" aria-label="Jump to latest" onClick={() => select(0)}>
            New answer <ConnectedIcon name="up" />
          </button>
        )}
        {card && !unread && index > 0 && (
          <button className="quiet" type="button" aria-label="Jump to latest" onClick={() => select(0)}>Latest <ConnectedIcon name="up" /></button>
        )}
      </div>
      {card ? (
        <Answer
          key={card.id}
          {...card}
          request={request}
          disabled={Boolean(disabled || cards.some(({ status }) => status === 'streaming'))}
          audioBlocked={audioBlocked}
          onRetry={onRetry}
          reader={{ viewport, navigation: cards.length > 1 ? (
            <div className="b07-navigation" role="group" aria-label="Answer navigation">
              <span aria-live="polite" aria-label={`Answer ${index + 1} of ${cards.length}`}>
                {index + 1}/{cards.length}
              </span>
              <div className="b07-nav-buttons">
                <button type="button" aria-label="Newer answer" title="Newer answer" disabled={index === 0} onClick={() => select(index - 1)}><ConnectedIcon name="up" /></button>
                <button type="button" aria-label="Older answer" title="Older answer" disabled={index === cards.length - 1} onClick={() => select(index + 1)}><ConnectedIcon name="chevron" /></button>
              </div>
            </div>
          ) : null }}
        />
      ) : (
        <div className="b07-empty" role="region" aria-label="Live answers">
          <ConnectedEmptyFeed paused={Boolean(disabled)} />
        </div>
      )}
      {live?.historyTrimmed && <small className="b07-history-note">Older answers were trimmed from the live session.</small>}
    </section>
  );
}
