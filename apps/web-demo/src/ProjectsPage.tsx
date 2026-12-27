import type { LocalState, Note, Project, Uuid } from '@ai-hub/contracts';
import { MAX_NOTE_CHARS } from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { FileText, ArrowLeft, Folder, SquarePen, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { EndedNote, useHasEnded } from './access.tsx';
import { memoryConsentOf } from './memory.ts';
import { ConsentDialog, MemoryConsent, OutdatedConsent } from './MemoryConsent.tsx';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { ProjectFiles } from './ProjectFiles.tsx';
import { ConversationList } from './Rail.tsx';
import { navigate, newTaskHref, routeHref } from './route.ts';
import type { Workspace } from './use-workspace.ts';

const MAX_TITLE_CHARS = 200;

const NewProject = ({ onCreate }: { readonly onCreate: Workspace['createProject'] }) => {
  const { t } = usePreferences();
  const [title, setTitle] = useState('');
  // The same one for every try with this name, so that a lost answer never makes two projects.
  const [project, setProject] = useState(() => crypto.randomUUID());
  const id = useId();
  return (
    <form
      className="panel"
      aria-labelledby={`${id}-title`}
      onSubmit={(event) => {
        event.preventDefault();
        void onCreate(project, title).then((stored) => {
          if (!stored) return;
          setTitle('');
          setProject(crypto.randomUUID());
          navigate({ view: 'projects', project });
        });
      }}
    >
      <h2 id={`${id}-title`}>{t('project.newTitle')}</h2>
      <label className="field field-wide">
        {t('project.name')}
        <input
          type="text"
          value={title}
          maxLength={MAX_TITLE_CHARS}
          autoComplete="off"
          onChange={(event) => {
            setTitle(event.target.value);
            setProject(crypto.randomUUID());
          }}
        />
      </label>
      <div className="button-row">
        <button type="submit" className="button" disabled={title.trim() === ''}>
          {t('project.create')}
        </button>
      </div>
    </form>
  );
};

const Notes = ({
  project,
  notes,
  hasConsent,
  memoryRevision,
  workspace,
}: {
  readonly project: Project;
  readonly notes: readonly Note[];
  readonly hasConsent: boolean;
  readonly memoryRevision: number;
  readonly workspace: Workspace;
}) => {
  const { t, locale } = usePreferences();
  const hasEnded = useHasEnded();
  const [text, setText] = useState('');
  const [noteId, setNoteId] = useState(() => crypto.randomUUID());
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState<Uuid | null>(null);
  const id = useId();

  const save = (agreed: boolean): void => {
    setAsking(false);
    const consentLocale = agreed ? locale : undefined;
    const note = { id: noteId, projectId: project.id, text, consentLocale, memoryRevision };
    void workspace.saveNote(note).then((stored) => {
      if (!stored) return;
      setText('');
      setNoteId(crypto.randomUUID());
    });
  };

  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t('note.title')}</h2>
      {notes.length === 0 ? (
        <p className="helper">{t('note.empty')}</p>
      ) : (
        <ul className="notes">
          {notes.map((note) => (
            <li key={note.id}>
              <div>
                <p className="note-text">{note.text}</p>
                <p className="helper">
                  <time dateTime={note.updatedAt}>{formatTimestamp(locale, note.updatedAt)}</time>
                </p>
              </div>
              <button
                type="button"
                className="button button-secondary button-icon"
                aria-label={t('note.delete', { text: note.text.slice(0, 60) })}
                onClick={() => setDeleting(note.id)}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {hasEnded ? (
        <EndedNote text="access.noAdding" />
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (hasConsent) save(false);
            else setAsking(true);
          }}
        >
          <label className="field field-wide">
            {t('note.label')}
            <textarea
              rows={3}
              value={text}
              maxLength={MAX_NOTE_CHARS}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <div className="button-row">
            <button type="submit" className="button" disabled={text.trim() === ''}>
              {t('note.save')}
            </button>
          </div>
        </form>
      )}

      {asking && !hasEnded && (
        <ConsentDialog
          canStoreFiles={workspace.canStoreFiles}
          onAllow={() => save(true)}
          onDecline={() => {
            setAsking(false);
            workspace.declineConsent('note_declined');
          }}
        />
      )}
      {deleting !== null && notes.some((note) => note.id === deleting) && (
        <ConfirmDialog
          title={t('note.deleteTitle')}
          body={
            workspace.canStoreFiles ? (
              <>
                <p>{t('note.deleteBody')}</p>
                <p>{t('memory.answersStay')}</p>
              </>
            ) : (
              t('note.deleteBody')
            )
          }
          cancel={t('reset.cancel')}
          confirm={t('note.deleteConfirm')}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setDeleting(null);
            void workspace.deleteNote(deleting);
          }}
        />
      )}
    </section>
  );
};

export const ProjectsPage = ({
  projectId,
  state,
  workspace,
}: {
  readonly projectId: Uuid | null;
  readonly state: LocalState;
  readonly workspace: Workspace;
}) => {
  const { t } = usePreferences();
  const hasEnded = useHasEnded();
  const [deleting, setDeleting] = useState(false);
  const id = useId();
  const project = state.projects.find((item) => item.id === projectId);

  if (projectId === null || !project) {
    return (
      <>
        <h1 tabIndex={-1}>{t('nav.projects')}</h1>
        <p className="intro">{t('view.projectsIntro')}</p>
        {projectId !== null && <p className="warning">{t('project.missing')}</p>}
        {state.projects.length === 0 ? (
          <p className="helper">{t('project.empty')}</p>
        ) : (
          <ul className="cards">
            {state.projects.map((item) => (
              <li key={item.id}>
                <a href={routeHref({ view: 'projects', project: item.id })}>
                  <Folder size={20} aria-hidden="true" />
                  {item.title}
                </a>
              </li>
            ))}
          </ul>
        )}
        {hasEnded ? (
          <EndedNote text="access.noAdding" />
        ) : (
          <NewProject onCreate={workspace.createProject} />
        )}
      </>
    );
  }

  const conversations = state.conversations.filter((item) => item.projectId === project.id);
  const notes = state.notes.filter((note) => note.projectId === project.id);
  const { canStoreFiles } = workspace;
  return (
    <>
      <p>
        <a className="back" href="#projects">
          <ArrowLeft size={16} aria-hidden="true" />
          {t('project.back')}
        </a>
      </p>
      <h1 tabIndex={-1}>{project.title}</h1>
      <div className="button-row">
        {!hasEnded && (
          <a className="button" href={newTaskHref(project.id)}>
            <SquarePen size={16} aria-hidden="true" />
            {t('project.newTask')}
          </a>
        )}
        {canStoreFiles && !hasEnded && (
          <a
            className="button button-secondary"
            href={routeHref({ view: 'documents', conversation: 'new', project: project.id })}
          >
            <FileText size={16} aria-hidden="true" />
            {t('nav.create')}
          </a>
        )}
        <button
          type="button"
          className="button button-secondary"
          aria-label={t('project.delete', { name: project.title })}
          onClick={() => setDeleting(true)}
        >
          <Trash2 size={16} aria-hidden="true" />
          {t('project.deleteConfirm')}
        </button>
      </div>
      <section className="panel" aria-labelledby={`${id}-conversations`}>
        <h2 id={`${id}-conversations`}>{t('project.conversations')}</h2>
        {conversations.length === 0 ? (
          <p className="helper">{t('project.noConversations')}</p>
        ) : (
          <ConversationList
            conversations={conversations}
            runs={state.workflowRuns}
            currentId={null}
            onDelete={(conversation) => void workspace.deleteConversation(conversation)}
          />
        )}
      </section>
      {!canStoreFiles && <OutdatedConsent state={state} workspace={workspace} />}
      <Notes
        key={project.id}
        project={project}
        notes={notes}
        hasConsent={memoryConsentOf(state, canStoreFiles) !== undefined}
        memoryRevision={state.memoryRevision}
        workspace={workspace}
      />
      {canStoreFiles && (
        <>
          <ProjectFiles
            key={`files-${project.id}`}
            project={project}
            state={state}
            workspace={workspace}
          />
          <section className="panel" aria-labelledby={`${id}-consent`}>
            <h2 id={`${id}-consent`}>{t('consent.title')}</h2>
            <MemoryConsent state={state} workspace={workspace} />
          </section>
        </>
      )}
      {deleting && (
        <ConfirmDialog
          title={t('project.deleteTitle')}
          body={
            canStoreFiles ? (
              <>
                <p>
                  {t('memory.projectDelete', {
                    notes: notes.length,
                    files: state.files.filter((file) => file.projectId === project.id).length,
                    conversations: conversations.length,
                  })}
                </p>
                <p>{t('memory.projectDeleteMore')}</p>
              </>
            ) : (
              t('project.deleteBody')
            )
          }
          cancel={t('reset.cancel')}
          confirm={t('project.deleteConfirm')}
          onCancel={() => setDeleting(false)}
          onConfirm={() => {
            setDeleting(false);
            void workspace.deleteProject(project.id).then((isGone) => {
              if (isGone) navigate({ view: 'projects', project: null }, { replace: true });
            });
          }}
        />
      )}
    </>
  );
};
