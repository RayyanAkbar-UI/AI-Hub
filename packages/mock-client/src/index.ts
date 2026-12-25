import { findScript, type Localized } from '@ai-hub/fixtures';
import { chunkText, MOCK_ANSWER_CREDITS } from '@ai-hub/providers';

export {
  createMockClient,
  INITIAL_SIMULATED_CREDITS,
  type MockClient,
  type MockClientOptions,
} from './mock-client.ts';
export {
  createIndexedDbStateStore,
  createMemoryStateStore,
  NewerDatabaseError,
  type StateStore,
} from './state-store.ts';
export { createBrowserTabSignal, type TabSignal } from './tab-signal.ts';

/** What a single question costs. The estimate names the cost of every task. */
export const MOCK_RUN_COST = MOCK_ANSWER_CREDITS;

const answerPieces = (locale: 'id' | 'en'): readonly string[] =>
  findScript({ taskType: 'ask', locale, modelId: 'mock-model-a', stage: null }).flatMap((part) =>
    typeof part === 'string' ? chunkText(part) : [],
  );
/** The pieces of the answer to a question that is not a prepared task. */
export const mockAnswer: Localized<readonly string[]> = {
  id: answerPieces('id'),
  en: answerPieces('en'),
};
