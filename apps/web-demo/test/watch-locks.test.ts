import { describe, expect, it } from 'vitest';
import { watchLocks } from '../src/watch-locks.ts';

const RUN = '10000000-0000-4000-8000-000000000001';
const NAME = `ai-hub-workflow-${RUN}`;

const watch = () => {
  const held = new Set<string>();
  const locks = watchLocks(new FakeLocks() as unknown as LockManager, (runId, isHeld) =>
    isHeld ? held.add(runId) : held.delete(runId),
  );
  return { held, locks };
};

/** Gives every lock at once, except one that is taken. */
class FakeLocks {
  static taken: Promise<undefined> | undefined;
  async request(
    _name: string,
    options: LockOptions,
    work: (lock: object | null) => unknown,
  ): Promise<unknown> {
    if (FakeLocks.taken && options.ifAvailable) return work(null);
    await FakeLocks.taken;
    return work({});
  }
}

describe('the runs that this tab carries on', () => {
  it('has a run only while its lock is held here', async () => {
    const { held, locks } = watch();
    const taken = Promise.withResolvers<undefined>();
    const end = Promise.withResolvers<string>();
    FakeLocks.taken = taken.promise;
    const result = locks.request(NAME, {}, () => end.promise);
    await Promise.resolve();
    // Another tab has it.
    expect([...held]).toEqual([]);
    FakeLocks.taken = undefined;
    taken.resolve(undefined);
    await expect.poll(() => [...held]).toEqual([RUN]);
    end.resolve('ended');
    expect(await result).toBe('ended');
    expect([...held]).toEqual([]);
  });

  it('forgets a run that fails, and does not count other locks or the lock of a stop', async () => {
    const { held, locks } = watch();
    const seen: string[][] = [];
    const look = (): void => void seen.push([...held]);
    await locks.request('another-lock', {}, look);
    await locks.request(NAME, { ifAvailable: true }, look);
    expect(seen).toEqual([[], []]);
    await expect(
      locks.request(NAME, {}, () => {
        look();
        throw new Error('broken');
      }),
    ).rejects.toThrow('broken');
    expect(seen.at(-1)).toEqual([RUN]);
    expect([...held]).toEqual([]);
  });
});
