import { setImmediate } from 'node:timers/promises';

/**
 * Lets other work of the server go on. Throws the reason of `signal` if the caller stopped, and
 * then there is no file, not even a part of one.
 */
export const pause = async (signal: AbortSignal): Promise<void> => {
  await setImmediate();
  signal.throwIfAborted();
};
