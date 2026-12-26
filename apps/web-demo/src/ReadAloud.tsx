import type { Uuid } from '@ai-hub/contracts';
import { Square, Volume2 } from 'lucide-react';
import { useEffect } from 'react';
import { usePreferences } from './preferences.tsx';
import { useVoice } from './voice.ts';

/** Reads one finished answer with a voice of this computer. */
export const ReadAloud = ({ id, text }: { readonly id: Uuid; readonly text: string }) => {
  const { t, locale } = usePreferences();
  const voice = useVoice();
  const isReading = voice?.readingId === id;
  const stopReading = voice?.stopReading;
  // An answer that leaves the screen is not read any longer. Another one that has taken over is.
  useEffect(() => (isReading ? () => stopReading?.(id) : undefined), [isReading, stopReading, id]);
  if (!voice || text.trim() === '') return null;
  return (
    <div className="read-aloud">
      <button
        type="button"
        className="button button-secondary"
        onClick={() => (isReading ? voice.stopReading() : voice.read(id, text, locale))}
      >
        {isReading ? (
          <Square size={16} aria-hidden="true" />
        ) : (
          <Volume2 size={16} aria-hidden="true" />
        )}
        {t(isReading ? 'voice.stopReading' : 'voice.read')}
      </button>
      <p aria-live="polite" className="helper">
        {voice.failure?.id === id &&
          t(voice.failure.reason === 'no_voice' ? 'voice.noVoice' : 'voice.readFailed')}
      </p>
    </div>
  );
};
