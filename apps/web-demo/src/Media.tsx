import type { MediaOptions } from '@ai-hub/contracts';
import { useEffect, useState } from 'react';
import { toDataUrl } from './files.ts';
import {
  MEDIA_COUNTS,
  MEDIA_SECONDS,
  MEDIA_SHAPES,
  type MediaChoice,
  type MediaShape,
} from './media-choice.ts';
import { usePreferences } from './preferences.tsx';

/** Shows an image, or a player that waits for the person. */
export const Media = ({
  mime,
  bytes,
  label,
}: {
  readonly mime: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly label: string;
}) => {
  const { t } = usePreferences();
  const [url, setUrl] = useState<string | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  useEffect(() => {
    let ignore = false;
    toDataUrl(mime, bytes).then(
      (loaded) => {
        if (!ignore) setUrl(loaded);
      },
      () => {
        if (!ignore) setHasFailed(true);
      },
    );
    return () => {
      ignore = true;
    };
  }, [mime, bytes]);
  if (hasFailed) return <p className="helper">{t('created.previewFailed')}</p>;
  if (url === null) return <p className="helper">{t('app.loading')}</p>;
  if (mime.startsWith('video/')) {
    return <video className="artifact-media" src={url} controls aria-label={label} />;
  }
  if (mime.startsWith('audio/')) {
    return <audio className="artifact-media" src={url} controls aria-label={label} />;
  }
  return <img className="artifact-media" src={url} alt={label} />;
};

/** Number and shape of images, or the length of a video or a sound. */
export const MediaFields = ({
  media,
  choice,
  disabled,
  describedBy,
  onChange,
}: {
  /** What the task asks for now. */
  readonly media: MediaOptions;
  readonly choice: MediaChoice;
  readonly disabled: boolean;
  readonly describedBy: string | undefined;
  readonly onChange: (choice: MediaChoice) => void;
}) => {
  const { t } = usePreferences();
  if (media.seconds !== undefined) {
    return (
      <label className="field">
        {t('media.length')}
        <select
          value={media.seconds}
          disabled={disabled}
          aria-describedby={describedBy}
          onChange={(event) => onChange({ ...choice, seconds: Number(event.target.value) })}
        >
          {MEDIA_SECONDS.map((seconds) => (
            <option key={seconds} value={seconds}>
              {t('media.seconds', { seconds })}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <>
      <label className="field">
        {t('media.count')}
        <select
          value={media.count}
          disabled={disabled}
          aria-describedby={describedBy}
          onChange={(event) => onChange({ ...choice, count: Number(event.target.value) })}
        >
          {MEDIA_COUNTS.map((count) => (
            <option key={count} value={count}>
              {count}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        {t('media.shape')}
        <select
          value={media.shape}
          disabled={disabled}
          aria-describedby={describedBy}
          onChange={(event) => onChange({ ...choice, shape: event.target.value as MediaShape })}
        >
          {MEDIA_SHAPES.map((shape) => (
            <option key={shape} value={shape}>
              {t(`media.${shape}`)}
            </option>
          ))}
        </select>
      </label>
    </>
  );
};
