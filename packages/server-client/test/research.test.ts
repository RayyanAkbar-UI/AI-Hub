import {
  AccountExportSchema,
  LocalStateSchema,
  type AiHubClient,
  type ContentPart,
  type RunEvent,
  type TaskRequest,
} from '@ai-hub/contracts';
import { createMemoryStateStore, createMockClient } from '@ai-hub/mock-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from '../../../apps/api/test/support.ts';
import { canRunPostgres } from '../../storage/test/cluster.ts';
import { collect, createProfile, newPerson, task, type Profile } from './support.ts';
import { createTroubledEngine } from './troubled-engine.ts';

/** Research tells the same in the demo and on the local server, however it ends. */

const research = (prompt: string): TaskRequest =>
  task(prompt, {
    taskType: 'research',
    toolPolicy: { allowedCapabilities: ['search'], requireApproval: true },
  });

/** Without what is new in every run: IDs and times. */
const VARIES = new Set([
  'id',
  'messageId',
  'citationId',
  'toolCallId',
  'retrievedAt',
  'reportedAt',
]);
const steady = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (key, item: unknown) => (VARIES.has(key) ? '…' : item)),
  ) as unknown;
/** The pieces of the text depend on nothing but the text, so they are compared as well. */
const told = (events: readonly RunEvent[]) =>
  events.map(({ kind, payload }) => steady({ kind, payload }));

describe.skipIf(!canRunPostgres)('research in the demo and on the server', () => {
  let server: TestServer;
  const profiles: Profile[] = [];
  beforeAll(async () => {
    server = await createTestServer({ engine: createTroubledEngine(1) });
  }, 60_000);
  afterEach(async () => {
    await Promise.all(profiles.splice(0).map((profile) => profile.close()));
  });
  afterAll(() => server.stop());

  const enter = async () => {
    const profile = createProfile(server);
    profiles.push(profile);
    const tab = await profile.openTab();
    await tab.session.redeem(await newPerson(server, 100));
    const demo = createMockClient({
      store: createMemoryStateStore(),
      pause: async () => undefined,
    });
    return { profile, client: tab.client(), demo };
  };

  /** Runs the task to its end, or stops it at the first such event. */
  const play = async (
    client: AiHubClient,
    request: TaskRequest,
    stopAt?: (event: RunEvent) => boolean,
  ) => {
    const { epoch, draft } = await client.loadState();
    const estimate = await client.estimate({ request, epoch });
    const { estimateId } = estimate;
    const job = await client.startRun({ request, estimateId, epoch, draftEditId: draft.editId });
    if (stopAt) {
      for await (const event of client.subscribe(job.id)) {
        if (!stopAt(event)) continue;
        await client.cancel(job.id);
        break;
      }
    }
    const events: readonly RunEvent[] = await Array.fromAsync(client.subscribe(job.id));
    const state = LocalStateSchema.parse(await client.loadState());
    const answer = state.messages.find(({ role }) => role === 'assistant');
    return { id: job.id, estimate, events, state, answer };
  };
  const partsOf = (parts: readonly ContentPart[] | undefined) => steady(parts ?? []);

  it.each([
    ['sources that fit', 'Rangkum kebiasaan minum kopi', 5],
    ['a large page and too many redirects', 'Jalur sepeda di kota', 2],
    ['no source that can be read', 'Isi arsip kota', 0],
    ['nothing that fits', 'Halo', 0],
  ])('sends, stores and costs the same with %s', async (_name, prompt, cited) => {
    const { client, demo } = await enter();
    const request = research(prompt);
    const [here, there] = [await play(demo, request), await play(client, request)];
    expect(there.events.at(-1)?.kind).toBe('run.completed');
    expect(told(there.events)).toEqual(told(here.events));
    expect(partsOf(there.answer?.contentParts)).toEqual(partsOf(here.answer?.contentParts));
    expect(steady(there.state.citations)).toEqual(steady(here.state.citations));
    expect(there.state.citations).toHaveLength(cited);
    for (const { estimate, answer } of [here, there]) {
      expect(estimate.worstCaseCharge).toEqual({ kind: 'simulated', simulatedCredits: 10 });
      expect(estimate.breakdown.map(({ item, charge }) => [item, charge])).toEqual([
        ['model_output', { kind: 'simulated', simulatedCredits: 5 }],
        ['tool', { kind: 'simulated', simulatedCredits: 5 }],
      ]);
      expect(answer?.charge).toEqual({ kind: 'simulated', simulatedCredits: 10 });
    }
    expect(await client.creditsOf(there.id)).toEqual({ used: 10, released: 0, held: 0 });
  });

  it('keeps every source and passage in the export of the server', async () => {
    const { client, profile } = await enter();
    const { id, events, state } = await play(client, research('Kebiasaan minum kopi'));
    const { runs } = AccountExportSchema.parse(await profile.network.json('GET', '/me/data'));
    const exported = runs.find(({ job }) => job.id === id)?.events ?? [];
    expect(exported).toEqual(events);
    expect(exported.filter(({ kind }) => kind === 'source.checked')).toHaveLength(8);
    const citations = exported.flatMap(({ kind, payload }) =>
      kind === 'citation.added' ? [payload.citation] : [],
    );
    expect(citations).toEqual(state.citations);
    expect(citations.every(({ excerpt }) => excerpt !== undefined)).toBe(true);
  });

  it.each<[string, (event: RunEvent) => boolean]>([
    [
      'collecting',
      ({ kind, payload }) => kind === 'tool.progress' && payload.stage === 'collecting_sources',
    ],
    ['reading', ({ kind }) => kind === 'source.checked'],
    ['writing', ({ kind }) => kind === 'text.delta'],
  ])(
    'costs nothing after a stop while %s, and stores only what was told',
    async (_name, stopAt) => {
      const { client, demo, profile } = await enter();
      for (const service of [demo, client]) {
        const { events, answer } = await play(service, research('Kebiasaan minum kopi'), stopAt);
        expect(events.at(-1)).toMatchObject({ kind: 'run.cancelled', payload: { reason: 'user' } });
        const sources = events.flatMap(({ kind, payload }) =>
          kind === 'source.checked' ? [payload.source] : [],
        );
        const stored = answer?.contentParts.flatMap((part) =>
          part.type === 'source_check' ? [part.source] : [],
        );
        expect(stored ?? []).toEqual(sources);
        if (answer) expect(answer.ending).toBe('stopped');
        expect(answer?.charge).toBeUndefined();
      }
      const { runs } = AccountExportSchema.parse(await profile.network.json('GET', '/me/data'));
      expect(await client.creditsOf(runs[0]?.job.id ?? '')).toEqual({
        used: 0,
        released: 10,
        held: 0,
      });
      const balance = async () => (await client.loadState()).simulatedCreditBalance;
      await expect.poll(balance).toBe(100);
    },
  );

  it('is told again after a reload of the demo, with every source', async () => {
    const store = createMemoryStateStore();
    const open = () => createMockClient({ store, pause: async () => undefined });
    const request = research('Kebiasaan minum kopi');
    const first = await play(open(), request);
    const again = await play(open(), request);
    expect(again.id).toBe(first.id);
    const about = ({ kind }: RunEvent) => kind === 'source.checked' || kind === 'citation.added';
    expect(again.events.filter(about).map(({ payload }) => payload)).toEqual(
      first.events.filter(about).map(({ payload }) => payload),
    );
    expect(again.state.messages).toHaveLength(2);
  });

  it('keeps what was read if the model fails', async () => {
    const { client } = await enter();
    const { events, answer } = await play(client, research('no-usage kopi'));
    expect(events.at(-1)).toMatchObject({
      kind: 'run.failed',
      payload: { error: { code: 'UNKNOWN_USAGE' } },
    });
    expect(await collect(client, events[0]?.runId ?? '')).toEqual(events);
    const kept = answer?.contentParts.filter(({ type }) => type === 'source_check');
    expect(kept).toHaveLength(8);
    expect(answer?.ending).toBe('failed');
  });
});
