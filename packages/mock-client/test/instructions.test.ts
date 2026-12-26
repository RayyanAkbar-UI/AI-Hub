import {
  LocalStateSchema,
  MAX_INSTRUCTIONS,
  simulatedCredits,
  type SaveInstructionInput,
  type AiHubClient,
  type LocalState,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import {
  createMemoryStateStore,
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  type StateStore,
} from '../src/index.ts';

const uuid = (): Uuid => crypto.randomUUID();
const PLANTED = 'tanda-instruksi-demo';

const makeRequest = (changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: uuid(),
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt: 'Jelaskan apa itu fotosintesis',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(1_000) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'id' },
  ...changes,
});

/** Tabs on one store without a signal. A held one waits after its first piece of text. */
const setup = () => {
  const store = createMemoryStateStore();
  let seconds = 0;
  const openTab = ({ isHeld = false, through = (own: StateStore): StateStore => own } = {}) => {
    const gate = Promise.withResolvers<undefined>();
    let pauses = 0;
    const client = createMockClient({
      store: through(store),
      now: () => new Date(Date.parse('2026-12-25T04:00:00.000Z') + seconds++ * 1_000),
      pause: (signal) =>
        !isHeld || pauses++ === 0
          ? Promise.resolve()
          : Promise.race([
              gate.promise,
              new Promise<void>((resolve) =>
                signal.addEventListener('abort', () => resolve(), { once: true }),
              ),
            ]),
    });
    if (!client.instructions) throw new Error('The demo has instructions');
    return { client, instructions: client.instructions, release: () => gate.resolve(undefined) };
  };
  const stored = async (): Promise<LocalState> => LocalStateSchema.parse(await store.read());
  return { openTab, stored, store };
};
type OpenTab = ReturnType<ReturnType<typeof setup>['openTab']>;

const consent = async (client: AiHubClient, granted: boolean) =>
  client.setConsent({
    purpose: 'project_memory',
    granted,
    consentVersion: 'memory-1',
    displayedLocale: 'id',
    epoch: (await client.loadState()).epoch,
  });
const save = async (tab: OpenTab, id: Uuid, changes: Partial<SaveInstructionInput> = {}) =>
  tab.instructions.save({
    id,
    title: 'Gaya',
    text: 'Jawab singkat',
    isDefault: false,
    epoch: (await tab.client.loadState()).epoch,
    ...changes,
  });
const remove = async (tab: OpenTab, id: Uuid) =>
  tab.instructions.delete({ id, epoch: (await tab.client.loadState()).epoch });
const begin = async (client: AiHubClient, request: TaskRequest) => {
  const { epoch, draft } = await client.loadState();
  const { estimateId } = await client.estimate({ request, epoch });
  return client.startRun({ request, estimateId, epoch, draftEditId: draft.editId });
};
const collect = (client: AiHubClient, runId: Uuid): Promise<RunEvent[]> =>
  Array.fromAsync(client.subscribe(runId));
const refused = (code: string) => ({ data: { code } });

describe('instructions in the demo', () => {
  it('are stored once, replaced as a whole and kept in the state of the browser', async () => {
    const { openTab, stored } = setup();
    const tab = openTab();
    await consent(tab.client, true);
    const id = uuid();
    await save(tab, id);
    const [first] = (await stored()).instructions;
    expect(first).toMatchObject({ id, title: 'Gaya', text: 'Jawab singkat', isDefault: false });
    await save(tab, id);
    expect((await stored()).instructions).toEqual([first]);
    await save(tab, id, { title: 'Lain', text: 'Panjang' });
    expect((await stored()).instructions).toMatchObject([
      { id, title: 'Lain', text: 'Panjang', createdAt: first?.createdAt },
    ]);
    await remove(tab, id);
    await remove(tab, id);
    expect((await stored()).instructions).toEqual([]);
  });

  it('have one default at most, and a limit', async () => {
    const { openTab, stored } = setup();
    const tab = openTab();
    await consent(tab.client, true);
    const ids = Array.from({ length: MAX_INSTRUCTIONS }, uuid);
    await Promise.all(ids.map((id) => save(tab, id, { isDefault: true })));
    const { instructions } = await stored();
    expect(instructions).toHaveLength(MAX_INSTRUCTIONS);
    expect(instructions.filter(({ isDefault }) => isDefault)).toMatchObject([{ id: ids.at(-1) }]);
    await expect(save(tab, uuid())).rejects.toMatchObject(refused('QUOTA_EXCEEDED'));
    await save(tab, ids[0] ?? '', { text: 'Baru' });
    expect((await stored()).instructions[0]?.text).toBe('Baru');
  });

  it('refuse what is not valid, and another epoch', async () => {
    const { openTab, stored } = setup();
    const tab = openTab();
    await consent(tab.client, true);
    for (const changes of [
      { title: ' ' },
      { title: 'x'.repeat(81) },
      { text: '' },
      { text: 'x'.repeat(4_001) },
    ]) {
      await expect(save(tab, uuid(), changes)).rejects.toMatchObject(refused('INVALID_INPUT'));
    }
    await expect(save(tab, uuid(), { epoch: uuid() })).rejects.toMatchObject(
      refused('STATE_RESET'),
    );
    expect((await stored()).instructions).toEqual([]);
  });

  it('need the consent, and go with it when it is withdrawn', async () => {
    const { openTab, stored, store } = setup();
    const tab = openTab();
    const id = uuid();
    await expect(save(tab, id)).rejects.toMatchObject(refused('FORBIDDEN'));
    await consent(tab.client, true);
    await save(tab, id, { text: PLANTED });
    await consent(tab.client, false);
    expect((await stored()).instructions).toEqual([]);
    expect(JSON.stringify(await store.read())).not.toContain(PLANTED);
    await expect(save(openTab(), id)).rejects.toMatchObject(refused('FORBIDDEN'));
  });
});

describe('a task with instructions in the demo', () => {
  const prepare = async (options?: Parameters<ReturnType<typeof setup>['openTab']>[0]) => {
    const all = setup();
    const tab = all.openTab(options);
    await consent(tab.client, true);
    const id = uuid();
    await save(tab, id, { text: PLANTED });
    return { ...all, tab, id };
  };

  it('is given all of them, names them and does not claim to follow them', async () => {
    const { tab, id, stored } = await prepare();
    const job = await begin(tab.client, makeRequest({ instructionId: id }));
    const events = await collect(tab.client, job.id);
    const items = [
      { source: 'instruction', sourceId: id, usedChars: PLANTED.length, isPartial: false },
    ];
    expect(events.slice(0, 2)).toMatchObject([
      { kind: 'run.started' },
      { kind: 'context.used', payload: { items } },
    ]);
    expect(events.map(({ seq }) => seq)).toEqual(events.map((_event, index) => index + 1));
    const { messages } = await stored();
    expect(messages).toHaveLength(2);
    expect(messages[1]?.usedContext).toEqual(items);
    const answer = JSON.stringify(messages[1]?.contentParts);
    expect(answer).toContain('instruksi khusus');
    expect(answer).not.toContain(PLANTED);
  });

  it('is told nothing of the default if it does not name it', async () => {
    const { tab, id, stored } = await prepare();
    await save(tab, id, { isDefault: true });
    const { id: runId } = await begin(tab.client, makeRequest());
    const kinds = (await collect(tab.client, runId)).map(({ kind }) => kind);
    expect(kinds).not.toContain('context.used');
    expect((await stored()).messages[1]?.usedContext).toBeUndefined();
  });

  it('is given them as well if the start was stored but reported as failed', async () => {
    let failsNext = false;
    const { tab, id } = await prepare({
      through: (own) => ({
        read: () => own.read(),
        update: async (change) => {
          await own.update(change);
          if (!failsNext) return;
          failsNext = false;
          throw new Error('The answer was lost');
        },
      }),
    });
    const request = makeRequest({ instructionId: id });
    const { epoch, draft } = await tab.client.loadState();
    const { estimateId } = await tab.client.estimate({ request, epoch });
    const input = { request, estimateId, epoch, draftEditId: draft.editId };
    failsNext = true;
    await expect(tab.client.startRun(input)).rejects.toThrow('The answer was lost');
    const events = await collect(tab.client, (await tab.client.startRun(input)).id);
    expect(events[1]).toMatchObject({ payload: { items: [{ sourceId: id }] } });
    expect(events.at(-1)?.kind).toBe('run.completed');
  });

  it('is refused for unknown ones and without the consent, also at the start', async () => {
    const { tab, id, openTab, stored } = await prepare();
    await expect(begin(tab.client, makeRequest({ instructionId: uuid() }))).rejects.toMatchObject(
      refused('INVALID_INPUT'),
    );
    const request = makeRequest({ instructionId: id });
    const { epoch, draft } = await tab.client.loadState();
    const { estimateId } = await tab.client.estimate({ request, epoch });
    await consent(openTab().client, false);
    await expect(
      tab.client.startRun({ request, estimateId, epoch, draftEditId: draft.editId }),
    ).rejects.toMatchObject(refused('FORBIDDEN'));
    expect((await stored()).messages).toEqual([]);
  });

  it.each(['deletion', 'withdrawal'] as const)(
    'stops after a %s, keeps what it wrote and charges nothing',
    async (kind) => {
      const { tab, id, stored } = await prepare({ isHeld: true });
      const { id: runId } = await begin(tab.client, makeRequest({ instructionId: id }));
      for await (const event of tab.client.subscribe(runId)) {
        if (event.kind === 'text.delta') break;
      }
      await (kind === 'deletion' ? remove(tab, id) : consent(tab.client, false));
      const events = await collect(tab.client, runId);
      expect(events.at(-1)).toMatchObject({ kind: 'run.cancelled', payload: { reason: 'user' } });
      const { messages, simulatedCreditBalance } = await stored();
      expect(messages[1]).toMatchObject({
        runId,
        ending: 'stopped',
        usedContext: [{ sourceId: id }],
      });
      expect(simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
    },
  );

  it('stops as well if another tab, of which it hears nothing, was faster', async () => {
    const { tab, id, openTab, stored } = await prepare({ isHeld: true });
    const { id: runId } = await begin(tab.client, makeRequest({ instructionId: id }));
    await remove(openTab(), id);
    // It finishes without having read the new state.
    tab.release();
    const events = await collect(tab.client, runId);
    expect(events.at(-1)?.kind).toBe('run.cancelled');
    const { messages, simulatedCreditBalance } = await stored();
    expect(messages[1]).toMatchObject({ ending: 'stopped' });
    expect(simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });

  it('goes on if other ones are deleted', async () => {
    const { tab, id } = await prepare({ isHeld: true });
    const other = uuid();
    await save(tab, other);
    const { id: runId } = await begin(tab.client, makeRequest({ instructionId: id }));
    await remove(tab, other);
    tab.release();
    expect((await collect(tab.client, runId)).at(-1)?.kind).toBe('run.completed');
  });

  /** The same request again on a page that was opened later. */
  const repeat = async (client: AiHubClient, request: TaskRequest) => {
    const { epoch } = await client.loadState();
    return client.startRun({ request, estimateId: uuid(), epoch, draftEditId: uuid() });
  };

  it('is found again after a reload with what it was given, also if that is deleted now', async () => {
    const { tab, id, openTab, stored } = await prepare();
    const request = makeRequest({ instructionId: id });
    const job = await begin(tab.client, request);
    const events = await collect(tab.client, job.id);
    await remove(tab, id);
    const before = await stored();
    const later = openTab().client;
    expect((await repeat(later, request)).id).toBe(job.id);
    const again = await collect(later, job.id);
    const usedIn = (all: RunEvent[]) => all.find(({ kind }) => kind === 'context.used')?.payload;
    expect(usedIn(again)).toEqual(usedIn(events));
    expect(again.at(-1)).toMatchObject({ kind: 'run.completed' });
    expect(await stored()).toEqual(before);
  });

  it('does not begin after a reload if the instructions are gone', async () => {
    const { tab, id, openTab, stored } = await prepare({ isHeld: true });
    const request = makeRequest({ instructionId: id });
    // The page closes before the first answer is stored, so only the question is there.
    await begin(tab.client, request);
    const { client, instructions } = openTab();
    await instructions.delete({ id, epoch: (await client.loadState()).epoch });
    await expect(repeat(client, request)).rejects.toMatchObject(refused('INVALID_INPUT'));
    const { messages, simulatedCreditBalance } = await stored();
    expect(messages.map(({ role }) => role)).toEqual(['user']);
    expect(simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);
  });
});
