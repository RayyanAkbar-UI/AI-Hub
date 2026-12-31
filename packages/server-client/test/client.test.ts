import type { RunEvent, TaskRequest, Uuid } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { canRunPostgres } from '../../storage/test/cluster.ts';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from '../../../apps/api/test/support.ts';
import type { ServerClient } from '../src/client.ts';
import { createTroubledEngine } from './troubled-engine.ts';
import {
  begin,
  collect,
  createProfile,
  newPerson,
  task,
  textIn,
  type Profile,
  type Tab,
} from './support.ts';

const agent = (prompt: string): TaskRequest =>
  task(prompt, {
    taskType: 'agent',
    toolPolicy: { allowedCapabilities: ['computer'], requireApproval: true },
  });

describe.skipIf(!canRunPostgres)('the client of the local server', () => {
  let server: TestServer;
  const profiles: Profile[] = [];
  const enter = async (
    credits = 100,
  ): Promise<{ profile: Profile; tab: Tab; client: ServerClient }> => {
    const profile = createProfile(server);
    profiles.push(profile);
    const tab = await profile.openTab();
    await tab.session.redeem(await newPerson(server, credits));
    return { profile, tab, client: tab.client() };
  };
  const spent = async (
    profile: Profile,
  ): Promise<{ runs: number; settled: number; reserved: number }> => {
    const data = await profile.network.json<{
      runs: unknown[];
      account: { credits: { settled: number; reserved: number } };
    }>('GET', '/me/data');
    const { settled, reserved } = data.account.credits;
    return { runs: data.runs.length, settled, reserved };
  };
  const startsOf = ({ requests }: Profile): number =>
    requests.filter(({ method, path }) => method === 'POST' && path === '/runs').length;
  const openRuns = async (profile: Profile, client: ServerClient): Promise<number> => {
    const stored = await profile.stores.get(client.account.epoch)?.read();
    return (stored as { runs: unknown[] }).runs.length;
  };
  /** Waits for one event of a run that goes on. */
  const until = async <K extends RunEvent['kind']>(
    client: ServerClient,
    runId: Uuid,
    kind: K,
  ): Promise<Extract<RunEvent, { kind: K }>> => {
    for await (const event of client.subscribe(runId)) {
      if (event.kind === kind) return event as Extract<RunEvent, { kind: K }>;
    }
    throw new Error(`The run ended without ${kind}`);
  };

  beforeAll(async () => {
    server = await createTestServer({
      engine: createTroubledEngine(5),
    });
  }, 60_000);
  afterEach(async () => {
    await Promise.all(profiles.splice(0).map((profile) => profile.close()));
  });
  afterAll(() => server.stop());

  it('stores the question, the answer and the balance of the server', async () => {
    const { profile, client } = await enter();
    const request = task('Halo');
    const job = await begin(client, request);
    // The interface looks for the question as soon as the run has started.
    const state = await client.loadState();
    expect(job.epoch).toBe(state.epoch);
    expect(state.epoch).not.toBe(client.account.epoch);
    expect(state.messages.map(({ role }) => role)).toContain('user');
    expect(job.conversationId).toBe(state.conversations[0]?.id);

    const events = await collect(client, job.id);
    expect(events.map(({ seq }) => seq)).toEqual(events.map((_event, index) => index + 1));
    expect(events.at(-1)?.kind).toBe('run.completed');
    const { messages } = await client.loadState();
    expect(messages).toHaveLength(2);
    expect(messages[1]).toMatchObject({
      runId: job.id,
      modelId: 'mock-model-a',
      contentParts: [{ type: 'text', text: textIn(events) }],
      charge: { kind: 'simulated', simulatedCredits: 5 },
    });
    expect(await client.creditsOf(job.id)).toEqual({ used: 5, released: 0, held: 0 });
    expect((await client.loadState()).simulatedCreditBalance).toBe(95);
    expect(await openRuns(profile, client)).toBe(0);
  });

  it('stores every answer of a council with its stage', async () => {
    const { client } = await enter();
    const { id } = await begin(client, task('Bandingkan', { taskType: 'council' }));
    await collect(client, id);
    const { messages } = await client.loadState();
    expect(messages.slice(1).map(({ stage }) => stage)).toEqual(['draft', 'critique', 'synthesis']);
    expect(await client.creditsOf(id)).toEqual({ used: 15, released: 0, held: 0 });
  });

  it('stores a review next to the answer it checks, with the credits of both', async () => {
    const { client } = await enter();
    const { id } = await begin(client, task('Halo', { reviewModelId: 'mock-model-c' }));
    const events = await collect(client, id);
    const { messages } = await client.loadState();
    expect(messages.slice(1).map(({ modelId, stage, ending }) => [modelId, stage, ending])).toEqual(
      [
        ['mock-model-a', undefined, undefined],
        ['mock-model-c', 'review', undefined],
      ],
    );
    expect(events.at(-1)).toMatchObject({ payload: { messageId: messages[1]?.id } });
    expect(messages.slice(1).map(({ charge }) => charge)).toEqual([
      { kind: 'simulated', simulatedCredits: 5 },
      { kind: 'simulated', simulatedCredits: 2 },
    ]);
    expect(await client.creditsOf(id)).toEqual({ used: 7, released: 0, held: 0 });
  });

  it.each([
    ['after its first word', 'hang@review'],
    ['before its first word', 'silent@review'],
  ])('stores a review that is stopped %s, and says what the answer cost', async (_name, prompt) => {
    const { client } = await enter();
    const { id } = await begin(client, task(prompt, { reviewModelId: 'mock-model-c' }));
    const events: RunEvent[] = [];
    const isReviewing = () =>
      events.some((event) => event.kind === 'answer.started' && event.payload.stage === 'review');
    for await (const event of client.subscribe(id)) {
      const isWriting = isReviewing() && event.kind === 'text.delta';
      events.push(event);
      if (isWriting || (prompt === 'silent@review' && isReviewing())) break;
    }
    const [answerId, reviewId] = events.flatMap((event) =>
      event.kind === 'answer.started' ? [event.payload.messageId] : [],
    );
    await client.cancel(id);
    const { messages } = await client.loadState();
    expect(messages).toHaveLength(3);
    const [, answer, review] = messages;
    const written = events.filter(
      (event) => event.kind === 'text.delta' && event.payload.messageId === answerId,
    );
    expect(answer).toMatchObject({
      id: answerId,
      modelId: 'mock-model-a',
      contentParts: [{ type: 'text', text: textIn(written) }],
    });
    expect(answer).not.toHaveProperty('ending');
    expect(review).toMatchObject({
      id: reviewId,
      modelId: 'mock-model-c',
      stage: 'review',
      ending: 'stopped',
    });
    expect(review?.contentParts).toHaveLength(prompt === 'silent@review' ? 0 : 1);
    expect(await client.creditsOf(id)).toEqual({ used: 5, released: 2, held: 0 });
  });

  it('asks the server for a suggestion, and passes on that it has changed', async () => {
    const { profile, client } = await enter();
    const wanted = {
      preference: 'economy',
      mode: 'mock',
      taskType: 'ask',
      maxOutputTokens: 100,
    } as const;
    profile.fail(/^POST \/models\/suggestion$/, 'unanswered');
    expect(await client.suggestModel?.(wanted)).toMatchObject({ modelId: 'mock-model-c' });
    const { epoch } = await client.loadState();
    const request = task('Halo', { routePreference: 'economy' });
    await expect(client.estimate({ request, epoch })).rejects.toMatchObject({
      data: { code: 'INVALID_INPUT', details: { reason: 'suggestion_changed' } },
    });
  });

  describe('starts a task once', () => {
    it.each([
      ['lost', 1],
      ['unanswered', 1],
      ['unanswered', 3],
    ] as const)('if %s requests need %i more tries', async (trouble, times) => {
      const { profile, client } = await enter();
      profile.fail(/^POST \/runs$/, trouble, times);
      const { id } = await begin(client, task('Halo'));
      await collect(client, id);
      expect(startsOf(profile)).toBe(times + 1);
      expect(await spent(profile)).toEqual({ runs: 1, settled: 5, reserved: 0 });
    });

    it.each(['before', 'after'] as const)('if the database fails %s its commit', async (moment) => {
      const { profile, client } = await enter();
      const { epoch, draft } = await client.loadState();
      const request = task('Halo');
      const { estimateId } = await client.estimate({ request, epoch });
      server.breakNextCommit('INSERT INTO reservations', moment);
      const input = { request, estimateId, epoch, draftEditId: draft.editId };
      const { id } = await client.startRun(input);
      await collect(client, id);
      expect(startsOf(profile)).toBe(2);
      expect(await spent(profile)).toEqual({ runs: 1, settled: 5, reserved: 0 });
      // The same call again, for example from an impatient click, returns the same run.
      expect((await client.startRun(input)).id).toBe(id);
      expect(startsOf(profile)).toBe(2);
    });

    it('if the person presses the button again after a lost start', async () => {
      const { profile, client } = await enter();
      profile.fail(/^POST \/runs$/, 'unanswered', 4);
      await expect(begin(client, task('Halo'))).rejects.toMatchObject({
        data: { code: 'SERVER_FAILED' },
      });
      // The question is still in the input, because nobody knows whether it was sent.
      expect((await client.loadState()).messages).toEqual([]);
      profile.repair();
      const { id } = await begin(client, task('Halo'));
      await collect(client, id);
      expect(await spent(profile)).toEqual({ runs: 1, settled: 5, reserved: 0 });
      expect((await client.loadState()).messages).toHaveLength(2);
    });

    it('but another task after a lost start is a task of its own', async () => {
      const { profile, client } = await enter();
      profile.fail(/^POST \/runs$/, 'unanswered', 4);
      await expect(begin(client, task('Pertama'))).rejects.toThrow();
      profile.repair();
      const { id } = await begin(client, task('Kedua'));
      await collect(client, id);
      await expect.poll(async () => (await client.loadState()).messages.length).toBe(4);
      expect(await spent(profile)).toEqual({ runs: 2, settled: 10, reserved: 0 });
    });
  });

  describe('after a reload', () => {
    const reload = async (profile: Profile, tab: Tab): Promise<Tab> => {
      await profile.closeTab(tab);
      profile.repair();
      return profile.openTab();
    };

    it('continues to show a running task', async () => {
      const { profile, tab, client } = await enter();
      const { id } = await begin(client, agent('Isi formulir'));
      await until(client, id, 'tool.approval_required');
      const next = await reload(profile, tab);
      const { run, hasLostStart } = await next.client().restore();
      expect(hasLostStart).toBe(false);
      expect(run).toMatchObject({ job: { id }, modelId: 'mock-model-a' });
      const { payload } = await until(next.client(), id, 'tool.approval_required');
      await next.client().decideApproval({
        runId: id,
        toolCallId: payload.toolCallId,
        decision: 'approve',
      });
      await collect(next.client(), id);
      const { messages } = await next.client().loadState();
      expect(messages).toHaveLength(2);
      expect(await openRuns(profile, client)).toBe(0);
    });

    it('stores an answer that was finished in the meantime', async () => {
      const { profile, tab, client } = await enter();
      profile.fail(/events$/, 'lost', 1_000);
      const { id } = await begin(client, task('Halo'));
      await expect.poll(async () => (await spent(profile)).settled).toBe(5);
      const next = await reload(profile, tab);
      await next.client().restore();
      await collect(next.client(), id);
      expect((await next.client().loadState()).messages).toHaveLength(2);
    });

    it('finds a run whose start was never answered', async () => {
      const { profile, tab, client } = await enter();
      profile.fail(/^POST \/runs$/, 'unanswered', 4);
      await expect(begin(client, task('Halo'))).rejects.toThrow();
      const next = await reload(profile, tab);
      const { run, hasLostStart } = await next.client().restore();
      expect(hasLostStart).toBe(false);
      await collect(next.client(), run?.job.id ?? '');
      expect((await next.client().loadState()).messages).toHaveLength(2);
      expect(await spent(profile)).toEqual({ runs: 1, settled: 5, reserved: 0 });
    });

    it('refuses another task with the request ID of one that has ended', async () => {
      const { profile, tab, client } = await enter();
      const request = task('Halo');
      const { id } = await begin(client, request);
      await collect(client, id);
      const next = (await reload(profile, tab)).client();
      const { messages } = await next.loadState();
      const changed = { ...request, modelId: 'mock-model-b' };
      await expect(begin(next, changed)).rejects.toMatchObject({ data: { code: 'INVALID_INPUT' } });
      expect((await begin(next, request)).id).toBe(id);
      await collect(next, id);
      expect((await next.loadState()).messages).toEqual(messages);
      expect(await openRuns(profile, next)).toBe(0);
      expect(await spent(profile)).toEqual({ runs: 1, settled: 5, reserved: 0 });
    });

    it.each(['followed', 'not followed'])(
      'refuses another task with the request ID of an open one that is %s',
      async (how) => {
        const { profile, tab, client } = await enter();
        profile.fail(/events$/, 'lost', 1_000);
        const request = task('Halo');
        // The start is not answered either, so this browser only knows what it has asked for.
        if (how === 'not followed') profile.fail(/^POST \/runs$/, 'unanswered', 4);
        await begin(client, request).catch(() => undefined);
        const next = (await reload(profile, tab)).client();
        if (how === 'followed') await next.restore();
        const changed = { ...request, modelId: 'mock-model-b' };
        await expect(begin(next, changed)).rejects.toMatchObject({
          data: { code: 'INVALID_INPUT', details: { reason: 'request_changed' } },
        });
        // Nothing is forgotten: the task itself is still found, and paid once.
        const { id } = await begin(next, request);
        await collect(next, id);
        const { messages } = await next.loadState();
        expect(messages.map(({ modelId }) => modelId)).toEqual([null, 'mock-model-a']);
        expect(await openRuns(profile, next)).toBe(0);
        expect(await spent(profile)).toEqual({ runs: 1, settled: 5, reserved: 0 });
      },
    );

    it('starts nothing on its own if the server never got the task', async () => {
      const { profile, tab, client } = await enter();
      profile.fail(/^POST \/runs$/, 'lost', 4);
      await expect(begin(client, task('Halo'))).rejects.toThrow();
      const next = await reload(profile, tab);
      expect(await next.client().restore()).toEqual({
        run: null,
        hasLostStart: true,
        hasLostReal: false,
      });
      expect(await spent(profile)).toEqual({ runs: 0, settled: 0, reserved: 0 });
      expect(await openRuns(profile, client)).toBe(0);
    });

    it('leaves a run to the tab that follows it', async () => {
      const { profile, client } = await enter();
      const { id } = await begin(client, agent('Isi formulir'));
      const second = await profile.openTab();
      expect(await second.client().restore()).toEqual({
        run: null,
        hasLostStart: false,
        hasLostReal: false,
      });
      await client.cancel(id);
      await collect(client, id);
    });
  });

  it('continues a lost stream after its last event', async () => {
    const { profile, client } = await enter();
    profile.cutStreams(2, 0, 3);
    const { id } = await begin(client, task('Halo'));
    const events = await collect(client, id);
    expect(events.map(({ seq }) => seq)).toEqual(events.map((_event, index) => index + 1));
    const reads = profile.requests.filter(({ path }) => path.endsWith('/events'));
    expect(reads.map(({ after }) => after)).toEqual(['0', '2', '2', '5']);
    expect((await client.loadState()).messages[1]?.contentParts).toEqual([
      { type: 'text', text: textIn(events) },
    ]);
    expect(await spent(profile)).toEqual({ runs: 1, settled: 5, reserved: 0 });
  });

  it('stops a task and tells what it cost', async () => {
    const { profile, client } = await enter();
    const { id } = await begin(client, task('hang'));
    await until(client, id, 'text.delta');
    profile.fail(/cancel$/, 'unanswered');
    expect((await client.cancel(id)).status).toBe('cancelled');
    expect((await collect(client, id)).at(-1)).toMatchObject({ kind: 'run.cancelled' });
    const stopped = (await client.loadState()).messages[1];
    expect(stopped).toMatchObject({ ending: 'stopped' });
    expect(stopped).not.toHaveProperty('charge');
    expect(await client.creditsOf(id)).toEqual({ used: 0, released: 5, held: 0 });
  });

  it('shows credits that stay held after a failure', async () => {
    const { client } = await enter();
    const { id } = await begin(client, task('no-usage'));
    expect((await collect(client, id)).at(-1)).toMatchObject({ kind: 'run.failed' });
    expect(await client.creditsOf(id)).toEqual({ used: 0, released: 0, held: 5 });
    expect(client.statement.get()?.balance).toMatchObject({ reserved: 5, available: 95 });
  });

  it('does not call credits held before the server has ended the run', async () => {
    const { profile, client } = await enter();
    const { id, conversationId } = await begin(client, task('hang'));
    await until(client, id, 'text.delta');
    // The page has ended the run, but the server does not know it yet.
    profile.fail(/cancel$/, 'lost', 1_000);
    const { epoch } = await client.loadState();
    await client.deleteConversation({ id: conversationId ?? '', epoch });
    expect((await collect(client, id)).at(-1)).toMatchObject({ kind: 'run.cancelled' });
    expect(await client.creditsOf(id)).toBeNull();
    profile.repair();
    await expect.poll(() => client.creditsOf(id)).toEqual({ used: 0, released: 5, held: 0 });
  });

  it('does not take old numbers for the final credits', async () => {
    const { profile, client } = await enter();
    const { id } = await begin(client, task('Halo'));
    await until(client, id, 'text.delta');
    await client.refreshCredits();
    expect(client.statement.get()?.balance.reserved).toBe(5);
    profile.fail(/^GET \/credits/, 'lost', 1_000);
    expect((await collect(client, id)).at(-1)).toMatchObject({ kind: 'run.completed' });
    expect(await client.creditsOf(id)).toBeNull();
    profile.repair();
    expect(await client.creditsOf(id)).toEqual({ used: 5, released: 0, held: 0 });
  });

  describe('the balance of one request', () => {
    type Send = () => Promise<Response>;

    /** An older request, whose answer has 100 credits and is late, and 95 credits by now. */
    const prepare = async () => {
      const profile = createProfile(server);
      profiles.push(profile);
      let onCredits = (send: Send): Promise<Response> => send();
      const tab = await profile.openTab({
        isDeaf: true,
        through: (send) =>
          ((url: string, init?: RequestInit) =>
            url.endsWith('/credits')
              ? onCredits(() => send(url, init))
              : send(url, init)) as typeof fetch,
      });
      await tab.session.redeem(await newPerson(server));
      const client = tab.client();
      await client.refreshCredits();

      const arrival = Promise.withResolvers<undefined>();
      const answered = Promise.withResolvers<undefined>();
      onCredits = async (send) => {
        const response = await send();
        const late = new Response(await response.arrayBuffer(), response);
        answered.resolve(undefined);
        await arrival.promise;
        return late;
      };
      const older = client.refreshCredits();
      await answered.promise;
      const other = (await profile.openTab()).client();
      const { id } = await begin(other, task('Halo'));
      await collect(other, id);
      await expect.poll(() => other.readBalance()).toBe(95);
      return {
        client,
        shown: () => client.statement.get()?.balance.available,
        endOlder: async () => {
          arrival.resolve(undefined);
          await older;
        },
        next: (answer: typeof onCredits) => {
          onCredits = answer;
        },
      };
    };
    const lose = () => Promise.reject(new TypeError('Failed to fetch'));

    it('is null if that request fails, also if an older one ends before or after it', async () => {
      const { client, shown, endOlder, next } = await prepare();
      next(lose);
      expect(await client.readBalance()).toBeNull();
      const before = client.statement.get();
      next(async () => {
        await endOlder();
        return lose();
      });
      expect(await client.readBalance()).toBeNull();
      // The older answer has arrived, and it is only shown.
      expect(client.statement.get()).not.toBe(before);
      expect(shown()).toBe(100);
      next((send) => send());
      expect(await client.readBalance()).toBe(95);
      expect(shown()).toBe(95);
    });

    it('is its own answer, whenever an older one arrives', async () => {
      const { client, shown, endOlder, next } = await prepare();
      next(async (send) => {
        const response = await send();
        await endOlder();
        return response;
      });
      expect(await client.readBalance()).toBe(95);
      expect(shown()).toBe(95);

      const later = await prepare();
      later.next((send) => send());
      const balance = await later.client.readBalance();
      await later.endOlder();
      expect(balance).toBe(95);
      expect(later.shown()).toBe(100);
    });

    it('is null if the workspace is closed meanwhile', async () => {
      const { client, endOlder, next } = await prepare();
      next(async (send) => {
        const response = await send();
        void client.close();
        return response;
      });
      expect(await client.readBalance()).toBeNull();
      await endOlder();
    });
  });

  it('denies an action once, also if the answer is lost', async () => {
    const { profile, client } = await enter();
    const { id } = await begin(client, agent('Isi formulir'));
    const { payload } = await until(client, id, 'tool.approval_required');
    profile.fail(/decision$/, 'unanswered');
    const { toolCallId } = payload;
    await client.decideApproval({ runId: id, toolCallId, decision: 'deny' });
    const events = await collect(client, id);
    expect(events.filter(({ kind }) => kind === 'tool.decided')).toMatchObject([
      { payload: { outcome: 'denied' } },
    ]);
    expect((await client.loadState()).messages[1]?.contentParts).toContainEqual(
      expect.objectContaining({ type: 'tool_call_result', outcome: 'denied' }),
    );
  });

  it('stores that an approved action never happened', async () => {
    const { client } = await enter();
    const { id } = await begin(client, agent('stuck'));
    const { payload } = await until(client, id, 'tool.approval_required');
    const { toolCallId } = payload;
    await client.decideApproval({ runId: id, toolCallId, decision: 'approve' });
    await until(client, id, 'tool.decided');
    await client.cancel(id);
    expect((await client.loadState()).messages[1]?.contentParts).toContainEqual({
      type: 'tool_call_result',
      toolCallId,
      outcome: 'denied',
      summary: createTranslator('id')('server.actionMissed'),
    });
  });

  it.each(['on a page that saw it', 'after a lost connection', 'after a reload'])(
    'stores that nobody knows about a form that was just being sent, %s',
    async (where) => {
      const { profile, tab, client } = await enter();
      const { id } = await begin(client, agent('slow-form'));
      const { payload } = await until(client, id, 'tool.approval_required');
      const { toolCallId } = payload;
      if (where === 'after a lost connection') profile.fail(/events$/, 'lost', 2);
      await client.decideApproval({ runId: id, toolCallId, decision: 'approve' });
      let current = client;
      if (where === 'after a reload') {
        await profile.closeTab(tab);
        profile.repair();
        current = (await profile.openTab()).client();
        await current.restore();
      }
      for await (const event of current.subscribe(id)) {
        if (event.kind === 'tool.progress' && event.payload.stage === 'submitting_form') break;
      }
      await current.cancel(id);
      expect((await current.loadState()).messages[1]?.contentParts).toContainEqual({
        type: 'tool_call_result',
        toolCallId,
        outcome: 'failed',
        summary: createTranslator('id')('server.actionUnknown'),
      });
    },
  );

  it('shows the credits of a task whose question could not be stored', async () => {
    const { profile, client } = await enter();
    const { epoch, draft } = await client.loadState();
    const request = task('hang');
    const { estimateId } = await client.estimate({ request, epoch });
    // The disk fills up between the start on the server and the question.
    profile.onAnswer(/^POST \/runs$/, () => profile.brokenStores.add('update'));
    await expect(
      client.startRun({ request, estimateId, epoch, draftEditId: draft.editId }),
    ).rejects.toMatchObject({ name: 'QuestionNotStoredError' });
    // The task was stopped, because nobody could have seen its answer.
    expect(await spent(profile)).toEqual({ runs: 1, settled: 0, reserved: 0 });
    expect(client.statement.get()?.entries.map(({ type }) => type)).toEqual([
      'release',
      'reserve',
      'grant',
    ]);
  });

  it('stops the task of a conversation that is deleted', async () => {
    const { profile, client } = await enter();
    const { id, conversationId } = await begin(client, task('hang'));
    await until(client, id, 'text.delta');
    const { epoch } = await client.loadState();
    await client.deleteConversation({ id: conversationId ?? '', epoch });
    expect((await collect(client, id)).at(-1)).toMatchObject({
      kind: 'run.cancelled',
      payload: { reason: 'deleted' },
    });
    await expect.poll(() => spent(profile)).toEqual({ runs: 1, settled: 0, reserved: 0 });
    expect((await client.loadState()).messages).toEqual([]);
    await expect.poll(() => openRuns(profile, client)).toBe(0);
  });

  it('stops the task when the data of the browser is reset', async () => {
    const { profile, client } = await enter();
    const { id } = await begin(client, task('hang'));
    await until(client, id, 'text.delta');
    await client.resetState();
    expect((await collect(client, id)).at(-1)).toMatchObject({ payload: { reason: 'reset' } });
    await expect.poll(async () => (await spent(profile)).reserved).toBe(0);
  });

  it('shows a second tab the answer and the credits', async () => {
    const { profile, client } = await enter();
    const second = (await profile.openTab()).client();
    await collect(client, (await begin(client, task('Halo'))).id);
    await expect.poll(() => second.statement.get()?.balance.available).toBe(95);
    await expect.poll(async () => (await second.loadState()).messages.length).toBe(2);
    expect((await second.loadState()).simulatedCreditBalance).toBe(95);
  });

  it('gives too few credits and a pause their own errors', async () => {
    const { client } = await enter(4);
    const { epoch } = await client.loadState();
    const estimate = await client.estimate({ request: task('Halo'), epoch });
    expect(estimate.warnings).toContain('low_balance');
    await expect(begin(client, task('Halo'))).rejects.toMatchObject({
      data: { code: 'QUOTA_EXCEEDED' },
    });
    const { client: rich } = await enter();
    await server.admin.json('POST', '/admin/beta/pause', { isPaused: true });
    try {
      await expect(begin(rich, task('Halo'))).rejects.toMatchObject({
        data: { code: 'RUNS_PAUSED' },
      });
      await rich.refreshCredits();
      expect(rich.statement.get()?.isPaused).toBe(true);
    } finally {
      await server.admin.json('POST', '/admin/beta/pause', { isPaused: false });
    }
  });

  it('refuses real modes and foreign runs before it asks the server', async () => {
    const { client } = await enter();
    const { epoch } = await client.loadState();
    const live = {
      ...task('Halo'),
      mode: 'live',
      maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: 1 },
    } as TaskRequest;
    await expect(client.estimate({ request: live, epoch })).rejects.toThrow();
    await expect(client.getJob(randomUUID())).rejects.toMatchObject({
      data: { code: 'INVALID_INPUT' },
    });
  });
});
