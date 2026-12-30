import { LOGO } from '@ai-hub/ui';
import logoUrl from '@ai-hub/ui/logo.webp';
import { isDesktopApp } from './desktop.ts';
import { usePreferences } from './preferences.tsx';
import { useReal } from './real-answers.ts';
import { ResetDialog } from './ResetDialog.tsx';

export const About = ({
  running,
  onReset,
}: {
  readonly running: boolean;
  readonly onReset: () => void;
}) => {
  const { t } = usePreferences();
  const real = useReal();
  return (
    <section className="panel about" aria-labelledby="about-title">
      <img src={logoUrl} alt={t('about.logoAlt')} width={LOGO.width} height={LOGO.height} />
      <div>
        <h2 id="about-title">{t('about.title')}</h2>
        <p>{t(real ? 'real.aboutStorage' : 'about.storage')}</p>
        <p>{t(real ? 'real.aboutMoney' : 'billing.noRealMoney')}</p>
        <p>
          {/* The app window has no back button, so it shows the texts in a second window. */}
          <a href="third-party-notices.txt" target={isDesktopApp() ? '_blank' : undefined}>
            {t('about.licenses')}
          </a>
        </p>
        <ResetDialog disabled={running} onConfirm={onReset} />
      </div>
    </section>
  );
};
