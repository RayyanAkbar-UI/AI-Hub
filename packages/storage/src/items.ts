import type { Uuid } from '@ai-hub/contracts';
import type { Client } from './database.ts';

export type ItemKind = 'project' | 'note' | 'file' | 'artifact' | 'instruction' | 'feedback';

/**
 * Every ID belongs to one item of the person for ever, whatever its kind. Whoever adds or deletes
 * an item asks this first, while it holds the lock of `lockForChange`.
 */
export const findItem = async (
  client: Client,
  ownerId: Uuid,
  id: Uuid,
): Promise<{ readonly kind: ItemKind; readonly isDeleted: boolean } | undefined> => {
  const { rows } = await client.query<{ kind: ItemKind; isDeleted: boolean }>(
    `SELECT kind, true AS "isDeleted" FROM deleted_items WHERE owner_id = $1 AND id = $2
     UNION ALL SELECT 'project', false FROM projects WHERE owner_id = $1 AND id = $2
     UNION ALL SELECT 'note', false FROM notes WHERE owner_id = $1 AND id = $2
     UNION ALL SELECT 'file', false FROM files WHERE owner_id = $1 AND id = $2
     UNION ALL SELECT 'artifact', false FROM artifacts WHERE owner_id = $1 AND id = $2
     UNION ALL SELECT 'instruction', false FROM instructions WHERE owner_id = $1 AND id = $2
     UNION ALL SELECT 'feedback', false FROM feedback WHERE owner_id = $1 AND id = $2`,
    [ownerId, id],
  );
  return rows[0];
};
