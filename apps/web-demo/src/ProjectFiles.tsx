import {
  MAX_FILES_PER_PROJECT,
  MAX_UPLOAD_BYTES,
  UPLOAD_KINDS,
  type LocalState,
  type Project,
  type StoredFile,
  type Uuid,
} from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { CircleAlert, CircleCheck, Download, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  checkContent,
  checkFile,
  formatSize,
  memoryConsentOf,
  type UploadProblem,
} from './memory.ts';
import { ConsentDialog, UsedSpace } from './MemoryConsent.tsx';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { failureMessage } from './reason-text.ts';
import type { Workspace } from './use-workspace.ts';
import { EndedNote, useHasEnded } from './access.tsx';

/** A file that the person has chosen here. Stored ones stay in the list as a result. */
interface Item {
  readonly id: Uuid;
  readonly file: File;
  readonly status: 'waiting' | 'sending' | 'stored' | UploadProblem;
}

const isProblem = (status: Item['status']): status is UploadProblem =>
  status !== 'waiting' && status !== 'sending' && status !== 'stored';

/** Another try can only help if something else than the file was the reason. */
const FINAL: readonly Item['status'][] = ['kind', 'name', 'size', 'empty', 'not_text'];

const holdsFiles = ({ dataTransfer }: DragEvent): boolean =>
  dataTransfer?.types.includes('Files') ?? false;

export const ProjectFiles = ({
  project,
  state,
  workspace,
}: {
  readonly project: Project;
  readonly state: LocalState;
  readonly workspace: Workspace;
}) => {
  const { t, locale } = usePreferences();
  const hasEnded = useHasEnded();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [items, setItems] = useState<readonly Item[]>([]);
  /** Files that wait for the answer to the question about the consent. */
  const [asking, setAsking] = useState<readonly Item[] | null>(null);
  const [isOver, setIsOver] = useState(false);
  const [deleting, setDeleting] = useState<StoredFile | null>(null);
  const queue = useRef<{ readonly item: Item; readonly memoryRevision: number }[]>([]);
  const isBusy = useRef(false);

  const files = state.files.filter((file) => file.projectId === project.id);
  const hasConsent = memoryConsentOf(state, true) !== undefined;

  // A file that misses the box would otherwise replace the page, and with it what was typed.
  useEffect(() => {
    const keepPage = (event: DragEvent): void => {
      if (holdsFiles(event)) event.preventDefault();
    };
    addEventListener('dragover', keepPage);
    addEventListener('drop', keepPage);
    return () => {
      removeEventListener('dragover', keepPage);
      removeEventListener('drop', keepPage);
    };
  }, []);

  const setStatus = (itemId: Uuid, status: Item['status']): void =>
    setItems((current) => current.map((one) => (one.id === itemId ? { ...one, status } : one)));

  const send = async ({ id: fileId, file }: Item, memoryRevision: number) => {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      return 'unreadable';
    }
    const problem = checkContent(bytes);
    if (problem) return problem;
    const { name } = file;
    const upload = { id: fileId, projectId: project.id, name, bytes, memoryRevision };
    return (await workspace.uploadFile(upload)) ?? 'stored';
  };

  /** One file after the other, in the order of the person. */
  const upload = async (added: readonly Item[], memoryRevision: number): Promise<void> => {
    queue.current.push(...added.map((item) => ({ item, memoryRevision })));
    if (isBusy.current) return;
    isBusy.current = true;
    for (let next = queue.current.shift(); next; next = queue.current.shift()) {
      setStatus(next.item.id, 'sending');
      setStatus(next.item.id, await send(next.item, next.memoryRevision));
    }
    isBusy.current = false;
  };

  const begin = (wanted: readonly Item[]): void => {
    if (wanted.length === 0) return;
    if (hasConsent) void upload(wanted, state.memoryRevision);
    else setAsking(wanted);
  };

  const add = (chosen: readonly File[]): void => {
    if (chosen.length === 0) return;
    const added = chosen.map((file): Item => {
      return { id: crypto.randomUUID(), file, status: checkFile(file) ?? 'waiting' };
    });
    // Results of earlier uploads have been read. Files that are not stored stay.
    setItems((current) => [...current.filter(({ status }) => status !== 'stored'), ...added]);
    begin(added.filter(({ status }) => status === 'waiting'));
  };

  const retry = (item: Item): void => {
    setStatus(item.id, 'waiting');
    begin([item]);
    // The button goes away.
    list.current?.focus();
  };

  const answer = async (isAllowed: boolean): Promise<void> => {
    const wanted = asking ?? [];
    setAsking(null);
    const revision = isAllowed ? await workspace.allowMemory(locale, state.memoryRevision) : null;
    if (!isAllowed) workspace.declineConsent('note_declined');
    if (revision !== null) {
      await upload(wanted, revision);
      return;
    }
    const ids = new Set(wanted.map((item) => item.id));
    setItems((current) =>
      current.map((one) => (ids.has(one.id) ? { ...one, status: 'FORBIDDEN' } : one)),
    );
  };

  const problemText = (problem: UploadProblem): string => {
    switch (problem) {
      case 'kind':
        return t('file.wrongKind');
      case 'name':
        return t('file.wrongName');
      case 'size':
        return t('file.tooLarge', { size: formatSize(locale, MAX_UPLOAD_BYTES) });
      case 'empty':
        return t('file.noContent');
      case 'not_text':
        return t('file.notText');
      case 'unreadable':
        return t('file.unreadable');
      case 'room':
        return t('file.noRoom');
      case 'count':
        return t('file.tooMany', { count: MAX_FILES_PER_PROJECT });
      case 'INVALID_INPUT':
        return t('file.refused');
      case 'FORBIDDEN':
        return t(hasConsent ? 'memory.changed' : 'file.noConsent');
      default:
        return failureMessage(t, problem);
    }
  };

  const sending = items.find(({ status }) => status === 'sending');
  const isWaiting = items.some(({ status }) => status === 'waiting');
  const announced = sending
    ? t('file.sending', { name: sending.file.name })
    : items.length > 0 && !isWaiting
      ? t('file.result', {
          stored: items.filter(({ status }) => status === 'stored').length,
          failed: items.filter(({ status }) => isProblem(status)).length,
        })
      : null;

  return (
    <section
      className={isOver ? 'panel drop-zone drop-zone-over' : 'panel drop-zone'}
      aria-labelledby={`${id}-title`}
      onDragOver={(event) => {
        if (hasEnded || !holdsFiles(event.nativeEvent)) return;
        event.preventDefault();
        setIsOver(true);
      }}
      onDragLeave={(event) => {
        // Moving over a child leaves the box only in the eyes of the event.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false);
      }}
      onDrop={(event) => {
        setIsOver(false);
        if (!holdsFiles(event.nativeEvent)) return;
        event.preventDefault();
        if (!hasEnded) add([...event.dataTransfer.files]);
      }}
    >
      <h2 id={`${id}-title`}>{t('file.title')}</h2>
      {files.length === 0 ? (
        <p className="helper">{t('file.empty')}</p>
      ) : (
        <ul className="notes">
          {files.map((file) => (
            <li key={file.id}>
              <div>
                <p className="note-text">{file.displayName}</p>
                <p className="helper">
                  {t('file.meta', {
                    kind: file.kind.toUpperCase(),
                    size: formatSize(locale, file.sizeBytes),
                    time: formatTimestamp(locale, file.createdAt),
                  })}
                </p>
              </div>
              <div className="item-actions">
                <button
                  type="button"
                  className="button button-secondary button-icon"
                  aria-label={t('file.download', { name: file.displayName })}
                  onClick={() => void workspace.downloadStored(file)}
                >
                  <Download size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="button button-secondary button-icon"
                  aria-label={t('file.delete', { name: file.displayName })}
                  onClick={() => setDeleting(file)}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {hasEnded ? (
        <EndedNote text="access.noAdding" />
      ) : (
        <>
          <div id={`${id}-rules`}>
            <p>
              {t('file.rules', {
                size: formatSize(locale, MAX_UPLOAD_BYTES),
                count: MAX_FILES_PER_PROJECT,
              })}
            </p>
            <p className="helper">
              <UsedSpace space={workspace.space} /> {t('file.drop')}
            </p>
          </div>
          {/* Its own button speaks the language of the browser, so another one opens it. */}
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept={UPLOAD_KINDS.map((kind) => `.${kind}`).join(',')}
            onChange={(event) => {
              add([...(event.target.files ?? [])]);
              // Choosing the same file again counts as a new choice.
              event.target.value = '';
            }}
          />
          <div className="button-row">
            <button
              ref={choose}
              type="button"
              className="button"
              aria-describedby={`${id}-rules`}
              onClick={() => input.current?.click()}
            >
              <Upload size={16} aria-hidden="true" />
              {t('file.choose')}
            </button>
          </div>
        </>
      )}

      <div role="status" className="upload-status">
        {announced}
      </div>
      {items.length > 0 && (
        <ul ref={list} className="notes" tabIndex={-1} aria-label={t('file.unsentTitle')}>
          {items.map((item) => (
            <li key={item.id}>
              <div>
                <p className="note-text">{item.file.name}</p>
                {isProblem(item.status) ? (
                  <p className="field-error">
                    <CircleAlert size={16} aria-hidden="true" />
                    {problemText(item.status)}
                  </p>
                ) : (
                  <p className="helper upload-state">
                    {item.status === 'stored' && <CircleCheck size={16} aria-hidden="true" />}
                    {t(
                      item.status === 'stored'
                        ? 'file.stored'
                        : item.status === 'sending'
                          ? 'file.uploading'
                          : 'file.waiting',
                    )}
                  </p>
                )}
              </div>
              {isProblem(item.status) && (
                <div className="item-actions">
                  {!hasEnded && !FINAL.includes(item.status) && (
                    <button
                      type="button"
                      className="button button-secondary"
                      aria-label={t('file.retry', { name: item.file.name })}
                      onClick={() => retry(item)}
                    >
                      <RotateCcw size={16} aria-hidden="true" />
                      {t('file.retryShort')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-secondary button-icon"
                    aria-label={t('file.dismiss', { name: item.file.name })}
                    onClick={() => {
                      setItems((current) => current.filter((one) => one.id !== item.id));
                      choose.current?.focus();
                    }}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {asking && !hasEnded && (
        <ConsentDialog
          canStoreFiles
          onAllow={() => void answer(true)}
          onDecline={() => void answer(false)}
        />
      )}
      {deleting && files.some((file) => file.id === deleting.id) && (
        <ConfirmDialog
          title={t('file.deleteTitle')}
          body={
            <>
              <p>{t('file.deleteBody', { name: deleting.displayName })}</p>
              <p>{t('memory.answersStay')}</p>
            </>
          }
          cancel={t('reset.cancel')}
          confirm={t('file.deleteConfirm')}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setDeleting(null);
            void workspace.deleteFile(deleting.id).then(() => choose.current?.focus());
          }}
        />
      )}
    </section>
  );
};
