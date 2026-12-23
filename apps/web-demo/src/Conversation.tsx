import type { Message, ModelDescriptor } from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { usePreferences } from './preferences.tsx';
import type { ActiveRun } from './use-workspace.ts';

/** Saved text is shown as it was written. Only the labels around it are localized. */
const messageText = (message: Message): string =>
  message.contentParts.map((part) => (part.type === 'text' ? part.text : '')).join('');

export const Conversation = ({
  messages,
  models,
  run,
}: {
  readonly messages: readonly Message[];
  readonly models: readonly ModelDescriptor[];
  readonly run: ActiveRun | null;
}) => {
  const { t, locale } = usePreferences();
  // The stored answer replaces the streamed one as soon as it is listed.
  const streaming = run && !messages.some(({ id }) => id === run.messageId) ? run : null;
  const modelName = (modelId: string | null): string | null =>
    models.find(({ id }) => id === modelId)?.displayName ?? modelId;

  return (
    <section className="panel" aria-labelledby="conversation-title">
      <h2 id="conversation-title">{t('history.title')}</h2>
      {messages.length === 0 && !streaming ? (
        <p className="helper">{t('empty.history')}</p>
      ) : (
        <ol className="messages">
          {messages.map((message) => (
            <li key={message.id} className={`message message-${message.role}`}>
              <p className="message-meta">
                <strong>
                  {message.role === 'user' ? t('history.you') : modelName(message.modelId)}
                </strong>
                {message.role === 'assistant' && (
                  <span className="badge">{t('history.simulatedBadge')}</span>
                )}
                <time dateTime={message.createdAt}>
                  {formatTimestamp(locale, message.createdAt)}
                </time>
              </p>
              <p className="message-text">{messageText(message)}</p>
            </li>
          ))}
          {streaming && (
            <li className="message message-assistant">
              <p className="message-meta">
                <span className="badge">{t('history.simulatedBadge')}</span>
                {t('run.running')}
              </p>
              <p className="message-text">{streaming.text}</p>
            </li>
          )}
        </ol>
      )}
      {messages.length > 0 && (
        <p className="helper">{t('history.count', { count: messages.length })}</p>
      )}
    </section>
  );
};
