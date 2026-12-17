import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { conversationSourceLabels } from '@shadow-mind/shared';
import type { Conversation } from '@shadow-mind/shared';
import { PopupAskIcon } from './PopupAskControls';

const statusLabels = {
  listening: 'Listening',
  transcribing: 'Transcribing…',
  paused: 'Transcription paused',
  unavailable: 'Transcription unavailable',
};
const time = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
});
const popupTime = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
});

export function ConversationFeed({
  id,
  conversation,
  children,
  popupStyle = false,
  answerCount = 0,
  latestAnswerId,
  paused = false,
}: {
  id: string;
  conversation?: Conversation | undefined;
  children: ReactNode;
  popupStyle?: boolean;
  answerCount?: number;
  latestAnswerId?: string | undefined;
  paused?: boolean;
}) {
  const [transcript, setTranscript] = useState(false);
  const [following, setFollowing] = useState(true);
  const [notice, setNotice] = useState('');
  const viewport = useRef<HTMLDivElement>(null);
  const answersPanel = useRef<HTMLDivElement>(null);
  const [answerAway, setAnswerAway] = useState<{
    count: number;
    latestId: string | undefined;
  } | null>(null);
  const entries = conversation?.entries ?? [];
  useEffect(() => {
    if (!transcript || !following || !viewport.current) return;
    viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [conversation, following, transcript]);

  async function copy() {
    try {
      const selected = window.getSelection();
      const value =
        selected?.rangeCount &&
        viewport.current?.contains(selected.anchorNode) &&
        viewport.current.contains(selected.focusNode)
          ? selected.toString()
          : '';
      const text =
        value ||
        entries
          .filter(({ final }) => final)
          .map(
            ({ text, source, timestamp }) =>
              `${time.format(timestamp)} ${conversationSourceLabels[source]}  ${text}`,
          )
          .join('\n');
      if (!text) return;
      await navigator.clipboard.writeText(text);
      setNotice('Transcript copied.');
    } catch {
      setNotice('Could not copy the transcript.');
    }
  }

  return (
    <div className={popupStyle ? 'conversation-feed b05-feed' : 'conversation-feed'}>
      <div className="conversation-switch" role="group" aria-label="Session feed">
        <button
          type="button"
          aria-pressed={!transcript}
          aria-controls={id + '-answers'}
          onClick={() => setTranscript(false)}
        >
          Answers
        </button>
        <button
          type="button"
          aria-pressed={transcript}
          aria-controls={id + '-transcript'}
          onClick={() => setTranscript(true)}
        >
          Transcript
        </button>
        {popupStyle && !transcript && (
          <>
            <span className="b05-feed-count">
              {answerCount} {answerCount === 1 ? 'answer' : 'answers'}
            </span>
            {answerAway &&
              answerCount > 0 &&
              (answerCount > answerAway.count || latestAnswerId !== answerAway.latestId) && (
                <button
                  type="button"
                  className="quiet b05-jump"
                  aria-label="Jump to latest"
                  onClick={() => {
                    const scroll =
                      answersPanel.current?.querySelector<HTMLElement>('.recent-scroll');
                    if (scroll) {
                      scroll.scrollTop = 0;
                      scroll.focus({ preventScroll: true });
                    }
                    setAnswerAway(null);
                  }}
                >
                  <PopupAskIcon name="jump" /> Latest
                </button>
              )}
          </>
        )}
      </div>
      <div
        id={id + '-answers'}
        ref={answersPanel}
        className="conversation-answers"
        hidden={transcript}
        onScrollCapture={
          popupStyle
            ? (event) => {
                const element = event.target;
                if (
                  element instanceof HTMLElement &&
                  element.classList.contains('recent-scroll') &&
                  element.clientHeight
                )
                  setAnswerAway((previous) =>
                    element.scrollTop >= 12
                      ? (previous ?? { count: answerCount, latestId: latestAnswerId })
                      : null,
                  );
              }
            : undefined
        }
      >
        {children}
      </div>
      <section
        id={id + '-transcript'}
        aria-label="Transcript"
        className="conversation-transcript"
        hidden={!transcript}
      >
        <div
          className="conversation-tools"
          hidden={popupStyle && !entries.length && !conversation?.transcription}
        >
          <small role="status">
            {conversation?.transcription
              ? statusLabels[conversation.transcription]
              : 'Transcript starts when authorized Audio is active.'}
          </small>
          {!following && (
            <button
              type="button"
              onClick={() => {
                setFollowing(true);
                if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
              }}
            >
              Jump to latest
            </button>
          )}
          {entries.some(({ final }) => final) && (
            <button type="button" onClick={() => void copy()}>
              Copy transcript
            </button>
          )}
        </div>
        <div
          className="conversation-scroll"
          ref={viewport}
          tabIndex={transcript ? 0 : -1}
          aria-label="Transcript entries"
          role="region"
          onScroll={({ currentTarget }) => {
            if (currentTarget.clientHeight === 0) return;
            setFollowing(
              currentTarget.scrollHeight - currentTarget.clientHeight - currentTarget.scrollTop <
                40,
            );
          }}
        >
          {entries.length ? (
            <ol>
              {entries.map(({ id: entryId, source, speaker, timestamp, text, final, question }) => (
                <li
                  key={entryId}
                  className={
                    (popupStyle ? 'b05-transcript ' : '') + (final ? '' : 'transcript-partial')
                  }
                >
                  <small className={popupStyle ? 'answer-meta' : undefined}>
                    {popupStyle ? (
                      <>
                        <span>
                          {conversationSourceLabels[source]}
                          {' · '}
                          {speaker === 'you' ? 'You' : 'Unknown speaker'}
                          {question && ' · Question'}
                          {!final && ' · Interim'}
                        </span>
                        <time dateTime={new Date(timestamp).toISOString()}>
                          {popupTime.format(timestamp)}
                        </time>
                      </>
                    ) : (
                      <>
                        <time dateTime={new Date(timestamp).toISOString()}>
                          {time.format(timestamp)}
                        </time>
                        {' · '}
                        {conversationSourceLabels[source]}
                        {' · '}
                        {speaker === 'you' ? 'You' : 'Unknown speaker'}
                        {question && ' · Question'}
                        {!final && ' · Interim'}
                      </>
                    )}
                  </small>
                  <p dir="auto">{text}</p>
                </li>
              ))}
            </ol>
          ) : popupStyle ? (
            <div className="b04-feed-empty">
              <span>
                <PopupAskIcon name="text" />
              </span>
              <strong>No transcript yet</strong>
              <p>
                {paused
                  ? 'Resume the session to receive new transcript entries.'
                  : 'Authorized audio and captions will appear here.'}
              </p>
            </div>
          ) : (
            <p className="conversation-empty">No transcript yet.</p>
          )}
        </div>
        {notice && <small role="status">{notice}</small>}
      </section>
    </div>
  );
}
