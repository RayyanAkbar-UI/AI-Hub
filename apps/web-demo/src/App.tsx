import type { AiHubClient } from '@ai-hub/contracts';
import { LOGO } from '@ai-hub/ui';
import logoUrl from '@ai-hub/ui/logo.webp';
import { CircleAlert, Download, Info } from 'lucide-react';
import { Composer } from './Composer.tsx';
import { Conversation } from './Conversation.tsx';
import { Header } from './Header.tsx';
import { noticeText } from './notice-text.ts';
import { usePreferences } from './preferences.tsx';
import { ResetDialog } from './ResetDialog.tsx';
import { useWorkspace } from './use-workspace.ts';

export const App = ({
  client,
  estimatedCredits,
}: {
  readonly client: AiHubClient;
  readonly estimatedCredits: number;
}) => {
  const { t, locale, resetPreferences } = usePreferences();
  const { state, models, samples, run, notice, setDraft, start, stop, download, reset } =
    useWorkspace(client);
  const isError = notice?.kind === 'error' || notice?.kind === 'empty_prompt';

  return (
    <>
      <a className="skip-link" href="#main">
        {t('app.skipToContent')}
      </a>
      <Header credits={state?.simulatedCreditBalance ?? null} />
      <main id="main" tabIndex={-1}>
        <h1>{t('home.title')}</h1>
        <p className="intro">{t('home.intro')}</p>
        <p className="mode-notice">
          <Info size={20} aria-hidden="true" />
          {t('mode.mockNotice')}
        </p>

        {state && (
          <Composer
            draft={state.draft}
            models={models}
            running={run !== null}
            estimatedCredits={estimatedCredits}
            onDraft={setDraft}
            onStart={() => void start(locale)}
            onStop={stop}
          />
        )}

        {/* Always present, so screen readers announce each change. */}
        <div role="status" className={isError ? 'status status-error' : 'status'}>
          {isError && <CircleAlert size={16} aria-hidden="true" />}
          {notice ? noticeText(t, notice) : run ? t('run.running') : null}
          {!state && !notice && t('app.loading')}
        </div>

        {state && <Conversation messages={state.messages} models={models} run={run} />}

        <section className="panel" aria-labelledby="samples-title">
          <h2 id="samples-title">{t('artifact.title')}</h2>
          <p>{t('artifact.description')}</p>
          {samples.map((artifact) => (
            <div key={artifact.id} className="artifact">
              <div>
                <p className="artifact-name">{artifact.displayName}</p>
                <p className="helper">
                  {t('artifact.meta', {
                    extension: artifact.extension.toUpperCase(),
                    bytes: artifact.sizeBytes,
                  })}
                </p>
              </div>
              <button
                type="button"
                className="button button-secondary"
                aria-label={t('artifact.downloadNamed', { name: artifact.displayName })}
                onClick={() => void download(artifact)}
              >
                <Download size={16} aria-hidden="true" />
                {t('result.download')}
              </button>
            </div>
          ))}
        </section>

        <section className="panel about" aria-labelledby="about-title">
          <img src={logoUrl} alt={t('about.logoAlt')} width={LOGO.width} height={LOGO.height} />
          <div>
            <h2 id="about-title">{t('about.title')}</h2>
            <p>{t('about.storage')}</p>
            <p>{t('billing.noRealMoney')}</p>
            <p>
              <a href="third-party-notices.txt">{t('about.licenses')}</a>
            </p>
            <ResetDialog
              disabled={run !== null}
              onConfirm={() => {
                void reset().then((done) => {
                  if (done) resetPreferences();
                });
              }}
            />
          </div>
        </section>
      </main>
    </>
  );
};
