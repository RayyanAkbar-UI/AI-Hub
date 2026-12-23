import type {
  Citation,
  CouncilStage,
  LocalState,
  Message,
  ModelDescriptor,
} from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { CircleAlert, CircleCheck, LoaderCircle, RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import { ArtifactReference, ArtifactTile } from './ArtifactTile.tsx';
import { stageText } from './demo-text.ts';
import { useFiles } from './files.ts';
import { usePreferences } from './preferences.tsx';
import { groupMessages, type ActiveRun, type LiveAnswer } from './run-view.ts';

const Sources = ({ citations }: { readonly citations: readonly Citation[] }) => {
  const { t } = usePreferences();
  if (citations.length === 0) return null;
  return (
    <div className="sources">
      <p className="sources-title">{t('citation.title')}</p>
      <ol>
        {citations.map((citation) => (
          <li key={citation.id}>
            <span>{citation.linkedClaim}</span>
            {/* Text and not a link, because the address of a sample source is invented. */}
            <span className="helper">
              {citation.title} · <span className="mono">{citation.sourceUrl}</span>
            </span>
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
  children,
}: {
  readonly modelName: string;
  readonly stage: CouncilStage | null;
  readonly children?: ReactNode;
}) => {
  const { t } = usePreferences();
  return (
    <div className="message-meta">
      <strong>{modelName}</strong>
      {stage && <span className="badge badge-neutral">{t(`council.${stage}`)}</span>}
      <span className="badge">{t('history.simulatedBadge')}</span>
      {children}
    </div>
  );
};

/** Saved text is shown as it was written. Only the labels around it are localized. */
const MessageCard = ({
  message,
  citations,
  modelName,
}: {
  readonly message: Message;
  readonly citations: readonly Citation[];
  readonly modelName: (modelId: string | null) => string;
}) => {
  const { t, locale } = usePreferences();
  const { samples } = useFiles();
  const cited = message.contentParts.flatMap((part) =>
    part.type === 'citation_ref'
      ? citations.filter((citation) => citation.id === part.citationId)
      : [],
  );
  const time = (
    <time dateTime={message.createdAt}>{formatTimestamp(locale, message.createdAt)}</time>
  );
  return (
    <article className={`message message-${message.role}`}>
      {message.role === 'user' ? (
        <div className="message-meta">
          <strong>{t('history.you')}</strong>
          {time}
        </div>
      ) : (
        <AnswerMeta modelName={modelName(message.modelId)} stage={message.stage ?? null}>
          {message.ending && (
            <span className="badge badge-warning">
              <CircleAlert size={14} aria-hidden="true" />
              {t(message.ending === 'stopped' ? 'history.stopped' : 'history.failed')}
            </span>
          )}
          {time}
        </AnswerMeta>
      )}
      <p className="message-text">
        {message.contentParts.map((part, index) => {
          if (part.type === 'text') return part.text;
          if (part.type !== 'citation_ref') return null;
          const number = cited.findIndex(({ id }) => id === part.citationId) + 1;
          return number > 0 ? <sup key={index}>[{number}]</sup> : null;
        })}
      </p>
      {message.contentParts.map((part, index) => {
        switch (part.type) {
          case 'artifact_ref':
            return <ArtifactReference key={index} id={part.artifactId} />;
          case 'attachment_ref':
            return (
              <p key={index} className="helper">
                {t('history.attached', {
                  name: samples.find(({ id }) => id === part.fileId)?.displayName ?? part.fileId,
                })}
              </p>
            );
          case 'tool_call_result':
            return (
              <p key={index} className="helper">
                <strong>{t(`tool.${part.outcome}`)}</strong> {part.summary}
              </p>
            );
          default:
            return null;
        }
      })}
      <Sources citations={cited} />
    </article>
  );
};

const LiveCard = ({
  answer,
  modelName,
}: {
  readonly answer: LiveAnswer;
  readonly modelName: string;
}) => {
  const { t } = usePreferences();
  return (
    <article className="message message-assistant">
      <AnswerMeta modelName={modelName} stage={answer.stage}>
        {answer.status === 'failed' ? (
          <span className="badge badge-warning">
            <CircleAlert size={14} aria-hidden="true" />
            {t('history.failed')}
          </span>
        ) : answer.status === 'running' ? (
          t('run.running')
        ) : null}
      </AnswerMeta>
      <p className="message-text">{answer.text}</p>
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
          const isCurrent = index === run.steps.length - 1 && step.kind === 'progress';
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
                    {t('run.step', {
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
  messages,
  models,
  run,
  canAnswerAgain,
  onAgain,
}: {
  readonly state: LocalState;
  /** The messages of the conversation on the screen. */
  readonly messages: readonly Message[];
  readonly models: readonly ModelDescriptor[];
  readonly run: ActiveRun | null;
  /** The model that is selected in the composer answers. */
  readonly canAnswerAgain: boolean;
  readonly onAgain: (question: Message) => void;
}) => {
  const { t } = usePreferences();
  const modelName = (modelId: string | null): string =>
    models.find(({ id }) => id === modelId)?.displayName ?? modelId ?? '';

  if (messages.length === 0 && !run) {
    return (
      <section aria-labelledby="conversation-title">
        <h2 id="conversation-title" className="visually-hidden">
          {t('history.title')}
        </h2>
        <p className="helper">{t('empty.history')}</p>
      </section>
    );
  }

  const groups = groupMessages(messages);
  const lastQuestion = messages.findLast(({ role }) => role === 'user');
  return (
    <section className="conversation" aria-labelledby="conversation-title">
      <h2 id="conversation-title">{t('history.title')}</h2>
      <ol className="messages">
        {groups.map((group) => (
          <li key={group[0]?.id} className={group.length > 1 ? 'comparison' : undefined}>
            {group.map((message) => (
              <MessageCard
                key={message.id}
                message={message}
                citations={state.citations}
                modelName={modelName}
              />
            ))}
          </li>
        ))}
        {run && run.answers.length > 0 && (
          <li
            className={
              run.answers.length > 1 && run.answers.every(({ stage }) => stage === null)
                ? 'comparison'
                : undefined
            }
          >
            {run.answers.map((answer) => (
              <LiveCard
                key={answer.messageId}
                answer={answer}
                modelName={modelName(answer.modelId)}
              />
            ))}
          </li>
        )}
      </ol>
      {run && <Progress run={run} />}
      {run?.artifacts.map((artifact) => (
        <ArtifactTile key={artifact.id} artifact={artifact} />
      ))}
      {run && <Sources citations={run.citations} />}
      <div className="conversation-footer">
        <p className="helper">{t('history.count', { count: messages.length })}</p>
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
      </div>
    </section>
  );
};
