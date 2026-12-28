import { format } from 'date-fns';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import {
  EditIcon,
  LockIcon,
  PlusCircleIcon,
  SearchIcon,
  TrashIcon,
  XIcon,
} from '../components/Icons';
import {
  authenticateFingerprintOnly,
  isStrictFingerprintAvailable,
} from '../auth/budgetLock';
import {
  cancelReminderNotification,
  scheduleReminderNotification,
} from '../notifications/reminderService';
import { SideMenuButton } from '../components/SideDrawer';
import {
  type NoteEntry,
  addNote,
  deleteNote,
  getNotes,
  updateNote,
} from '../db/queries';
import { showSuccessToast } from '../components/toastService';

interface NotesProps {
  onOpenNavigation: () => void;
}

const TITLE_LIMIT = 80;
const CONTENT_LIMIT = 12000;

function formatNoteDate(iso: string): string {
  return format(new Date(iso), 'd MMM yyyy');
}

export default function Notes({ onOpenNavigation }: NotesProps) {
  const [notes, setNotes] = useState<NoteEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [search, setSearch] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<NoteEntry | null>(null);
  const [viewingNote, setViewingNote] = useState<NoteEntry | null>(null);
  const [deletingNote, setDeletingNote] = useState<NoteEntry | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [isLocked, setIsLocked] = useState(false);
  const [reminderDate, setReminderDate] = useState('');
  const [reminderTime, setReminderTime] = useState('06:00');
  const [deleteDoubleChecked, setDeleteDoubleChecked] = useState(false);

  async function loadNotes() {
    setLoading(true);
    setError('');
    try {
      setNotes(await getNotes());
    } catch (reason) {
      setError(
        'Could not load notes: ' +
          (reason instanceof Error ? reason.message : String(reason))
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    getNotes()
      .then((savedNotes) => {
        if (active) setNotes(savedNotes);
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(
            'Could not load notes: ' +
              (reason instanceof Error ? reason.message : String(reason))
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const filteredNotes = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return notes;
    return notes.filter((note) => {
      if (note.is_locked === 1) {
        return note.title.toLowerCase().includes(query);
      }
      return (
        note.title.toLowerCase().includes(query) ||
        note.content.toLowerCase().includes(query)
      );
    });
  }, [notes, search]);

  async function verifyFingerprint(subtitle: string): Promise<boolean> {
    const available = await isStrictFingerprintAvailable();
    if (!available) {
      setError(
        'Fingerprint is not available on this device. Locked items can only be accessed with a registered fingerprint.'
      );
      return false;
    }

    try {
      await authenticateFingerprintOnly('Fingerprint Required', subtitle);
      return true;
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : String(reason);
      if (msg && !msg.toLowerCase().includes('cancel')) {
        setError(msg);
      }
      return false;
    }
  }

  function startNewNote() {
    setEditingNote(null);
    setTitle('');
    setContent('');
    setIsLocked(false);
    setReminderDate('');
    setReminderTime('06:00');
    setError('');
    setFeedback('');
    setEditorOpen(true);
  }

  async function handleViewNote(note: NoteEntry) {
    if (busy) return;
    setError('');
    setFeedback('');
    if (note.is_locked === 1) {
      const ok = await verifyFingerprint(`Verify fingerprint to open "${note.title}"`);
      if (!ok) return;
    }
    setViewingNote(note);
  }

  async function startEditing(note: NoteEntry, alreadyUnlocked = false) {
    if (busy) return;
    setError('');
    setFeedback('');
    if (note.is_locked === 1 && !alreadyUnlocked) {
      const ok = await verifyFingerprint(`Verify fingerprint to edit "${note.title}"`);
      if (!ok) return;
    }
    setViewingNote(null);
    setEditingNote(note);
    setTitle(note.title);
    setContent(note.content);
    setIsLocked(note.is_locked === 1);
    setReminderDate(note.reminder_at ? note.reminder_at.slice(0, 10) : '');
    setReminderTime(
      note.reminder_at && note.reminder_at.length >= 16
        ? note.reminder_at.slice(11, 16)
        : '06:00'
    );
    setEditorOpen(true);
  }

  function requestDelete(note: NoteEntry) {
    setError('');
    setDeleteDoubleChecked(false);
    setDeletingNote(note);
  }

  function closeEditor() {
    if (busy) return;
    setEditorOpen(false);
    setEditingNote(null);
    setError('');
  }

  async function handleLockToggle(nextChecked: boolean) {
    setError('');
    if (!nextChecked) {
      setIsLocked(false);
      return;
    }
    const available = await isStrictFingerprintAvailable();
    if (!available) {
      setError(
        'Fingerprint is not available on this device. Locked items require a registered fingerprint.'
      );
      return;
    }
    setIsLocked(true);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Add a title for this entry.');
      return;
    }

    if (isLocked) {
      const available = await isStrictFingerprintAvailable();
      if (!available) {
        setError(
          'Fingerprint is not available on this device. Turn off the lock or register a fingerprint.'
        );
        return;
      }
    }

    const reminderAt = reminderDate
      ? `${reminderDate}T${reminderTime || '06:00'}`
      : '';

    setBusy(true);
    setError('');
    setFeedback('');
    try {
      if (editingNote) {
        await updateNote(editingNote.id, cleanTitle, content, isLocked, reminderAt);
        await scheduleReminderNotification('note', editingNote.id, cleanTitle, reminderAt, {
          isLocked,
        });
        setFeedback('Personal data updated.');
      } else {
        const savedId = await addNote(cleanTitle, content, isLocked, reminderAt);
        await scheduleReminderNotification('note', savedId, cleanTitle, reminderAt, {
          isLocked,
        });
        showSuccessToast('Personal data saved');
      }
      setEditorOpen(false);
      setEditingNote(null);
      await loadNotes();
    } catch (reason) {
      setError(
        'Could not save entry: ' +
          (reason instanceof Error ? reason.message : String(reason))
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!deletingNote) return;
    if (deletingNote.is_locked === 1) {
      if (!deleteDoubleChecked) {
        setError('Confirm the double-check box before deleting a locked item.');
        return;
      }
      const ok = await verifyFingerprint(
        `Verify fingerprint to delete "${deletingNote.title}"`
      );
      if (!ok) return;
    }

    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await deleteNote(deletingNote.id);
      await cancelReminderNotification('note', deletingNote.id);
      setDeletingNote(null);
      setDeleteDoubleChecked(false);
      setViewingNote(null);
      setFeedback('Entry deleted.');
      await loadNotes();
    } catch (reason) {
      setError(
        'Could not delete entry: ' +
          (reason instanceof Error ? reason.message : String(reason))
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="notes-screen">
      <header className="top-header">
        <div className="top-header-left">
          <SideMenuButton onClick={onOpenNavigation} />
          <div>
            <h1 className="screen-title">Personal Data</h1>
            <p className="screen-subtitle">
              {notes.length} {notes.length === 1 ? 'item' : 'items'} saved on this device
            </p>
          </div>
        </div>
        <button type="button" className="pill-action notes-add-button" onClick={startNewNote}>
          <PlusCircleIcon size={17} />
          <span>New entry</span>
        </button>
      </header>

      <label className="notes-search">
        <SearchIcon size={18} />
        <span className="visually-hidden">Search personal data</span>
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search personal data"
        />
      </label>

      {feedback && <p className="success notes-feedback" role="status">{feedback}</p>}
      {error && <p className="error notes-feedback" role="alert">{error}</p>}

      {loading ? (
        <div className="notes-list" aria-label="Loading personal data">
          {[0, 1, 2].map((item) => (
            <div className="notes-skeleton" key={item} />
          ))}
        </div>
      ) : filteredNotes.length > 0 ? (
        <div className="notes-list">
          {filteredNotes.map((note) => {
            const locked = note.is_locked === 1;
            return (
              <article
                className={locked ? 'note-card note-card--locked' : 'note-card'}
                key={note.id}
              >
                <button
                  type="button"
                  className="note-card-open"
                  aria-label={`View entry: ${note.title}`}
                  onClick={() => void handleViewNote(note)}
                >
                  <span className="note-card-heading">
                    <span className="note-title-wrap">
                      {locked && (
                        <span className="note-lock-badge" aria-label="Fingerprint locked">
                          <LockIcon size={12} />
                        </span>
                      )}
                      <strong>{note.title}</strong>
                    </span>
                    <time dateTime={note.updated_at}>{formatNoteDate(note.updated_at)}</time>
                  </span>
                  {!locked && (
                    <span className="note-card-preview">
                      {note.content.trim() || 'No details added'}
                    </span>
                  )}
                </button>
                <div className="note-card-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Edit entry: ${note.title}`}
                    onClick={() => void startEditing(note)}
                  >
                    <EditIcon size={17} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn note-delete-button"
                    aria-label={`Delete entry: ${note.title}`}
                    onClick={() => requestDelete(note)}
                  >
                    <TrashIcon size={17} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <section className="notes-empty">
          <span className="notes-empty-mark" aria-hidden="true">
            <EditIcon size={22} />
          </span>
          <h2>{search.trim() ? 'No matching items' : 'Keep your personal details safe'}</h2>
          <p>
            {search.trim()
              ? 'Try another word or clear your search.'
              : 'Save private details, IDs, or reminders with optional fingerprint lock.'}
          </p>
          {!search.trim() && (
            <button type="button" className="primary" onClick={startNewNote}>
              Add personal data
            </button>
          )}
        </section>
      )}

      {editorOpen && (
        <div className="sheet-backdrop" onClick={closeEditor}>
          <section
            className="sheet notes-editor"
            role="dialog"
            aria-modal="true"
            aria-labelledby="notes-editor-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="sheet-top">
              <div>
                <h2 id="notes-editor-title">{editingNote ? 'Edit entry' : 'New entry'}</h2>
                <p className="muted">Stored privately on this device.</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close entry editor"
                disabled={busy}
                onClick={closeEditor}
              >
                <XIcon size={18} />
              </button>
            </div>

            <form className="notes-form" onSubmit={handleSave}>
              <label className="field">
                Title
                <input
                  autoFocus
                  type="text"
                  value={title}
                  maxLength={TITLE_LIMIT}
                  placeholder="Give this entry a name"
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              <label className="field">
                Details
                <textarea
                  value={content}
                  maxLength={CONTENT_LIMIT}
                  rows={8}
                  placeholder="Write the details here..."
                  onChange={(event) => setContent(event.target.value)}
                />
              </label>
              <label className="note-lock-toggle">
                <input
                  type="checkbox"
                  checked={isLocked}
                  onChange={(event) => void handleLockToggle(event.target.checked)}
                />
                <span className="note-lock-toggle-text">
                  <span className="note-lock-toggle-title">
                    <LockIcon size={15} />
                    Lock with fingerprint
                  </span>
                  <span className="muted">
                    Requires fingerprint to view, edit, or delete
                  </span>
                </span>
              </label>
              <div className="form-row-2">
                <label className="field">
                  <span className="reminder-label-row">
                    <span>Reminder Date (optional)</span>
                    {reminderDate && (
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          setReminderDate('');
                          setReminderTime('06:00');
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </span>
                  <input
                    type="date"
                    value={reminderDate}
                    onChange={(event) => setReminderDate(event.target.value)}
                  />
                </label>

                {reminderDate && (
                  <label className="field">
                    Reminder Time
                    <input
                      type="time"
                      value={reminderTime}
                      onChange={(event) =>
                        setReminderTime(event.target.value || '06:00')
                      }
                    />
                  </label>
                )}
              </div>
              <div className="notes-editor-meta">
                <span>{content.length.toLocaleString('en-IN')} / {CONTENT_LIMIT.toLocaleString('en-IN')}</span>
                <span>Saved only on this device</span>
              </div>
              {error && <p className="error" role="alert">{error}</p>}
              <div className="sheet-actions notes-editor-actions">
                <button type="submit" className="primary" disabled={busy}>
                  {busy ? 'Saving...' : editingNote ? 'Save changes' : 'Save entry'}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={closeEditor}
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {viewingNote && (
        <div className="sheet-backdrop" onClick={() => setViewingNote(null)}>
          <section
            className="sheet notes-viewer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="notes-view-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="sheet-top">
              <div>
                <p className="notes-view-date">
                  Updated {formatNoteDate(viewingNote.updated_at)}
                </p>
                <h2 id="notes-view-title">{viewingNote.title}</h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close entry"
                onClick={() => setViewingNote(null)}
              >
                <XIcon size={18} />
              </button>
            </div>
            <div className="notes-view-content">
              {viewingNote.content || 'No details added'}
            </div>
            <div className="sheet-actions notes-view-actions">
              <button
                type="button"
                className="primary"
                onClick={() => void startEditing(viewingNote, true)}
              >
                <EditIcon size={16} />
                Edit entry
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => requestDelete(viewingNote)}
              >
                <TrashIcon size={16} />
                Delete
              </button>
            </div>
          </section>
        </div>
      )}

      {deletingNote && (
        <div
          className="sheet-backdrop"
          onClick={() => {
            if (!busy) {
              setDeletingNote(null);
              setDeleteDoubleChecked(false);
            }
          }}
        >
          <section
            className="sheet notes-delete-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="notes-delete-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="sheet-top">
              <div>
                <h2 id="notes-delete-title">
                  {deletingNote.is_locked === 1
                    ? 'Delete locked personal data?'
                    : 'Delete this entry?'}
                </h2>
                <p className="muted">
                  {deletingNote.is_locked === 1
                    ? `"${deletingNote.title}" is fingerprint locked. Confirm below and verify your fingerprint to delete it permanently.`
                    : `"${deletingNote.title}" will be removed from this device.`}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Cancel delete"
                disabled={busy}
                onClick={() => {
                  setDeletingNote(null);
                  setDeleteDoubleChecked(false);
                }}
              >
                <XIcon size={18} />
              </button>
            </div>
            {deletingNote.is_locked === 1 && (
              <label className="note-lock-toggle">
                <input
                  type="checkbox"
                  checked={deleteDoubleChecked}
                  onChange={(event) => {
                    setDeleteDoubleChecked(event.target.checked);
                    setError('');
                  }}
                />
                <span className="note-lock-toggle-text">
                  <span className="note-lock-toggle-title">
                    I confirm deleting this locked item
                  </span>
                </span>
              </label>
            )}
            {error && <p className="error" role="alert">{error}</p>}
            <div className="sheet-actions">
              <button
                type="button"
                className="danger"
                disabled={
                  busy || (deletingNote.is_locked === 1 && !deleteDoubleChecked)
                }
                onClick={() => void handleDelete()}
              >
                {busy
                  ? 'Deleting...'
                  : deletingNote.is_locked === 1
                    ? 'Verify Fingerprint & Delete'
                    : 'Delete entry'}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setDeletingNote(null);
                  setDeleteDoubleChecked(false);
                }}
              >
                Keep entry
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
