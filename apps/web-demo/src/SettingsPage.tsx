import { MAX_INSTRUCTIONS, type LocalState } from '@ai-hub/contracts';
import { MemoryConsent } from './MemoryConsent.tsx';
import { usePreferences } from './preferences.tsx';
import { useReal } from './real-answers.ts';
import { RealProviders } from './RealProviders.tsx';
import { navigate } from './route.ts';
import { LanguageChoice, ThemeChoice } from './Segmented.tsx';
import type { Workspace } from './use-workspace.ts';

export const SettingsPage = ({
  state,
  workspace,
  hasInstructions,
}: {
  readonly state: LocalState;
  readonly workspace: Workspace;
  readonly hasInstructions: boolean;
}) => {
  const { t, setIntro } = usePreferences();
  const real = useReal();
  return (
    <>
      <h1 tabIndex={-1}>{t('nav.settings')}</h1>
      <p className="intro">{t('settings.intro')}</p>

      <section className="panel" aria-labelledby="display-title">
        <h2 id="display-title">{t('settings.display')}</h2>
        <div className="settings-choices">
          <LanguageChoice showLegend />
          <ThemeChoice showLegend />
        </div>
        <p className="helper">{t('onboarding.languageHint')}</p>
        <div className="button-row">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              setIntro('pending');
              navigate({ view: 'chat', conversation: 'new', project: null });
            }}
          >
            {t('onboarding.replay')}
          </button>
        </div>
      </section>

      <section className="panel" aria-labelledby="modes-title">
        <h2 id="modes-title">{t('settings.modes')}</h2>
        <p>{t('settings.modesBody')}</p>
        <dl className="facts">
          <dt>{t('mode.mock')}</dt>
          <dd>{t('settings.modeActive')}</dd>
          <dt>{t('mode.local')}</dt>
          <dd>{t('settings.modeOff')}</dd>
          <dt>{t('mode.live')}</dt>
          <dd>{t(real ? 'real.settingsState' : 'settings.modeOff')}</dd>
        </dl>
      </section>

      {real ? (
        <section className="panel" aria-labelledby="providers-title">
          <h2 id="providers-title">{t('providers.title')}</h2>
          <p>{t('real.settingsProviders')}</p>
          <div className="button-row">
            <a className="button button-secondary" href="#real">
              {t('real.openPage')}
            </a>
          </div>
        </section>
      ) : (
        <RealProviders />
      )}

      {hasInstructions && (
        <section className="panel" aria-labelledby="instructions-title">
          <h2 id="instructions-title">{t('instruction.title')}</h2>
          <p>{t('instruction.intro')}</p>
          <p className="helper">
            {t('instruction.count', { count: state.instructions.length, limit: MAX_INSTRUCTIONS })}
          </p>
          <div className="button-row">
            <a className="button button-secondary" href="#instructions">
              {t('instruction.manage')}
            </a>
          </div>
        </section>
      )}

      <section className="panel" aria-labelledby="consent-title">
        <h2 id="consent-title">{t('consent.title')}</h2>
        <MemoryConsent state={state} workspace={workspace} />
      </section>
    </>
  );
};
