import type { Uuid } from '@ai-hub/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  endPause,
  listEvents,
  markDispatched,
  pauseRun,
  reserveRun,
  type NewRun,
} from '../src/index.ts';
import { canRunPostgres } from './cluster.ts';
import {
  addPerson,
  createTestDatabase,
  prepareRun,
  type TestDatabase,
  type TestPerson,
} from './support.ts';

describe.skipIf(!canRunPostgres)('the pause of a stored run', () => {
  let database: TestDatabase;
  let person: TestPerson;
  beforeAll(async () => {
    database = await createTestDatabase();
    person = await addPerson(database, 1_000);
  }, 60_000);
  afterAll(() => database.stop());

  const startResearch = async (): Promise<NewRun> => {
    const run: NewRun = { ...(await prepareRun(database, person, 10)), taskType: 'research' };
    await reserveRun(database.app, run);
    await markDispatched(database.app, person.id, run.id);
    return run;
  };
  const resume = (runId: Uuid) => endPause(database.app, person.id, runId, { isTimeOver: false });
  const kindsOf = async (runId: Uuid) =>
    (await listEvents(database.app, person.id, runId)).map(({ kind }) => kind);

  it('ends once if the person goes on in time', async () => {
    const { id } = await startResearch();
    expect(await pauseRun(database.app, person.id, id, 600)).toMatchObject({ kind: 'run.paused' });
    expect(await resume(id)).toMatchObject({ kind: 'resumed' });
    expect(await resume(id)).toMatchObject({ kind: 'resumed' });
    expect(await kindsOf(id)).toEqual(['run.paused', 'run.resumed']);
  });

  // The server has a timer of its own. The database must not depend on it.
  it('cannot be ended by the person after its time, also if no timer has said so', async () => {
    const { id } = await startResearch();
    await pauseRun(database.app, person.id, id, 0);
    expect(await resume(id)).toEqual({ kind: 'expired' });
    expect(await resume(id)).toEqual({ kind: 'expired' });
    expect(await kindsOf(id)).toEqual(['run.paused']);
  });
});
