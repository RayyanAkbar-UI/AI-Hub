import { useEffect, useState } from 'react';

const TICK_MS = 15_000;

/** The time for what the screen says about planned times. As exact as the watcher of schedules. */
export const useNow = (): string => {
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date().toISOString()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
};
