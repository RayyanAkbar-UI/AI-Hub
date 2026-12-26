import type { AiHubErrorData, Citation, Message, Uuid } from '@ai-hub/contracts';
import { findSample } from '@ai-hub/fixtures';
import type { EventBody, TaskPlan } from '@ai-hub/orchestrator';

/** The first half of these IDs, up to here, names the request. The rest names what was asked. */
const HALF = 19;

/** All digits of an ID that can be random, folded into 15, so that no part of it is left out. */
const foldedOf = (id: Uuid): readonly number[] => {
  const hex = id.replaceAll('-', '');
  // The two digits left out hold the version and the variant.
  const digits = Array.from(hex.slice(0, 12) + hex.slice(13, 16) + hex.slice(17), (digit) =>
    parseInt(digit, 16),
  );
  return digits.slice(0, 15).map((digit, index) => digit ^ (digits[index + 15] ?? 0));
};

const firstHalf = (digits: readonly number[]): string => {
  const hex = digits.map((digit) => digit.toString(16)).join('');
  // Version 8 of a UUID is free for such uses, so none of these IDs is ever a random one.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(12)}-`;
};

const questionHalf = (clientRequestId: Uuid): string => firstHalf(foldedOf(clientRequestId));

/**
 * FNV-1a with 64 bits, as 16 hexadecimal digits. It only has to tell the requests of one browser
 * apart, and nobody gains anything from two that look the same. Unlike SHA-256 in a browser, it has
 * its result at once, so two starts cannot overtake each other here.
 */
const printOf = (text: string): string => {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
};

export interface TaskIds {
  /** Of a new question. */
  readonly question: Uuid;
  readonly run: Uuid;
  readonly answer: (index: number) => Uuid;
}

/**
 * IDs that always follow from the epoch and the whole request, so that a page that sends a request
 * again after a reload meets the task that exists, and not a second one. The first half follows
 * from `clientRequestId` and the second from `payload`. So a stored task also tells that somebody
 * uses its `clientRequestId` for something else (see `isOtherTask`).
 */
export const idsOf = (epoch: Uuid, clientRequestId: Uuid, payload: string): TaskIds => {
  const print = printOf(`${epoch} ${payload}`);
  const secondHalf = `8${print.slice(0, 3)}-${print.slice(3, 15)}`;
  const inEpoch = foldedOf(epoch);
  /** `purpose` tells the IDs of one request apart. */
  const mixed = (purpose: number): Uuid =>
    firstHalf(
      foldedOf(clientRequestId).map(
        (digit, index) => digit ^ (inEpoch[index] ?? 0) ^ (index === 0 ? purpose : 0),
      ),
    ) + secondHalf;
  return {
    question: questionHalf(clientRequestId) + secondHalf,
    run: mixed(1),
    answer: (index) => mixed(index + 2),
  };
};

/** Whether a stored ID has the same `clientRequestId` and purpose, but another payload. */
export const isOtherTask = (stored: Uuid, own: Uuid): boolean =>
  stored !== own && stored.startsWith(own.slice(0, HALF));

/** Whether this question was asked with this request. On the server page, both have the same ID. */
export const isQuestionOf = (question: Uuid, clientRequestId: Uuid): boolean =>
  question === clientRequestId || question.startsWith(questionHalf(clientRequestId));

export type StoredEnd = 'completed' | 'failed' | 'stopped';

type Ending = Pick<Message, 'ending'>;

/** How a task has ended whose answers are stored. */
export const endOf = (answers: readonly Ending[], plan: TaskPlan): StoredEnd => {
  if (answers.some(({ ending }) => ending === 'stopped')) return 'stopped';
  if (answers.every(({ ending }) => ending === 'failed')) return 'failed';
  // A complete task has begun every answer. This one was stopped between two of them.
  return answers.length < plan.answers.length ? 'stopped' : 'completed';
};

/**
 * The answers of a task that ends without its completion, and so without a charge. It can end in the
 * moment after its last answer. Then this answer is stored as stopped, because otherwise the stored
 * answers would tell of a task that is complete and paid.
 */
export const withoutCompletion = <A extends Ending>(
  written: readonly A[],
  plan: TaskPlan,
): readonly A[] => {
  const answers = written.map((answer) => ({ ...answer, charge: undefined }));
  if (endOf(answers, plan) !== 'completed') return answers;
  const last = answers.findLastIndex(({ ending }) => ending === undefined);
  return answers.map((answer, index) =>
    index === last ? { ...answer, ending: 'stopped' } : answer,
  );
};

/**
 * The events of the stored answers. A page that reads them again sees them all at once. Why an
 * answer failed is not stored, so `failure` stands for it.
 */
export const eventsOf = (
  answers: readonly Message[],
  plan: TaskPlan,
  citations: readonly Citation[],
  failure: AiHubErrorData,
): readonly EventBody[] => {
  const isSingle = plan.answers.length === 1;
  return answers.flatMap(({ id: messageId, modelId, stage, contentParts, ending }) => {
    const planned = plan.answers.find(
      (answer) => answer.modelId === modelId && answer.stage === (stage ?? null),
    );
    const content = contentParts.flatMap((part): EventBody[] => {
      if (part.type === 'text' && part.text !== '') {
        return [{ kind: 'text.delta', payload: { messageId, text: part.text } }];
      }
      if (part.type === 'citation_ref') {
        const citation = citations.find(({ id }) => id === part.citationId);
        return citation ? [{ kind: 'citation.added', payload: { citation } }] : [];
      }
      if (part.type === 'source_check') {
        return [{ kind: 'source.checked', payload: { source: part.source } }];
      }
      if (part.type === 'artifact_ref') {
        const artifact = findSample(part.artifactId);
        return artifact ? [{ kind: 'artifact.ready', payload: { artifact } }] : [];
      }
      return [];
    });
    if (isSingle || !planned) return content;
    const charge = planned.price.charge;
    const end: Record<StoredEnd, readonly EventBody[]> = {
      completed: [{ kind: 'answer.completed', payload: { messageId, charge } }],
      failed: [{ kind: 'answer.failed', payload: { messageId, error: failure } }],
      stopped: [],
    };
    return [
      {
        kind: 'answer.started',
        payload: { messageId, modelId: planned.modelId, stage: planned.stage },
      },
      ...content,
      ...end[ending ?? 'completed'],
    ];
  });
};

/**
 * What a tab has to add to the events it has sent, so that they tell the stored end of the same
 * task. What it has sent already cannot be taken back, so text that differs stays as it is.
 */
export const missingEvents = (
  sent: readonly EventBody[],
  stored: readonly EventBody[],
): readonly EventBody[] => {
  /** By answer, the text that was sent and is not compared yet. */
  const texts = new Map<Uuid, string>();
  const ends = new Map<Uuid, EventBody['kind']>();
  /** IDs, and the addresses of sources. */
  const known = new Set<string>();
  for (const { kind, payload } of sent) {
    if (kind === 'text.delta') {
      texts.set(payload.messageId, (texts.get(payload.messageId) ?? '') + payload.text);
    } else if (kind === 'answer.started') known.add(payload.messageId);
    else if (kind === 'answer.completed' || kind === 'answer.failed') {
      ends.set(payload.messageId, kind);
    } else if (kind === 'source.checked') known.add(payload.source.url);
    else if (kind === 'citation.added') known.add(payload.citation.id);
    else if (kind === 'artifact.ready') known.add(payload.artifact.id);
  }
  return stored.flatMap((event): EventBody[] => {
    const { kind, payload } = event;
    if (kind === 'text.delta') {
      const { messageId, text } = payload;
      const own = texts.get(messageId) ?? '';
      if (own.startsWith(text)) {
        texts.set(messageId, own.slice(text.length));
        return [];
      }
      if (!text.startsWith(own)) return [];
      texts.set(messageId, '');
      return [{ kind, payload: { messageId, text: text.slice(own.length) } }];
    }
    if (kind === 'answer.started') return known.has(payload.messageId) ? [] : [event];
    if (kind === 'source.checked') return known.has(payload.source.url) ? [] : [event];
    if (kind === 'citation.added') return known.has(payload.citation.id) ? [] : [event];
    if (kind === 'artifact.ready') return known.has(payload.artifact.id) ? [] : [event];
    if (kind === 'answer.completed' || kind === 'answer.failed') {
      return ends.get(payload.messageId) === kind ? [] : [event];
    }
    return [event];
  });
};
