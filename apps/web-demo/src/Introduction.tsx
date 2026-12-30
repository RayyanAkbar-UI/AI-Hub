import { TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { usePreferences } from './preferences.tsx';
import { useReal } from './real-answers.ts';
import { LanguageChoice } from './Segmented.tsx';

const STEPS = 3;

/**
 * Shown above the workspace until it is finished or skipped, and again after a reset. It never
 * covers the workspace, so a reset in another tab does not take the focus away. Continuing is
 * not a consent, and nothing is recorded except that the introduction was seen.
 */
export const Introduction = ({
  onTrySample,
  onDone,
}: {
  readonly onTrySample: () => void;
  readonly onDone: () => void;
}) => {
  const { t } = usePreferences();
  const hasReal = useReal() !== null;
  const [step, setStep] = useState(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(step);

  useEffect(() => {
    // Not on the first screen, where the focus must stay where the person left it.
    if (shownStep.current === step) return;
    shownStep.current = step;
    heading.current?.focus();
  }, [step]);

  return (
    <section className="introduction" aria-labelledby="introduction-title">
      <p className="helper">{t('onboarding.step', { current: step, total: STEPS })}</p>
      <h2 id="introduction-title" ref={heading} tabIndex={-1}>
        {step === 1 && t('onboarding.welcomeTitle')}
        {step === 2 && t('onboarding.dataTitle')}
        {step === 3 && t('onboarding.startTitle')}
      </h2>
      {step === 1 && <p>{t(hasReal ? 'real.welcome' : 'onboarding.welcomeBody')}</p>}
      {step === 2 && (
        <>
          <p>{t(hasReal ? 'real.aboutStorage' : 'onboarding.dataBody')}</p>
          <p className="warning">
            <TriangleAlert size={20} aria-hidden="true" />
            {t('onboarding.dataWarning')}
          </p>
          <p>{t('onboarding.dataDelete')}</p>
        </>
      )}
      {step === 3 && <p>{t('onboarding.startBody')}</p>}
      {/* In every step, and at the same place, so a switch keeps the step and the focus. */}
      <div className="introduction-language">
        <LanguageChoice showLegend />
        {step === 1 && <p className="helper">{t('onboarding.languageHint')}</p>}
      </div>
      <div className="button-row">
        {step < STEPS ? (
          <button type="button" className="button" onClick={() => setStep(step + 1)}>
            {t('onboarding.next')}
          </button>
        ) : (
          <>
            <button type="button" className="button" onClick={onTrySample}>
              {t('onboarding.trySample')}
            </button>
            <button type="button" className="button button-secondary" onClick={onDone}>
              {t('onboarding.openWorkspace')}
            </button>
          </>
        )}
        {step > 1 && (
          <>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setStep(step - 1)}
            >
              {t('onboarding.back')}
            </button>
            {step < STEPS && (
              <button type="button" className="button button-secondary" onClick={onDone}>
                {t('onboarding.skip')}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
};
