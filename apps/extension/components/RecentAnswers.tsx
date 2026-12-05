import { AnswerActions, AnswerSources, AnswerVoice } from '@shadow-mind/ui';
import type { AskRequest } from '@shadow-mind/ui';
import { liveSourceLabels } from '@shadow-mind/shared';
import { createElement, memo, useLayoutEffect, useRef, useState } from 'react';
import { answerMarkdown } from '@shadow-mind/shared/answer-markdown';
import type { AnswerNode } from '@shadow-mind/shared/answer-markdown';
import type { LiveSnapshot } from '@shadow-mind/shared';

function elements(nodes: AnswerNode[]) {
  return nodes.map((node, key): React.ReactNode => {
    if (typeof node === 'string') return node;
    if (node.tag === 'hr' || node.tag === 'br') return createElement(node.tag, { key });
    return createElement(
      node.tag,
      {
        key,
        className: node.className,
        ...(node.href && { href: node.href, target: '_blank', rel: 'noopener noreferrer' }),
        ...(node.tag === 'pre' && { tabIndex: 0 }),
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
}: LiveSnapshot['cards'][number] & {
  request?: AskRequest | undefined;
  disabled?: boolean | undefined;
  audioBlocked?: boolean | undefined;
}) {
  const date = new Date(createdAt);
  return (
    <li className="recent-answer">
      <p className="answer-meta">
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
        {status === 'failed' && ' · Answer unavailable'}
        {status === 'cancelled' && ' · Answer interrupted'}
      </p>
      <h3 dir="auto">{question}</h3>
      {text && (
        <div className="markdown" dir="auto">
          {elements(answerMarkdown(text))}
        </div>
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
      {(request || status === 'completed') && (
        <details className="popup-answer-actions">
          <summary>Answer actions</summary>
          {request && (
            <AnswerActions
              card={{ id, question, text, status, createdAt }}
              request={request}
              disabled={disabled}
            />
          )}
          {status === 'completed' && (
            <AnswerVoice text={text} audioBlocked={Boolean(audioBlocked)} />
          )}
        </details>
      )}
    </li>
  );
});

export default function RecentAnswers({
  live,
  request,
  disabled,
  audioBlocked,
}: {
  live: LiveSnapshot | null;
  request?: AskRequest;
  disabled?: boolean;
  audioBlocked?: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [atLatest, setAtLatest] = useState(true);
  useLayoutEffect(() => {
    if (atLatest && viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [live, atLatest]);

  return (
    <section className="recent-answers" aria-label="Recent answers">
      <div className="row">
        {!atLatest && (
          <button
            className="quiet"
            onClick={() => {
              setAtLatest(true);
              viewport.current?.focus({ preventScroll: true });
            }}
          >
            Jump to latest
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
          setAtLatest(
            currentTarget.scrollHeight - currentTarget.clientHeight - currentTarget.scrollTop < 28,
          );
        }}
      >
        {live?.cards.length ? (
          <ol>
            {[...live.cards].reverse().map((card) => (
              <Answer
                key={card.id}
                {...card}
                request={request}
                disabled={disabled}
                audioBlocked={audioBlocked}
              />
            ))}
          </ol>
        ) : (
          <p className="muted">Answers appear when you ask AI or a question is detected.</p>
        )}
      </div>
    </section>
  );
}
