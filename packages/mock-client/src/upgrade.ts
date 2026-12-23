import { LOCAL_STATE_VERSION, LocalStateSchema, type LocalState } from '@ai-hub/contracts';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

/**
 * Converts stored version 1 data. Gives nothing for anything else, and for version 1 data that
 * would not be readable afterwards, so that it can be reported instead of lost.
 */
export const upgradeStoredState = (value: unknown): LocalState | undefined => {
  if (!isRecord(value) || value['schemaVersion'] !== 1 || !isRecord(value['draft'])) {
    return undefined;
  }
  return LocalStateSchema.safeParse({
    ...value,
    schemaVersion: LOCAL_STATE_VERSION,
    epoch: crypto.randomUUID(),
    origin: 'upgraded',
    draft: { ...value['draft'], editId: crypto.randomUUID() },
  }).data;
};
