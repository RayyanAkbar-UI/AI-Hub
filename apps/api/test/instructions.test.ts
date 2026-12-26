import {
  AccountExportSchema,
  ErrorSchema,
  LibrarySchema,
  MAX_INSTRUCTIONS,
  type Estimate,
  type Job,
  type Library,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { createPool, type Pool } from '@ai-hub/storage';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, start, taskRequest, type Person, type TestServer } from './support.ts';

const refusalOf = async (response: Response) => {
  const { code } = ErrorSchema.parse(await response.json());
  return [response.status, code];
};
const INVALID = [400, 'INVALID_INPUT'];
const NOT_FOUND = [404, 'INVALID_INPUT'];
const OTHER_CONTENT = [409, 'INVALID_INPUT'];
const FORBIDDEN = [403, 'FORBIDDEN'];
const FULL = [409, 'QUOTA_EXCEEDED'];
const RESET = [409, 'STATE_RESET'];

describe.skipIf(!canRunPostgres)('custom instructions', { timeout: 30_000 }, () => {
  let server: TestServer;
  let owner: Pool;
  beforeAll(async () => {
    server = await createTestServer();
    owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 2 });
  }, 60_000);
  afterAll(async () => {
    await owner.end();
    await server.stop();
  });

  const actions = (person: Person) => {
    const { epoch } = person.account;
    return {
      save: (id: Uuid, changes: Readonly<Record<string, unknown>> = {}) =>
        person.send('PUT', `/instructions/${id}`, {
          title: 'Gaya',
          text: 'Jawab singkat',
          isDefault: false,
          memoryRevision: 1,
          epoch,
          ...changes,
        }),
      remove: (path: string) => person.send('DELETE', path, { epoch }),
      consent: (granted: boolean, memoryRevision: number) =>
        person.send('PUT', '/consents/project-memory', {
          granted,
          consentVersion: 'memory-1',
          displayedLocale: 'id',
          memoryRevision,
          epoch,
        }),
      library: async () => LibrarySchema.parse(await person.json('GET', '/library')),
    };
  };
  const ok = async (response: Promise<Response>): Promise<Library> => {
    const answer = await response;
    expect(answer.status, await answer.clone().text()).toBe(200);
    return LibrarySchema.parse(await answer.json());
  };
  const prepare = async (text = 'Jawab singkat') => {
    const person = await server.addPerson(1_000);
    const act = actions(person);
    const id: Uuid = randomUUID();
    await ok(act.consent(true, 0));
    await ok(act.save(id, { text }));
    return { person, act, id };
  };
  const withInstruction = (id: Uuid, prompt: string, changes: Partial<TaskRequest> = {}) =>
    taskRequest(prompt, { instructionId: id, memoryRevision: 1, ...changes });
  const usedIn = (events: readonly RunEvent[]) =>
    events.flatMap((event) => (event.kind === 'context.used' ? event.payload.items : []));
  const balanceOf = async (person: Person) =>
    (await person.json<{ balance: object }>('GET', '/credits')).balance;

  describe('a change', () => {
    it('answers with the library, repeats without effect, and replaces everything', async () => {
      const { act, id } = await prepare();
      const library = await act.library();
      expect(library.instructions).toMatchObject([
        { id, title: 'Gaya', text: 'Jawab singkat', isDefault: false },
      ]);
      expect(await ok(act.save(id))).toEqual(library);
      const changed = await ok(act.save(id, { title: 'Lain', text: 'Panjang', isDefault: true }));
      expect(changed.instructions).toMatchObject([
        { id, title: 'Lain', text: 'Panjang', isDefault: true },
      ]);
      expect(changed.instructions[0]?.createdAt).toBe(library.instructions[0]?.createdAt);
    });

    it('needs the right epoch, the origin of the page, a sign-in and a valid body', async () => {
      const { person, act, id } = await prepare();
      const before = await act.library();
      expect(await refusalOf(await act.save(id, { epoch: randomUUID() }))).toEqual(RESET);
      for (const changes of [
        { title: ' ' },
        { title: 'x'.repeat(81) },
        { text: '' },
        { text: 'x'.repeat(4_001) },
        { text: 'a\u0000b' },
        { title: 'a\u0000b' },
        { isDefault: 'yes' },
        { projectId: randomUUID() },
        { memoryRevision: undefined },
      ]) {
        expect(await refusalOf(await act.save(id, changes))).toEqual(INVALID);
      }
      expect(await refusalOf(await person.send('PUT', '/instructions/x', {}))).toEqual(NOT_FOUND);
      const { epoch } = person.account;
      const foreign = { origin: 'http://127.0.0.1:1' };
      const path = `/instructions/${id}`;
      expect((await person.send('DELETE', path, { epoch }, foreign)).status).toBe(403);
      expect((await server.browser().send('DELETE', path, { epoch })).status).toBe(401);
      expect(await act.library()).toEqual(before);
    });

    it('keeps one default at most, also with many tabs at once', async () => {
      const { act, id } = await prepare();
      await ok(act.save(id, { isDefault: true }));
      const other: Uuid = randomUUID();
      const { instructions } = await ok(act.save(other, { isDefault: true }));
      expect(instructions.filter(({ isDefault }) => isDefault)).toMatchObject([{ id: other }]);
      const many = Array.from({ length: 10 }, () => randomUUID() as Uuid);
      await Promise.all(many.map((one) => ok(act.save(one, { isDefault: true }))));
      const after = await act.library();
      expect(after.instructions.filter(({ isDefault }) => isDefault)).toHaveLength(1);
      expect(after.instructions).toHaveLength(12);
    });

    it('stops at the limit, also at the same time, but can still change what is there', async () => {
      const { act, id } = await prepare();
      const saves = Array.from({ length: 30 }, () => act.save(randomUUID()));
      const answers = await Promise.all(saves);
      expect(answers.filter(({ status }) => status === 200)).toHaveLength(MAX_INSTRUCTIONS - 1);
      for (const answer of answers.filter(({ status }) => status !== 200)) {
        expect(await refusalOf(answer)).toEqual(FULL);
      }
      const { instructions } = await ok(act.save(id, { text: 'Baru' }));
      expect(instructions).toHaveLength(MAX_INSTRUCTIONS);
      await ok(act.remove(`/instructions/${id}`));
      expect((await ok(act.save(randomUUID()))).instructions).toHaveLength(MAX_INSTRUCTIONS);
    });

    it('never takes the ID of something else or of something that was deleted', async () => {
      const { person, act, id } = await prepare();
      const { epoch } = person.account;
      const project: Uuid = randomUUID();
      await ok(person.send('POST', '/projects', { id: project, title: 'x', epoch }));
      expect(await refusalOf(await act.save(project))).toEqual(OTHER_CONTENT);
      const same = { id, title: 'x', epoch };
      expect(await refusalOf(await person.send('POST', '/projects', same))).toEqual(OTHER_CONTENT);
      // An address names the kind of what it deletes.
      expect(await refusalOf(await act.remove(`/files/${id}`))).toEqual(NOT_FOUND);
      const after = await ok(act.remove(`/instructions/${id}`));
      expect(after.instructions).toEqual([]);
      expect(await ok(act.remove(`/instructions/${id}`))).toEqual(after);
      expect(await refusalOf(await act.save(id))).toEqual(NOT_FOUND);
      expect(await refusalOf(await act.remove(`/instructions/${randomUUID()}`))).toEqual(NOT_FOUND);
    });
  });

  describe('the consent', () => {
    it('is needed, in the version that the person saw', async () => {
      const person = await server.addPerson(100);
      const act = actions(person);
      for (const memoryRevision of [0, 1]) {
        expect(await refusalOf(await act.save(randomUUID(), { memoryRevision }))).toEqual(
          FORBIDDEN,
        );
      }
      await ok(act.consent(true, 0));
      expect(await refusalOf(await act.save(randomUUID(), { memoryRevision: 0 }))).toEqual(
        FORBIDDEN,
      );
      expect((await act.library()).instructions).toEqual([]);
    });

    it('takes all of them with it when it is withdrawn, for good', async () => {
      const { person, act, id } = await prepare('tanda-instruksi-81');
      const withdrawn = await ok(act.consent(false, 1));
      expect(withdrawn).toMatchObject({ instructions: [], memoryRevision: 2 });
      expect(await server.dump()).not.toContain('tanda-instruksi-81');
      await ok(act.consent(true, 2));
      expect(await refusalOf(await act.save(id, { memoryRevision: 3 }))).toEqual(NOT_FOUND);
      const { epoch } = person.account;
      const request = withInstruction(id, 'echo', { memoryRevision: 3 });
      expect(await refusalOf(await person.send('POST', '/estimates', { request, epoch }))).toEqual(
        INVALID,
      );
    });

    it('that is withdrawn during 30 saves leaves none of them', async () => {
      const { person, act } = await prepare();
      const ids = Array.from({ length: 30 }, () => randomUUID() as Uuid);
      const saves = ids.map((id) => act.save(id, { text: 'tanda-instruksi-82' }));
      await saves[4];
      await ok(act.consent(false, 1));
      const statuses = (await Promise.all(saves)).map(({ status }) => status);
      expect(statuses).toContain(200);
      // Refused for the consent, or before it because there was no more room.
      expect(statuses.every((status) => [200, 403, 409].includes(status))).toBe(true);
      const { rowCount } = await owner.query('SELECT FROM instructions WHERE owner_id = $1', [
        person.account.id,
      ]);
      expect(rowCount).toBe(0);
      expect(await server.dump()).not.toContain('tanda-instruksi-82');
    });
  });

  it('are in the export, and go with the account', async () => {
    const { person } = await prepare('tanda-instruksi-83');
    const data = AccountExportSchema.parse(await person.json('GET', '/me/data'));
    expect(data.instructions).toMatchObject([{ title: 'Gaya', text: 'tanda-instruksi-83' }]);
    expect((await person.send('DELETE', '/me/data')).status).toBe(204);
    expect(await server.dump()).not.toContain('tanda-instruksi-83');
  });

  describe('a task', () => {
    it('gets the whole text, apart from the question and before everything else', async () => {
      const long = `Jawab kopi ${'singkat '.repeat(498)}`.trim();
      const { person, act, id } = await prepare(long);
      const { epoch } = person.account;
      const projectId: Uuid = randomUUID();
      await ok(person.send('POST', '/projects', { id: projectId, title: 'x', epoch }));
      for (let index = 0; index < 9; index += 1) {
        const note = { text: `kopi ${'isi '.repeat(700)}`, memoryRevision: 1, epoch };
        await ok(person.send('PUT', `/projects/${projectId}/notes/${randomUUID()}`, note));
      }
      expect((await act.library()).instructions[0]?.text).toBe(long);
      const request = withInstruction(id, 'echo kopi', { projectId, memoryScope: 'project' });
      const { id: runId } = await start(person, request);
      const used = usedIn(await person.events(runId));
      expect(used[0]).toEqual({
        source: 'instruction',
        sourceId: id,
        usedChars: long.length,
        isPartial: false,
      });
      expect(used.length).toBeGreaterThan(1);
      expect(used.length).toBeLessThanOrEqual(8);
      expect(used.slice(1).every(({ source }) => source === 'note')).toBe(true);
      expect(used.reduce((sum, { usedChars }) => sum + usedChars, 0)).toBeLessThanOrEqual(12_000);
      const [first, ...others] = server.executor.given.get(runId) ?? [];
      expect(first).toMatchObject({ role: 'instruction', source: 'instruction', text: long });
      expect(others.every(({ role }) => role === 'data')).toBe(true);
    });

    it('needs no project, and gets nothing of the default unless it names it', async () => {
      const { person, act, id } = await prepare();
      await ok(act.save(id, { isDefault: true }));
      const named = await start(person, withInstruction(id, 'echo'));
      expect(usedIn(await person.events(named.id))).toMatchObject([{ sourceId: id }]);
      const plain = await start(person, taskRequest('echo'));
      expect(usedIn(await person.events(plain.id))).toEqual([]);
      expect(server.executor.given.get(plain.id)).toEqual([]);
    });

    it('is refused with instructions of somebody else, unknown ones or without the consent', async () => {
      const mine = await prepare();
      const other = await prepare('tanda-orang-lain');
      const { epoch } = mine.person.account;
      const ask = async (request: TaskRequest) =>
        refusalOf(await mine.person.send('POST', '/estimates', { request, epoch }));
      expect(await ask(withInstruction(other.id, 'echo'))).toEqual(INVALID);
      expect(await ask(withInstruction(randomUUID(), 'echo'))).toEqual(INVALID);
      const { memoryRevision: _, ...without } = withInstruction(mine.id, 'echo');
      expect(await ask(without)).toEqual(FORBIDDEN);
      const request = withInstruction(mine.id, 'echo');
      const estimate = await mine.person.json<Estimate>('POST', '/estimates', { request, epoch });
      await ok(mine.act.remove(`/instructions/${mine.id}`));
      const body = { request, estimateId: estimate.estimateId, epoch };
      expect(await refusalOf(await mine.person.send('POST', '/runs', body))).toEqual(INVALID);
      expect(await server.count('reservations', mine.person)).toBe(0);
    });

    it.each([
      ['deleted', (act: ReturnType<typeof actions>, id: Uuid) => act.remove(`/instructions/${id}`)],
      ['taken by a withdrawal', (act: ReturnType<typeof actions>) => act.consent(false, 1)],
    ] as const)('stops if they are %s meanwhile, as for a note', async (_name, remove) => {
      const { person, act, id } = await prepare();
      const { id: runId } = await start(person, withInstruction(id, 'echo-twice'));
      const spoken = async () =>
        (await owner.query('SELECT FROM run_events WHERE run_id = $1', [runId])).rowCount;
      await expect.poll(spoken).toBe(3);
      await ok(remove(act, id));
      server.executor.releaseAll();
      const events = await person.events(runId);
      expect(events.map(({ kind }) => kind)).toEqual([
        'run.started',
        'context.used',
        'text.delta',
        'run.cancelled',
      ]);
      expect(await person.json<Job>('GET', `/runs/${runId}`)).toMatchObject({
        status: 'cancelled',
      });
      expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 4 });
    });

    it('goes on if other instructions are deleted', async () => {
      const { person, act, id } = await prepare();
      const other: Uuid = randomUUID();
      await ok(act.save(other));
      const { id: runId } = await start(person, withInstruction(id, 'echo-twice'));
      await expect.poll(() => server.executor.given.has(runId)).toBe(true);
      await ok(act.remove(`/instructions/${other}`));
      server.executor.releaseAll();
      expect((await person.events(runId)).at(-1)?.kind).toBe('run.completed');
    });
  });
});
