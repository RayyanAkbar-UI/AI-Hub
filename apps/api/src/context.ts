import type { TaskRequest } from '@ai-hub/contracts';
import { sampleArtifacts } from '@ai-hub/fixtures';
import type { ContextNeed } from '@ai-hub/storage';
import { Refusal } from './errors.ts';

const SAMPLE_IDS: ReadonlySet<string> = new Set(sampleArtifacts.map(({ id }) => id));

/** The attached files that are not samples, each once. */
export const uploadsOf = ({ attachmentIds }: TaskRequest): string[] =>
  [...new Set(attachmentIds)].filter((id) => !SAMPLE_IDS.has(id));

/**
 * What a task wants to use of the person's own data, or undefined if it wants nothing. Every
 * attached file that is not a sample has to be an upload in the project of the task, which the
 * database checks.
 */
export const contextNeedOf = (request: TaskRequest): ContextNeed | undefined => {
  const { projectId, memoryRevision, memoryScope, instructionId } = request;
  const fileIds = uploadsOf(request);
  const searchesProject = memoryScope === 'project';
  const usesProject = searchesProject || fileIds.length > 0;
  if (!usesProject && instructionId === undefined) return undefined;
  // Never filled in, because then a late request would look like a new one.
  if (memoryRevision === undefined) throw new Refusal('FORBIDDEN');
  if (!usesProject) return { memoryRevision, instructionId };
  if (projectId === undefined) throw new Refusal('INVALID_INPUT');
  return { memoryRevision, instructionId, project: { projectId, fileIds, searchesProject } };
};
