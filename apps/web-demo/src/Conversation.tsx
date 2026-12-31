import type {
  Citation,
  AnswerStage,
  LocalState,
  Message,
  ModelDescriptor,
  Uuid,
} from '@ai-hub/contracts';
import { formatMicroIdr, formatTimestamp } from '@ai-hub/i18n';
import {
  Banknote,
  CircleAlert,
  CircleCheck,
  Download,
  LoaderCircle,
  RotateCcw,
} from 'lucide-react';
import { useId, type ReactNode, type Ref } from 'react';
import { ArtifactReference } from './ArtifactTile.tsx';
import type { Branch } from './branches.ts';
import { stageText } from './demo-text.ts';
import { useFiles } from './files.ts';
import { usePreferences } from './preferences.tsx';
import { ReadAloud } from './ReadAloud.tsx';
import { plainText } from './plain-text.ts';
import { QuestionActions, QuestionEditor } from './Question.tsx';
import { BrowserLog, CheckedSources, ScreenshotsStay } from './TaskLog.tsx';
import { UsedContext } from './UsedContext.tsx';
import {
  creditsIn,
  realCostIn,
  groupMessages,
  isReport,
  isReportTask,
  textOf,
  type ActiveRun,
  type LiveAnswer,
} from './run-view.ts';

const Sources = ({ citations }: { readonly citations: readonly Citation[] }) => {
  const { t } = usePreferences();
  if (citations.length === 0) return null;
  return (
    <div className="sources">
      <p className="sources-title">{t('citation.title')}</p>
      <ol>
        {citations.map((citation) => (
          <li key={citation.id}>
            <span>{plainText(citation.linkedClaim)}</span>
            {/* Text and not a link, because the address of a sample source is invented. */}
            <span className="helper">
              {plainText(citation.title)} ·{' '}
              <span className="mono">{plainText(citation.sourceUrl)}</span>
            </span>
            {citation.excerpt !== undefined && (
              <span className="helper">
                {t('research.passage', { text: plainText(citation.excerpt) })}
              </span>
            )}
          </li>
        ))}
      </ol>
      <p className="helper">{t('citation.note')}</p>
    </div>
  );
};

const AnswerMeta = ({
  modelName,
  stage,
  isReal,
  children,
}: {
  readonly modelName: string;
  readonly isReal: boolean;
  readonly stage: AnswerStage | null;
  readonly children?: ReactNode;
}) => {
  const { t } = usePreferences();
  return (
    <div className="message-meta">
      <strong>{modelName}</strong>
      {stage && <span className="badge badge-neutral">{t(`council.${stage}`)}</span>}
      {isReal ? (
        <span className="badge badge-real">
          <Banknote size={14} aria-hidden="true" />
          {t('real.badge')}
        </span>
      ) : (
        <span className="badge">{t('history.simulatedBadge')}</span>
      )}
      {children}
    </div>
  );
};

/** What a person has to know about a check, and about an answer that failed. */
const AnswerNote = ({
  stage,
  hasFailed,
}: {
  readonly stage: AnswerStage | null;
  readonly hasFailed: boolean;
}) => {
  const { t } = usePreferences();
  if (stage === 'review') {
    return <p className="helper">{t(hasFailed ? 'review.failed' : 'review.note')}</p>;
  }
  return hasFailed ? <p className="helper">{t('answer.failedNote')}</p> : null;
};

const classOf = (stage: AnswerStage | null | undefined): string =>
  stage === 'review' ? 'message message-assistant message-review' : 'message message-assistant';

/**
 * Saved text is shown as it was written, except that a report names what no one sees. Only the labels
 * around it are localized.
 */
export const MessageCard = ({
  message,
  state,
  modelName,
  editor,
  actions,
}: {
  readonly message: Message;
  readonly state: LocalState;
  readonly modelName: (modelId: string | null) => string;
  /** Shown instead of the text while a question is being edited. */
  readonly editor?: ReactNode;
  readonly actions?: ReactNode;
}) => {
  const { t, locale } = usePreferences();
  const { samples, stored, isGone } = useFiles();
  const { citations } = state;
  const credits = creditsIn(message);
  const isReal = message.mode === 'live';
  const cost = realCostIn(message);
  // Otherwise an answer without a text would look like a fault of the page.
  const hasNoAnswer = isReal && message.role === 'assistant' && textOf(message) === '';
  const cited = message.contentParts.flatMap((part) =>
    part.type === 'citation_ref'
      ? citations.filter((citation) => citation.id === part.citationId)
      : [],
  );
  const log = message.contentParts.flatMap((part) =>
    part.type === 'browser_step' ? [part.step] : [],
  );
  const checked = message.contentParts.flatMap((part) =>
    part.type === 'source_check' ? [part.source] : [],
  );
  const screenshots = new Set(log.map(({ screenshotId }) => screenshotId));
  const isFromOutside = isReport(message);
  const time = (
    <time dateTime={message.createdAt}>{formatTimestamp(locale, message.createdAt)}</time>
  );
  return (
    <article className={message.role === 'user' ? 'message message-user' : classOf(message.stage)}>
      {message.role === 'user' ? (
        <div className="message-meta">
          <strong>{t('history.you')}</strong>
          {time}
        </div>
      ) : (
        <AnswerMeta
          modelName={modelName(message.modelId)}
          stage={message.stage ?? null}
          isReal={isReal}
        >
          {message.ending && (
            <span className="badge badge-warning">
              <CircleAlert size={14} aria-hidden="true" />
              {t(
                message.ending === 'stopped'
                  ? 'history.stopped'
                  : // The service does not say whether a stop or a fault left its cost unknown.
                    isReal
                    ? 'real.unfinished'
                    : 'history.failed',
              )}
            </span>
          )}
          {credits !== null && <span>{t('answer.cost', { credits })}</span>}
          {cost !== null && <span>{t('real.cost', { amount: formatMicroIdr(locale, cost) })}</span>}
          {time}
        </AnswerMeta>
      )}
      {editor || (
        <p className="message-text">
          {message.contentParts.map((part, index) => {
            if (part.type === 'text') return isFromOutside ? plainText(part.text) : part.text;
            if (part.type !== 'citation_ref') return null;
            const number = cited.findIndex(({ id }) => id === part.citationId) + 1;
            return number > 0 ? <sup key={index}>[{number}]</sup> : null;
          })}
        </p>
      )}
      {hasNoAnswer && <p>{t('export.noAnswer')}</p>}
      {message.contentParts.map((part, index) => {
        switch (part.type) {
          case 'artifact_ref':
            // A screenshot stands at its step.
            return screenshots.has(part.artifactId) ? null : (
              <ArtifactReference key={index} id={part.artifactId} />
            );
          case 'attachment_ref': {
            const isIt = ({ id }: { readonly id: Uuid }): boolean => id === part.fileId;
            const file = samples.find(isIt) ?? stored?.find(isIt);
            return (
              <p key={index} className="helper">
                {!file && stored
                  ? t(isGone(part.fileId) ? 'context.attachedGone' : 'context.attachedUnconfirmed')
                  : t('history.attached', { name: file?.displayName ?? part.fileId })}
              </p>
            );
          }
          case 'tool_call_result':
            return (
              <p key={index} className="helper">
                <strong>{t(`tool.${part.outcome}`)}</strong> {plainText(part.summary)}
              </p>
            );
          default:
            return null;
        }
      })}
      {message.role === 'assistant' && (
        <AnswerNote
          stage={message.stage ?? null}
          hasFailed={!isReal && message.ending === 'failed'}
        />
      )}
      {message.cutOff && (
        <p className="warning">
          <CircleAlert size={20} aria-hidden="true" />
          {t('real.cutOff')}
        </p>
      )}
      {isReal && message.role === 'assistant' && cost === null && <CostNotHere />}
      <Sources citations={cited} />
      <CheckedSources sources={checked} />
      <BrowserLog log={log} />
      {message.ending && log.some(({ screenshotId }) => screenshotId !== null) && (
        <ScreenshotsStay />
      )}
      {message.usedContext && <UsedContext items={message.usedContext} state={state} />}
      {message.role === 'assistant' && <ReadAloud id={message.id} text={textOf(message)} />}
      {actions}
    </article>
  );
};

/** A real question whose cost is not stored with it. That never looks like a cost of nothing. */
const CostNotHere = () => {
  const { t } = usePreferences();
  return <p className="helper">{t('real.costNotHere')}</p>;
};

const LiveCard = ({
  answer,
  modelName,
  isFromOutside,
  isReal,
}: {
  readonly isReal: boolean;
  /** The text of a report. */
  readonly isFromOutside: boolean;
  readonly answer: LiveAnswer;
  readonly modelName: string;
}) => {
  const { t } = usePreferences();
  return (
    <article className={classOf(answer.stage)}>
      <AnswerMeta modelName={modelName} stage={answer.stage} isReal={isReal}>
        {answer.status === 'failed' ? (
          <span className="badge badge-warning">
            <CircleAlert size={14} aria-hidden="true" />
            {t(isReal ? 'real.unfinished' : 'history.failed')}
          </span>
        ) : answer.status === 'running' ? (
          t(isReal ? 'real.running' : 'run.running')
        ) : null}
      </AnswerMeta>
      <p className="message-text">{isFromOutside ? plainText(answer.text) : answer.text}</p>
      <AnswerNote stage={answer.stage} hasFailed={!isReal && answer.status === 'failed'} />
    </article>
  );
};

/** Stages come from the service. The number of steps is shown only if the service knows it. */
const Progress = ({ run }: { readonly run: ActiveRun }) => {
  const { t } = usePreferences();
  if (run.steps.length === 0) return null;
  return (
    <div className="progress">
      <p className="sources-title">{t('run.steps')}</p>
      <ol aria-live="polite">
        {run.steps.map((step, index) => {
          const isCurrent =
            index === run.steps.length - 1 &&
            step.kind === 'progress' &&
            (step.total === null || step.completed !== step.total);
          return (
            <li key={index}>
              {isCurrent ? (
                <LoaderCircle size={16} aria-hidden="true" />
              ) : (
                <CircleCheck size={16} aria-hidden="true" />
              )}
              <span>
                {step.kind === 'decision'
                  ? t(`approval.${step.outcome}`)
                  : stageText(t, step.stage)}
                {step.kind === 'progress' && step.completed !== null && step.total !== null && (
                  <span className="helper">
                    {' '}
                    {/* The parts of media are counted when they are finished. */}
                    {step.stage === 'rendering'
                      ? t('media.finished', { done: step.completed, total: step.total })
                      : t('run.step', {
                          current: Math.min(step.completed + 1, step.total),
                          total: step.total,
                        })}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
};

export const Conversation = ({
  state,
  branch,
  storedCount,
  models,
  run,
  canAnswerAgain,
  onAgain,
  edits,
  canSendEdit,
  estimate,
  canEdit,
  onEdit,
  onSendEdit,
  onVersion,
  liveEndRef,
  isTemporary = false,
  onExport,
}: {
  readonly state: LocalState;
  /** The part of the conversation on the screen. */
  readonly branch: Branch;
  /** All messages of the conversation, on every branch. */
  readonly storedCount: number;
  readonly models: readonly ModelDescriptor[];
  readonly run: ActiveRun | null;
  /** The model that is selected in the composer answers. */
  readonly canAnswerAgain: boolean;
  readonly onAgain: (question: Message) => void;
  /** The unsent text of the questions that are being edited. */
  readonly edits: Readonly<Record<Uuid, string>>;
  readonly canSendEdit: boolean;
  /** What the next task costs. */
  readonly estimate: ReactNode;
  /** False if no question can be asked any more. */
  readonly canEdit: boolean;
  /** Null ends the editing without a new version. */
  readonly onEdit: (questionId: Uuid, text: string | null) => void;
  readonly onSendEdit: (question: Message) => void;
  readonly onVersion: (questionId: Uuid) => void;
  /** The end of the run that is being shown, wherever it stands. */
  readonly liveEndRef: Ref<HTMLDivElement>;
  /** Nothing of it is stored, so nothing here says so. */
  readonly isTemporary?: boolean;
  /** Downloads the whole conversation. Absent if that is not possible. */
  readonly onExport?: (() => void) | undefined;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const { messages, turns } = branch;
  const modelName = (modelId: string | null): string =>
    models.find(({ id }) => id === modelId)?.displayName ?? modelId ?? '';

  if (messages.length === 0 && !run) {
    return (
      <section aria-labelledby="conversation-title">
        <h2 id="conversation-title" className="visually-hidden">
          {t('history.title')}
        </h2>
        <p className="helper">{t(isTemporary ? 'temporary.empty' : 'empty.history')}</p>
      </section>
    );
  }

  const groups = groupMessages(messages);
  const turnItems = groups.map((group) => {
    const [first] = group;
    const turn = first && turns.get(first.id);
    if (turn) {
      const edited = edits[first.id];
      return (
        // Named after its place, so that the focus stays when another version is shown.
        <li key={`after-${turn.previousId ?? 'nothing'}`}>
          <MessageCard
            message={first}
            state={state}
            modelName={modelName}
            editor={
              edited !== undefined && (
                <QuestionEditor
                  key={first.id}
                  text={edited}
                  canSend={canSendEdit}
                  estimate={estimate}
                  onChange={(text) => onEdit(first.id, text)}
                  onSend={() => onSendEdit(first)}
                  onCancel={() => onEdit(first.id, null)}
                />
              )
            }
            actions={
              <QuestionActions
                turn={turn}
                isEditing={edited !== undefined}
                onEdit={canEdit ? () => onEdit(first.id, textOf(first)) : undefined}
                onVersion={onVersion}
              />
            }
          />
        </li>
      );
    }
    return (
      <li key={first?.id} className={group.length > 1 ? 'comparison' : undefined}>
        {group.map((message) => (
          <MessageCard key={message.id} message={message} state={state} modelName={modelName} />
        ))}
      </li>
    );
  });

  // A run stays below its own question, also if another tab has asked the next one meanwhile.
  const ownIndex = groups.findIndex(([first]) => first?.id === run?.questionId);
  const nextIndex = groups.findIndex(
    ([first], index) => index > ownIndex && first?.role === 'user',
  );
  const liveIndex = ownIndex < 0 || nextIndex < 0 ? groups.length : nextIndex;
  const isComparison =
    run !== null && run.answers.length > 1 && run.answers.every(({ stage }) => stage === null);
  const live = run && (
    <li key="live" className="live">
      {run.answers.length > 0 && (
        <div className={isComparison ? 'comparison' : 'live-answers'}>
          {run.answers.map((answer) => (
            <LiveCard
              key={answer.messageId}
              answer={answer}
              modelName={modelName(answer.modelId)}
              isFromOutside={isReportTask(run.taskType)}
              isReal={run.mode === 'live'}
            />
          ))}
        </div>
      )}
      <Progress run={run} />
      <BrowserLog plan={run.plan} log={run.log} arrived={run.artifacts} />
      {run.artifacts
        .filter(({ id: file }) => run.log.every(({ screenshotId }) => screenshotId !== file))
        .map((artifact) => (
          <ArtifactReference key={artifact.id} id={artifact.id} arrived={artifact} />
        ))}
      <Sources citations={run.citations} />
      <CheckedSources sources={run.sources} />
      {run.usedContext && <UsedContext items={run.usedContext} state={state} />}
      <div ref={liveEndRef} className="live-end" />
    </li>
  );
  const lastQuestion = messages.findLast(({ role }) => role === 'user');
  return (
    <section className="conversation" aria-labelledby="conversation-title">
      <h2 id="conversation-title">{t('history.title')}</h2>
      <ol className="messages">{live ? turnItems.toSpliced(liveIndex, 0, live) : turnItems}</ol>
      {/* The provider wrote nothing, but the question may have cost something. */}
      {!run && lastQuestion?.mode === 'live' && lastQuestion === messages.at(-1) && <CostNotHere />}
      <div className="conversation-footer">
        {!isTemporary && <p className="helper">{t('history.count', { count: storedCount })}</p>}
        {lastQuestion && canAnswerAgain && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => onAgain(lastQuestion)}
          >
            <RotateCcw size={16} aria-hidden="true" />
            {t('run.again')}
          </button>
        )}
        {onExport && (
          <button
            type="button"
            className="button button-secondary"
            aria-describedby={`${id}-export`}
            // Not `disabled`, which would take the focus away when a task begins.
            aria-disabled={run !== null}
            onClick={() => run === null && onExport()}
          >
            <Download size={16} aria-hidden="true" />
            {t('export.action')}
          </button>
        )}
      </div>
      {onExport && (
        <p id={`${id}-export`} className="helper">
          {t(run ? 'export.running' : 'export.note')}
        </p>
      )}
    </section>
  );
};
