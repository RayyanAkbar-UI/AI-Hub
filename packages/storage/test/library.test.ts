import { simulatedCredits, type RunEvent, type Uuid } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createProject,
  deleteItem,
  findRun,
  finishRun,
  listEvents,
  MAX_NOTES,
  MAX_PROJECTS,
  readCredits,
  readLibrary,
  saveNote,
  selectContext,
  setMemoryConsent,
  type RunResult,
} from '../src/index.ts';
import { canRunPostgres } from './cluster.ts';
import {
  addPerson,
  countWaiting,
  createTestDatabase,
  fillLibrary,
  findImbalance,
  startRun,
  type TestDatabase,
} from './support.ts';

const refusal = (name: string) => expect.objectContaining({ refusal: name }) as Error;

describe.skipIf(!canRunPostgres)('the library of a person', () => {
  let database: TestDatabase;
  beforeAll(async () => {
    database = await createTestDatabase();
  }, 60_000);
  afterAll(() => database.stop());

  const prepare = async () => {
    const person = await addPerson(database, 100);
    const run = await startRun(database, person, 10);
    const items = await fillLibrary(database, person, run.id);
    const own = { ownerId: person.id, epoch: person.epoch };
    const need = {
      memoryRevision: 1,
      project: { projectId: items.projectId, fileIds: [], searchesProject: true },
    };
    const select = () => selectContext(database.app, person.id, run.id, need, 'test note file');
    return { ...items, own, person, runId: run.id, need, select };
  };
  /** Holds the run back, so that everything that needs it waits in the order in which it came. */
  const holdRun = async (runId: Uuid) => {
    const client = await database.owner.connect();
    await client.query('BEGIN');
    await client.query('SELECT FROM runs WHERE id = $1 FOR UPDATE', [runId]);
    return async () => {
      await client.query('ROLLBACK');
      client.release();
    };
  };

  it('has a limit for projects and for notes', async () => {
    const { own, projectId } = await prepare();
    const { owner, app } = database;
    await owner.query(
      `INSERT INTO projects (owner_id, id, title)
       SELECT $1, gen_random_uuid(), 'x' FROM generate_series(1, $2::int)`,
      [own.ownerId, MAX_PROJECTS - 2],
    );
    const project = () => createProject(app, { ...own, id: randomUUID(), title: 'x' });
    const last = await Promise.allSettled([project(), project(), project()]);
    expect(last.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    await expect(project()).rejects.toEqual(refusal('store_full'));

    await owner.query(
      `INSERT INTO notes (owner_id, id, project_id, text)
       SELECT $1, gen_random_uuid(), $2, 'x' FROM generate_series(1, $3::int)`,
      [own.ownerId, projectId, MAX_NOTES - 1],
    );
    const note = (id: Uuid) =>
      saveNote(app, { ...own, id, projectId, text: 'y', memoryRevision: 1 });
    await expect(note(randomUUID())).rejects.toEqual(refusal('store_full'));
    // A note that is there already can still be changed.
    const { notes } = await readLibrary(app, own.ownerId);
    const { library } = await note(notes[0]?.id ?? '');
    expect(library.notes[0]?.text).toBe('y');
  });

  it('lets a selection finish before a deletion, which then stops the run', async () => {
    const { own, runId, select, projectId, noteId, person } = await prepare();
    const release = await holdRun(runId);
    const selection = select();
    await expect.poll(() => countWaiting(database)).toBe(1);
    const deletion = deleteItem(database.app, { ...own, kind: 'note', id: noteId, projectId });
    await expect.poll(() => countWaiting(database)).toBe(2);
    await release();
    expect((await selection)?.pieces.map(({ sourceId }) => sourceId)).toContain(noteId);
    expect((await deletion).revokedRunIds).toEqual([runId]);
    expect(await findRun(database.app, person.id, runId)).toMatchObject({
      isContextRevoked: true,
      cancelRequested: true,
    });
  });

  it('lets a withdrawal finish before a selection, which then finds nothing', async () => {
    const { own, runId, select, person } = await prepare();
    const client = await database.owner.connect();
    await client.query('BEGIN');
    // Holds the withdrawal back in the middle, after it has locked the account.
    await client.query('SELECT FROM memory_consents WHERE owner_id = $1 FOR UPDATE', [person.id]);
    const withdrawal = setMemoryConsent(database.app, {
      ...own,
      granted: false,
      consentVersion: 'test-1',
      displayedLocale: 'id',
      memoryRevision: 1,
    });
    await expect.poll(() => countWaiting(database)).toBe(1);
    const selection = select();
    const refused = expect(selection).rejects.toEqual(refusal('memory_refused'));
    await expect.poll(() => countWaiting(database)).toBe(2);
    await client.query('ROLLBACK');
    client.release();
    expect((await withdrawal).revokedRunIds).toEqual([]);
    await refused;
    const events = await listEvents(database.app, person.id, runId);
    expect(events.map(({ kind }) => kind)).toEqual(['artifact.ready']);
  });

  describe('the end of a run whose source is deleted', () => {
    const ending = (runId: Uuid, credits: number): RunResult => {
      const messageId: Uuid = randomUUID();
      const event: RunEvent = {
        runId,
        seq: 1,
        timestamp: new Date().toISOString(),
        kind: 'run.completed',
        payload: { messageId },
      };
      return {
        status: 'completed',
        usage: { kind: 'confirmed', credits: simulatedCredits(credits) },
        resultRefs: [{ type: 'message', messageId }],
        events: [event],
      };
    };
    const failed: RunResult = {
      status: 'failed',
      usage: { kind: 'unknown' },
      errorCode: 'UNKNOWN_USAGE',
      events: [],
    };
    const prepareDeleted = async () => {
      const prepared = await prepare();
      await prepared.select();
      const { own, noteId, projectId } = prepared;
      const remove = () =>
        deleteItem(database.app, { ...own, kind: 'note', id: noteId, projectId });
      return { ...prepared, remove };
    };
    const kinds = async (ownerId: Uuid, runId: Uuid) =>
      (await listEvents(database.app, ownerId, runId)).map(({ kind }) => kind);

    it('is a stop, charged once, also if the caller says completed and repeats it', async () => {
      const { person, runId, remove } = await prepareDeleted();
      await remove();
      const results = [];
      for (let attempt = 0; attempt < 2; attempt += 1) {
        results.push(await finishRun(database.app, person.id, runId, ending(runId, 4), failed));
      }
      expect(results).toMatchObject([
        { isFirst: true, run: { status: 'cancelled', resultRefs: [], errorCode: null } },
        { isFirst: false, run: { status: 'cancelled', resultRefs: [], errorCode: null } },
      ]);
      expect((await kinds(person.id, runId)).slice(-2)).toEqual(['context.used', 'run.cancelled']);
      const { balance } = await readCredits(database.app, person.id);
      expect(balance).toMatchObject({ reserved: 0, settled: 4 });
      expect(await findImbalance(database)).toBeUndefined();
    });

    it('stays completed if that was stored first', async () => {
      const { person, runId, remove } = await prepareDeleted();
      await finishRun(database.app, person.id, runId, ending(runId, 4), failed);
      expect((await remove()).revokedRunIds).toEqual([]);
      expect(await findRun(database.app, person.id, runId)).toMatchObject({
        status: 'completed',
        isContextRevoked: false,
      });
      expect((await kinds(person.id, runId)).at(-1)).toBe('run.completed');
    });

    it('keeps an unknown usage unknown, and its credits reserved', async () => {
      const { person, runId, remove } = await prepareDeleted();
      await remove();
      const { run } = await finishRun(database.app, person.id, runId, failed);
      expect(run).toMatchObject({ status: 'failed', errorCode: 'UNKNOWN_USAGE' });
      const { balance } = await readCredits(database.app, person.id);
      expect(balance).toMatchObject({ reserved: 10, settled: 0 });
    });

    it('still refuses a charge above the reservation', async () => {
      const { person, runId, remove } = await prepareDeleted();
      await remove();
      const result = await finishRun(database.app, person.id, runId, ending(runId, 11), failed);
      expect(result).toMatchObject({ isAboveReservation: true, run: { status: 'failed' } });
      const { balance, isPaused } = await readCredits(database.app, person.id);
      expect(balance).toMatchObject({ reserved: 10, settled: 0 });
      expect(isPaused).toBe(true);
      await database.owner.query('UPDATE service_state SET pause_reason = NULL');
    });
  });

  it('tells again which runs have to stop, until they have ended', async () => {
    const { own, runId, select, noteId, projectId } = await prepare();
    await select();
    const remove = () => deleteItem(database.app, { ...own, kind: 'note', id: noteId, projectId });
    expect((await remove()).revokedRunIds).toEqual([runId]);
    expect((await remove()).revokedRunIds).toEqual([runId]);
  });
});
