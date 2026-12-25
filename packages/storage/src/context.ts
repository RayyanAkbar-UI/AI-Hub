import type { RunEvent, Uuid } from '@ai-hub/contracts';
import { asAccount, single, StorageError, type Client, type Pool } from './database.ts';
import { selectPieces, type ContextPiece, type Source } from './search.ts';

/** What a task wants from the project of the person. */
export interface ContextNeed {
  readonly projectId: Uuid;
  /** The one that was on the screen when the person asked. */
  readonly memoryRevision: number;
  /** Uploaded files that the person attached, each once. */
  readonly fileIds: readonly Uuid[];
  /** Also look for notes and other files of the project that fit the question. */
  readonly searchesProject: boolean;
}

/**
 * Refuses unless the person has consented, nothing about that has changed since they asked, and
 * the project and all attached files exist. The caller holds a lock on the account.
 */
export const requireContext = async (
  client: Client,
  ownerId: Uuid,
  need: ContextNeed,
): Promise<void> => {
  await requireMemory(client, ownerId, need.memoryRevision);
  const { rows } = await client.query<{ projects: number; files: number }>(
    `SELECT (SELECT count(*) FROM projects WHERE owner_id = $1 AND id = $2) AS projects,
       (SELECT count(*) FROM files WHERE owner_id = $1 AND project_id = $2 AND id = ANY ($3::uuid[]))
         AS files`,
    [ownerId, need.projectId, need.fileIds],
  );
  const { projects, files } = single(rows);
  // Something of somebody else counts as missing.
  if (projects !== 1 || files !== need.fileIds.length) throw new StorageError('unknown_context');
};

/** Refuses without the consent, and also if it was changed after the person acted. */
export const requireMemory = async (
  client: Client,
  ownerId: Uuid,
  memoryRevision: number,
): Promise<void> => {
  const { rowCount } = await client.query(
    `SELECT FROM accounts WHERE id = $1 AND memory_revision = $2 AND EXISTS (
       SELECT FROM memory_consents WHERE owner_id = $1 AND revoked_at IS NULL
     )`,
    [ownerId, memoryRevision],
  );
  if (rowCount !== 1) throw new StorageError('memory_refused');
};

const readUtf8 = (content: Uint8Array): string => new TextDecoder().decode(content);

const readFile = async (client: Client, ownerId: Uuid, id: Uuid): Promise<Source> => {
  const { rows } = await client.query<{ content: Buffer; created_at: Date }>(
    'SELECT content, created_at FROM files WHERE owner_id = $1 AND id = $2',
    [ownerId, id],
  );
  const { content, created_at: changedAt } = single(rows);
  return { source: 'file', id, text: readUtf8(content), changedAt };
};

const readProject = async function* (
  client: Client,
  ownerId: Uuid,
  { projectId, fileIds }: ContextNeed,
): AsyncGenerator<Source> {
  const { rows: notes } = await client.query<Omit<Source, 'source'>>(
    `SELECT id, text, updated_at AS "changedAt" FROM notes
     WHERE owner_id = $1 AND project_id = $2 ORDER BY id`,
    [ownerId, projectId],
  );
  for (const note of notes) yield { source: 'note', ...note };
  const { rows: files } = await client.query<{ id: Uuid }>(
    `SELECT id FROM files
     WHERE owner_id = $1 AND project_id = $2 AND id <> ALL ($3::uuid[]) ORDER BY id`,
    [ownerId, projectId, fileIds],
  );
  for (const { id } of files) yield readFile(client, ownerId, id);
};

/**
 * Chooses what a run gets from the project and stores the list as its next event, in one
 * transaction with the check of the consent. A deletion locks the account as well. So it either
 * finds this event and stops the run, or this function no longer finds what was deleted.
 *
 * Undefined if the run has ended or is being stopped.
 */
export const selectContext = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  need: ContextNeed,
  question: string,
): Promise<{ readonly seq: number; readonly pieces: readonly ContextPiece[] } | undefined> =>
  asAccount(app, ownerId, async (client) => {
    await client.query('SELECT FROM accounts WHERE id = $1 FOR SHARE', [ownerId]);
    const { rows: runs } = await client.query<{ is_open: boolean }>(
      `SELECT finished_at IS NULL AND NOT cancel_requested AS is_open FROM runs
       WHERE owner_id = $1 AND id = $2 FOR UPDATE`,
      [ownerId, runId],
    );
    if (!single(runs).is_open) return undefined;
    await requireContext(client, ownerId, need);
    const attached: Source[] = [];
    for (const id of need.fileIds) attached.push(await readFile(client, ownerId, id));
    const others = need.searchesProject ? readProject(client, ownerId, need) : nothing();
    const pieces = await selectPieces(question, attached, others);
    const event = await insertNextEvent(client, ownerId, runId, {
      kind: 'context.used',
      payload: {
        // Only IDs. The list stays after its sources are deleted.
        items: pieces.map(({ source, sourceId, text, isPartial }) => ({
          source,
          sourceId,
          usedChars: text.length,
          isPartial,
        })),
      },
    });
    return { seq: event.seq, pieces };
  });

const nothing = async function* (): AsyncGenerator<Source> {
  // Files that the person attached are all that this task may see.
};

type BodyOf<K extends RunEvent['kind']> = Pick<Extract<RunEvent, { kind: K }>, 'kind' | 'payload'>;

/** The caller holds the lock on the run, so nobody else can take the same number. */
export const insertNextEvent = async <K extends 'context.used' | 'artifact.ready'>(
  client: Client,
  ownerId: Uuid,
  runId: Uuid,
  body: BodyOf<K>,
): Promise<{ readonly seq: number }> => {
  const { rows } = await client.query<{ seq: number; now: Date }>(
    `SELECT coalesce(max(seq), 0) + 1 AS seq, clock_timestamp() AS now FROM run_events
     WHERE run_id = $1`,
    [runId],
  );
  const { seq, now } = single(rows);
  const event = { ...body, runId, seq, timestamp: now.toISOString() };
  await client.query(
    'INSERT INTO run_events (run_id, seq, owner_id, event) VALUES ($1, $2, $3, $4)',
    [runId, seq, ownerId, JSON.stringify(event)],
  );
  return { seq };
};
