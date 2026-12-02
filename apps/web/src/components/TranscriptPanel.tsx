import { useState } from 'react';
import type { Transcript } from '@shadow-mind/shared';
import { useAutoScroll } from '../hooks/useAutoScroll';
const names = { remote_audio: 'Tab audio', caption: 'Shared caption', manual: 'Manual' } as const;
export function TranscriptPanel({
  entries,
  selected,
}: {
  entries: Transcript[];
  selected: boolean;
}) {
  const [follow, setFollow] = useState(false);
  const ref = useAutoScroll(
    entries.map((entry) => entry.id + entry.text).join(''),
    follow,
    selected,
  );
  return (
    <section className="panel" aria-labelledby="transcript-title">
      <div className="panel-heading">
        <h2 id="transcript-title">Transcript</h2>
        <label className="follow">
          <input
            type="checkbox"
            checked={follow}
            onChange={(event) => setFollow(event.target.checked)}
          />{' '}
          Follow latest
        </label>
      </div>
      <p className="muted">
        Authorized shared text only. Transcripts do not trigger automatic answers.
      </p>
      <div
        className="transcript-list"
        tabIndex={0}
        role="region"
        aria-label="Transcript entries"
        ref={ref}
      >
        {entries.length === 0 ? (
          <p className="empty">No transcript entries.</p>
        ) : (
          entries.map((entry) => (
            <article key={entry.id} className="transcript">
              <div className="muted transcript-meta">
                {names[entry.source]} · {new Date(entry.timestamp).toLocaleTimeString()}
                {!entry.final && ' · Partial'}
              </div>
              <p>{entry.text}</p>
            </article>
          ))
        )}
      </div>
    </section>
  );
}
