import {
  BETA_LIMITS,
  simulatedCredits as credits,
  StatisticsSummarySchema,
  UsageStatisticSchema,
  type UsageStatistic,
} from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createProject,
  deleteAccountData,
  deleteFeedback,
  deleteItem,
  findAccount,
  finishRun,
  forgetStatistics,
  listAccountsPastAccess,
  listFeedback,
  listOwnFeedback,
  listOwnStatistics,
  listStatisticsConsents,
  markDispatched,
  MAX_FEEDBACK,
  readStatistics,
  reserveRun,
  saveFeedback,
  saveInstruction,
  saveNote,
  saveUpload,
  setMemoryConsent,
  setStatisticsConsent,
  settleHeld,
  storeArtifact,
  type NewRun,
} from '../src/index.ts';
import { canRunPostgres } from './cluster.ts';
import {
  addPerson,
  countWaiting,
  createTestDatabase,
  prepareRun,
  startRun,
  type TestDatabase,
  type TestPerson,
} from './support.ts';

const refusal = (name: string) => expect.objectContaining({ refusal: name }) as Error;
const { minStatisticPeople, statisticDays, contentDays } = BETA_LIMITS;

let database: TestDatabase;
let admin: TestPerson;
const setUpDatabase = () => {
  beforeAll(async () => {
    database = await createTestDatabase();
    admin = await addPerson(database, 100, 'admin');
  }, 60_000);
  afterAll(() => database.stop());
};

const text = { consentVersion: 'statistics-1', displayedLocale: 'id' } as const;
const own = ({ id: ownerId, epoch }: TestPerson) => ({ ownerId, epoch });
const decide = (person: TestPerson, granted: boolean, consentVersion = 'statistics-1') =>
  setStatisticsConsent(database.app, { ...own(person), ...text, consentVersion, granted });
const finish = (
  { ownerId, id }: Pick<NewRun, 'ownerId' | 'id'>,
  used: number | null = 4,
  status: UsageStatistic['outcome'] = 'completed',
) =>
  finishRun(database.app, ownerId, id, {
    status,
    usage: used === null ? { kind: 'unknown' } : { kind: 'confirmed', credits: credits(used) },
    events: [],
  });
const runOnce = async (person: TestPerson, used = 4, status?: UsageStatistic['outcome']) =>
  finish(await startRun(database, person, 10), used, status);
const countedOf = (person: TestPerson) => listOwnStatistics(database.app, person.id);
const tester = async (granted = true) => {
  const person = await addPerson(database, 1_000);
  if (granted) await decide(person, true);
  return person;
};
const endAccess = (person: TestPerson, ago: string) =>
  database.owner.query('UPDATE accounts SET access_ends_at = now() - $2::interval WHERE id = $1', [
    person.id,
    ago,
  ]);
/** What the database holds for a person, with the rights of the owner. */
const linksOf = async (person: TestPerson) =>
  (
    await database.owner.query('SELECT id FROM statistics_participants WHERE owner_id = $1', [
      person.id,
    ])
  ).rows as { id: string }[];
const countAll = async () =>
  (await database.owner.query('SELECT FROM usage_statistics')).rowCount ?? 0;

describe.skipIf(!canRunPostgres)('usage statistics of a person', { timeout: 60_000 }, () => {
  setUpDatabase();

  it('count nothing without a consent', async () => {
    const before = await countAll();
    const person = await tester(false);
    await runOnce(person);
    expect(await linksOf(person)).toEqual([]);
    expect(await countAll()).toBe(before);
    expect(await listStatisticsConsents(database.app, person.id)).toEqual([]);
  });

  it('count a task once, with the fields of the contract and no other', async () => {
    const person = await tester();
    const run = await startRun(database, person, 10);
    await markDispatched(database.app, person.id, run.id);
    await database.owner.query(
      "UPDATE runs SET dispatched_at = now() - interval '7 seconds' WHERE id = $1",
      [run.id],
    );
    await finish(run);
    await finish(run);
    const [link] = await linksOf(person);
    expect(await countedOf(person)).toEqual([
      {
        participantId: link?.id,
        day: new Date().toISOString().slice(0, 10),
        mode: 'mock',
        taskType: 'ask',
        outcome: 'completed',
        seconds: 7,
        credits: 4,
      },
    ]);
    expect(link?.id).not.toBe(person.id);
    const { rows } = await database.owner.query<{ name: string }>(
      `SELECT column_name AS name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'usage_statistics'`,
    );
    const fields = Object.keys(UsageStatisticSchema.shape).map((field) =>
      field.replaceAll(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
    );
    expect(rows.map(({ name }) => name).sort()).toEqual(fields.sort());
  });

  it('count a task that never began to work, and one whose credits are held, as zero', async () => {
    const person = await tester();
    await runOnce(person, 0, 'cancelled');
    const held = await startRun(database, person, 10);
    await finish(held, null, 'failed');
    const expected = [
      { outcome: 'cancelled', seconds: 0, credits: 0 },
      { outcome: 'failed', seconds: 0, credits: 0 },
    ];
    expect(await countedOf(person)).toMatchObject(expected);
    // What an administrator books later is not added.
    await settleHeld(database.app, admin.id, held.reservationId, credits(6));
    expect(await countedOf(person)).toMatchObject(expected);
  });

  it('never count a temporary chat', async () => {
    const person = await tester();
    const run = await prepareRun(database, person, 10);
    await reserveRun(database.app, { ...run, isTemporary: true });
    await finish(run);
    expect(await countedOf(person)).toEqual([]);
  });

  it('are deleted by a withdrawal, and a new consent has a new number', async () => {
    const person = await tester();
    await runOnce(person);
    const [first] = await linksOf(person);
    await decide(person, true);
    expect(await linksOf(person)).toEqual([first]);
    expect(await countedOf(person)).toHaveLength(1);

    const before = await countAll();
    await decide(person, false);
    await decide(person, false);
    expect(await linksOf(person)).toEqual([]);
    expect(await countAll()).toBe(before - 1);

    await decide(person, true);
    expect(await countedOf(person)).toEqual([]);
    const [second] = await linksOf(person);
    expect(second?.id).toBeDefined();
    expect(second).not.toEqual(first);
    await runOnce(person);
    // Another text is another consent.
    await decide(person, true, 'statistics-2');
    expect(await countedOf(person)).toEqual([]);
    expect(await linksOf(person)).not.toEqual([second]);
    const consents = await listStatisticsConsents(database.app, person.id);
    expect(consents.map(({ consentVersion, revokedAt }) => [consentVersion, !revokedAt])).toEqual([
      ['statistics-1', false],
      ['statistics-1', false],
      ['statistics-2', true],
    ]);
  });

  it('leave out a task that began before the consent, or under an earlier one', async () => {
    const person = await tester(false);
    const early = await startRun(database, person, 10);
    await decide(person, true);
    await finish(early);
    expect(await countedOf(person)).toEqual([]);

    const between = await startRun(database, person, 10);
    await decide(person, false);
    await decide(person, true);
    await finish(between);
    expect(await countedOf(person)).toEqual([]);
    await runOnce(person);
    expect(await countedOf(person)).toHaveLength(1);
  });

  it.each(['the task', 'the withdrawal'] as const)(
    'leave nothing if a task ends during a withdrawal and %s is first',
    async (first) => {
      const before = await countAll();
      const person = await tester();
      const run = await startRun(database, person, 10);
      const blocker = await database.owner.connect();
      await blocker.query('BEGIN');
      await blocker.query('SELECT FROM statistics_participants WHERE owner_id = $1 FOR UPDATE', [
        person.id,
      ]);
      const work = [() => finish(run), () => decide(person, false)];
      if (first === 'the withdrawal') work.reverse();
      const done: Promise<unknown>[] = [];
      for (const [index, start] of work.entries()) {
        done.push(start());
        await expect.poll(() => countWaiting(database)).toBe(index + 1);
      }
      await blocker.query('COMMIT');
      blocker.release();
      await Promise.all(done);
      expect(await linksOf(person)).toEqual([]);
      expect(await countAll()).toBe(before);
    },
  );

  it('leave nothing in 30 withdrawals while tasks end', async () => {
    const before = await countAll();
    const people = await Promise.all(Array.from({ length: 30 }, () => tester()));
    const runs = await Promise.all(people.map((person) => startRun(database, person, 10)));
    await Promise.all([
      ...runs.map((run) => finish(run)),
      ...people.map((person) => decide(person, false)),
    ]);
    expect(await countAll()).toBe(before);
  });

  it('can be left, but not joined, once the access has ended', async () => {
    const person = await tester();
    await endAccess(person, '1 second');
    await expect(decide(person, true, 'statistics-2')).rejects.toEqual(refusal('access_ended'));
    expect(await linksOf(person)).toHaveLength(1);
    await decide(person, false);
    expect(await linksOf(person)).toEqual([]);
    await expect(decide(person, true)).rejects.toEqual(refusal('access_ended'));
    await expect(decide({ ...person, epoch: randomUUID() }, false)).rejects.toEqual(
      refusal('epoch_replaced'),
    );
  });

  it('are deleted after their time and not a day before', async () => {
    const person = await tester();
    for (const age of [0, statisticDays, statisticDays + 1]) {
      await runOnce(person, age === 0 ? 1 : 2);
      await database.owner.query(
        "UPDATE usage_statistics SET day = (now() AT TIME ZONE 'UTC')::date - $2::int, credits = 3 WHERE participant_id = $1 AND credits = 2",
        [(await linksOf(person))[0]?.id, age],
      );
    }
    expect(await countedOf(person)).toHaveLength(3);
    await forgetStatistics(database.app, statisticDays);
    const days = (await countedOf(person)).map(({ day }) =>
      Math.round(
        (Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(day)) / 86_400_000,
      ),
    );
    expect(days).toEqual([statisticDays, 0]);
  });
});

describe.skipIf(!canRunPostgres)('totals for an administrator', { timeout: 60_000 }, () => {
  setUpDatabase();
  const summary = async () =>
    StatisticsSummarySchema.parse(await readStatistics(database.app, admin.id));
  /** As if a day had passed. */
  const nextDay = () => database.owner.query('UPDATE usage_statistics SET day = day - 1');

  it('show a group of 3 and never a smaller one, whatever the other people did', async () => {
    expect(await summary()).toEqual({ people: 0, rows: [] });
    const people = await Promise.all(Array.from({ length: 20 }, () => tester()));
    const [first, second, third] = people as [TestPerson, TestPerson, TestPerson];
    // Many tasks of few people are still few people.
    for (let round = 0; round < 4; round += 1) await runOnce(first, 5);
    await runOnce(second, 2);
    await nextDay();
    expect(await summary()).toEqual({ people: 20, rows: [] });

    // An administrator knows what they did themselves, so they are not the third one.
    await decide(admin, true);
    await runOnce(admin, 1);
    await nextDay();
    expect(await summary()).toEqual({ people: 20, rows: [] });

    await runOnce(third, 3);
    await runOnce(third, 0, 'failed');
    // Nobody can watch the day that is not over.
    expect(await summary()).toEqual({ people: 20, rows: [] });
    await nextDay();
    // The failed one is a group of one, and nothing says that it exists.
    expect(await summary()).toEqual({
      people: 20,
      rows: [
        {
          taskType: 'ask',
          outcome: 'completed',
          people: minStatisticPeople,
          count: 6,
          credits: 25,
          medianSeconds: 0,
        },
      ],
    });

    await decide(third, false);
    expect(await summary()).toEqual({ people: 19, rows: [] });
  });

  it('are for nobody else, also without the check in the program', async () => {
    const person = await tester();
    await expect(readStatistics(database.app, person.id)).rejects.toEqual(refusal('not_an_admin'));
    await expect(listFeedback(database.app, person.id)).rejects.toEqual(refusal('not_an_admin'));
    const { rows } = await database.app.query(
      `SELECT count_participants() AS people, (SELECT count(*) FROM summarize_statistics()) AS rows,
         (SELECT count(*) FROM list_feedback()) AS feedback`,
    );
    expect(rows).toEqual([{ people: 0, rows: 0, feedback: 0 }]);
    for (const name of ['summarize_statistics()', 'own_statistics()', 'list_feedback()']) {
      await expect(database.auth.query(`SELECT * FROM public.${name}`)).rejects.toMatchObject({
        code: '42501',
      });
    }
  });
});

describe.skipIf(!canRunPostgres)('feedback', { timeout: 60_000 }, () => {
  setUpDatabase();
  const send = (person: TestPerson, id = randomUUID() as string, change = {}) =>
    saveFeedback(database.app, {
      ...own(person),
      ...text,
      id,
      rating: 4,
      text: 'Membantu',
      ...change,
    });
  const remove = (person: TestPerson, id: string) =>
    deleteFeedback(database.app, { ...own(person), id });

  it('is stored once for each ID, and another text cannot replace it', async () => {
    const person = await tester(false);
    const id = randomUUID();
    const first = await send(person, id);
    expect(first).toMatchObject({ isNew: true, feedback: { id, rating: 4, text: 'Membantu' } });
    expect(await send(person, id)).toEqual({ ...first, isNew: false });
    for (const change of [{ text: 'Lain' }, { rating: 5 }]) {
      await expect(send(person, id, change)).rejects.toEqual(refusal('same_key_other_content'));
    }
    expect(await listOwnFeedback(database.app, person.id)).toEqual([first.feedback]);
    const other = await tester(false);
    expect(await listOwnFeedback(database.app, other.id)).toEqual([]);
    await expect(remove(other, id)).rejects.toEqual(refusal('not_found'));
    expect(await listOwnFeedback(database.app, person.id)).toHaveLength(1);
  });

  it('is gone for everybody once it is deleted, and a repeated request does not bring it back', async () => {
    const person = await tester(false);
    const id = randomUUID();
    await send(person, id);
    await remove(person, id);
    await remove(person, id);
    expect(await listOwnFeedback(database.app, person.id)).toEqual([]);
    const listed = await listFeedback(database.app, admin.id);
    expect(listed.map((item) => item.id)).not.toContain(id);
    await expect(send(person, id)).rejects.toEqual(refusal('id_refused'));
  });

  it('has a limit for each person, also for many requests at once', async () => {
    const person = await tester(false);
    const results = await Promise.allSettled(
      Array.from({ length: MAX_FEEDBACK + 10 }, () => send(person)),
    );
    const refused = results.filter(({ status }) => status === 'rejected');
    expect(refused).toEqual(
      Array.from({ length: 10 }, () => ({
        status: 'rejected',
        reason: refusal('feedback_full'),
      })),
    );
    const [oldest] = await listOwnFeedback(database.app, person.id);
    await remove(person, oldest?.id ?? '');
    expect(await send(person)).toMatchObject({ isNew: true });
  });

  it('can be deleted but not sent once the access has ended', async () => {
    const person = await tester(false);
    const id = randomUUID();
    await send(person, id);
    await endAccess(person, '1 second');
    await expect(send(person)).rejects.toEqual(refusal('access_ended'));
    await remove(person, id);
    expect(await listOwnFeedback(database.app, person.id)).toEqual([]);
  });

  it('reaches an administrator with its day only, in an order that is not that of its time', async () => {
    await database.owner.query('DELETE FROM feedback');
    const people = await Promise.all(Array.from({ length: 4 }, () => tester(false)));
    const sent: string[] = [];
    for (let index = 0; index < 20; index += 1) {
      const id = randomUUID();
      const person = people[index % 4];
      if (person) await send(person, id);
      sent.push(id);
    }
    const old = sent[7] ?? '';
    await database.owner.query(
      "UPDATE feedback SET created_at = created_at - interval '1 day' WHERE id = $1",
      [old],
    );
    const listed = await listFeedback(database.app, admin.id);
    for (const item of listed) {
      expect(Object.keys(item).sort()).toEqual(['day', 'id', 'rating', 'text']);
      expect(item.day).toMatch(/^\d{4}-\d\d-\d\d$/);
    }
    const order = listed.map(({ id }) => id);
    expect(order.toSorted()).toEqual(sent.toSorted());
    expect(order.at(-1)).toBe(old);
    const today = sent.filter((id) => id !== old);
    expect(order.slice(0, -1)).not.toEqual(today);
    expect(order.slice(0, -1)).not.toEqual(today.toReversed());
  });
});

type LibraryKind = 'project' | 'note' | 'file' | 'instruction' | 'artifact';

describe.skipIf(!canRunPostgres)('an ID that two items want', { timeout: 60_000 }, () => {
  setUpDatabase();
  const memoryRevision = 1;
  const KINDS: readonly LibraryKind[] = ['project', 'note', 'file', 'instruction', 'artifact'];

  /** A person with a memory consent, a project for notes and files, and a task for created files. */
  const prepare = async () => {
    const person = await tester(false);
    const owned = own(person);
    const { app } = database;
    await setMemoryConsent(app, { ...owned, ...text, granted: true, memoryRevision: 0 });
    const projectId = randomUUID();
    await createProject(app, { ...owned, id: projectId, title: 'Home' });
    const run = await startRun(database, person, 10);
    const add = (kind: LibraryKind, id: string): Promise<unknown> => {
      const item = { ...owned, id, memoryRevision };
      const content = Buffer.from('Content');
      switch (kind) {
        case 'project':
          return createProject(app, { ...owned, id, title: 'Project' });
        case 'note':
          return saveNote(app, { ...item, projectId, text: 'Note' });
        case 'instruction':
          return saveInstruction(app, { ...item, title: 'T', text: 'I', isDefault: false });
        case 'file':
          return saveUpload(app, {
            ...item,
            projectId,
            displayName: 'a.txt',
            kind: 'txt',
            content,
          });
        case 'artifact': {
          const file = {
            id,
            displayName: 'a.pdf',
            mime: 'application/pdf',
            extension: 'pdf',
            content,
            preview: { sections: [], isPartial: false },
          };
          return storeArtifact(app, person.id, run.id, file, ({ createdAt, runId, ...stored }) => ({
            kind: 'artifact.ready',
            payload: {
              artifact: {
                ...stored,
                ownerId: person.id,
                jobId: runId,
                storageKey: 'test',
                sourceMode: 'mock',
                createdAt: createdAt.toISOString(),
              },
            },
          }));
        }
      }
    };
    const remove = (kind: LibraryKind, id: string) => deleteItem(app, { ...owned, kind, id });
    const send = (id: string) =>
      saveFeedback(app, { ...owned, ...text, id, rating: 4, text: 'Feedback' });
    const removeFeedback = (id: string) => deleteFeedback(app, { ...owned, id });
    const withdraw = () =>
      setMemoryConsent(app, { ...owned, ...text, granted: false, memoryRevision });
    return { person, projectId, run, add, remove, send, removeFeedback, withdraw };
  };
  /** Every row with this ID, by its kind. */
  const rowsOf = async (id: string): Promise<string[]> => {
    const { rows } = await database.owner.query<{ name: string }>(
      `SELECT 'deleted ' || kind AS name FROM deleted_items WHERE id = $1
       UNION ALL SELECT 'project' FROM projects WHERE id = $1
       UNION ALL SELECT 'note' FROM notes WHERE id = $1
       UNION ALL SELECT 'file' FROM files WHERE id = $1
       UNION ALL SELECT 'instruction' FROM instructions WHERE id = $1
       UNION ALL SELECT 'artifact' FROM artifacts WHERE id = $1
       UNION ALL SELECT 'feedback' FROM feedback WHERE id = $1`,
      [id],
    );
    return rows.map(({ name }) => name);
  };

  it.each(KINDS)('stays with a %s that had it before feedback', async (kind) => {
    const { add, remove, send, removeFeedback } = await prepare();
    const id = randomUUID();
    await add(kind, id);
    await expect(send(id)).rejects.toEqual(refusal('same_key_other_content'));
    await expect(removeFeedback(id)).rejects.toEqual(refusal('not_found'));
    expect(await rowsOf(id)).toEqual([kind]);
    for (let round = 0; round < 2; round += 1) {
      await remove(kind, id);
      expect(await rowsOf(id)).toEqual([`deleted ${kind}`]);
      await expect(send(id)).rejects.toEqual(refusal('id_refused'));
      await expect(removeFeedback(id)).rejects.toEqual(refusal('not_found'));
    }
  });

  it.each([
    // The words that each of them uses for a deleted ID, as before.
    ['project', 'id_refused'],
    ['file', 'id_refused'],
    ['note', 'not_found'],
    ['instruction', 'not_found'],
    ['artifact', 'same_key_other_content'],
  ] as const)('stays with feedback that had it before a %s', async (kind, refused) => {
    const { add, remove, send, removeFeedback } = await prepare();
    const id = randomUUID();
    await send(id);
    await expect(add(kind, id)).rejects.toEqual(refusal('same_key_other_content'));
    await expect(remove(kind, id)).rejects.toEqual(refusal('not_found'));
    expect(await rowsOf(id)).toEqual(['feedback']);
    expect(await send(id)).toMatchObject({ isNew: false });
    for (let round = 0; round < 2; round += 1) {
      await removeFeedback(id);
      expect(await rowsOf(id)).toEqual(['deleted feedback']);
      await expect(add(kind, id)).rejects.toEqual(refusal(refused));
      await expect(remove(kind, id)).rejects.toEqual(refusal('not_found'));
      await expect(send(id)).rejects.toEqual(refusal('id_refused'));
    }
  });

  it.each(['the project is deleted', 'the memory consent is withdrawn'] as const)(
    'does not keep notes and files when %s',
    async (how) => {
      const { projectId, add, remove, send, removeFeedback, withdraw } = await prepare();
      const [note, file, own] = [randomUUID(), randomUUID(), randomUUID()];
      await add('note', note);
      await add('file', file);
      for (const id of [note, file]) {
        await expect(send(id)).rejects.toEqual(refusal('same_key_other_content'));
        await expect(removeFeedback(id)).rejects.toEqual(refusal('not_found'));
      }
      await send(own);
      await expect(add('note', own)).rejects.toEqual(refusal('same_key_other_content'));
      for (let round = 0; round < 2; round += 1) {
        await (how === 'the project is deleted' ? remove('project', projectId) : withdraw());
        expect(await rowsOf(note)).toEqual(['deleted note']);
        expect(await rowsOf(file)).toEqual(['deleted file']);
        // Feedback belongs to no project and needs no memory.
        expect(await rowsOf(own)).toEqual(['feedback']);
      }
      for (const id of [note, file]) {
        await expect(send(id)).rejects.toEqual(refusal('id_refused'));
      }
      await removeFeedback(own);
      expect(await rowsOf(own)).toEqual(['deleted feedback']);
    },
  );

  it.each(KINDS)('goes to one of feedback and a %s in the same moment', async (kind) => {
    const { person, run, add, remove, send, removeFeedback } = await prepare();
    for (let round = 0; round < 10; round += 1) {
      const id = randomUUID();
      const work = [() => add(kind, id), () => send(id)];
      if (round % 2) work.reverse();
      const results = await Promise.allSettled(work.map((start) => start()));
      expect(results.filter(({ status }) => status === 'rejected')).toEqual([
        { status: 'rejected', reason: refusal('same_key_other_content') },
      ]);
      const [winner, ...others] = await rowsOf(id);
      expect(others).toEqual([]);
      await (winner === 'feedback' ? removeFeedback(id) : remove(kind, id));
      expect(await rowsOf(id)).toEqual([`deleted ${winner}`]);
    }
    await finish(run);
    await deleteAccountData(database.app, person.id);
    const { rowCount } = await database.owner.query(
      'SELECT FROM deleted_items WHERE owner_id = $1',
      [person.id],
    );
    expect(rowCount).toBe(0);
  });
});

describe.skipIf(!canRunPostgres)('the content after an access', { timeout: 60_000 }, () => {
  setUpDatabase();

  it('is due after its time and not an hour before', async () => {
    const [due, early, active] = [await tester(), await tester(), await tester()];
    await runOnce(due);
    const hours = contentDays * 24;
    await endAccess(due, `${hours} hours`);
    await endAccess(early, `${hours - 1} hours`);
    expect(await listAccountsPastAccess(database.app, contentDays)).toEqual([due.id]);
    await deleteAccountData(database.app, due.id, 'expired');
    expect(await listAccountsPastAccess(database.app, contentDays)).toEqual([]);
    expect(await findAccount(database.app, due.id)).toBeUndefined();
    expect(await linksOf(due)).toEqual([]);
    for (const { id } of [early, active]) {
      expect(await findAccount(database.app, id)).toBeDefined();
    }
    const { rows } = await database.owner.query(
      "SELECT action FROM audit_events WHERE actor_id = $1 AND action LIKE 'account.%'",
      [due.id],
    );
    expect(rows).toEqual([{ action: 'account.expired' }]);
  });
});
