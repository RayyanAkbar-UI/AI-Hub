import type { Uuid } from '@ai-hub/contracts';

/** In the storage of this tab only, which the browser deletes with the tab. */
const KEY = 'ai-hub.open-since';
/** Longer than any reload. A page that was away for longer was closed. */
const LONGEST_RELOAD_MS = 30_000;

interface Kept {
  readonly epoch: Uuid;
  /** Since when AI Hub is open in this tab. */
  readonly openSince: string;
  /** When the page was left. */
  readonly leftAt: string;
}

/**
 * Since when AI Hub is open, for the page that was loaded now. A reload goes on with the value from
 * before it, so that a question on the screen comes back. A tab that the browser opens again later
 * begins anew, because the times until then came while AI Hub was closed.
 */
export const openSinceAfter = (stored: string | null, epoch: Uuid, now: Date): string => {
  try {
    const kept = JSON.parse(stored ?? 'null') as Partial<Kept> | null;
    const since = Date.parse(kept?.openSince ?? '');
    const left = Date.parse(kept?.leftAt ?? '');
    const away = now.getTime() - left;
    if (kept?.epoch === epoch && since <= left && away >= 0 && away <= LONGEST_RELOAD_MS) {
      return new Date(since).toISOString();
    }
  } catch {
    // Not from AI Hub.
  }
  return now.toISOString();
};

export const takeOpenSince = (epoch: Uuid): string => {
  let stored: string | null = null;
  try {
    stored = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
  } catch {
    // Blocked. A reload then counts as opening AI Hub again.
  }
  return openSinceAfter(stored, epoch, new Date());
};

/** For the next person at this computer. */
export const forgetOpenSince = (): void => {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Blocked, so there is none.
  }
};

/** Remembers the value when the page is left. Returns how to stop that. */
export const keepOpenSince = (epoch: Uuid, openSince: string): (() => void) => {
  const keep = (): void => {
    const kept: Kept = { epoch, openSince, leftAt: new Date().toISOString() };
    try {
      sessionStorage.setItem(KEY, JSON.stringify(kept));
    } catch {
      // Blocked, as above.
    }
  };
  addEventListener('pagehide', keep);
  return () => removeEventListener('pagehide', keep);
};
