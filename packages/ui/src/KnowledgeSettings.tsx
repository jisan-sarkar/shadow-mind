import { useEffect, useRef, useState } from 'react';
import {
  maxKnowledgeDocumentBytes,
  maxDocumentText,
  maxKnowledgeInstructions,
  profileInputSchema,
} from '@shadow-mind/shared';
import type {
  ContextProfile,
  KnowledgeCommand,
  KnowledgeReply,
  ProfileInput,
} from '@shadow-mind/shared';
import { toBase64 } from './voice';

const blank = { ...profileInputSchema.parse({ name: 'Untitled' }), name: '' };
const pageSize = 8;

const generalFields = [
  ['name', 'Profile name', 80],
  ['description', 'Description', 300],
  ['purpose', 'Purpose', 240],
] as const;
const domainFields = [
  ['role', 'Role', 120],
  ['level', 'Experience level', 100],
  ['domain', 'Domain', 120],
  ['stack', 'Technologies and tools', 480],
] as const;
const contextFields = [
  ['background', 'Professional background', 6000],
  ['resume', 'Résumé', maxDocumentText],
  ['jobDescription', 'Job description', maxDocumentText],
  ['instructions', 'Profile instructions', maxKnowledgeInstructions],
] as const;

type Command = Exclude<KnowledgeCommand, { type: 'catalog' }>;
export type KnowledgeView = 'profiles' | 'documents' | 'instructions';
export function KnowledgeSettings({
  requestKnowledge,
  view,
  autoLoad = false,
  accessTicket,
}: {
  requestKnowledge: (
    command: Command,
    create?: boolean,
  ) => Promise<KnowledgeReply | null | undefined>;
  view?: KnowledgeView;
  autoLoad?: boolean;
  accessTicket?: string;
}) {
  const [library, setLibrary] = useState<KnowledgeReply>();
  const [preview, setPreview] = useState<KnowledgeReply['preview']>();
  const [editing, setEditing] = useState<ContextProfile>();
  const [draft, setDraft] = useState<ProfileInput>();
  const [instructions, setInstructions] = useState<string>();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [rename, setRename] = useState<{ id: string; name: string }>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const processing = library?.documents.some(({ status }) => status === 'processing');
  useEffect(() => {
    const documentId = /^#knowledge-document=([a-f0-9-]{36})$/i.exec(location.hash)?.[1];
    if (!documentId && !autoLoad) return;
    if (accessTicket) {
      generation.current += 1;
      setLibrary(undefined);
      setPreview(undefined);
      setEditing(undefined);
      setDraft(undefined);
      setInstructions(undefined);
      setRename(undefined);
      setBusy(false);
      setNotice('');
    }
    let active = true;
    void requestKnowledge(documentId ? { type: 'preview', id: documentId } : { type: 'list' })
      .then((data) => {
        if (!active) return;
        if (!data || (documentId && !data.preview)) throw new Error('Library unavailable.');
        setLibrary(data);
        if (documentId) {
          setPreview(data.preview);
          document.getElementById('knowledge')?.scrollIntoView();
        }
      })
      .catch((error: unknown) => {
        if (active)
          setNotice(error instanceof Error ? error.message : 'The library is unavailable.');
      });
    return () => {
      active = false;
    };
  }, [accessTicket, autoLoad, requestKnowledge]);

  useEffect(() => {
    if (!processing) return;
    let active = true;
    const current = generation.current;
    const timer = setInterval(() => {
      void requestKnowledge({ type: 'list' })
        .then((data) => {
          if (active && data && current === generation.current) setLibrary(data);
        })
        .catch(() => {});
    }, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [processing, requestKnowledge]);

  async function perform(command: Exclude<KnowledgeCommand, { type: 'catalog' }>, message = '') {
    const current = generation.current;
    setBusy(true);
    setNotice('');
    try {
      const reply = await requestKnowledge(command, true);
      if (!reply || current !== generation.current) return;
      setLibrary(reply);
      if (command.type === 'preview') setPreview(reply.preview);
      if (command.type === 'delete-document' && preview?.document.id === command.id)
        setPreview(undefined);
      if (command.type === 'save-profile' || command.type === 'duplicate-profile') {
        setEditing(undefined);
        setDraft(undefined);
      }
      setNotice(message);
      return reply;
    } catch (error) {
      if (current === generation.current)
        setNotice(error instanceof Error ? error.message : 'Could not update the library.');
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }

  async function upload(file: File) {
    if (file.size > maxKnowledgeDocumentBytes) {
      setNotice(`Choose a file no larger than ${maxKnowledgeDocumentBytes / 1024} KB.`);
      return;
    }
    setBusy(true);
    setNotice('Uploading…');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        await perform({ type: 'upload', document: { name: file.name, data: toBase64(bytes) } });
      } finally {
        bytes.fill(0);
      }
    } catch {
      setNotice('Could not read this file.');
    } finally {
      setBusy(false);
    }
  }

  function edit(profile?: ContextProfile) {
    setEditing(profile);
    if (!profile) setDraft({ ...blank });
    else {
      setDraft(profileInputSchema.strip().parse(profile));
    }
  }

  const documents =
    library?.documents.filter(({ name }) =>
      name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
    ) ?? [];
  const shownPage = Math.min(page, Math.max(0, Math.ceil(documents.length / pageSize) - 1));

  return (
    <section
      className="settings-section knowledge-settings"
      id="knowledge"
      aria-labelledby="knowledge-heading"
    >
      <h2 id="knowledge-heading">
        {view
          ? { profiles: 'Profiles', documents: 'Documents', instructions: 'Instructions' }[view]
          : 'Context and knowledge'}
      </h2>
      <p>
        Relevant excerpts may be sent to your AI provider. Paired viewers can see answers and cited
        excerpts.
      </p>
      {!library ? (
        <button type="button" disabled={busy} onClick={() => void perform({ type: 'list' })}>
          Open knowledge library
        </button>
      ) : (
        <>
          <details open hidden={Boolean(view && view !== 'profiles')}>
            <summary hidden={Boolean(view)}>Context profiles</summary>
            <label>
              Default profile
              <select
                value={library.defaultId ?? ''}
                disabled={busy}
                onChange={({ currentTarget }) =>
                  void perform(
                    { type: 'default-profile', id: currentTarget.value || null },
                    'Default profile saved.',
                  )
                }
              >
                <option value="">No context profile</option>
                {library.profiles.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <div className="knowledge-actions">
              <button type="button" onClick={() => edit()} disabled={busy}>
                Create Profile
              </button>
              <button type="button" onClick={() => void perform({ type: 'list' })} disabled={busy}>
                Refresh library
              </button>
            </div>
            {library.profiles.map((profile) => (
              <div key={profile.id} className="knowledge-item">
                <strong>{profile.name}</strong>
                {profile.id === library.defaultId && ' · Default'}
                <small>{profile.documentIds.length} linked documents</small>
                {profile.description && <p>{profile.description}</p>}
                <div className="knowledge-actions">
                  <button type="button" disabled={busy} onClick={() => edit(profile)}>
                    Edit {profile.name}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void perform(
                        { type: 'duplicate-profile', id: profile.id },
                        'Profile duplicated.',
                      )
                    }
                  >
                    Duplicate
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Delete the profile “${profile.name}”? Linked documents will stay in the library.`,
                        )
                      )
                        void perform(
                          { type: 'delete-profile', id: profile.id },
                          'Profile deleted.',
                        ).then((saved) => {
                          if (saved && editing?.id === profile.id) setDraft(undefined);
                        });
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
            {draft && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void perform(
                    {
                      type: 'save-profile',
                      ...(editing && { id: editing.id, revision: editing.revision }),
                      profile: draft,
                    },
                    'Profile saved.',
                  );
                }}
              >
                <fieldset disabled={busy}>
                  <legend>{editing ? `Edit ${editing.name}` : 'New profile'}</legend>
                  {generalFields.map(([key, label, limit]) => (
                    <label key={key}>
                      {label}
                      <input
                        value={draft[key]}
                        maxLength={limit}
                        required={key === 'name'}
                        onChange={({ currentTarget }) =>
                          setDraft({ ...draft, [key]: currentTarget.value })
                        }
                      />
                    </label>
                  ))}
                  <details>
                    <summary>Role and domain</summary>
                    {domainFields.map(([key, label, limit]) => (
                      <label key={key}>
                        {label}
                        <input
                          value={draft[key]}
                          maxLength={limit}
                          onChange={({ currentTarget }) =>
                            setDraft({ ...draft, [key]: currentTarget.value })
                          }
                        />
                      </label>
                    ))}
                  </details>
                  <details>
                    <summary>Background and instructions</summary>
                    {contextFields.map(([key, label, limit]) => (
                      <label key={key}>
                        {label}
                        <textarea
                          value={draft[key]}
                          maxLength={limit}
                          rows={4}
                          dir="auto"
                          onChange={({ currentTarget }) =>
                            setDraft({ ...draft, [key]: currentTarget.value })
                          }
                        />
                        <small>
                          {draft[key].length} / {limit}
                        </small>
                      </label>
                    ))}
                  </details>
                  <details>
                    <summary>Linked knowledge documents</summary>
                    <label className="knowledge-toggle">
                      <input
                        type="checkbox"
                        checked={draft.retrieval}
                        onChange={({ currentTarget }) =>
                          setDraft({ ...draft, retrieval: currentTarget.checked })
                        }
                      />
                      Retrieve excerpts from linked documents
                    </label>
                    {library.documents.map(({ id, name, status }) => (
                      <label key={id} className="knowledge-toggle">
                        <input
                          type="checkbox"
                          checked={draft.documentIds.includes(id)}
                          onChange={({ currentTarget }) =>
                            setDraft({
                              ...draft,
                              documentIds: currentTarget.checked
                                ? [...draft.documentIds, id]
                                : draft.documentIds.filter((value) => value !== id),
                            })
                          }
                        />
                        {name} · {status}
                      </label>
                    ))}
                  </details>
                  <details>
                    <summary>Response preferences</summary>
                    <label>
                      Response length
                      <select
                        value={draft.preferences.length ?? ''}
                        onChange={({ currentTarget }) =>
                          setDraft({
                            ...draft,
                            preferences: {
                              ...draft.preferences,
                              length: (currentTarget.value ||
                                undefined) as ProfileInput['preferences']['length'],
                            },
                          })
                        }
                      >
                        <option value="">Use general preference</option>
                        <option value="concise">Concise</option>
                        <option value="balanced">Balanced</option>
                        <option value="detailed">Detailed</option>
                      </select>
                    </label>
                    <label>
                      Response tone
                      <select
                        value={draft.preferences.tone ?? ''}
                        onChange={({ currentTarget }) =>
                          setDraft({
                            ...draft,
                            preferences: {
                              ...draft.preferences,
                              tone: (currentTarget.value ||
                                undefined) as ProfileInput['preferences']['tone'],
                            },
                          })
                        }
                      >
                        <option value="">Use general preference</option>
                        <option value="professional">Professional</option>
                        <option value="conversational">Conversational</option>
                        <option value="technical">Technical</option>
                        <option value="simple">Simple</option>
                      </select>
                    </label>
                    {(
                      [
                        ['language', 'Answer language'],
                        ['programmingLanguage', 'Programming language'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key}>
                        {label}
                        <input
                          maxLength={30}
                          value={draft.preferences[key] ?? ''}
                          onChange={({ currentTarget }) =>
                            setDraft({
                              ...draft,
                              preferences: {
                                ...draft.preferences,
                                [key]: currentTarget.value || undefined,
                              },
                            })
                          }
                        />
                      </label>
                    ))}
                  </details>
                  <div className="knowledge-actions">
                    <button type="submit" disabled={!draft.name.trim()}>
                      Save Profile
                    </button>
                    <button type="button" onClick={() => setDraft(undefined)}>
                      Cancel
                    </button>
                  </div>
                </fieldset>
              </form>
            )}
          </details>
          <details open hidden={Boolean(view && view !== 'documents')}>
            <summary hidden={Boolean(view)}>Knowledge base</summary>
            <label>
              Upload document
              <input
                type="file"
                disabled={busy}
                onChange={({ currentTarget }) => {
                  const file = currentTarget.files?.[0];
                  currentTarget.value = '';
                  if (file) void upload(file);
                }}
              />
            </label>
            <small>
              PDF, DOCX, text, Markdown, CSV, and source files up to{' '}
              {maxKnowledgeDocumentBytes / 1024} KB.
            </small>
            <label>
              Search documents
              <input
                type="search"
                value={search}
                onChange={({ currentTarget }) => {
                  setSearch(currentTarget.value);
                  setPage(0);
                }}
              />
            </label>
            {documents.slice(shownPage * pageSize, (shownPage + 1) * pageSize).map((document) => (
              <div key={document.id} className="knowledge-item">
                <strong>{document.name}</strong>
                <small>
                  {document.extension.toUpperCase()} · {Math.ceil(document.size / 1024)} KB ·{' '}
                  {document.enabled ? document.status : 'Disabled'}
                </small>
                <small>
                  {library.profiles
                    .filter(({ documentIds }) => documentIds.includes(document.id))
                    .map(({ name }) => name)
                    .join(', ')}
                </small>
                {document.error && (
                  <p>
                    {document.error === 'no-text'
                      ? 'No extractable text. A scanned PDF needs OCR before upload.'
                      : document.error === 'interrupted'
                        ? 'Processing was interrupted. Retry extraction.'
                        : 'Could not extract text. The file may be corrupt, protected, or exceed the extraction limits.'}
                  </p>
                )}
                {rename?.id === document.id && (
                  <label>
                    Document name
                    <input
                      value={rename.name}
                      maxLength={120}
                      onChange={({ currentTarget }) =>
                        setRename({ id: document.id, name: currentTarget.value })
                      }
                    />
                  </label>
                )}
                <div className="knowledge-actions">
                  <button
                    type="button"
                    disabled={busy || document.status !== 'ready'}
                    onClick={() => void perform({ type: 'preview', id: document.id })}
                  >
                    Preview
                  </button>
                  {rename?.id === document.id ? (
                    <button
                      type="button"
                      disabled={busy || !rename.name.trim()}
                      onClick={() =>
                        void perform(
                          { type: 'rename-document', id: document.id, name: rename.name.trim() },
                          'Document renamed.',
                        ).then((saved) => saved && setRename(undefined))
                      }
                    >
                      Save Name
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setRename({ id: document.id, name: document.name })}
                    >
                      Rename
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void perform({
                        type: 'enable-document',
                        id: document.id,
                        enabled: !document.enabled,
                      })
                    }
                  >
                    {document.enabled ? 'Disable' : 'Enable'}
                  </button>
                  {document.status === 'failed' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void perform({ type: 'reprocess', id: document.id })}
                    >
                      Retry extraction
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Delete “${document.name}” from the library and all linked profiles?`,
                        )
                      )
                        void perform(
                          { type: 'delete-document', id: document.id },
                          'Document deleted.',
                        );
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
            {!documents.length && (
              <p>{search ? 'No matching documents.' : 'No documents uploaded.'}</p>
            )}
            {documents.length > pageSize && (
              <div className="knowledge-actions">
                <button
                  type="button"
                  disabled={shownPage === 0}
                  onClick={() => setPage(shownPage - 1)}
                >
                  Previous
                </button>
                <span>
                  Page {shownPage + 1} of {Math.ceil(documents.length / pageSize)}
                </span>
                <button
                  type="button"
                  disabled={(shownPage + 1) * pageSize >= documents.length}
                  onClick={() => setPage(shownPage + 1)}
                >
                  Next
                </button>
              </div>
            )}
            {preview && (
              <div className="knowledge-item" role="region" aria-label="Document preview">
                <strong>{preview.document.name}</strong>
                <pre tabIndex={0} dir="auto">
                  {preview.text}
                </pre>
                <div className="knowledge-actions">
                  {draft && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft({
                          ...draft,
                          resume: preview.text
                            .slice(0, maxDocumentText)
                            .replace(/[\uD800-\uDBFF]$/u, ''),
                        });
                        setNotice('Copied to the résumé draft for review.');
                      }}
                    >
                      Use as Résumé
                    </button>
                  )}
                  {draft && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft({
                          ...draft,
                          jobDescription: preview.text
                            .slice(0, maxDocumentText)
                            .replace(/[\uD800-\uDBFF]$/u, ''),
                        });
                        setNotice('Copied to the job description draft for review.');
                      }}
                    >
                      Use as Job Description
                    </button>
                  )}
                  <button type="button" onClick={() => setPreview(undefined)}>
                    Close Preview
                  </button>
                </div>
              </div>
            )}
          </details>
          <details open={Boolean(view)} hidden={Boolean(view && view !== 'instructions')}>
            <summary hidden={Boolean(view)}>Global AI instructions</summary>
            <label>
              Instructions for sessions using this library
              <textarea
                rows={4}
                dir="auto"
                value={instructions ?? library.instructions}
                maxLength={maxKnowledgeInstructions}
                onChange={({ currentTarget }) => setInstructions(currentTarget.value)}
              />
            </label>
            <div className="knowledge-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void perform(
                    { type: 'instructions', text: instructions ?? library.instructions },
                    'Global instructions saved.',
                  ).then((saved) => saved && setInstructions(undefined))
                }
              >
                Save Instructions
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void perform(
                    { type: 'instructions', text: '' },
                    'Global instructions cleared.',
                  ).then((saved) => saved && setInstructions(undefined))
                }
              >
                Clear Instructions
              </button>
            </div>
          </details>
        </>
      )}
      <p role="status">{notice}</p>
    </section>
  );
}
