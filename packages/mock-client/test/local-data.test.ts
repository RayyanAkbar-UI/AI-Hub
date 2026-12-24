import {
  AiHubError,
  LocalStateSchema,
  simulatedCredits,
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
  MOCK_RUN_COST,
  mockAnswer,
} from '../src/index.ts';

/* What contract 2.1.0 added: repeated answers, projects, notes, consent and deletion. */

const START = Date.parse('2026-12-23T04:00:00.000Z');
const PROMPT = 'Jelaskan apa itu fotosintesis';
const uuid = (): Uuid => crypto.randomUUID();

/** Tabs on one store, without a signal between them. Held runs wait after their first text. */
const setup = () => {
  const store = createMemoryStateStore();
  let seconds = 0;
  const openTab = ({ holdRuns = false } = {}) => {
    const gate = Promise.withResolvers<undefined>();
    let pauses = 0;
    const client = createMockClient({
      store,
      now: () => new Date(START + seconds++ * 1_000),
      pause: (signal) =>
        !holdRuns || pauses++ === 0
          ? Promise.resolve()
          : Promise.race([
              gate.promise,
              new Promise<void>((resolve) =>
                signal.addEventListener('abort', () => resolve(), { once: true }),
              ),
            ]),
    });
    return { client, release: () => gate.resolve(undefined) };
  };
  const stored = async (): Promise<LocalState> => LocalStateSchema.parse(await store.read());
  return { openTab, stored };
};

const makeRequest = (changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: uuid(),
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt: PROMPT,
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(1_000) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'id' },
  ...changes,
});

const epochOf = async (client: AiHubClient): Promise<Uuid> => (await client.loadState()).epoch;

const begin = async (client: AiHubClient, changes?: Partial<TaskRequest>) => {
  const { epoch, draft } = await client.loadState();
  const request = makeRequest(changes);
  const { estimateId } = await client.estimate({ request, epoch });
  return client.startRun({ request, estimateId, epoch, draftEditId: draft.editId });
};

const collect = (client: AiHubClient, runId: Uuid): Promise<RunEvent[]> =>
  Array.fromAsync(client.subscribe(runId));

const runToEnd = async (client: AiHubClient, changes?: Partial<TaskRequest>) =>
  collect(client, (await begin(client, changes)).id);

const firstText = async (client: AiHubClient, runId: Uuid): Promise<void> => {
  for await (const event of client.subscribe(runId)) if (event.kind === 'text.delta') return;
};

const codeOf = (action: Promise<unknown>): Promise<string> =>
  action.then(
    () => 'no error',
    (error: unknown) => (error instanceof AiHubError ? error.data.code : String(error)),
  );

const only = <T>(items: readonly T[]): T => {
  const [item, ...others] = items;
  if (item === undefined || others.length > 0) throw new Error(`${items.length} items, not one`);
  return item;
};

const consentTo = async (client: AiHubClient, granted = true, consentVersion = 'v1') =>
  client.setConsent({
    purpose: 'project_memory',
    granted,
    consentVersion,
    displayedLocale: 'id',
    epoch: await epochOf(client),
  });

describe('answering a question again', () => {
  it('adds an answer beside the earlier one, charges once and leaves the draft alone', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    await runToEnd(client);
    const [question, first] = (await stored()).messages;
    if (!question || !first) throw new Error('No answer');
    await runToEnd(client, { prompt: 'Lanjut', conversationId: question.conversationId });
    const draft = { text: 'Baru', taskType: 'ask', modelId: null, editId: uuid() } as const;
    await client.saveDraft({ draft, epoch: await epochOf(client) });

    const { conversationId, id: questionId } = question;
    await runToEnd(client, { questionId, conversationId, modelId: 'mock-model-b' });

    const state = await stored();
    expect(state.messages.map(({ role }) => role)).toEqual([
      'user',
      'assistant',
      'assistant',
      'user',
      'assistant',
    ]);
    const second = state.messages[2];
    expect(state.messages[1]).toEqual(first);
    expect(second).toMatchObject({ parentId: questionId, modelId: 'mock-model-b' });
    expect(second?.runId).not.toBe(first.runId);
    expect(state.draft).toEqual(draft);
    expect(state.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS - 3 * MOCK_RUN_COST);
  });

  it('refuses another prompt, an answer, an unknown question and another conversation', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    await runToEnd(client);
    const before = await stored();
    const [question, answer] = before.messages;
    if (!question || !answer) throw new Error('No answer');
    const { conversationId, id: questionId } = question;
    for (const changes of [
      { questionId, conversationId, prompt: 'Lain' },
      { questionId: answer.id, conversationId, prompt: mockAnswer.id.join('') },
      { questionId: uuid(), conversationId },
      { questionId, conversationId: uuid() },
    ]) {
      expect(await codeOf(begin(client, changes))).toBe('INVALID_INPUT');
    }
    expect(await stored()).toEqual(before);
  });
});

describe('a stopped answer', () => {
  it('is marked in the stored data, and a finished one is not', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab({ holdRuns: true });
    const { id } = await begin(client);
    await firstText(client, id);
    await client.cancel(id);
    expect((await stored()).messages[1]).toMatchObject({ ending: 'stopped', runId: id });

    await runToEnd(openTab().client);
    expect((await stored()).messages.at(-1)).not.toHaveProperty('ending');
  });
});

describe('projects and notes', () => {
  it('stores each once, however often the call is repeated', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    const epoch = await epochOf(client);
    const project = { id: uuid(), title: ' Skripsi ', epoch };
    const created = await client.createProject(project);
    expect(await client.createProject(project)).toEqual(created);
    expect(await codeOf(client.createProject({ ...project, title: 'Lain' }))).toBe('INVALID_INPUT');

    const note = { id: uuid(), projectId: project.id, text: 'Catatan', epoch };
    await consentTo(client);
    await client.saveNote(note);
    const { createdAt } = only((await stored()).notes);
    await client.saveNote({ ...note, text: 'Catatan baru' });
    expect(only((await stored()).projects).title).toBe('Skripsi');
    const saved = only((await stored()).notes);
    expect(saved).toMatchObject({ text: 'Catatan baru', createdAt });
    expect(saved.updatedAt > createdAt).toBe(true);

    await client.deleteNote({ id: note.id, epoch });
    await client.deleteNote({ id: note.id, epoch });
    expect((await stored()).notes).toEqual([]);
  });

  it('refuses empty text, an unknown project and a move to another project', async () => {
    const { openTab } = setup();
    const { client } = openTab();
    const epoch = await epochOf(client);
    const [first, second, noteId] = [uuid(), uuid(), uuid()];
    await client.createProject({ id: first, title: 'Satu', epoch });
    await client.createProject({ id: second, title: 'Dua', epoch });
    await consentTo(client);
    await client.saveNote({ id: noteId, projectId: first, text: 'Isi', epoch });
    for (const refused of [
      client.createProject({ id: uuid(), title: '  ', epoch }),
      client.saveNote({ id: uuid(), projectId: first, text: ' ', epoch }),
      client.saveNote({ id: uuid(), projectId: uuid(), text: 'Isi', epoch }),
      client.saveNote({ id: noteId, projectId: second, text: 'Isi', epoch }),
    ]) {
      expect(await codeOf(refused)).toBe('INVALID_INPUT');
    }
  });

  it('deletes a project with its notes and conversations, and nothing else', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    const epoch = await epochOf(client);
    const [kept, deleted] = [uuid(), uuid()];
    await consentTo(client);
    for (const [id, title] of [
      [kept, 'Tetap'],
      [deleted, 'Hapus'],
    ] as const) {
      await client.createProject({ id, title, epoch });
      await client.saveNote({ id: uuid(), projectId: id, text: title, epoch });
      await runToEnd(client, { projectId: id, prompt: title });
    }
    await client.deleteProject({ id: deleted, epoch });

    const state = await stored();
    expect(state.projects.map(({ id }) => id)).toEqual([kept]);
    expect(state.notes.map(({ projectId }) => projectId)).toEqual([kept]);
    const conversation = only(state.conversations);
    expect(conversation.projectId).toBe(kept);
    expect(state.messages.map((message) => message.conversationId)).toEqual([
      conversation.id,
      conversation.id,
    ]);
  });
});

describe('the project of a conversation', () => {
  /** Two projects, a conversation in the first one and a conversation without a project. */
  const setupProjects = async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    const epoch = await epochOf(client);
    const [first, second] = [uuid(), uuid()];
    await client.createProject({ id: first, title: 'Satu', epoch });
    await client.createProject({ id: second, title: 'Dua', epoch });
    await runToEnd(client, { projectId: first });
    await runToEnd(client);
    const { conversations, messages } = await stored();
    const [inFirst, inNone] = conversations.map(({ id: conversationId }) => ({
      conversationId,
      questionId: messages.find((m) => m.conversationId === conversationId)?.id ?? '',
    }));
    if (!inFirst || !inNone) throw new Error('No conversations');
    return { openTab, stored, client, epoch, first, second, inFirst, inNone };
  };

  it('must be named exactly, for a new question and for a repeated answer', async () => {
    const { client, stored, first, second, inFirst, inNone } = await setupProjects();
    const before = await stored();
    for (const { conversationId, questionId } of [inFirst, inNone]) {
      const own = conversationId === inFirst.conversationId ? first : undefined;
      for (const projectId of [first, second, undefined]) {
        if (projectId === own) continue;
        const project = projectId ? { projectId } : {};
        for (const context of [{ conversationId }, { conversationId, questionId }]) {
          const request = makeRequest({ ...context, ...project });
          const refused = client.estimate({ request, epoch: before.epoch });
          expect(await codeOf(refused)).toBe('INVALID_INPUT');
        }
      }
    }
    expect(await stored()).toEqual(before);

    for (const context of [{ ...inFirst, projectId: first }, inNone]) {
      expect((await runToEnd(client, context)).at(-1)?.kind).toBe('run.completed');
      const { questionId: _again, ...question } = context;
      expect((await runToEnd(client, question)).at(-1)?.kind).toBe('run.completed');
    }
    expect((await stored()).conversations.map(({ projectId }) => projectId)).toEqual([first, null]);
  });

  it('is checked again at the start, after a deletion in another tab', async () => {
    for (const deleted of ['project', 'conversation'] as const) {
      const { openTab, stored, client, epoch, first, inFirst } = await setupProjects();
      const { questionId, conversationId } = inFirst;
      const prepare = async (changes: Partial<TaskRequest>) => {
        const request = makeRequest({ projectId: first, ...changes });
        const { estimateId } = await client.estimate({ request, epoch });
        return { request, estimateId, epoch, draftEditId: uuid() };
      };
      const question = await prepare({ conversationId });
      const again = await prepare({ conversationId, questionId });
      const other = openTab().client;
      if (deleted === 'project') await other.deleteProject({ id: first, epoch });
      else await other.deleteConversation({ id: conversationId, epoch });
      const before = await stored();

      expect(await codeOf(client.startRun(again))).toBe('INVALID_INPUT');
      expect(await stored()).toEqual(before);
      if (deleted === 'project') {
        expect(await codeOf(client.startRun(question))).toBe('INVALID_INPUT');
        expect(await stored()).toEqual(before);
      } else {
        // The project still exists, so the question starts a new conversation in it.
        const job = await client.startRun(question);
        expect(job.conversationId).not.toBe(conversationId);
        const created = (await stored()).conversations.find(({ id }) => id === job.conversationId);
        expect(created?.projectId).toBe(first);
      }
    }
  });
});

describe('consent', () => {
  it('is needed to store a note, and withdrawing it deletes every note', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    const epoch = await epochOf(client);
    const projectId = uuid();
    await client.createProject({ id: projectId, title: 'Skripsi', epoch });
    const note = { id: uuid(), projectId, text: 'Catatan', epoch };
    expect(await codeOf(client.saveNote(note))).toBe('FORBIDDEN');
    await consentTo(client);
    await client.saveNote(note);
    // A newer version of the consent text does not lose the notes.
    await consentTo(client, true, 'v2');
    expect((await stored()).notes).toHaveLength(1);

    const other = openTab().client;
    await consentTo(other, false);
    expect(await codeOf(client.saveNote({ ...note, text: 'Terlambat' }))).toBe('FORBIDDEN');
    const state = await stored();
    expect(state.notes).toEqual([]);
    expect(state.projects).toHaveLength(1);
    expect(state.consents.every(({ revokedAt }) => revokedAt !== null)).toBe(true);
  });

  it('is needed, together with a project, before a task may use project notes', async () => {
    const { openTab } = setup();
    const { client } = openTab();
    const projectId = uuid();
    await client.createProject({ id: projectId, title: 'Skripsi', epoch: await epochOf(client) });
    const withNotes = { projectId, memoryScope: 'project' } as const;
    expect(await codeOf(begin(client, withNotes))).toBe('FORBIDDEN');
    await consentTo(client);
    expect(await codeOf(begin(client, withNotes))).toBe('no error');
    expect(await codeOf(begin(client, { memoryScope: 'project' }))).toBe('INVALID_INPUT');
    expect(await codeOf(begin(client, { ...withNotes, projectId: uuid() }))).toBe('INVALID_INPUT');
    await consentTo(client, false);
    expect(await codeOf(begin(client, withNotes))).toBe('FORBIDDEN');
  });

  it('is checked again at the start, if it was withdrawn after the estimate', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    const epoch = await epochOf(client);
    const projectId = uuid();
    await client.createProject({ id: projectId, title: 'Skripsi', epoch });
    await consentTo(client);
    const request = makeRequest({ projectId, memoryScope: 'project' });
    const { estimateId } = await client.estimate({ request, epoch });
    await consentTo(openTab().client, false);
    const input = { request, estimateId, epoch, draftEditId: uuid() };
    expect(await codeOf(client.startRun(input))).toBe('FORBIDDEN');
    expect((await stored()).messages).toEqual([]);
  });

  it('keeps every decision, and has at most one active record', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    await consentTo(client, false);
    expect((await stored()).consents).toEqual([]);
    await consentTo(client);
    await consentTo(client);
    await consentTo(client, true, 'v2');
    const { consents } = await stored();
    expect(consents.map(({ consentVersion, revokedAt }) => [consentVersion, !revokedAt])).toEqual([
      ['v1', false],
      ['v2', true],
    ]);
  });
});

describe('deleting a conversation', () => {
  it('ends its run without an answer or a charge, in this tab and in another one', async () => {
    for (const elsewhere of [false, true]) {
      const { openTab, stored } = setup();
      const running = openTab({ holdRuns: true });
      const { client } = elsewhere ? openTab() : running;
      const { id: runId } = await begin(running.client);
      await firstText(running.client, runId);
      const { epoch, conversations } = await stored();
      await client.deleteConversation({ id: only(conversations).id, epoch });
      // Without a signal, the other tab learns of it only when it tries to store the answer.
      running.release();

      const events = await collect(running.client, runId);
      expect(events.at(-1)).toMatchObject({
        kind: 'run.cancelled',
        payload: { reason: 'deleted' },
      });
      expect(events.some(({ kind }) => kind === 'usage.reported')).toBe(false);
      expect(await stored()).toMatchObject({
        conversations: [],
        messages: [],
        simulatedCreditBalance: INITIAL_SIMULATED_CREDITS,
      });
    }
  });

  it('does not let a stop in another tab bring the text back', async () => {
    const { openTab, stored } = setup();
    const running = openTab({ holdRuns: true });
    const { id } = await begin(running.client);
    await firstText(running.client, id);
    const { epoch, conversations } = await stored();
    await openTab().client.deleteConversation({ id: only(conversations).id, epoch });
    expect((await running.client.cancel(id)).status).toBe('cancelled');
    expect((await stored()).messages).toEqual([]);
  });

  it('lets an old screen ask again without bringing deleted messages back', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    await runToEnd(client, { prompt: 'Lama' });
    const { epoch, conversations } = await stored();
    const conversationId = only(conversations).id;
    const other = openTab().client;
    await other.deleteConversation({ id: conversationId, epoch });

    const slow = openTab({ holdRuns: true });
    const job = await begin(slow.client, { conversationId, prompt: 'Baru' });
    await firstText(slow.client, job.id);
    const successor = only((await stored()).conversations);
    expect(successor.title).toBe('Baru');
    expect(successor.id).not.toBe(conversationId);
    expect(job.conversationId).toBe(successor.id);

    // The same deletion arrives again, late.
    await other.deleteConversation({ id: conversationId, epoch });
    slow.release();
    expect((await collect(slow.client, job.id)).at(-1)?.kind).toBe('run.completed');
    const state = await stored();
    expect(state.messages.map((message) => message.conversationId)).toEqual([
      successor.id,
      successor.id,
    ]);
    expect(state.messages[0]?.parentId).toBeNull();
  });

  describe('when a write is stored but reported as failed', () => {
    /** `afterLoss` runs in another tab between the lost report and the next attempt. */
    const setupLoss = async (afterLoss?: (other: AiHubClient) => Promise<void>) => {
      const shared = createMemoryStateStore();
      const other = createMockClient({ store: shared });
      let loseNext = false;
      const client = createMockClient({
        pause: async () => undefined,
        store: {
          read: () => shared.read(),
          update: async (change) => {
            await shared.update(change);
            if (!loseNext) return;
            loseNext = false;
            await afterLoss?.(other);
            throw new Error('connection lost');
          },
        },
      });
      const epoch = await epochOf(client);
      const request = makeRequest({ conversationId: uuid() });
      const { estimateId } = await client.estimate({ request, epoch });
      const input = { request, estimateId, epoch, draftEditId: uuid() };
      const stored = async () => LocalStateSchema.parse(await shared.read());
      return { client, input, stored, loseNextReport: () => (loseNext = true) };
    };

    const deleteAll = async (other: AiHubClient): Promise<void> => {
      const { epoch, conversations } = await other.loadState();
      for (const { id } of conversations) await other.deleteConversation({ id, epoch });
    };

    it('gives a repeated start the conversation that its first attempt stored', async () => {
      const { client, input, stored, loseNextReport } = await setupLoss();
      loseNextReport();
      expect(await codeOf(client.startRun(input))).toContain('connection lost');
      const job = await client.startRun(input);
      await collect(client, job.id);
      const state = await stored();
      expect(job.conversationId).toBe(only(state.conversations).id);
      expect(state.messages.map(({ conversationId }) => conversationId)).toEqual([
        job.conversationId,
        job.conversationId,
      ]);
    });

    it('never brings a question back that was deleted before the repeated start', async () => {
      const { client, input, stored, loseNextReport } = await setupLoss(deleteAll);
      loseNextReport();
      expect(await codeOf(client.startRun(input))).toContain('connection lost');
      const before = await stored();
      expect(before.messages).toEqual([]);
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(await codeOf(client.startRun(input))).toBe('JOB_CANCELLED');
      }
      expect(await stored()).toEqual(before);
      expect(before.simulatedCreditBalance).toBe(INITIAL_SIMULATED_CREDITS);

      // The same prompt under a new request ID is new work.
      expect((await runToEnd(client)).at(-1)?.kind).toBe('run.completed');
      expect((await stored()).messages).toHaveLength(2);
    });

    it('does not claim that nothing was charged if the answer was deleted at once', async () => {
      const { client, input, stored, loseNextReport } = await setupLoss(deleteAll);
      const { id } = await client.startRun(input);
      loseNextReport();
      expect((await collect(client, id)).at(-1)).toMatchObject({
        kind: 'run.failed',
        payload: { error: { code: 'UNKNOWN_USAGE' } },
      });
      expect(await stored()).toMatchObject({
        messages: [],
        simulatedCreditBalance: INITIAL_SIMULATED_CREDITS - MOCK_RUN_COST,
      });
    });
  });

  it('leaves other conversations and their runs alone', async () => {
    const { openTab, stored } = setup();
    const running = openTab({ holdRuns: true });
    const { client } = running;
    await runToEnd(openTab().client, { prompt: 'Hapus' });
    const { id } = await begin(client, { prompt: 'Tetap' });
    const { epoch, conversations } = await stored();
    const deleted = conversations.find(({ title }) => title === 'Hapus');
    if (!deleted) throw new Error('No conversation');
    await client.deleteConversation({ id: deleted.id, epoch });
    running.release();
    expect((await collect(client, id)).at(-1)?.kind).toBe('run.completed');
    expect((await stored()).messages).toHaveLength(2);
  });
});

describe('after a reset', () => {
  it('refuses every write that belongs to the old state', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    const epoch = await epochOf(client);
    const id = uuid();
    await client.createProject({ id, title: 'Lama', epoch });
    await consentTo(client);
    await client.saveNote({ id: uuid(), projectId: id, text: 'Lama', epoch });
    const fresh = await openTab().client.resetState();
    expect(fresh).toMatchObject({ projects: [], notes: [], consents: [], citations: [] });

    const consent = { purpose: 'feedback', consentVersion: 'v1', displayedLocale: 'id' } as const;
    for (const late of [
      client.createProject({ id, title: 'Lama', epoch }),
      client.saveNote({ id: uuid(), projectId: id, text: 'Lama', epoch }),
      client.deleteNote({ id, epoch }),
      client.deleteProject({ id, epoch }),
      client.deleteConversation({ id, epoch }),
      client.setConsent({ ...consent, granted: true, epoch }),
    ]) {
      expect(await codeOf(late)).toBe('STATE_RESET');
    }
    expect(await stored()).toEqual(fresh);
  });
});

describe('sample files and approvals', () => {
  it('stores an attached sample file and refuses any other', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    const fileId = (await client.listSampleArtifacts())[0]?.id ?? '';
    expect(await codeOf(begin(client, { attachmentIds: [uuid()] }))).toBe('INVALID_INPUT');
    await runToEnd(client, { attachmentIds: [fileId] });
    expect((await stored()).messages[0]?.contentParts).toEqual([
      { type: 'text', text: PROMPT },
      { type: 'attachment_ref', fileId },
    ]);
  });

  it('refuses a decision that no run waits for', async () => {
    const { client } = setup().openTab();
    const { id: runId } = await begin(client);
    for (const run of [runId, uuid()]) {
      const input = { runId: run, toolCallId: uuid(), decision: 'approve' } as const;
      expect(await codeOf(client.decideApproval(input))).toBe('INVALID_INPUT');
    }
  });
});

describe('the place of a new question', () => {
  const questionsOf = ({ messages }: LocalState) => messages.filter(({ role }) => role === 'user');

  it('keeps an edited question and its answers beside the original', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    await runToEnd(client);
    const [first, answer] = (await stored()).messages;
    if (!first || !answer) throw new Error('No answer');
    const { conversationId } = first;
    await runToEnd(client, { prompt: 'Lanjut', conversationId, parentId: answer.id });
    const before = await stored();

    await runToEnd(client, {
      prompt: 'Lanjut, lebih singkat',
      conversationId,
      parentId: answer.id,
    });
    await runToEnd(client, { prompt: 'Pertanyaan lain', conversationId, parentId: null });

    const state = await stored();
    expect(state.messages.slice(0, before.messages.length)).toEqual(before.messages);
    const questions = questionsOf(state);
    expect(questions.map(({ parentId }) => parentId)).toEqual([null, answer.id, answer.id, null]);
    for (const { id } of questions)
      only(state.messages.filter(({ parentId, role }) => role === 'assistant' && parentId === id));
    expect(only(state.conversations).id).toBe(conversationId);
  });

  it('follows the named message, and the newest one without a name', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    await runToEnd(client);
    const [first, answer] = (await stored()).messages;
    if (!first || !answer) throw new Error('No answer');
    const { conversationId } = first;
    await runToEnd(client, { prompt: 'Kedua', conversationId, parentId: null });
    const newest = (await stored()).messages.at(-1)?.id;
    await runToEnd(client, { prompt: 'Ketiga', conversationId, parentId: answer.id });
    expect(newest).not.toBe(answer.id);
    expect(questionsOf(await stored()).at(-1)?.parentId).toBe(answer.id);
    const last = (await stored()).messages.at(-1)?.id;
    await runToEnd(client, { prompt: 'Keempat', conversationId });
    expect(questionsOf(await stored()).at(-1)?.parentId).toBe(last);
  });

  it('deletes every version with the conversation, and nothing else', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    await runToEnd(client, { prompt: 'Percakapan lain' });
    const before = await stored();
    await runToEnd(client);
    const { conversationId } = (await stored()).messages.at(-1) ?? {};
    if (!conversationId) throw new Error('No answer');
    await runToEnd(client, { prompt: 'Versi kedua', conversationId, parentId: null });
    await runToEnd(client, { prompt: 'Versi ketiga', conversationId, parentId: null });
    const { epoch, messages } = await stored();
    expect(messages).toHaveLength(before.messages.length + 6);
    await client.deleteConversation({ id: conversationId, epoch });
    expect((await stored()).messages).toEqual(before.messages);
  });

  it('keeps every branch when a tab with older code asks, answers again or stops', async () => {
    // Code before contract 2.4.0 never names a parent. It writes the same data otherwise.
    const { openTab, stored } = setup();
    const { client } = openTab();
    await runToEnd(client);
    const [first, answer] = (await stored()).messages;
    if (!first || !answer) throw new Error('No answer');
    const { conversationId } = first;
    await runToEnd(client, { prompt: 'Kedua', conversationId, parentId: answer.id });
    await runToEnd(client, { prompt: 'Versi baru', conversationId, parentId: null });
    const before = (await stored()).messages;

    const older = openTab().client;
    await runToEnd(older, { prompt: 'Dari tab lama', conversationId });
    await runToEnd(older, { conversationId, questionId: first.id });
    const { messages } = await stored();
    const added = messages.filter(({ id }) => !before.some((message) => message.id === id));
    expect(messages.filter((message) => !added.includes(message))).toEqual(before);
    expect(added.map(({ role, parentId }) => [role, parentId])).toEqual([
      ['assistant', first.id],
      ['user', before.at(-1)?.id],
      ['assistant', added[1]?.id],
    ]);
  });

  it('refuses an unknown message and one of another conversation', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    await runToEnd(client);
    await runToEnd(client, { prompt: 'Percakapan lain' });
    const before = await stored();
    const [first, , other] = before.messages;
    if (!first || !other) throw new Error('No question');
    const { conversationId } = first;
    expect(other.conversationId).not.toBe(conversationId);
    for (const parentId of [uuid(), other.id]) {
      expect(await codeOf(begin(client, { conversationId, parentId }))).toBe('INVALID_INPUT');
    }
    expect(await stored()).toEqual(before);
  });

  it('starts a new conversation if another tab deleted the old one after the estimate', async () => {
    const { openTab, stored } = setup();
    const { client } = openTab();
    await runToEnd(client);
    const [first, answer] = (await stored()).messages;
    if (!first || !answer) throw new Error('No answer');
    const { conversationId } = first;
    const { epoch, draft } = await client.loadState();
    const request = makeRequest({ conversationId, parentId: answer.id });
    const { estimateId } = await client.estimate({ request, epoch });
    await openTab().client.deleteConversation({ id: conversationId, epoch });
    const job = await client.startRun({ request, estimateId, epoch, draftEditId: draft.editId });
    await collect(client, job.id);
    const state = await stored();
    expect(only(state.conversations).id).not.toBe(conversationId);
    expect(only(questionsOf(state)).parentId).toBeNull();
  });
});
