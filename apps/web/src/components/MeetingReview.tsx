import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { ArchivedSession, HistoryCommand, MeetingAction } from '@shadow-mind/shared';
import AnswerContent from './AnswerContent';
import { historyRequest } from '../lib/history';

type ActionValue = Pick<MeetingAction, 'task' | 'assignee' | 'due' | 'priority' | 'completed'>;
const emptyAction: ActionValue = {
  task: '',
  assignee: null,
  due: null,
  priority: null,
  completed: false,
};

function ItemForm({
  item,
  busy,
  save,
  cancel,
}: {
  item: ActionValue;
  busy: boolean;
  save: (value: ActionValue) => void;
  cancel: () => void;
}) {
  const [draft, setDraft] = useState(item);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.task.trim()) save(draft);
      }}
    >
      <div className="history-filters">
        <label>
          Task
          <input
            required
            maxLength={300}
            value={draft.task}
            onChange={(e) => setDraft({ ...draft, task: e.target.value })}
          />
        </label>
        <label>
          Assignee
          <input
            maxLength={100}
            value={draft.assignee ?? ''}
            onChange={(e) => setDraft({ ...draft, assignee: e.target.value || null })}
          />
        </label>
        <label>
          Due date
          <input
            maxLength={80}
            value={draft.due ?? ''}
            onChange={(e) => setDraft({ ...draft, due: e.target.value || null })}
          />
        </label>
        <label>
          Priority
          <input
            maxLength={40}
            value={draft.priority ?? ''}
            onChange={(e) => setDraft({ ...draft, priority: e.target.value || null })}
          />
        </label>
      </div>
      <div className="history-actions">
        <button disabled={busy || !draft.task.trim()}>Save action item</button>
        <button disabled={busy} type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function MeetingReview({
  session,
  refresh,
}: {
  session: ArchivedSession;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<string>();
  const [updated, setUpdated] = useState<ArchivedSession>();
  const current = updated ?? session;
  const { id, meeting, actions, transcript } = current;
  const mutate = async (command: HistoryCommand) => {
    setBusy(true);
    setNotice('');
    if (command.type === 'action-item' && command.itemId && command.value) {
      setUpdated({
        ...current,
        actions: (actions ?? []).map((item) =>
          item.id === command.itemId ? { ...item, completed: command.value!.completed } : item,
        ),
      });
    }
    try {
      setUpdated(await historyRequest<ArchivedSession>(command));
      setEditing(undefined);
      refresh();
      setNotice('Saved.');
    } catch (cause) {
      setUpdated(current);
      setNotice(cause instanceof Error ? cause.message : 'Could not save this change.');
    } finally {
      setBusy(false);
    }
  };
  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(
      () => setNotice('Copied.'),
      () => setNotice('Could not copy.'),
    );
  const update = (itemId: string | undefined, value: ActionValue | null) =>
    void mutate({ type: 'action-item', id, ...(itemId && { itemId }), value });
  const evidenceLink = (entry: { id: string; excerpt: string }) => {
    const source = transcript.find((part) => part.id === entry.id);
    if (!source) return entry.excerpt;
    const date = new Date(source.timestamp).toLocaleTimeString();
    return (
      <Link to={`/history/${id}?view=transcript#item-${entry.id}`}>
        {date} · {entry.excerpt}
      </Link>
    );
  };
  return (
    <>
      <section className="history-panel">
        <h2>AI meeting summary</h2>
        {transcript.length ? (
          <p>
            Generating a summary sends retained transcript excerpts to the configured AI provider.
            Review the cited evidence before relying on it.
          </p>
        ) : (
          <p>
            Meeting summaries require a retained transcript. You can still add action items
            manually.
          </p>
        )}
        {meeting && (
          <>
            {meeting.sampled && <p>The review uses a sample of the retained transcript.</p>}
            <AnswerContent text={meeting.text} />
            <details>
              <summary>Transcript evidence</summary>
              <ul>
                {meeting.evidence.map((entry, index) => (
                  <li key={entry.id + index}>{evidenceLink(entry)}</li>
                ))}
              </ul>
            </details>
          </>
        )}
        <div className="history-actions">
          <button
            disabled={busy || !transcript.length}
            onClick={() => void mutate({ type: 'meeting-summary', id })}
          >
            {meeting ? 'Regenerate Meeting Summary' : 'Generate Meeting Summary'}
          </button>
          {meeting && <button onClick={() => copy(meeting.text)}>Copy meeting summary</button>}
        </div>
      </section>
      <section className="history-panel">
        <h2>Action items</h2>
        {!actions?.length && <p>No action items yet.</p>}
        <ul className="history-list">
          {actions?.map((item) => {
            const { task, assignee, due, priority, completed } = item;
            const value = { task, assignee, due, priority, completed };
            return (
              <li key={item.id} className="history-panel">
                <strong dir="auto">{task}</strong>
                <p>
                  {assignee ?? 'Unassigned'} · {due ?? 'No due date specified'} ·{' '}
                  {priority ?? 'Priority not specified'}
                </p>
                <p>
                  {item.origin === 'ai'
                    ? 'AI extracted'
                    : item.origin === 'edited'
                      ? 'AI extracted, edited by you'
                      : 'Added manually'}
                </p>
                {item.citation && <p>{evidenceLink(item.citation)}</p>}
                <div className="history-actions">
                  <label className="history-check">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={completed}
                      onChange={(e) => update(item.id, { ...value, completed: e.target.checked })}
                    />{' '}
                    Complete
                  </label>
                  <button disabled={busy} onClick={() => setEditing(item.id)}>
                    Edit
                  </button>
                  <button
                    onClick={() =>
                      copy([task, assignee, due, priority].filter(Boolean).join(' · '))
                    }
                  >
                    Copy
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('Remove this action item?')) update(item.id, null);
                    }}
                  >
                    Remove
                  </button>
                </div>
                {editing === item.id && (
                  <ItemForm
                    item={value}
                    busy={busy}
                    save={(draft) => update(item.id, draft)}
                    cancel={() => setEditing(undefined)}
                  />
                )}
              </li>
            );
          })}
        </ul>
        {editing === 'new' ? (
          <ItemForm
            item={emptyAction}
            busy={busy}
            save={(draft) => update(undefined, draft)}
            cancel={() => setEditing(undefined)}
          />
        ) : (
          <button disabled={busy} onClick={() => setEditing('new')}>
            Add action item
          </button>
        )}
      </section>
      <p role="status">{busy ? 'Working…' : notice}</p>
    </>
  );
}
