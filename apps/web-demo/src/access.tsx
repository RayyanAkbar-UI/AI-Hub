import type { AccountAccess, Locale } from '@ai-hub/contracts';
import { formatTimestamp, type Translate } from '@ai-hub/i18n';
import { CircleAlert, TriangleAlert } from 'lucide-react';
import { createContext, use } from 'react';
import { usePreferences } from './preferences.tsx';
import { useHash } from './route.ts';
import { useNow } from './use-now.ts';

const DAY_MS = 86_400_000;
/** From here on, every view says that the access ends soon. */
const SOON_DAYS = 7;

/**
 * Whether the service refuses new tasks and new content of this person. Null in the demo, which
 * has no accounts and none of their limits.
 */
export const EndedContext = createContext<boolean | null>(null);
export const useHasEnded = (): boolean => use(EndedContext) ?? false;

const ENDED_TEXT = { expired: 'access.expired', revoked: 'access.revoked' } as const;

/** Null while the access lasts. */
export const endedText = (
  t: Translate,
  locale: Locale,
  { state, endsAt }: AccountAccess,
): string | null =>
  state === 'active' || endsAt === null
    ? null
    : t(ENDED_TEXT[state], { time: formatTimestamp(locale, endsAt) });

/** Whole days until the end. Below zero if the clock of this computer is ahead of the server's. */
export const daysUntil = (endsAt: string, now: string): number =>
  Math.floor((Date.parse(endsAt) - Date.parse(now)) / DAY_MS);

/** In every view but the one it leads to, which says the same. */
export const AccessBanner = ({ access }: { readonly access: AccountAccess | null }) => {
  const { t, locale } = usePreferences();
  const now = useNow();
  const isOnAccountPage = useHash() === '#account';
  if (isOnAccountPage || !access || access.endsAt === null || access.deletesAt === null) {
    return null;
  }
  const { endsAt, deletesAt } = access;
  const ended = endedText(t, locale, access);
  if (ended === null && daysUntil(endsAt, now) >= SOON_DAYS) return null;
  return (
    <p className="warning">
      <TriangleAlert size={20} aria-hidden="true" />
      <span>
        {ended === null
          ? t('access.soon', { time: formatTimestamp(locale, endsAt) })
          : `${ended} ${t('access.stillWorks', { time: formatTimestamp(locale, deletesAt) })}`}{' '}
        <a href="#account">{t('access.toAccount')}</a>
      </span>
    </p>
  );
};

/** Stands where a person could start a task or add something before the access ended. */
export const EndedNote = ({ text }: { readonly text: 'access.noTask' | 'access.noAdding' }) => {
  const { t } = usePreferences();
  return (
    <p className="warning">
      <CircleAlert size={20} aria-hidden="true" />
      {t(text)}
    </p>
  );
};
