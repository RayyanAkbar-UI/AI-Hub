import {
  LocalStateSchema,
  TaskRequestSchema,
  UuidSchema,
  type LocalState,
} from '@ai-hub/contracts';
import { z } from 'zod';

/**
 * A task that was handed to the server and whose answers are not stored in this browser yet. It
 * is kept until they are, so that a closed page or a lost answer never hides a run that costs
 * credits.
 */
export const OpenRunSchema = z.strictObject({
  /** Its `clientRequestId` finds the run on the server, also if its answer was lost. */
  request: TaskRequestSchema,
  /** Null until the server has confirmed the run. The question is not stored before that. */
  runId: UuidSchema.nullable(),
  questionId: UuidSchema,
  /** The one of the question, once it is stored. */
  conversationId: UuidSchema,
  draftEditId: UuidSchema,
});
export type OpenRun = z.infer<typeof OpenRunSchema>;

/** What this client stores: the state of the demo and the open runs, in one record. */
const ServerStateSchema = LocalStateSchema.extend({ runs: z.array(OpenRunSchema) });

export interface ServerState extends LocalState {
  readonly runs: readonly OpenRun[];
}

export const parseServerState = (value: unknown): ServerState | undefined =>
  ServerStateSchema.safeParse(value).data;

export const withOpenRun = (state: ServerState, run: OpenRun): ServerState => ({
  ...state,
  runs: [...withoutOpenRun(state, run).runs, run],
});

export const withoutOpenRun = (state: ServerState, { request }: OpenRun): ServerState => {
  const isOther = (run: OpenRun): boolean =>
    run.request.clientRequestId !== request.clientRequestId;
  return state.runs.every(isOther) ? state : { ...state, runs: state.runs.filter(isOther) };
};
