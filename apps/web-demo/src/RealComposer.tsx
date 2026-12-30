import { LIVE_BOUNDS } from '@ai-hub/contracts';
import { formatMicroIdr } from '@ai-hub/i18n';
import { CircleAlert, CircleOff, ReceiptText, Square } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import {
  PROVIDER_NAMES,
  realReasonOf,
  realReasonText,
  type RealComposerProps,
  type RealQuestion,
} from './real-answers.ts';
import { remainingOf } from './real-money.ts';
import { failureMessage, failureOf } from './reason-text.ts';

/** One question to a real provider. It is sent only from the dialog that names its highest cost. */
export const RealComposer = ({
  status,
  onQuote,
  question,
  onQuestion,
  hasOtherChoices,
  running,
  onSend,
  onStop,
}: RealComposerProps) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const [isChecking, setIsChecking] = useState(false);
  const [asked, setAsked] = useState<RealQuestion | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  const { approval, offReason } = status;
  const provider = approval ? PROVIDER_NAMES[approval.provider] : '';
  const prompt = question.trim();
  const limit = LIVE_BOUNDS.questionChars;
  const isTooLong = prompt.length > limit;
  const isOff = offReason !== null || approval === null;

  const check = async (): Promise<void> => {
    if (isChecking || running || isOff) return;
    setProblem(null);
    if (prompt === '' || isTooLong) {
      setProblem(isTooLong ? t('feedback.tooLong', { limit }) : t('composer.emptyPrompt'));
      document.getElementById(`${id}-question`)?.focus();
      return;
    }
    setIsChecking(true);
    const wanted = { prompt, modelId: approval.modelId };
    try {
      // The first request accepts no more than what is left of the approval.
      const accepted = await onQuote({ ...wanted, accepted: remainingOf(status) }, locale);
      if (isHere.current) setAsked({ ...wanted, accepted });
    } catch (error) {
      // Nobody has accepted an amount yet, so what is too much here is what is left.
      const reason = realReasonOf(error);
      const shown = reason === 'above_accepted' ? 'above_remaining' : reason;
      if (isHere.current) {
        setProblem(shown ? realReasonText(t, shown) : failureMessage(t, failureOf(error)));
      }
    } finally {
      if (isHere.current) setIsChecking(false);
    }
  };

  return (
    <form
      className="composer real-composer"
      aria-labelledby={`${id}-label`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (running) onStop();
        else void check();
      }}
    >
      {/* During the own question, the reason would be this very question. */}
      {isOff && !running && (
        <p className="warning">
          <CircleOff size={20} aria-hidden="true" />
          <span>
            {t('real.off')} {offReason && realReasonText(t, offReason)}{' '}
            <a href="#real">{t('real.openPage')}</a>
          </span>
        </p>
      )}
      <div id={`${id}-rules`} className="real-rules">
        {provider !== '' && (
          <>
            <p>{t('real.sent', { provider })}</p>
            <p>{t('real.kept', { provider })}</p>
          </>
        )}
        <p>{t('feedback.careful')}</p>
        <p>{t('real.unavailable')}</p>
        {hasOtherChoices && (
          <p className="warning">
            <CircleAlert size={20} aria-hidden="true" />
            {t('real.leftOut')}
          </p>
        )}
      </div>
      <div className="field field-wide">
        <label id={`${id}-label`} htmlFor={`${id}-question`}>
          {t('real.question')}
        </label>
        <textarea
          id={`${id}-question`}
          rows={4}
          value={question}
          readOnly={running}
          aria-invalid={isTooLong}
          aria-describedby={`${id}-length ${id}-rules`}
          onChange={(event) => {
            setProblem(null);
            onQuestion(event.target.value);
          }}
        />
        <span id={`${id}-length`} className={isTooLong ? 'field-error' : 'helper'}>
          {isTooLong && <CircleAlert size={16} aria-hidden="true" />}
          {t('feedback.length', { used: prompt.length, limit })}
        </span>
      </div>
      {/* Always present, so that each problem is read out. */}
      <div role="alert" className="form-failure">
        {problem !== null && (
          <p className="field-error">
            <CircleAlert size={16} aria-hidden="true" />
            {problem}
          </p>
        )}
      </div>
      <p className="helper">{t(running ? 'real.stopNote' : 'real.newConversation')}</p>
      <div className="composer-actions">
        {/* One button in one place, so keyboard focus survives the change. */}
        <button
          type="submit"
          className={running ? 'button button-secondary' : 'button'}
          aria-disabled={!running && (isChecking || isOff)}
        >
          {running ? (
            <Square size={16} aria-hidden="true" />
          ) : (
            <ReceiptText size={16} aria-hidden="true" />
          )}
          {t(running ? 'real.stop' : isChecking ? 'server.working' : 'real.check')}
        </button>
      </div>
      {asked !== null && (
        <ConfirmDialog
          title={t('real.confirmTitle', { provider })}
          body={
            <>
              <p>
                <strong>
                  {t('real.confirmHighest', { amount: formatMicroIdr(locale, asked.accepted) })}
                </strong>
              </p>
              <p>{t('real.confirmUsual')}</p>
              <p>{t('real.confirmStop')}</p>
              <p>{t('real.sent', { provider })}</p>
            </>
          }
          cancel={t('reset.cancel')}
          confirm={t('real.send', { amount: formatMicroIdr(locale, asked.accepted) })}
          onCancel={() => setAsked(null)}
          onConfirm={() => {
            setAsked(null);
            onSend(asked);
          }}
        />
      )}
    </form>
  );
};
