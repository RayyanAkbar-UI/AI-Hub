import { setImmediate } from 'node:timers/promises';

/** Work between two pauses. A stop and other tasks wait only for a fraction of a second. */
const UNITS = 20_000;

/**
 * Lets the caller stop the work and keeps the server answering. Returns true when enough work was
 * done for a pause, so that inner loops need not wait for a promise at each step:
 * `if (pace.spend(n)) await pace.pause()`.
 */
export class Pace {
  readonly #signal: AbortSignal;
  #left = UNITS;

  constructor(signal: AbortSignal) {
    this.#signal = signal;
    signal.throwIfAborted();
  }

  spend(units: number): boolean {
    this.#left -= units;
    return this.#left <= 0;
  }

  async pause(): Promise<void> {
    this.#left = UNITS;
    await setImmediate();
    this.#signal.throwIfAborted();
  }

  async step(units: number): Promise<void> {
    if (this.spend(units)) await this.pause();
  }
}
