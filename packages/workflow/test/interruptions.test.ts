import {
  simulatedCredits,
  type LocalState,
  type Workflow,
  type WorkflowStore,
} from '@ai-hub/contracts';
import {
  createMemoryStateStore,
  INITIAL_SIMULATED_CREDITS,
  type MockClientOptions,
  type StateStore,
} from '@ai-hub/mock-client';
import { describe, expect, it, vi } from 'vitest';
import {
  begin,
  createBrowser,
  credits,
  EVERY_KIND_COST,
  EVERY_KIND_DONE,
  everyKind,
  finish,
  ids,
  runIn,
  spentIn,
  costOf,
  summaryOf,
  taskStep,
  workflowOf,
  type Tab,
} from './support.ts';

/*
 * Something happens at every moment at which the demo reads or writes, before and after it. The
 * first test counts the moments, so none is left out when the code changes.
 */

/** Calls `event` at one moment after the run was created. Returns the number of moments. */
const interrupt = async (
  moment: number,
  event: (
    tabs: { store: StateStore; first: Tab; second: Tab },
    at: { runId: string; epoch: string },
  ) => void,
  balance: number = INITIAL_SIMULATED_CREDITS,
  workflow: Workflow = everyKind,
  options: Partial<MockClientOptions> = {},
) => {
  const store = createMemoryStateStore();
  const browser = createBrowser(store, options);
  let count = -1;
  const place: { at?: { runId: string; epoch: string } } = {};
  const second = browser.openTab();
  const first = browser.openTab({
    onAccess: (tab) => {
      if (!place.at) return;
      count += 1;
      if (count === moment) event({ store, first: tab, second }, place.at);
    },
  });
  await first.client.loadState();
  await store.update((state) => ({
    ...(state as LocalState),
    simulatedCreditBalance: simulatedCredits(balance),
  }));
  const at = await begin(first, workflow);
  place.at = at;
  // It may fail because of the event. The tests look at what is stored afterwards.
  await Promise.race([finish(first, at).catch(() => undefined), first.dead]);
  return { store, browser, first, second, at, moments: count + 1 };
};

const { moments } = await interrupt(-1, () => undefined);
const every = Array.from({ length: moments }, (_moment, index) => index);

// Each of these goes through hundreds of runs, which can take longer on a busy computer.
describe('a workflow that is interrupted at every moment', { timeout: 30_000 }, () => {
  it('has many such moments', () => {
    expect(moments).toBeGreaterThan(80);
  });

  it('goes on after a crash, and no step is lost, repeated or paid twice', async () => {
    for (const moment of every) {
      const { browser, at } = await interrupt(moment, ({ first }) => first.kill());
      const reopened = browser.openTab();
      await finish(reopened, at);
      const state = await reopened.client.loadState();
      expect(summaryOf(state, at.runId), `moment ${moment}`).toEqual(EVERY_KIND_DONE);
    }
  });

  it('finds a task that has used the last credits', async () => {
    for (const moment of every) {
      const { browser, at } = await interrupt(moment, ({ first }) => first.kill(), EVERY_KIND_COST);
      const reopened = browser.openTab();
      await finish(reopened, at);
      const state = await reopened.client.loadState();
      expect(summaryOf(state, at.runId), `moment ${moment}`).toEqual({
        ...EVERY_KIND_DONE,
        spent: INITIAL_SIMULATED_CREDITS,
      });
    }
  });

  it.each([
    ['goes on', 'critique', 'completed'],
    ['ends', 'synthesis', 'failed'],
  ] as const)(
    'keeps which answers have failed, and %s without a %s',
    async (_name, brokenStage, status) => {
      const workflow = workflowOf(
        taskStep(ids.first, 'One', { reviewModelId: 'mock-model-b' }),
        taskStep(ids.second, 'Two', {
          taskType: 'compare',
          additionalModelIds: ['mock-model-b'],
          dependsOn: [ids.first],
        }),
        taskStep(ids.stop, 'Three', { taskType: 'council', dependsOn: [ids.second] }),
      );
      const options: Partial<MockClientOptions> = {
        scenario: ({ modelId }, stage) =>
          modelId === 'mock-model-b' || stage === brokenStage ? 'provider_error' : 'normal',
      };
      const run = (moment: number) =>
        interrupt(moment, ({ first }) => first.kill(), undefined, workflow, options);
      const whole = await run(-1);
      const expected = summaryOf(await whole.first.client.loadState(), whole.at.runId);
      expect(expected).toMatchObject({ status, cost: 20, spent: 20 });
      expect(expected.answers.filter((answer) => answer === 'failed')).toHaveLength(3);
      for (let moment = 0; moment < whole.moments; moment += 1) {
        const { browser, at } = await run(moment);
        const reopened = browser.openTab();
        await finish(reopened, at);
        const state = await reopened.client.loadState();
        expect(summaryOf(state, at.runId), `moment ${moment}`).toEqual(expected);
      }
    },
  );

  it('goes on after two crashes', async () => {
    for (const moment of every.filter((index) => index % 3 === 0)) {
      const { browser, at } = await interrupt(moment, ({ first }) => first.kill());
      let count = 0;
      const again = browser.openTab({
        onAccess: (tab) => {
          count += 1;
          if (count === 1 + (moment % 17)) tab.kill();
        },
      });
      const done = finish(again, at);
      done.catch(() => undefined);
      await Promise.race([done, again.dead]);
      const last = browser.openTab();
      await finish(last, at);
      const state = await last.client.loadState();
      expect(summaryOf(state, at.runId), `moment ${moment}`).toEqual(EVERY_KIND_DONE);
    }
  });

  it('is taken over by the tab that was waiting', async () => {
    for (const moment of every.filter((index) => index % 5 === 0)) {
      const { second, at } = await interrupt(moment, (tabs, place) => {
        const follower = finish(tabs.second, place);
        follower.catch(() => undefined);
        tabs.first.kill();
      });
      await finish(second, at);
      const state = await second.client.loadState();
      expect(summaryOf(state, at.runId), `moment ${moment}`).toEqual(EVERY_KIND_DONE);
    }
  });

  it('stays in the tab that started it, however fast another tab sees it', async () => {
    const browser = createBrowser(createMemoryStateStore());
    const own = browser.openTab();
    const other = browser.openTab();
    const { epoch } = await own.client.loadState();
    const taken: Promise<unknown>[] = [];
    let isDone = false;
    let isEarly = false;
    const unsubscribe = other.client.subscribeState({
      onState: ({ workflowRuns }) => {
        for (const { id } of workflowRuns) {
          const result = other.runner.carryOn({ runId: id, epoch });
          taken.push(result.then(() => (isEarly ||= !isDone)));
        }
      },
      onError: () => undefined,
    });
    // The storage answers the tab that wrote only after the other one has seen the run.
    const slow = browser.openTab({
      change: (client) => {
        const { workflows } = client;
        if (!workflows) throw new Error('The demo stores workflows');
        const saveRun: WorkflowStore['saveRun'] = async (input) => {
          await workflows.saveRun(input);
          await vi.waitFor(() => expect(taken).not.toEqual([]));
        };
        return { ...client, workflows: { ...workflows, saveRun } };
      },
    });
    const { run, result } = await slow.runner.start({
      workflow: workflowOf(taskStep(ids.first, 'Only one')),
      input: '',
      maxCharge: credits(10),
      epoch,
    });
    await expect(result).resolves.toEqual({ status: 'ended' });
    isDone = true;
    await Promise.all(taken);
    unsubscribe();
    expect(isEarly).toBe(false);
    const state = await own.client.loadState();
    expect(runIn(state, run.id).status).toBe('completed');
    expect(spentIn(state)).toBe(5);
  });

  it('says why a new run was refused, and keeps no lock', async () => {
    const { client, runner } = createBrowser(createMemoryStateStore()).openTab();
    const input = {
      workflow: workflowOf(taskStep(ids.first, 'Only one')),
      input: '',
      maxCharge: credits(10),
    };
    await expect(runner.start({ ...input, epoch: crypto.randomUUID() })).rejects.toMatchObject({
      data: { code: 'STATE_RESET' },
    });
    runner.close();
    const { epoch } = await client.loadState();
    expect((await client.loadState()).workflowRuns).toEqual([]);
    await expect(runner.create({ ...input, epoch })).resolves.toMatchObject({ status: 'running' });
  });

  it('ends when the person stops it, and its cost is exactly what was charged', async () => {
    for (const moment of every) {
      const stops: Promise<unknown>[] = [];
      const { first, at } = await interrupt(moment, (tabs, place) => {
        stops.push(tabs.first.runner.stop(place));
      });
      expect(await Promise.all(stops), `moment ${moment}`).toEqual([{ status: 'ended' }]);
      const state = await first.client.loadState();
      const run = runIn(state, at.runId);
      expect(['cancelled', 'completed'], `moment ${moment}`).toContain(run.status);
      expect(costOf(run), `moment ${moment}`).toBe(spentIn(state));
      expect(
        run.steps.every(
          ({ status, charge }) => status === 'skipped' || charge || status === 'completed',
        ),
      ).toBe(true);
    }
  });

  it('ends when the person stops it in another tab', async () => {
    for (const moment of every) {
      const stops: Promise<unknown>[] = [];
      const { first, second, at } = await interrupt(moment, (tabs, place) => {
        stops.push(tabs.second.runner.stop(place));
      });
      expect(await Promise.all(stops), `moment ${moment}`).toEqual([{ status: 'ended' }]);
      await first.runner.carryOn(at);
      const state = await second.client.loadState();
      const run = runIn(state, at.runId);
      expect(['cancelled', 'completed'], `moment ${moment}`).toContain(run.status);
      // A step that this tab did not run may have been charged. Then its cost is left open.
      const open = run.steps.some(({ request, charge }) => request && !charge);
      if (!open) expect(costOf(run), `moment ${moment}`).toBe(spentIn(state));
      expect(costOf(run), `moment ${moment}`).toBeLessThanOrEqual(spentIn(state));
      expect(spentIn(state)).toBeLessThanOrEqual(EVERY_KIND_COST);
    }
  });

  it('is deleted with its conversation, and nothing of it comes back', async () => {
    let deleted = 0;
    for (const moment of every) {
      const deletions: Promise<string | undefined>[] = [];
      const { store, first, second, at } = await interrupt(moment, (tabs, place) => {
        deletions.push(
          (async () => {
            const { conversations } = await tabs.second.client.loadState();
            const [conversation] = conversations;
            if (!conversation) return undefined;
            const { epoch } = place;
            await tabs.second.client.deleteConversation({ id: conversation.id, epoch });
            return JSON.stringify(await tabs.store.read());
          })(),
        );
      });
      const [afterwards] = await Promise.all(deletions);
      const result = await first.runner.carryOn(at);
      if (afterwards === undefined) {
        // There was no conversation yet, so the run went on.
        expect(result, `moment ${moment}`).toEqual({ status: 'ended' });
        continue;
      }
      deleted += 1;
      expect(result, `moment ${moment}`).toEqual({ status: 'gone' });
      expect(await second.runner.carryOn(at)).toEqual({ status: 'gone' });
      // Not one write came after the deletion, and so no charge.
      expect(JSON.stringify(await store.read()), `moment ${moment}`).toBe(afterwards);
      const state = await second.client.loadState();
      expect(state).toMatchObject({ workflowRuns: [], conversations: [], messages: [] });
      expect(afterwards).not.toContain('My notes');
    }
    expect(deleted).toBeGreaterThan(50);
  });

  it('is gone after a reset, and nothing of it comes back', async () => {
    for (const moment of every) {
      const resets: Promise<unknown>[] = [];
      const { first, second, at } = await interrupt(moment, (tabs) => {
        resets.push(tabs.second.client.resetState());
      });
      await Promise.all(resets);
      expect(await first.runner.carryOn(at), `moment ${moment}`).toEqual({ status: 'gone' });
      const state = await second.client.loadState();
      expect(state.workflowRuns).toEqual([]);
      expect(state.messages).toEqual([]);
      expect(spentIn(state)).toBe(0);
    }
  });
});
