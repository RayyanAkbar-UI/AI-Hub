import { LOCAL_STATE_VERSION, LocalStateSchema } from '@ai-hub/contracts';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

/**
 * Converts stored version 1 data. Anything else, and version 1 data that would not be
 * readable afterwards, is returned as it is, so that it can be reported instead of lost.
 */
export const upgradeStoredState = (value: unknown): unknown => {
  if (!isRecord(value) || value['schemaVersion'] !== 1 || !isRecord(value['draft'])) return value;
  const upgraded = LocalStateSchema.safeParse({
    ...value,
    schemaVersion: LOCAL_STATE_VERSION,
    epoch: crypto.randomUUID(),
    origin: 'upgraded',
    draft: { ...value['draft'], editId: crypto.randomUUID() },
  });
  return upgraded.success ? upgraded.data : value;
};
