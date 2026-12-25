import {
  MAX_PROMPT_CHARS,
  SELECTION_STATE_ATTRIBUTE,
  SelectionHandoffSchema,
  type SelectionHandoff,
  type SelectionReceived,
  type SelectionState,
} from '@ai-hub/contracts';
import { CircleAlert, Info } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Readable, SelectionProps } from './extension.ts';
import { usePreferences } from './preferences.tsx';

const page = document.documentElement;
const setState = (state: SelectionState): void =>
  page.setAttribute(SELECTION_STATE_ATTRIBUTE, state);
const isReady = (): boolean => page.getAttribute(SELECTION_STATE_ATTRIBUTE) === 'ready';

/**
 * Says on the page that nobody is signed in. It follows the session itself and does not wait for
 * the screen, so after a sign-out nothing is taken any more.
 */
export const closeWhileSignedOut = (view: Readable<{ readonly status: string }>): void => {
  const follow = (): void => {
    const { status } = view.get();
    if (status === 'signed_out') setState('signed_out');
    else if (status !== 'signed_in') page.removeAttribute(SELECTION_STATE_ATTRIBUTE);
  };
  view.subscribe(follow);
  follow();
};

/** The question as it would be with this text, without words that the person has not seen. */
const textOf = ({ text, source }: SelectionHandoff): string =>
  [text, source && [source.title, source.url].filter(Boolean).join('\n')]
    .filter(Boolean)
    .join('\n\n');

type Outcome = 'used' | 'dismissed';

/**
 * Text from the browser extension. Any script in this window could have sent it, so it is checked,
 * shown as text, and used only after a click. Nothing here can start a task. See ADR-021.
 */
export const SelectionPanel = ({ question, onUse, onDismiss }: SelectionProps) => {
  const { t } = usePreferences();
  const [shown, setShown] = useState<{
    readonly handoff: SelectionHandoff;
    /** There was another one that the person had not used yet. */
    readonly isReplacement: boolean;
  } | null>(null);
  const [outcome, setOutcome] = useState<{
    readonly kind: Outcome;
    /** The message goes when the person writes on. */
    readonly question: string;
  } | null>(null);
  const seen = useRef(new Set<string>());
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (event.source !== window || event.origin !== location.origin || !isReady()) return;
      const { success, data } = SelectionHandoffSchema.safeParse(event.data);
      if (!success || seen.current.has(data.id)) return;
      seen.current.add(data.id);
      setOutcome(null);
      setShown((current) => ({ handoff: data, isReplacement: current !== null }));
    };
    addEventListener('message', onMessage);
    setState('ready');
    return () => {
      removeEventListener('message', onMessage);
      if (isReady()) page.removeAttribute(SELECTION_STATE_ATTRIBUTE);
    };
  }, []);

  const handoff = shown?.handoff;
  useEffect(() => {
    if (!handoff) return;
    // Only now is it on the screen, which is all that this answer says.
    const received: SelectionReceived = {
      kind: 'aihub.selection_received',
      version: 1,
      id: handoff.id,
    };
    window.postMessage(received, location.origin);
    heading.current?.focus();
  }, [handoff]);

  if (!handoff) {
    const isShown = outcome?.question === question;
    return (
      <div role="status" className="selection-status">
        {isShown && (
          <p className="mode-notice">
            <Info size={20} aria-hidden="true" />
            {t(outcome.kind === 'used' ? 'selection.used' : 'selection.dismissed')}
          </p>
        )}
      </div>
    );
  }

  const text = textOf(handoff);
  const hasQuestion = question.trim() !== '';
  const together = `${question.trimEnd()}\n\n${text}`;
  const isTooLong = hasQuestion && together.length > MAX_PROMPT_CHARS;
  const use = (next: string): void => {
    setShown(null);
    setOutcome({ kind: 'used', question: next });
    onUse(next);
  };
  const { source } = handoff;
  return (
    <section className="panel selection" aria-labelledby="selection-title">
      <h2 id="selection-title" ref={heading} tabIndex={-1}>
        {t('selection.title')}
      </h2>
      <p className="warning">
        <CircleAlert size={20} aria-hidden="true" />
        {t('selection.outside')}
      </p>
      {shown.isReplacement && <p className="helper">{t('selection.replaced')}</p>}
      <div
        className="selection-text"
        role="group"
        aria-labelledby="selection-title"
        // Scrolls, so it can be reached with the keyboard.
        tabIndex={0}
      >
        <div dir="auto">{handoff.text}</div>
      </div>
      {source ? (
        <div className="selection-source">
          <p className="helper">{t('selection.source')}</p>
          {source.title && <p dir="auto">{source.title}</p>}
          {/* Not a link: nobody has checked where it leads. */}
          <p className="mono">{source.url}</p>
        </div>
      ) : (
        <p className="helper">{t('selection.noSource')}</p>
      )}
      {hasQuestion && <p>{t('selection.hasText')}</p>}
      {isTooLong && (
        <p id="selection-too-long" className="helper">
          {t('selection.tooLong', { limit: MAX_PROMPT_CHARS })}
        </p>
      )}
      <div className="button-row">
        {hasQuestion ? (
          <>
            <button
              type="button"
              className="button"
              disabled={isTooLong}
              aria-describedby={isTooLong ? 'selection-too-long' : undefined}
              onClick={() => use(together)}
            >
              {t('selection.add')}
            </button>
            <button type="button" className="button button-secondary" onClick={() => use(text)}>
              {t('selection.replace')}
            </button>
          </>
        ) : (
          <button type="button" className="button" onClick={() => use(text)}>
            {t('selection.use')}
          </button>
        )}
        <button
          type="button"
          className="button button-secondary"
          onClick={() => {
            setShown(null);
            setOutcome({ kind: 'dismissed', question });
            onDismiss();
          }}
        >
          {t('selection.dismiss')}
        </button>
      </div>
    </section>
  );
};
