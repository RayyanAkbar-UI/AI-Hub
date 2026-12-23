import { Coins, Menu, WifiOff } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { usePreferences } from './preferences.tsx';
import { LanguageChoice, ThemeChoice } from './Segmented.tsx';

export const ModeBadge = () => {
  const { t } = usePreferences();
  return (
    <span className="badge">
      <span className="badge-dot" aria-hidden="true" />
      {t('mode.mock')}
    </span>
  );
};

const subscribeToNetwork = (listener: () => void): (() => void) => {
  addEventListener('online', listener);
  addEventListener('offline', listener);
  return () => {
    removeEventListener('online', listener);
    removeEventListener('offline', listener);
  };
};

export const Header = ({
  credits,
  showLanguage,
  railOpen,
  onToggleRail,
}: {
  readonly credits: number | null;
  /** False while the introduction shows the language selector itself. */
  readonly showLanguage: boolean;
  readonly railOpen: boolean;
  readonly onToggleRail: () => void;
}) => {
  const { t } = usePreferences();
  const online = useSyncExternalStore(subscribeToNetwork, () => navigator.onLine);

  return (
    <header className="app-header" aria-label={t('nav.header')}>
      <button
        type="button"
        className="button button-secondary button-icon rail-toggle"
        aria-expanded={railOpen}
        aria-controls="rail"
        aria-label={t('nav.menu')}
        title={t('nav.menu')}
        onClick={onToggleRail}
      >
        <Menu size={20} aria-hidden="true" />
      </button>
      <span className="wordmark">AI Hub</span>
      <ModeBadge />
      {!online && (
        <span className="badge badge-neutral">
          <WifiOff size={14} aria-hidden="true" />
          {t('nav.offline')}
        </span>
      )}
      {credits !== null && (
        <span className="credits">
          <Coins size={16} aria-hidden="true" />
          {t('billing.balance', { credits })}
        </span>
      )}
      <div className="header-settings">
        {showLanguage && <LanguageChoice />}
        <ThemeChoice />
      </div>
    </header>
  );
};
