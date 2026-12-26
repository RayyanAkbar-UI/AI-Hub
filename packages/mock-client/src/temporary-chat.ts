import type {
  AiHubError,
  ErrorCode,
  LocalState,
  TaskRequest,
  TemporaryChat,
  TemporaryChatStore,
  Uuid,
} from '@ai-hub/contracts';
import { requireContext } from './local-state.ts';

type Fail = (code: ErrorCode, humanMessage: string, retryable?: boolean) => AiHubError;

/**
 * The temporary chat of one open page (ADR-020). It has the shape of a stored state, so questions
 * and answers follow the same rules, but it is only a variable: this module knows no storage and
 * no other tab.
 */
export interface TemporaryMemory<S extends LocalState> extends Pick<
  TemporaryChatStore,
  'subscribe'
> {
  /** Its epoch belongs to this one chat, also before the first question. */
  readonly state: () => S;
  /** JOB_CANCELLED if this chat has ended. So late work never brings its text back. */
  readonly change: (chatId: Uuid, change: (state: S) => S) => void;
  readonly clear: () => void;
}

export const createTemporaryMemory = <S extends LocalState>(
  /** With a new epoch each time. */
  createEmpty: () => S,
  fail: Fail,
): TemporaryMemory<S> => {
  const listeners = new Set<(chat: TemporaryChat | null) => void>();
  let current = createEmpty();

  const chat = (): TemporaryChat | null => {
    const { conversations, messages, citations } = current;
    return conversations[0] ? { conversation: conversations[0], messages, citations } : null;
  };
  const replace = (next: S): void => {
    if (next === current) return;
    const isShown = chat() !== null;
    current = next;
    const shown = chat();
    if (!isShown && !shown) return;
    for (const listener of [...listeners]) listener(shown);
  };

  return {
    state: () => current,
    change: (chatId, change) => {
      if (current.epoch !== chatId) throw fail('JOB_CANCELLED', 'The temporary chat has ended');
      replace(change(current));
    },
    clear: () => replace(createEmpty()),
    subscribe: (listener) => {
      listeners.add(listener);
      listener(chat());
      return () => listeners.delete(listener);
    },
  };
};

/** The first task begins the chat, and the next ones have to name it. */
export const requireTemporaryContext = (
  request: TaskRequest,
  state: LocalState,
  fail: Fail,
): void => {
  if (state.conversations[0]?.id !== request.conversationId) {
    throw fail('INVALID_INPUT', 'This is not the temporary chat of this page');
  }
  requireContext(request, state, fail);
};
