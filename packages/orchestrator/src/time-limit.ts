import { BROWSER_LIMITS, RESEARCH_LIMITS, type RunMode } from '@ai-hub/contracts';
import { SILENCE_LIMIT_SECONDS, type TaskPlan } from './plan.ts';
import { APPROVAL_LIMIT_MS, CLEANUP_LIMIT_MS, PAUSES_PER_STAGE } from './run-task.ts';

/** An answer that is never silent for too long may still take this many silences in total. */
const SILENCES_PER_ANSWER = 4;
/** For making the files of a task. ADR-016 allows 20 seconds for the largest document. */
const FILE_LIMIT_MS = 30_000;

/**
 * The time after which a whole task is stopped. It covers every answer with its cleanup, the
 * pauses between the steps of a tool, the time to describe and make a file, the time to plan
 * research and read its sources, the time to plan a browser task and carry it out, and the time a
 * person has to approve. A pause does not count. The engine itself only limits the silence of one
 * answer, so an answer that never ends is stopped by this.
 */
export const totalSeconds = (
  { answers, flow }: TaskPlan,
  mode: RunMode,
  pauseMs: number,
): number => {
  const answerMs = SILENCES_PER_ANSWER * SILENCE_LIMIT_SECONDS[mode] * 1_000 + CLEANUP_LIMIT_MS;
  const pausesMs = (flow?.stages.length ?? 0) * PAUSES_PER_STAGE * pauseMs;
  const approvalMs = flow?.approval ? APPROVAL_LIMIT_MS : 0;
  const makesFile = flow?.stages.includes('building_file') ?? false;
  const makesMedia = flow?.stages.includes('rendering') ?? false;
  const fileMs = makesFile
    ? SILENCE_LIMIT_SECONDS[mode] * 1_000 + FILE_LIMIT_MS
    : makesMedia
      ? FILE_LIMIT_MS
      : 0;
  const reads = flow?.stages.includes('reading_sources') ?? false;
  const researchMs = reads ? (SILENCE_LIMIT_SECONDS[mode] + RESEARCH_LIMITS.seconds) * 1_000 : 0;
  const browses = flow?.stages.includes('opening_page') ?? false;
  const browserMs = browses ? (SILENCE_LIMIT_SECONDS[mode] + BROWSER_LIMITS.seconds) * 1_000 : 0;
  return Math.ceil(
    (answers.length * answerMs + pausesMs + approvalMs + fileMs + researchMs + browserMs) / 1_000,
  );
};
