import type { RunEvent, TaskRequest, TemporaryChat, Uuid } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from '../../../apps/api/test/support.ts';
import { canRunPostgres } from '../../storage/test/cluster.ts';
import type { ServerClient } from '../src/client.ts';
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
import { createTroubledEngine } from './troubled-engine.ts';

const PLANTED = 'tanda-obrolan-sementara';
const temporary = (prompt = `Halo ${PLANTED}`, changes: Partial<TaskRequest> = {}): TaskRequest =>
  task(prompt, { isTemporary: true, ...changes });
const refused = (code: string) => ({ data: { code } });
const CHANGED = { data: { code: 'INVALID_INPUT', details: { reason: 'request_changed' } } };

describe.skipIf(!canRunPostgres)('a temporary chat on the server page', { timeout: 30_000 }, () => {
  let server: TestServer;
  const profiles: Profile[] = [];
  beforeAll(async () => {
    server = await createTestServer({ engine: createTroubledEngine(5) });
  }, 60_000);
  afterEach(async () => {
    await Promise.all(profiles.splice(0).map((profile) => profile.close()));
  });
  afterAll(() => server.stop());

  /** The chat as the interface sees it. */
  const watch = (client: ServerClient) => {
    const seen: (TemporaryChat | null)[] = [];
    const store = client.temporaryChat;
    if (!store) throw new Error('The server page has a temporary chat');
    store.subscribe((chat) => seen.push(chat));
    return { seen, chat: () => seen.at(-1) ?? null, end: () => store.end() };
  };
  const enter = async (credits?: number) => {
    const profile = createProfile(server);
    profiles.push(profile);
    const tab: Tab = await profile.openTab();
    const person = await newPerson(server, credits);
    await tab.session.redeem(person);
    const client = tab.client();
    return { profile, tab, client, person, ...watch(client) };
  };
  const deletions = ({ requests }: Profile): number =>
    requests.filter(({ method, path }) => method === 'DELETE' && path.endsWith('/content')).length;
  const until = async (client: ServerClient, runId: Uuid, kind: RunEvent['kind']) => {
    for await (const event of client.subscribe(runId)) if (event.kind === kind) return;
    throw new Error(`The run ended without ${kind}`);
  };
  const runIds = async (profile: Profile): Promise<Uuid[]> => {
    const data = await profile.network.json<{ runs: { job: { id: Uuid } }[] }>('GET', '/me/data');
    return data.runs.map(({ job }) => job.id);
  };
  const statusOf = async (profile: Profile, runId: Uuid): Promise<number> => {
    const response = await profile.network.send('GET', `/runs/${runId}/events`);
    await response.body?.cancel();
    return response.status;
  };
  /**
   * Nothing of it was ever written in the browser, and the server refuses the text of every run.
   * That it is in no table then is tested in `apps/api/test/temporary.test.ts`.
   */
  const expectNoTrace = async (profile: Profile, ...texts: string[]) => {
    const ids = await runIds(profile);
    for (const id of ids) {
      await expect.poll(() => statusOf(profile, id), { timeout: 10_000 }).toBe(409);
    }
    const all = profile.written.join('\n');
    for (const text of [PLANTED, ...ids, ...texts]) expect(all).not.toContain(text);
  };
  const credits = async (profile: Profile) =>
    (
      await profile.network.json<{ balance: { settled: number; reserved: number } }>(
        'GET',
        '/credits',
      )
    ).balance;

  it('is only in the memory of the page, and the server forgets the text by itself', async () => {
    const { profile, client, seen, chat } = await enter();
    expect(seen).toEqual([null]);
    const before = await client.loadState();
    const job = await begin(client, temporary());
    expect(job).toMatchObject({ epoch: before.epoch, conversationId: chat()?.conversation.id });
    const events = await collect(client, job.id);
    const answer = textIn(events);
    expect(events.at(-1)?.kind).toBe('run.completed');
    expect(chat()?.messages.map(({ contentParts }) => contentParts)).toEqual([
      [{ type: 'text', text: `Halo ${PLANTED}` }],
      [{ type: 'text', text: answer }],
    ]);
    const { conversationId } = job;
    const second = await begin(client, temporary(PLANTED, { conversationId, taskType: 'council' }));
    await collect(client, second.id);
    expect(chat()?.messages).toHaveLength(6);
    await expectNoTrace(profile, answer.slice(0, 40), conversationId ?? '');

    expect(await credits(profile)).toMatchObject({ settled: 20, reserved: 0 });
    expect(await client.creditsOf(job.id)).toEqual({ used: 5, released: 0, held: 0 });
    const { simulatedCreditBalance: _old, ...rest } = before;
    await expect.poll(() => client.loadState()).toMatchObject({ simulatedCreditBalance: 80 });
    expect(await client.loadState()).toMatchObject(rest);
    // The export of the server and of the browser, and another tab.
    const data = JSON.stringify(await profile.network.json('GET', '/me/data'));
    expect(data).toContain(job.id);
    expect(data).not.toContain(PLANTED);
    const other = (await profile.openTab()).client();
    expect(watch(other).seen).toEqual([null]);
    expect(await other.restore()).toEqual({ run: null, hasLostStart: false, hasLostReal: false });
  });

  it('is gone after a reload, and the task is found by nobody', async () => {
    const { profile, tab, client, seen } = await enter();
    const { id } = await begin(client, temporary());
    await until(client, id, 'text.delta');
    await profile.closeTab(tab);
    expect(seen.at(-1)).toBeNull();
    const later = (await profile.openTab()).client();
    expect(watch(later).seen).toEqual([null]);
    expect(await later.restore()).toEqual({ run: null, hasLostStart: false, hasLostReal: false });
    expect((await later.loadState()).messages).toEqual([]);
    expect(profile.written.join('\n')).not.toContain(PLANTED);
    // The time limit of the server deletes the text (`apps/api/test/temporary.test.ts`).
  });

  it('costs nothing more and leaves nothing if its request is sent again after a reload', async () => {
    const { profile, tab, client, end } = await enter();
    const request = temporary();
    const { id } = await begin(client, request);
    await collect(client, id);
    await end();
    await expect(begin(client, request)).rejects.toMatchObject(refused('JOB_CANCELLED'));
    await expect.poll(() => statusOf(profile, id), { timeout: 10_000 }).toBe(409);
    await profile.closeTab(tab);
    const later = (await profile.openTab()).client();
    // The server knows the task, but its text is gone.
    expect((await begin(later, request)).id).toBe(id);
    expect(textIn(await collect(later, id))).toBe('');
    expect(await runIds(profile)).toEqual([id]);
    expect(await credits(profile)).toMatchObject({ settled: 5, reserved: 0 });
    await expectNoTrace(profile);
  });

  it('refuses the request ID of a stored question, also on a page that was opened later', async () => {
    const { profile, tab, client, chat } = await enter();
    const normal = task('Biasa');
    await collect(client, (await begin(client, normal)).id);
    const { clientRequestId } = normal;
    const mismatched = temporary(undefined, { clientRequestId });
    await expect(begin(client, mismatched)).rejects.toMatchObject(CHANGED);
    expect(chat()).toBeNull();
    const { messages } = await client.loadState();
    expect(messages).toHaveLength(2);
    await profile.closeTab(tab);
    // Only the server can tell this page.
    const later = (await profile.openTab()).client();
    const view = watch(later);
    const writes = profile.written.length;
    await expect(begin(later, mismatched)).rejects.toMatchObject(CHANGED);
    expect(view.chat()).toBeNull();
    expect(profile.written).toHaveLength(writes);
    expect((await later.loadState()).messages).toEqual(messages);
    expect(await runIds(profile)).toHaveLength(1);
    expect(await credits(profile)).toMatchObject({ settled: 5, reserved: 0 });
    expect(profile.written.join('\n')).not.toContain(PLANTED);
    expect(JSON.stringify(await profile.network.json('GET', '/me/data'))).not.toContain(PLANTED);
  });

  it('leaves the text of one kind only if two browsers use one ID in the same moment', async () => {
    const first = await enter(1_000);
    const profile = createProfile(server);
    profiles.push(profile);
    const tab = await profile.openTab();
    await tab.session.signIn(first.person);
    const client = tab.client();
    const view = watch(client);
    const winners = new Set<string>();
    for (let round = 0; round < 30; round += 1) {
      const clientRequestId = randomUUID();
      const texts = { normal: `biasa-${round}-kopi`, temporary: `sementara-${round}-kopi` };
      const asStored = () => begin(first.client, task(texts.normal, { clientRequestId }));
      const asTemporary = () => begin(client, temporary(texts.temporary, { clientRequestId }));
      // Whoever is asked first is not always the first to arrive.
      const [normal, hidden] =
        round % 2 === 0
          ? await Promise.allSettled([asStored(), asTemporary()])
          : (await Promise.allSettled([asTemporary(), asStored()])).reverse();
      const results = [normal, hidden];
      expect(results.filter((result) => result?.status === 'fulfilled')).toHaveLength(1);
      const refusedOne = results.find((result) => result?.status === 'rejected');
      expect(refusedOne).toMatchObject({ reason: CHANGED });
      const written = [...first.profile.written, ...profile.written].join('\n');
      const inMemory = JSON.stringify(view.chat());
      const [won, job] =
        normal?.status === 'fulfilled'
          ? ([first.client, normal.value] as const)
          : ([client, hidden?.status === 'fulfilled' ? hidden.value : undefined] as const);
      winners.add(won === client ? 'temporary' : 'normal');
      expect(written.includes(texts.normal)).toBe(won === first.client);
      expect(written).not.toContain(texts.temporary);
      expect(inMemory.includes(texts.temporary)).toBe(won === client);
      if (job) await collect(won, job.id);
      await view.end();
    }
    // Otherwise this has only tested one of the two orders.
    expect(winners.size).toBe(2);
  });

  /** The same question with the same ID, only not temporary. */
  const asNormal = ({ prompt, clientRequestId }: TaskRequest): TaskRequest =>
    task(prompt, { clientRequestId });

  it.each([
    'with its text',
    'after its text is deleted',
    'after a start without an answer',
  ] as const)(
    'keeps its request ID from the same question in a normal chat of a later page, %s',
    async (moment) => {
      const { profile, tab, client } = await enter();
      // Otherwise the page has the text deleted at once.
      if (moment === 'with its text') profile.fail(/\/content$/, 'lost', Infinity);
      const request = temporary();
      if (moment === 'after a start without an answer') {
        profile.fail(/^POST \/runs$/, 'unanswered', Infinity);
        await expect(begin(client, request)).rejects.toMatchObject(refused('SERVER_FAILED'));
      } else await collect(client, (await begin(client, request)).id);
      const [id = ''] = await runIds(profile);
      if (moment === 'after its text is deleted') {
        await expect.poll(() => statusOf(profile, id), { timeout: 10_000 }).toBe(409);
      }
      await profile.closeTab(tab);
      profile.repair();

      const later = (await profile.openTab()).client();
      const before = await later.loadState();
      const writes = profile.written.length;
      await expect(begin(later, asNormal(request))).rejects.toMatchObject(CHANGED);
      // Also not for a moment.
      expect(profile.written).toHaveLength(writes);
      expect(profile.written.join('\n')).not.toContain(PLANTED);
      expect(await later.loadState()).toMatchObject({ messages: [], conversations: [] });
      expect((await later.loadState()).epoch).toBe(before.epoch);
      // Nothing is left to go on with either.
      const next = (await profile.openTab()).client();
      expect(await next.restore()).toEqual({ run: null, hasLostStart: false, hasLostReal: false });
      expect(await runIds(profile)).toEqual([id]);
      await expect.poll(() => credits(profile)).toMatchObject({ settled: 5, reserved: 0 });
      expect(JSON.stringify(await profile.network.json('GET', '/me/data'))).not.toContain(PLANTED);
    },
  );

  it('lets a page write a normal question only after the server has allowed its ID', async () => {
    const { profile, tab, client } = await enter();
    const request = temporary();
    await collect(client, (await begin(client, request)).id);
    await profile.closeTab(tab);

    // Closed before the answer.
    const closed = await profile.openTab();
    const asked = Promise.withResolvers<undefined>();
    profile.onRequest(/^POST \/requests$/, () => asked.resolve(undefined));
    const letGo = profile.hold(/^POST \/requests$/);
    const start = expect(begin(closed.client(), asNormal(request))).rejects.toThrow();
    await asked.promise;
    await profile.closeTab(closed);
    letGo();
    await start;
    expect(profile.written.join('\n')).not.toContain(PLANTED);

    // The server cannot be reached, so nothing is sent, and there is nothing to find later.
    const later = (await profile.openTab()).client();
    profile.fail(/^POST \/requests$/, 'lost', Infinity);
    const own = task('Pertanyaan biasa');
    await expect(begin(later, own)).rejects.toMatchObject(refused('SERVER_FAILED'));
    expect(profile.written.join('\n')).not.toContain('Pertanyaan biasa');
    profile.repair();
    const { id } = await begin(later, own);
    expect((await collect(later, id)).at(-1)?.kind).toBe('run.completed');
    expect((await later.loadState()).messages).toHaveLength(2);
    expect(await credits(profile)).toMatchObject({ settled: 10, reserved: 0 });
  });

  it('gets the whole answer over lost connections before the text is deleted', async () => {
    const { profile, client, chat } = await enter();
    profile.cutStreams(1, 1, 2);
    const { id } = await begin(client, temporary());
    const events = await collect(client, id);
    expect(events.map(({ seq }) => seq)).toEqual(events.map((_event, index) => index + 1));
    expect(events.at(-1)?.kind).toBe('run.completed');
    expect(chat()?.messages[1]?.contentParts).toEqual([{ type: 'text', text: textIn(events) }]);
    await expectNoTrace(profile);
  });

  it('keeps what has arrived if the server has deleted the rest', async () => {
    const { profile, client, chat } = await enter();
    const release = profile.hold(/^POST \/runs$/);
    const started = begin(client, temporary());
    const spoken = async () => {
      const { runs } = await profile.network.json<{
        runs: { job: { id: Uuid; status: string } }[];
      }>('GET', '/me/data');
      return runs[0]?.job;
    };
    await expect.poll(async () => (await spoken())?.status).toBe('completed');
    const id = (await spoken())?.id ?? '';
    // As the time limit does it, before the page has read anything.
    expect((await profile.network.send('DELETE', `/runs/${id}/content`)).status).toBe(204);
    release();
    await started;
    const events = await collect(client, id);
    expect(events.at(-1)).toMatchObject({
      kind: 'run.failed',
      payload: { error: { code: 'SERVER_FAILED' } },
    });
    expect(chat()?.messages[0]?.role).toBe('user');
    expect(await client.creditsOf(id)).toEqual({ used: 5, released: 0, held: 0 });
  });

  it('keeps the partial answer of a stopped and of a failed task', async () => {
    const { profile, client, chat } = await enter();
    const { id, conversationId } = await begin(client, temporary(`hang ${PLANTED}`));
    await until(client, id, 'text.delta');
    expect((await client.cancel(id)).id).toBe(id);
    expect(chat()?.messages[1]).toMatchObject({ runId: id, ending: 'stopped' });
    const second = await begin(client, temporary(`no-usage ${PLANTED}`, { conversationId }));
    expect((await collect(client, second.id)).at(-1)?.kind).toBe('run.failed');
    expect(chat()?.messages.at(-1)).toMatchObject({ runId: second.id, ending: 'failed' });
    await expectNoTrace(profile);
  });

  it.each(['lost', 'unanswered'] as const)(
    'starts a task once if a request is %s, and charges it once',
    async (trouble) => {
      const { profile, client, chat } = await enter();
      profile.fail(/^POST \/runs$/, trouble, 2);
      const { id } = await begin(client, temporary());
      await collect(client, id);
      expect(chat()?.messages).toHaveLength(2);
      expect(await credits(profile)).toMatchObject({ settled: 5, reserved: 0 });
      await expectNoTrace(profile);
    },
  );

  it('finds a start whose answers were all lost when the person asks again', async () => {
    const { profile, client, chat } = await enter();
    profile.fail(/^POST \/runs$/, 'unanswered', 4);
    await expect(begin(client, temporary())).rejects.toMatchObject(refused('SERVER_FAILED'));
    expect(chat()).toBeNull();
    const { id } = await begin(client, temporary());
    await collect(client, id);
    expect(chat()?.messages).toHaveLength(2);
    expect(await credits(profile)).toMatchObject({ settled: 5, reserved: 0 });
    await expectNoTrace(profile);
  });

  it('stops such a start as well if the chat ends first', async () => {
    const { profile, client, end } = await enter();
    profile.fail(/^POST \/runs$/, 'unanswered', 4);
    await expect(begin(client, temporary(`hang ${PLANTED}`))).rejects.toMatchObject(
      refused('SERVER_FAILED'),
    );
    await end();
    expect(await credits(profile)).toMatchObject({ settled: 0, reserved: 0 });
    await expectNoTrace(profile);
  });

  it('ends at once, stops its task and has the text deleted, also of finished ones', async () => {
    const { profile, client, chat, end } = await enter();
    profile.fail(/^DELETE .*content$/, 'lost', 4);
    const first = await begin(client, temporary());
    await collect(client, first.id);
    await expect.poll(() => deletions(profile)).toBe(4);
    expect(await statusOf(profile, first.id)).toBe(200);

    const { epoch, draft } = await client.loadState();
    const { conversationId } = first;
    const request = temporary(`hang ${PLANTED}`, { conversationId });
    const { estimateId } = await client.estimate({ request, epoch });
    const input = { request, estimateId, epoch, draftEditId: draft.editId };
    const { id } = await client.startRun(input);
    await until(client, id, 'text.delta');
    const events = collect(client, id);
    const ended = end();
    expect(chat()).toBeNull();
    expect((await events).at(-1)).toMatchObject({
      kind: 'run.cancelled',
      payload: { reason: 'deleted' },
    });
    await ended;
    await expectNoTrace(profile);
    await expect(client.startRun(input)).rejects.toMatchObject(refused('JOB_CANCELLED'));
    await expect(begin(client, request)).rejects.toMatchObject(refused('INVALID_INPUT'));
    expect(chat()).toBeNull();
    expect(await credits(profile)).toMatchObject({ settled: 5, reserved: 0 });
    // The next one is new.
    const next = await begin(client, temporary('Halo lagi'));
    expect(next.conversationId).not.toBe(conversationId);
    await collect(client, next.id);
    expect(chat()?.messages).toHaveLength(2);
  });

  it('does not come back with a start that was on its way when it ended', async () => {
    const { profile, client, seen, end } = await enter();
    const release = profile.hold(/^POST \/runs$/);
    const start = begin(client, temporary(`hang ${PLANTED}`));
    start.catch(() => undefined);
    await expect
      .poll(() => profile.requests.some(({ method, path }) => `${method} ${path}` === 'POST /runs'))
      .toBe(true);
    await end();
    release();
    await expect(start).rejects.toMatchObject(refused('JOB_CANCELLED'));
    expect(seen.every((chat) => chat === null)).toBe(true);
    await expectNoTrace(profile);
    await expect.poll(() => credits(profile)).toMatchObject({ settled: 0, reserved: 0 });
  });

  it('never fails to end, also without the server', async () => {
    const { profile, client, chat, end } = await enter();
    const { id } = await begin(client, temporary(`hang ${PLANTED}`));
    await until(client, id, 'text.delta');
    profile.fail(/./, 'lost', 1_000);
    await end();
    expect(chat()).toBeNull();
    profile.repair();
  });

  it('ends with a reset of the browser and with the session, in this tab only', async () => {
    const { profile, tab, client, chat } = await enter();
    const other = await profile.openTab();
    const elsewhere = watch(other.client());
    await collect(client, (await begin(client, temporary())).id);
    await collect(other.client(), (await begin(other.client(), temporary())).id);
    expect(chat()?.conversation.id).not.toBe(elsewhere.chat()?.conversation.id);
    await elsewhere.end();
    expect(chat()).not.toBeNull();
    await other.client().resetState();
    await expect.poll(chat).toBeNull();
    await collect(client, (await begin(client, temporary())).id);
    expect(chat()).not.toBeNull();
    await expectNoTrace(profile);
    await tab.session.signOut();
    expect(chat()).toBeNull();
  });

  it('refuses another conversation before it asks the server', async () => {
    const { profile, client } = await enter();
    const before = profile.requests.filter(({ path }) => path === '/estimates').length;
    await expect(
      begin(client, temporary('Halo', { conversationId: randomUUID() })),
    ).rejects.toMatchObject(refused('INVALID_INPUT'));
    expect(profile.requests.filter(({ path }) => path === '/estimates')).toHaveLength(before);
  });
});
