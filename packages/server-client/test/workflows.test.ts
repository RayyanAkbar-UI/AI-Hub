import { simulatedCredits, type Charge, type LocalState, type Uuid } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from '../../../apps/api/test/support.ts';
import { canRunPostgres } from '../../storage/test/cluster.ts';
import { createWorkflowRunner, type WorkflowRunner } from '../../workflow/src/index.ts';
import {
  approvalStep,
  begin,
  credits,
  finish,
  ids,
  runIn,
  statusesOf,
  taskStep,
  workflowOf,
} from '../../workflow/test/support.ts';
import type { ServerClient } from '../src/client.ts';
import { begin as ask, collect, createProfile, newPerson, task, type Profile } from './support.ts';
import { createTroubledEngine } from './troubled-engine.ts';

const workflow = workflowOf(
  taskStep(ids.first, 'Summarize this', {
    prompt: [{ type: 'text', text: 'Summarize this' }, { type: 'input' }],
  }),
  approvalStep(ids.stop, [ids.first]),
  taskStep(ids.second, 'Discuss it', {
    taskType: 'council',
    dependsOn: [ids.first, ids.stop],
    prompt: [
      { type: 'text', text: 'Discuss it' },
      { type: 'step_result', stepId: ids.first },
    ],
  }),
);
const COST = 20;

/** What the page gives to the runner. */
const runnerFor = (client: ServerClient, scope: string): WorkflowRunner =>
  createWorkflowRunner({
    client,
    locks: {
      request: (name: string, ...rest: [never]) => navigator.locks.request(scope + name, ...rest),
    },
    now: () => new Date(),
    newId: randomUUID,
    language: () => ({ uiLocale: 'id', responseLanguage: 'auto' }),
    costOf: async (runId): Promise<Charge | null> => {
      const known = await client.creditsOf(runId);
      return known && known.held === 0
        ? { kind: 'simulated', simulatedCredits: simulatedCredits(known.used) }
        : null;
    },
  });

describe.skipIf(!canRunPostgres)('workflows on the page of the local server', () => {
  let server: TestServer;
  const profiles: Profile[] = [];
  const runners: WorkflowRunner[] = [];
  /** One person in a browser of their own. */
  const enter = async (balance = 100) => {
    const scope = randomUUID();
    const profile = createProfile(server);
    profiles.push(profile);
    const person = await newPerson(server, balance);
    const open = async (options: Parameters<Profile['openTab']>[0] = {}) => {
      const tab = await profile.openTab(options);
      if (tab.view().status !== 'signed_in') await tab.session.redeem(person);
      const client = tab.client();
      const runner = runnerFor(client, scope);
      runners.push(runner);
      return { tab, client, runner };
    };
    return { profile, person, open };
  };
  const dataOf = async (profile: Profile) => {
    const data = await profile.network.json<{
      runs: unknown[];
      account: { credits: { settled: number; reserved: number } };
    }>('GET', '/me/data');
    const { settled, reserved } = data.account.credits;
    return { tasks: data.runs.length, settled, reserved };
  };
  const summary = async (profile: Profile, client: ServerClient, runId: Uuid) => {
    const state = await client.loadState();
    const stored = await profile.stores.get(client.account.epoch)?.read();
    const run = runIn(state, runId);
    return {
      status: run.status,
      costs: run.steps.map(({ charge }) => charge),
      conversations: state.conversations.length,
      questions: state.messages.filter(({ role }) => role === 'user').length,
      answers: state.messages.filter(({ role }) => role === 'assistant').length,
      openTasks: (stored as { runs: unknown[] }).runs.length,
      ...(await dataOf(profile)),
    };
  };
  const DONE = {
    status: 'completed',
    costs: [credits(5), null, credits(15)],
    conversations: 1,
    questions: 2,
    answers: 4,
    openTasks: 0,
    tasks: 2,
    settled: COST,
    reserved: 0,
  };

  beforeAll(async () => {
    server = await createTestServer({ engine: createTroubledEngine(1) });
  }, 60_000);
  afterEach(async () => {
    for (const runner of runners.splice(0)) runner.close();
    await Promise.all(profiles.splice(0).map((profile) => profile.close()));
  });
  afterAll(() => server.stop());

  /**
   * Closes the page at one moment: before or after a request, or before or after a write. Then the
   * page is opened again, and the person goes on.
   */
  const crashAt = async (moment: number) => {
    const { profile, open } = await enter();
    let count = -1;
    let isDead = false;
    const place: { at?: { runId: Uuid; epoch: Uuid }; close?: () => Promise<void> } = {};
    const death = Promise.withResolvers<undefined>();
    const pass = (): void => {
      if (isDead) throw new TypeError('The page is closed');
      if (!place.at) return;
      count += 1;
      if (count !== moment) return;
      isDead = true;
      // A closed page lets go of its locks before another one opens.
      void place.close?.().then(() => death.resolve(undefined));
      throw new TypeError('The page is closed');
    };
    const page = await open({
      through: (send) =>
        (async (url: string, init?: RequestInit) => {
          pass();
          const response = await send(url, init);
          pass();
          return response;
        }) as typeof fetch,
    });
    const store = profile.stores.get(page.client.account.epoch);
    if (!store) throw new Error('No store');
    const update = store.update.bind(store);
    store.update = async (change) => {
      pass();
      await update(change);
      pass();
    };
    place.close = async () => {
      page.runner.close();
      await page.tab.session.close();
    };
    const at = await begin(page, workflow);
    place.at = at;
    await finish(page, at).catch(() => undefined);
    if (moment >= 0) await death.promise;
    store.update = update;
    delete place.at;
    return { profile, open, at, page, moments: count + 1 };
  };

  it('stores every step and what the server has charged for it', async () => {
    const { profile, at, page } = await crashAt(-1);
    expect(await summary(profile, page.client, at.runId)).toEqual(DONE);
  });

  it('goes on after the page was closed at every moment', async () => {
    const { moments } = await crashAt(-1);
    expect(moments).toBeGreaterThan(30);
    let next = 0;
    const work = async (): Promise<void> => {
      for (let moment = next++; moment < moments; moment = next++) {
        const { profile, open, at } = await crashAt(moment);
        const { client, runner } = await open();
        // As the page does when it opens. It leaves the tasks of the workflow alone.
        const [restored] = await Promise.all([client.restore(), finish({ client, runner }, at)]);
        expect(restored.run, `moment ${moment}`).toBeNull();
        expect(await summary(profile, client, at.runId), `moment ${moment}`).toEqual(DONE);
      }
    };
    await Promise.all(Array.from({ length: 4 }, work));
  }, 120_000);

  it('asks the server itself what a stopped step has cost', async () => {
    const { profile, open } = await enter();
    const { client, runner } = await open();
    const at = await begin(
      { client, runner },
      workflowOf(taskStep(ids.first, 'hang'), taskStep(ids.second, 'Never')),
      { input: '' },
    );
    const carried = runner.carryOn(at);
    await expect.poll(async () => (await client.loadState()).messages.length).toBeGreaterThan(0);
    expect(await runner.stop(at)).toEqual({ status: 'ended' });
    expect(await carried).toEqual({ status: 'ended' });
    const run = runIn(await client.loadState(), at.runId);
    expect(statusesOf(run)).toEqual(['cancelled', 'skipped']);
    expect(run.steps[0]?.charge).toEqual(credits(0));
    expect(await dataOf(profile)).toMatchObject({ tasks: 1, settled: 0, reserved: 0 });
  });

  it('leaves a cost open that the server does not know', async () => {
    const { profile, open } = await enter();
    const { client, runner } = await open();
    const at = await begin(
      { client, runner },
      workflowOf(taskStep(ids.first, 'no-usage'), taskStep(ids.second, 'Never')),
      { input: '' },
    );
    expect(await runner.carryOn(at)).toEqual({ status: 'ended' });
    const run = runIn(await client.loadState(), at.runId);
    expect(run.steps[0]).toMatchObject({
      status: 'failed',
      errorCode: 'UNKNOWN_USAGE',
      charge: null,
    });
    expect(run.steps[1]?.status).toBe('skipped');
    expect(await dataOf(profile)).toMatchObject({ tasks: 1, settled: 0, reserved: 5 });
  });

  it('ends as failed while an administrator has paused the beta', async () => {
    const { profile, open } = await enter();
    const { client, runner } = await open();
    const at = await begin({ client, runner }, workflow);
    profile.refuseNext(/^POST \/runs$/, 'RUNS_PAUSED', 503);
    expect(await runner.carryOn(at)).toEqual({ status: 'ended' });
    const run = runIn(await client.loadState(), at.runId);
    expect(run.steps[0]).toMatchObject({ errorCode: 'RUNS_PAUSED', charge: credits(0) });
    expect(statusesOf(run)).toEqual(['failed', 'skipped', 'skipped']);
    expect(await dataOf(profile)).toEqual({ tasks: 0, settled: 0, reserved: 0 });
  });

  it('stands still over a lost connection and a sign-out, and only for its own person', async () => {
    const { profile, person, open } = await enter();
    const { tab, client, runner } = await open();
    const at = await begin({ client, runner }, workflow);
    profile.fail(/^POST \/runs$/, 'unanswered', 50);
    expect((await runner.carryOn(at)).status).toBe('interrupted');
    profile.repair();

    await tab.session.signOut();
    expect((await runner.carryOn(at)).status).toBe('interrupted');
    await tab.session.redeem(await newPerson(server));
    const other = runnerFor(tab.client(), randomUUID());
    runners.push(other);
    expect(await other.carryOn(at)).toEqual({ status: 'gone' });
    expect((await tab.client().loadState()).workflowRuns).toEqual([]);
    expect(await dataOf(profile)).toMatchObject({ tasks: 0 });

    await tab.session.signOut();
    await tab.session.signIn({ email: person.email, password: person.password });
    const again = runnerFor(tab.client(), randomUUID());
    runners.push(again);
    await finish({ client: tab.client(), runner: again }, at);
    expect(await summary(profile, tab.client(), at.runId)).toEqual(DONE);
  });

  const storageOf = async (profile: Profile, client: ServerClient): Promise<string> =>
    JSON.stringify(await profile.stores.get(client.account.epoch)?.read());

  it('is deleted with its conversation, and its task is stopped', async () => {
    const { profile, open } = await enter();
    const { client, runner } = await open();
    const steps = workflowOf(
      taskStep(ids.first, 'hang', { prompt: [{ type: 'text', text: 'hang' }, { type: 'input' }] }),
      taskStep(ids.second, 'Never'),
    );
    const at = await begin({ client, runner }, steps, { input: 'planted-input' });
    await client.workflows?.save({ workflow: steps, epoch: at.epoch });
    const carried = runner.carryOn(at);
    await expect.poll(async () => (await client.loadState()).conversations.length).toBe(1);
    expect(await storageOf(profile, client)).toContain('planted-input');
    const [conversation] = (await client.loadState()).conversations;
    await client.deleteConversation({ id: conversation?.id ?? '', epoch: at.epoch });
    expect(await carried).toEqual({ status: 'gone' });
    await expect.poll(() => dataOf(profile)).toEqual({ tasks: 1, settled: 0, reserved: 0 });
    await expect.poll(() => storageOf(profile, client)).not.toContain('planted-input');
    const state = await client.loadState();
    expect(state).toMatchObject({ workflowRuns: [], messages: [], conversations: [] });
    // The person keeps the workflow itself.
    expect(state.workflows).toEqual([steps]);
  });

  it('leaves no answer of a finished run behind after a deletion', async () => {
    const { profile, open } = await enter();
    const { client, runner } = await open();
    const at = await begin({ client, runner }, workflow, { input: 'planted-input' });
    await finish({ client, runner }, at);
    const { conversations, messages } = await client.loadState();
    const part = messages[1]?.contentParts[0];
    const answer = part?.type === 'text' ? JSON.stringify(part.text.slice(0, 40)).slice(1, -1) : '';
    expect(answer).not.toBe('');
    // In the message and in the prompt of the council.
    expect((await storageOf(profile, client)).split(answer).length).toBeGreaterThan(2);
    await client.deleteConversation({ id: conversations[0]?.id ?? '', epoch: at.epoch });
    const stored = await storageOf(profile, client);
    expect(stored).not.toContain(answer);
    expect(stored).not.toContain('planted-input');
    expect(await dataOf(profile)).toMatchObject({ tasks: 2, settled: COST });
  });

  it('stores nothing of a deleted run that a closed page had just sent', async () => {
    const { profile, open } = await enter();
    const page = await open();
    const at = await begin(page, workflow, { input: 'planted-input' });
    await page.runner.carryOn(at);
    const waiting = runIn(await page.client.loadState(), at.runId);
    const { revision } = waiting;
    await page.runner.decide({ ...at, stepId: ids.stop, revision, decision: 'continue' });
    // The server gets the council, but the page is closed before it knows that.
    const held = Promise.withResolvers<undefined>();
    const letGo = profile.hold(/^POST \/runs$/);
    profile.onAnswer(/^POST \/runs$/, () => held.resolve(undefined));
    void page.runner.carryOn(at);
    await held.promise;
    page.runner.close();
    await page.tab.session.close();
    letGo();

    const { client } = await open();
    const id = waiting.conversationId ?? '';
    await client.deleteConversation({ id, epoch: at.epoch });
    expect((await client.restore()).run).toBeNull();
    const state = await client.loadState();
    expect(state).toMatchObject({ workflowRuns: [], messages: [], conversations: [] });
    await expect.poll(() => storageOf(profile, client)).not.toContain('planted-input');
    expect(await storageOf(profile, client)).toContain('"runs":[]');
    await expect.poll(async () => (await dataOf(profile)).reserved).toBe(0);
  });

  it('does not mix with a question of the person', async () => {
    const { profile, open } = await enter();
    const page = await open();
    const at = await begin(page, workflow);
    const [job] = await Promise.all([ask(page.client, task('Halo')), finish(page, at)]);
    await collect(page.client, job.id);
    expect(await summary(profile, page.client, at.runId)).toMatchObject({
      status: 'completed',
      tasks: 3,
      settled: COST + 5,
      questions: 3,
      conversations: 2,
    });
  });

  it('exports workflows with their runs, and deletes both with the account', async () => {
    const { profile, open } = await enter();
    const { tab, client, runner } = await open();
    const { epoch } = await client.loadState();
    await client.workflows?.save({ workflow, epoch });
    const at = await begin({ client, runner }, workflow);
    await finish({ client, runner }, at);
    const { browser } = await tab.session.exportData();
    const state: LocalState = await client.loadState();
    expect(browser.workflows).toEqual([workflow]);
    expect(browser.workflowRuns).toEqual(state.workflowRuns);
    expect(browser.workflowRuns).toHaveLength(1);
    const { epoch: account } = client.account;
    await tab.session.deleteAccount();
    expect(profile.stores.has(account)).toBe(false);
  });

  it('forgets them with a reset', async () => {
    const { open } = await enter();
    const { client, runner } = await open();
    const at = await begin({ client, runner }, workflow);
    await client.workflows?.save({ workflow, epoch: at.epoch });
    await client.resetState();
    expect(await runner.carryOn(at)).toEqual({ status: 'gone' });
    expect(await client.loadState()).toMatchObject({ workflows: [], workflowRuns: [] });
  });
});
