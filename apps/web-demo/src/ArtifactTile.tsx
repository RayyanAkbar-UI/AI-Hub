import type { Artifact, Uuid } from '@ai-hub/contracts';
import { Download, Eye, EyeOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CreatedReference } from './CreatedFile.tsx';
import { toDataUrl, useFiles } from './files.ts';
import { usePreferences } from './preferences.tsx';

type Content =
  | { readonly kind: 'image' | 'video' | 'audio'; readonly url: string }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failed' };

const isPreviewable = ({ mime, previewArtifactId }: Artifact): boolean =>
  previewArtifactId !== undefined || /^(?:image|video|audio|text)\//.test(mime);

/** A video or a sound plays itself. Its preview is only a still picture. */
const shownFile = ({ id, mime, previewArtifactId }: Artifact): Uuid =>
  /^(?:video|audio)\//.test(mime) ? id : (previewArtifactId ?? id);

const Preview = ({ artifact }: { readonly artifact: Artifact }) => {
  const { t } = usePreferences();
  const { read } = useFiles();
  const [content, setContent] = useState<Content | null>(null);

  useEffect(() => {
    let ignore = false;
    const load = async (): Promise<Content> => {
      const { artifact: file, bytes } = await read(shownFile(artifact));
      const [type] = file.mime.split('/');
      if (type === 'text') return { kind: 'text', text: new TextDecoder().decode(bytes) };
      if (type !== 'image' && type !== 'video' && type !== 'audio') return { kind: 'failed' };
      return { kind: type, url: await toDataUrl(file.mime, bytes) };
    };
    load().then(
      (loaded) => {
        if (!ignore) setContent(loaded);
      },
      () => {
        if (!ignore) setContent({ kind: 'failed' });
      },
    );
    return () => {
      ignore = true;
    };
  }, [artifact, read]);

  const label = t('artifact.previewAlt', { name: artifact.displayName });
  switch (content?.kind) {
    case undefined:
      return <p className="helper">{t('app.loading')}</p>;
    case 'failed':
      return <p className="helper">{t('artifact.missing')}</p>;
    case 'text':
      return (
        // Focusable, so that the keyboard can scroll it.
        <pre className="artifact-text" tabIndex={0} role="region" aria-label={label}>
          {content.text}
        </pre>
      );
    case 'image':
      return <img className="artifact-media" src={content.url} alt={label} />;
    case 'video':
      return <video className="artifact-media" src={content.url} controls aria-label={label} />;
    case 'audio':
      return <audio className="artifact-media" src={content.url} controls aria-label={label} />;
  }
};

export const ArtifactTile = ({ artifact }: { readonly artifact: Artifact }) => {
  const { t } = usePreferences();
  const { download } = useFiles();
  const [open, setOpen] = useState(false);
  const { displayName: name } = artifact;
  return (
    <div className="artifact">
      <div className="artifact-info">
        <p className="artifact-name">{name}</p>
        <p className="helper">
          <span className="badge">{t('artifact.sample')}</span>{' '}
          {t('artifact.meta', {
            extension: artifact.extension.toUpperCase(),
            bytes: artifact.sizeBytes,
          })}
        </p>
        <p className="helper">{t('artifact.origin')}</p>
      </div>
      <div className="button-row">
        {isPreviewable(artifact) && (
          <button
            type="button"
            className="button button-secondary button-icon"
            aria-expanded={open}
            aria-label={t(open ? 'artifact.previewHide' : 'artifact.preview', { name })}
            title={t(open ? 'artifact.previewHide' : 'artifact.preview', { name })}
            onClick={() => setOpen(!open)}
          >
            {open ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          </button>
        )}
        <button
          type="button"
          className="button button-secondary"
          aria-label={t('artifact.downloadNamed', { name })}
          onClick={() => void download(artifact)}
        >
          <Download size={16} aria-hidden="true" />
          {t('result.download')}
        </button>
      </div>
      {open && <Preview artifact={artifact} />}
    </div>
  );
};

/** A reference that is stored in a message, or the file that a running task has just delivered. */
export const ArtifactReference = ({
  id,
  arrived,
}: {
  readonly id: Uuid;
  readonly arrived?: Artifact;
}) => {
  const { t } = usePreferences();
  const { samples, created } = useFiles();
  const sample = samples.find((one) => one.id === id);
  if (sample) return <ArtifactTile artifact={sample} />;
  if (!created) return <p className="helper">{t('artifact.missing')}</p>;
  // Until the samples are here, nobody knows whether it is one of them.
  return samples.length === 0 ? null : <CreatedReference id={id} arrived={arrived} />;
};
