import type { LocalState } from '@ai-hub/contracts';
import { MemoryConsent } from './MemoryConsent.tsx';
import { usePreferences } from './preferences.tsx';
import { navigate } from './route.ts';
import { LanguageChoice, ThemeChoice } from './Segmented.tsx';
import type { Workspace } from './use-workspace.ts';

export const SettingsPage = ({
  state,
  workspace,
}: {
  readonly state: LocalState;
  readonly workspace: Workspace;
}) => {
  const { t, setIntro } = usePreferences();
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
          <dd>{t('settings.modeOff')}</dd>
        </dl>
      </section>

      <section className="panel" aria-labelledby="consent-title">
        <h2 id="consent-title">{t('consent.title')}</h2>
        <MemoryConsent state={state} workspace={workspace} />
      </section>
    </>
  );
};
