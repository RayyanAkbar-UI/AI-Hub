import { Check, Mic } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Modal } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { LISTEN_LIMIT_MS, withSpoken, type ListenResult } from './voice-listener.ts';
import { useVoice, type Voice } from './voice.ts';

const seconds = LISTEN_LIMIT_MS / 1_000;

const REASON_KEYS = {
  unsupported: 'voice.unsupported',
  unavailable: 'voice.unavailable',
  unknown: 'voice.unsupported',
  downloadable: 'voice.notDownloaded',
  downloading: 'voice.downloading',
  no_consent: 'voice.discarded',
  no_permission: 'voice.noPermission',
  no_microphone: 'voice.noMicrophone',
  failed: 'voice.failed',
} as const satisfies Record<Extract<ListenResult, { status: 'refused' }>['reason'], string>;

type Note =
  | (typeof REASON_KEYS)[keyof typeof REASON_KEYS]
  | 'voice.closed'
  | 'voice.added'
  | 'voice.addedPart'
  | 'voice.nothing'
  | 'voice.installed'
  | 'voice.installFailed';

interface Props {
  /** The text that the words are added to. */
  readonly text: string;
  readonly disabled: boolean;
  readonly onText: (text: string) => void;
}

const DictationControls = ({
  voice,
  text,
  disabled,
  onText,
}: Props & { readonly voice: Voice }) => {
  const { t, locale } = usePreferences();
  const { listener, hasConsent, agree, stopReading } = voice;
  const [phase, setPhase] = useState<'closed' | 'starting' | 'open' | 'closing' | 'installing'>(
    'closed',
  );
  const [note, setNote] = useState<Note>('voice.closed');
  const [question, setQuestion] = useState<'consent' | 'package' | null>(null);
  /** The person can type while they speak, so the words go to the text of that moment. */
  const latest = useRef({ text, onText });
  useLayoutEffect(() => {
    latest.current = { text, onText };
  });
  /** What is being said now, for the place where it began. */
  const spoken = useRef({ isCancelled: false });
  const isActive = phase === 'starting' || phase === 'open' || phase === 'closing';

  const cancel = useCallback((): void => {
    // Also what the browser has recognized already, but this page has not taken yet.
    spoken.current.isCancelled = true;
    listener.cancel();
  }, [listener]);
  // A started task, another view, conversation or language close the microphone.
  useEffect(() => cancel, [cancel, disabled, locale]);
  useEffect(() => {
    if (!isActive) return;
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') cancel();
    };
    document.addEventListener('keydown', onEscape);
    return () => document.removeEventListener('keydown', onEscape);
  }, [isActive, cancel]);

  const close = (reason: Note): void => {
    setNote(reason);
    setPhase('closed');
  };

  const take = (result: ListenResult, isCancelled: boolean): void => {
    if (isCancelled || result.status === 'cancelled') close('voice.discarded');
    else if (result.status === 'refused') {
      close(REASON_KEYS[result.reason]);
      if (result.reason === 'downloadable') setQuestion('package');
    } else if (result.text.trim() === '') close('voice.nothing');
    else {
      const { text: before, onText: write } = latest.current;
      const after = withSpoken(before, result.text);
      write(after);
      close(after.endsWith(result.text.trim()) ? 'voice.added' : 'voice.addedPart');
    }
  };

  const listen = (): void => {
    stopReading();
    setPhase('starting');
    const own = { isCancelled: false };
    spoken.current = own;
    void listener
      .listen({ locale, hasConsent: true, onOpen: () => setPhase('open') })
      .then((result) => take(result, own.isCancelled));
  };

  const onPress = (): void => {
    if (phase === 'open') {
      setPhase('closing');
      listener.release();
    } else if (phase !== 'closed') return;
    else if (!listener.isSupported) close('voice.unsupported');
    else if (hasConsent) listen();
    else setQuestion('consent');
  };

  /** Only from the click, which the browser asks for as well. The microphone stays closed. */
  const install = (): void => {
    setQuestion(null);
    setPhase('installing');
    void listener
      .install(locale)
      .then((isReady) => close(isReady ? 'voice.installed' : 'voice.installFailed'));
  };

  return (
    <div className="dictation">
      <div className="button-row">
        <button
          type="button"
          className="button button-secondary"
          disabled={disabled}
          // Not `disabled`, which would take the focus away for a moment.
          aria-disabled={phase === 'starting' || phase === 'closing' || phase === 'installing'}
          onClick={onPress}
        >
          {phase === 'open' ? (
            <Check size={16} aria-hidden="true" />
          ) : (
            <Mic size={16} aria-hidden="true" />
          )}
          {t(phase === 'open' ? 'voice.finish' : 'voice.speak')}
        </button>
        {isActive && (
          <button type="button" className="button button-secondary" onClick={cancel}>
            {t('voice.cancel')}
          </button>
        )}
      </div>
      <p aria-live="polite" className="helper">
        {phase === 'closed'
          ? t(note)
          : phase === 'open'
            ? `${t('voice.open')}. ${t('voice.openHint', { seconds })}`
            : t(`voice.${phase}`)}
      </p>
      {/* In view wherever the page is scrolled to. The line above says it to a screen reader. */}
      {phase === 'open' && (
        <p className="microphone-open" aria-hidden="true">
          <Mic size={16} />
          {t('voice.open')}
        </p>
      )}
      {question === 'consent' && (
        <Modal
          title={t('voice.consentTitle')}
          onDismiss={() => setQuestion(null)}
          actions={
            <>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setQuestion(null)}
              >
                {t('reset.cancel')}
              </button>
              <button
                type="button"
                className="button"
                onClick={() => {
                  setQuestion(null);
                  agree();
                  listen();
                }}
              >
                {t('voice.consentYes')}
              </button>
            </>
          }
        >
          <p>{t('voice.consentLocal')}</p>
          <p>{t('voice.consentMicrophone', { seconds })}</p>
          <p>{t('voice.consentWords')}</p>
          <p>{t('voice.consentEnds')}</p>
        </Modal>
      )}
      {question === 'package' && (
        <Modal
          title={t('voice.packageTitle')}
          onDismiss={() => setQuestion(null)}
          actions={
            <>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setQuestion(null)}
              >
                {t('voice.packageNo')}
              </button>
              <button type="button" className="button" onClick={install}>
                {t('voice.packageYes')}
              </button>
            </>
          }
        >
          <p>{t('voice.packageWhy')}</p>
          <p>{t('voice.packageSource')}</p>
          <p>{t('voice.packageNothing')}</p>
        </Modal>
      )}
    </div>
  );
};

/** Fills a text by voice. It never replaces what is there and starts nothing. */
export const Dictation = ({
  place,
  ...props
}: Props & {
  /** Where the text belongs. What is said for one place never goes to another. */
  readonly place: string;
}) => {
  const voice = useVoice();
  return voice && <DictationControls key={place} voice={voice} {...props} />;
};
