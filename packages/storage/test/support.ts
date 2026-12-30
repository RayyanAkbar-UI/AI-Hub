import { simulatedCredits, type Uuid } from '@ai-hub/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  createFirstInvite,
  createProject,
  createPool,
  deleteItem,
  hashInvite,
  migrate,
  openPeriod,
  redeemInvite,
  reserveRun,
  saveEstimate,
  saveFeedback,
  saveInstruction,
  saveNote,
  saveUpload,
  setMemoryConsent,
  setRolePassword,
  setStatisticsConsent,
  storeArtifact,
  type NewRun,
  type Pool,
  type Role,
} from '../src/index.ts';
import { startCluster, type Cluster } from './cluster.ts';

export interface TestDatabase {
  readonly cluster: Cluster;
  readonly owner: Pool;
  readonly auth: Pool;
  readonly app: Pool;
  readonly appUrl: string;
  readonly authUrl: string;
  readonly stop: () => Promise<void>;
}

/** A migrated database with a running period and the two roles of the server. */
export const createTestDatabase = async (periodLimit = 1_000_000): Promise<TestDatabase> => {
  const cluster = await startCluster();
  const owner = createPool({ url: cluster.ownerUrl });
  await migrate(owner);
  const passwords = { app: randomBytes(24).toString('hex'), auth: randomBytes(24).toString('hex') };
  await setRolePassword(owner, 'aihub_app', passwords.app);
  await setRolePassword(owner, 'aihub_auth', passwords.auth);
  await openPeriod(owner, { id: randomUUID(), limit: simulatedCredits(periodLimit), days: 60 });
  const appUrl = cluster.url('aihub_app', passwords.app);
  const authUrl = cluster.url('aihub_auth', passwords.auth);
  const app = createPool({ url: appUrl, maxConnections: 32 });
  const auth = createPool({ url: authUrl, maxConnections: 32, searchPath: 'auth,public' });
  return {
    cluster,
    owner,
    auth,
    app,
    appUrl,
    authUrl,
    stop: async () => {
      await Promise.all([owner.end(), app.end(), auth.end()]);
      cluster.stop();
    },
  };
};

export interface TestPerson {
  readonly id: Uuid;
  readonly epoch: Uuid;
}

export const newInvite = (credits: number, role: Role = 'tester', lifetimeSeconds = 3600) => {
  const token = randomBytes(32).toString('base64url');
  const invite = {
    id: randomUUID() as Uuid,
    tokenHash: hashInvite(token),
    role,
    credits: simulatedCredits(credits),
    expiresAt: new Date(Date.now() + lifetimeSeconds * 1_000),
  };
  return { token, invite };
};

export const redemption = (tokenHash: string) => {
  const accountId: Uuid = randomUUID();
  return {
    tokenHash,
    accountId,
    epoch: randomUUID() as Uuid,
    displayName: 'Synthetic tester',
    email: `${accountId}@example.test`,
    passwordHash: 'not a real hash',
    consentVersion: 'test-1',
    displayedLocale: 'id' as const,
  };
};

export const addPerson = async (
  { owner, auth }: TestDatabase,
  credits: number,
  role: Role = 'tester',
): Promise<TestPerson> => {
  const { invite } = newInvite(credits, role);
  await createFirstInvite(owner, invite);
  const person = redemption(invite.tokenHash);
  await redeemInvite(auth, person);
  return { id: person.accountId, epoch: person.epoch };
};

/** An accepted estimate and the run that may use it. */
export const prepareRun = async (
  { app }: TestDatabase,
  person: TestPerson,
  worstCase: number,
  lifetimeSeconds = 300,
): Promise<NewRun> => {
  const estimateId: Uuid = randomUUID();
  const payloadHash = randomBytes(32).toString('hex');
  await saveEstimate(app, {
    id: estimateId,
    ownerId: person.id,
    epoch: person.epoch,
    payloadHash,
    worstCase: simulatedCredits(worstCase),
    priceVersion: 'test-1',
    timeoutSeconds: 60,
    lifetimeSeconds,
  });
  return {
    id: randomUUID(),
    reservationId: randomUUID(),
    ownerId: person.id,
    epoch: person.epoch,
    clientRequestId: randomUUID(),
    payloadHash,
    estimateId,
    taskType: 'ask',
  };
};

export const startRun = async (
  database: TestDatabase,
  person: TestPerson,
  worstCase: number,
): Promise<NewRun> => {
  const run = await prepareRun(database, person, worstCase);
  await reserveRun(database.app, run);
  return run;
};

/**
 * Gives the person both consents, instructions, a project with a note and a file, a created file, a
 * deleted project and feedback.
 */
export const fillLibrary = async (
  { app }: TestDatabase,
  { id: ownerId, epoch }: TestPerson,
  runId: Uuid,
): Promise<{ readonly projectId: Uuid; readonly noteId: Uuid; readonly fileId: Uuid }> => {
  const own = { ownerId, epoch };
  const consent = { consentVersion: 'test-1', displayedLocale: 'id', granted: true } as const;
  await setMemoryConsent(app, { ...own, ...consent, memoryRevision: 0 });
  await setStatisticsConsent(app, { ...own, ...consent });
  await saveFeedback(app, { ...own, ...consent, id: randomUUID(), rating: 4, text: 'Test' });
  const [projectId, noteId, fileId, gone]: Uuid[] = Array.from({ length: 4 }, () => randomUUID());
  if (!projectId || !noteId || !fileId || !gone) throw new Error('Not possible');
  await createProject(app, { ...own, id: projectId, title: 'Test project' });
  await createProject(app, { ...own, id: gone, title: 'Deleted project' });
  await deleteItem(app, { ...own, kind: 'project', id: gone });
  const memoryRevision = 1;
  await saveNote(app, { ...own, id: noteId, projectId, text: 'Test note', memoryRevision });
  await saveInstruction(app, {
    ...own,
    id: randomUUID(),
    title: 'Test title',
    text: 'Test instruction',
    isDefault: true,
    memoryRevision,
  });
  await saveUpload(app, {
    ...own,
    id: fileId,
    projectId,
    displayName: 'test.txt',
    kind: 'txt',
    content: Buffer.from('Test file'),
    memoryRevision,
  });
  const created = {
    id: randomUUID(),
    displayName: 'test.pdf',
    mime: 'application/pdf',
    extension: 'pdf',
    content: Buffer.from('Test artifact'),
    preview: { sections: [], isPartial: false },
  };
  await storeArtifact(app, ownerId, runId, created, ({ createdAt, runId: jobId, ...file }) => ({
    kind: 'artifact.ready',
    payload: {
      artifact: {
        ...file,
        ownerId,
        jobId,
        storageKey: 'test',
        sourceMode: 'mock',
        createdAt: createdAt.toISOString(),
      },
    },
  }));
  return { projectId, noteId, fileId };
};

/** How many connections wait for a lock that another one holds. */
export const countWaiting = async ({ owner }: TestDatabase): Promise<number> =>
  (await owner.query("SELECT FROM pg_stat_activity WHERE wait_event_type = 'Lock'")).rowCount ?? 0;

/** Undefined if everything adds up. Otherwise a list of what does not. */
export const findImbalance = async ({ owner }: TestDatabase): Promise<unknown[] | undefined> => {
  const { rows } = await owner.query(`
    SELECT 'person' AS what, a.owner_id AS id FROM allowances a
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(amount) FILTER (WHERE type = 'grant'), 0) AS granted,
        coalesce(sum(amount) FILTER (WHERE type = 'settle'), 0) AS settled,
        coalesce(sum(CASE type WHEN 'reserve' THEN amount WHEN 'grant' THEN 0 ELSE -amount END), 0)
          AS reserved
      FROM ledger_entries e WHERE e.owner_id = a.owner_id
    ) l ON true
    WHERE (a.granted, a.settled, a.reserved) IS DISTINCT FROM (l.granted, l.settled, l.reserved)
    UNION ALL
    SELECT 'period', p.id FROM budget_periods p
    WHERE p.reserved <> (SELECT coalesce(sum(amount), 0) FROM reservations
        WHERE period_id = p.id AND status IN ('active', 'unresolved'))
      OR p.settled <> (SELECT coalesce(sum(settled_amount), 0) FROM reservations
        WHERE period_id = p.id)`);
  return rows.length === 0 ? undefined : rows;
};

/** Every row of the simulated ledger as text, to compare it byte for byte. */
export const simulatedLedger = async (owner: Pool): Promise<string> => {
  const tables = [
    'budget_periods',
    'allowances',
    'reservations',
    'ledger_entries',
    'budget_alerts',
  ];
  const parts: string[] = [];
  for (const table of tables) {
    const { rows } = await owner.query<{ row: string }>(
      `SELECT stored::text AS row FROM ${table} AS stored ORDER BY 1`,
    );
    parts.push(table, ...rows.map(({ row }) => row));
  }
  return parts.join('\n');
};
