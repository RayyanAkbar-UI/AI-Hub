import { OctagonX, Pause, Play, Square } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePreferences } from './preferences.tsx';
import { clockText, minutesText, secondsUntil, spokenMinutes } from './time-left.ts';
import type { Workspace } from './use-workspace.ts';

/** The time left of a pause. The clock is only seen. A screen reader hears its start and its end. */
const PauseTime = ({ until }: { readonly until: string }) => {
  const { t, locale } = usePreferences();
  const [seconds, setSeconds] = useState(() => secondsUntil(until, Date.now()));
  const [atStart] = useState(seconds);
  const [isSpoken, setIsSpoken] = useState(false);
  useEffect(() => {
    // A text that comes together with its place is often not read.
    const soon = setTimeout(() => setIsSpoken(true), 100);
    const timer = setInterval(() => setSeconds(secondsUntil(until, Date.now())), 1_000);
    return () => {
      clearTimeout(soon);
      clearInterval(timer);
    };
  }, [until]);
  const spoken = minutesText(locale, spokenMinutes(seconds, atStart));
  return (
    <>
      <p className="pause-time" aria-hidden="true">
        {t('pause.left', { time: clockText(seconds) })}
      </p>
      <p className="visually-hidden" aria-live="polite">
        {isSpoken && t('pause.left', { time: spoken })}
      </p>
    </>
  );
};

/** Pauses and stops what is running, and stays in view wherever the person is. */
export const TaskBar = ({
  onStop,
  pausing,
  pausedUntil,
  onStopAll,
}: {
  /** Absent if this page has no task of its own. */
  readonly onStop?: (() => void) | undefined;
  readonly pausing?: Workspace['pausing'];
  readonly pausedUntil: string | null;
  /** Absent if there is only one. */
  readonly onStopAll?: (() => void) | undefined;
}) => {
  const { t } = usePreferences();
  const bar = useRef<HTMLDivElement>(null);
  // The buttons go away with the task, so the focus moves to the title of the view.
  useLayoutEffect(() => {
    const own = bar.current;
    return () => {
      if (own?.contains(document.activeElement)) {
        document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
      }
    };
  }, []);
  // Going back with the keyboard scrolls a control to the top, where this bar would cover it. How
  // high the bar is depends on the language, the window and the zoom.
  useLayoutEffect(() => {
    const own = bar.current;
    if (!own) return undefined;
    const { style } = document.documentElement;
    const observer = new ResizeObserver(() => {
      const end = Number.parseFloat(getComputedStyle(own).top) + own.offsetHeight;
      style.setProperty('--task-bar-end', `${end}px`);
    });
    observer.observe(own);
    return () => {
      observer.disconnect();
      style.removeProperty('--task-bar-end');
    };
  }, []);
  const isAsked = pausing?.isAsked === true;
  return (
    <div ref={bar} className="stop-bar">
      {pausedUntil !== null && <PauseTime key={pausedUntil} until={pausedUntil} />}
      <div className="button-row">
        {/* One button in one place, so that the focus stays. */}
        {pausing && (
          <button
            type="button"
            className="button button-secondary"
            aria-disabled={isAsked && pausedUntil === null}
            onClick={() => {
              if (pausedUntil !== null) void pausing.resume();
              else if (!isAsked) void pausing.pause();
            }}
          >
            {pausedUntil === null ? (
              <Pause size={16} aria-hidden="true" />
            ) : (
              <Play size={16} aria-hidden="true" />
            )}
            {t(pausedUntil === null ? 'pause.action' : 'pause.resume')}
          </button>
        )}
        {onStop && (
          <button type="button" className="button button-secondary" onClick={onStop}>
            <Square size={16} aria-hidden="true" />
            {t('run.stop')}
          </button>
        )}
        {onStopAll && (
          <button type="button" className="button button-secondary" onClick={onStopAll}>
            <OctagonX size={16} aria-hidden="true" />
            {t('run.stopAll')}
          </button>
        )}
      </div>
    </div>
  );
};
