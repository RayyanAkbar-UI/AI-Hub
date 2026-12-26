import type { Artifact, Uuid } from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { Download, Eye, EyeOff, Info, Trash2, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { formatText } from './demo-text.ts';
import type { StoredSpace } from './extension.ts';
import { isMedia, useFiles, type CreatedFiles as Created } from './files.ts';
import { formatSize } from './memory.ts';
import { UsedSpace } from './MemoryConsent.tsx';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { CreatedMedia, CreatedPreview } from './Preview.tsx';

const FORMATS = ['docx', 'xlsx', 'pptx', 'pdf', 'image', 'video', 'audio'] as const;

const Tile = ({
  artifact,
  created,
  onDeleted,
}: {
  readonly artifact: Artifact;
  /** Absent for a moment, until the file is in the library and can be used. */
  readonly created: Created | null;
  /** The button that had the focus is gone. */
  readonly onDeleted?: () => void;
}) => {
  const { t, locale } = usePreferences();
  const [isOpen, setIsOpen] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const { id, displayName: name, extension, mime } = artifact;
  // The media types begin with the same words as the formats.
  const format = FORMATS.find((one) => one === extension || mime.startsWith(`${one}/`));
  const previewLabel = t(isOpen ? 'artifact.previewHide' : 'artifact.preview', { name });
  return (
    <div className="artifact">
      <div className="artifact-info">
        <p className="artifact-name">{name}</p>
        <p className="helper">
          <span className="badge">{t('history.simulatedBadge')}</span>{' '}
          {t('file.meta', {
            kind: format ? formatText(t, format) : extension.toUpperCase(),
            size: formatSize(locale, artifact.sizeBytes),
            time: formatTimestamp(locale, artifact.createdAt),
          })}
        </p>
        <p className="helper">{t('created.origin')}</p>
      </div>
      {created && (
        <div className="button-row">
          <button
            type="button"
            className="button button-secondary button-icon"
            aria-expanded={isOpen}
            aria-label={previewLabel}
            title={previewLabel}
            onClick={() => setIsOpen(!isOpen)}
          >
            {isOpen ? (
              <EyeOff size={16} aria-hidden="true" />
            ) : (
              <Eye size={16} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className="button button-secondary"
            aria-label={t('artifact.downloadNamed', { name })}
            onClick={() => void created.download(artifact)}
          >
            <Download size={16} aria-hidden="true" />
            {t('result.download')}
          </button>
          <button
            type="button"
            className="button button-secondary button-icon"
            aria-label={t('file.delete', { name })}
            title={t('file.delete', { name })}
            onClick={() => setIsAsking(true)}
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {created && isOpen && isMedia(artifact) && (
        <CreatedMedia artifact={artifact} load={created.preview} read={created.read} />
      )}
      {created && isOpen && !isMedia(artifact) && (
        <CreatedPreview artifact={artifact} load={created.preview} />
      )}
      {created && isAsking && (
        <ConfirmDialog
          title={t('file.deleteTitle')}
          body={
            <>
              <p className="artifact-name">{name}</p>
              <p>{t('created.deleteBody')}</p>
            </>
          }
          cancel={t('reset.cancel')}
          confirm={t('file.deleteConfirm')}
          onCancel={() => setIsAsking(false)}
          onConfirm={() => {
            setIsAsking(false);
            void created.remove(id).then((isGone) => {
              if (isGone) onDeleted?.();
            });
          }}
        />
      )}
    </div>
  );
};

/** A created file in the answer that names it, also before this tab has it and after it was deleted. */
export const CreatedReference = ({
  id,
  arrived,
}: {
  readonly id: Uuid;
  /** Known from the running task, before the library has it. */
  readonly arrived: Artifact | undefined;
}) => {
  const { t } = usePreferences();
  const { created, isGone } = useFiles();
  const place = useRef<HTMLDivElement>(null);
  const artifact = created?.items.find((one) => one.id === id);
  const shown = artifact ?? arrived;
  return (
    <div ref={place} tabIndex={-1}>
      {shown ? (
        <Tile
          artifact={shown}
          created={(artifact && created) ?? null}
          onDeleted={() => place.current?.focus()}
        />
      ) : (
        <p className="helper">{t(isGone(id) ? 'created.deleted' : 'created.unconfirmed')}</p>
      )}
    </div>
  );
};

const isFull = (space: StoredSpace | null): boolean =>
  space !== null && space.usedBytes >= space.limitBytes;

/** What a task that creates a file costs, and whether there is room for one. Not in the demo. */
export const CreationRules = ({
  space,
  ofMedia = false,
}: {
  readonly space: StoredSpace | null;
  /** A task can make several files then. */
  readonly ofMedia?: boolean;
}) => {
  const { t } = usePreferences();
  const { created } = useFiles();
  if (!created) return null;
  return (
    <>
      <p className="mode-notice">
        <Info size={20} aria-hidden="true" />
        {t(ofMedia ? 'media.charge' : 'created.charge')}
      </p>
      {isFull(space) && (
        <p className="warning">
          <TriangleAlert size={20} aria-hidden="true" />
          {t('created.spaceFull')}
        </p>
      )}
    </>
  );
};

/** The documents or the media that tasks have created, the newest first. Not in the demo. */
export const CreatedFiles = ({
  space,
  ofMedia = false,
}: {
  readonly space: StoredSpace | null;
  readonly ofMedia?: boolean;
}) => {
  const { t } = usePreferences();
  const { created } = useFiles();
  const title = useRef<HTMLHeadingElement>(null);
  if (!created) return null;
  const items = created.items
    .filter((artifact) => isMedia(artifact) === ofMedia)
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <section className="panel" aria-labelledby="created-title">
      <h2 id="created-title" ref={title} tabIndex={-1}>
        {t(ofMedia ? 'media.created' : 'created.title')}
      </h2>
      <p>{t('created.listIntro')}</p>
      <p className="helper">
        <UsedSpace space={space} />
      </p>
      {items.length === 0 ? (
        <p className="helper">{t('created.empty')}</p>
      ) : (
        <ul className="created-files">
          {items.map((artifact) => (
            <li key={artifact.id}>
              <Tile
                artifact={artifact}
                created={created}
                onDeleted={() => title.current?.focus()}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
