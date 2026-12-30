import type { Conversation, LocalState, Uuid } from '@ai-hub/contracts';
import {
  AlarmClock,
  Bot,
  CalendarClock,
  Code,
  FileText,
  Folder,
  Image,
  MessageSquare,
  MessagesSquare,
  MessageSquareText,
  Mic,
  Search,
  Settings,
  SquarePen,
  Trash2,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Modal, ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { isRealConversation } from './real-answers.ts';
import type { ExtraPage } from './extension.ts';
import { newTaskHref, routeHref, type Route, type TaskView } from './route.ts';

const TOOLS = [
  ['chat', MessageSquare, 'nav.ask'],
  ['research', Search, 'nav.research'],
  ['documents', FileText, 'nav.create'],
  ['studio', Image, 'nav.studio'],
  ['developer', Code, 'nav.developer'],
  ['agent', Bot, 'nav.agent'],
  ['voice', Mic, 'nav.voice'],
  ['automation', CalendarClock, 'nav.automation'],
] as const satisfies readonly (readonly [TaskView, LucideIcon, string])[];

const RailLink = ({
  href,
  icon: Icon,
  label,
  current,
}: {
  readonly href: string;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly current: boolean;
}) => (
  <a className="rail-link" href={href} title={label} aria-current={current ? 'page' : undefined}>
    <Icon size={20} aria-hidden="true" />
    <span className="rail-label">{label}</span>
  </a>
);

export const newestFirst = (conversations: readonly Conversation[]): readonly Conversation[] =>
  conversations.toReversed().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

/** Every given conversation, with a link and a button that asks before it deletes. */
export const ConversationList = ({
  conversations,
  runs,
  currentId,
  onDelete,
}: {
  readonly conversations: readonly Conversation[];
  /** Of all workflows. Those that belong to a conversation are deleted with it. */
  readonly runs: LocalState['workflowRuns'];
  readonly currentId: Uuid | null;
  readonly onDelete: (id: Uuid) => void;
}) => {
  const { t } = usePreferences();
  const [asked, setAsked] = useState<Uuid | null>(null);
  const lostRuns = runs.filter(({ conversationId }) => conversationId === asked);
  return (
    <>
      <ul className="conversation-list">
        {newestFirst(conversations).map(({ id, title, mode }) => {
          const name = title.trim() === '' ? t('history.untitled') : title;
          return (
            <li key={id}>
              <a
                href={routeHref({ view: 'chat', conversation: id, project: null })}
                title={name}
                aria-current={id === currentId ? 'page' : undefined}
              >
                <span>{name}</span>
                {mode === 'live' && <strong className="badge badge-real">{t('real.badge')}</strong>}
              </a>
              <button
                type="button"
                className="button button-secondary button-icon"
                aria-label={t('history.delete', { title: name })}
                onClick={() => setAsked(id)}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
      {/* Gone as soon as the conversation is, also if another tab deleted it. */}
      {asked !== null && conversations.some(({ id }) => id === asked) && (
        <ConfirmDialog
          title={t('history.deleteTitle')}
          body={
            <>
              <p>{t('history.deleteBody')}</p>
              {isRealConversation(conversations.find(({ id }) => id === asked)) && (
                <p>{t('real.deleteCost')}</p>
              )}
              {lostRuns.length > 0 && (
                <p>
                  {t('workflow.withConversation', {
                    count: lostRuns.length,
                    names: lostRuns.map(({ workflow }) => workflow.title).join(', '),
                  })}
                </p>
              )}
            </>
          }
          cancel={t('reset.cancel')}
          confirm={t('history.deleteConfirm')}
          onCancel={() => setAsked(null)}
          onConfirm={() => {
            setAsked(null);
            onDelete(asked);
          }}
        />
      )}
    </>
  );
};

/** No questionnaire has been approved yet, so the button that opens it stays disabled. */
const FeedbackButton = () => {
  const { t } = usePreferences();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="rail-link"
        title={t('feedback.open')}
        onClick={() => setOpen(true)}
      >
        <MessageSquareText size={20} aria-hidden="true" />
        <span className="rail-label">{t('feedback.open')}</span>
      </button>
      {open && (
        <Modal
          title={t('feedback.title')}
          onDismiss={() => setOpen(false)}
          actions={
            <>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setOpen(false)}
              >
                {t('feedback.decline')}
              </button>
              <button type="button" className="button" disabled>
                {t('feedback.continue')}
              </button>
            </>
          }
        >
          <p className="warning">{t('feedback.notReady')}</p>
          <p>{t('feedback.body')}</p>
          <p>{t('feedback.voluntary')}</p>
        </Modal>
      )}
    </>
  );
};

export const Rail = ({
  route,
  conversationId,
  state,
  open,
  extraPages,
  hasWorkflows,
  hasSchedules,
  onDelete,
}: {
  readonly route: Route;
  readonly conversationId: Uuid | null;
  readonly state: LocalState | null;
  readonly open: boolean;
  readonly extraPages: readonly ExtraPage[];
  readonly hasWorkflows: boolean;
  readonly hasSchedules: boolean;
  readonly onDelete: (id: Uuid) => void;
}) => {
  const { t } = usePreferences();
  const isNewTask = route.view === 'chat' && route.conversation === 'new';
  return (
    <nav id="rail" className="rail" data-open={open} aria-label={t('nav.main')}>
      <RailLink
        href={newTaskHref()}
        icon={SquarePen}
        label={t('nav.newTask')}
        current={isNewTask}
      />
      <RailLink
        href="#conversations"
        icon={MessagesSquare}
        label={t('nav.conversations')}
        current={route.view === 'conversations'}
      />
      <RailLink
        href="#projects"
        icon={Folder}
        label={t('nav.projects')}
        current={route.view === 'projects'}
      />
      {hasWorkflows && (
        <RailLink
          href="#workflows"
          icon={Workflow}
          label={t('nav.workflows')}
          current={route.view === 'workflows'}
        />
      )}
      {hasSchedules && (
        <RailLink
          href="#schedules"
          icon={AlarmClock}
          label={t('nav.schedules')}
          current={route.view === 'schedules'}
        />
      )}
      <p className="rail-heading">{t('nav.tools')}</p>
      {TOOLS.map(([view, icon, key]) => (
        <RailLink
          key={view}
          href={`#${view}`}
          icon={icon}
          label={t(key)}
          current={route.view === view && !isNewTask}
        />
      ))}
      <hr className="rail-separator" />
      {extraPages.map(({ view, icon, label }) => (
        <RailLink
          key={view}
          href={routeHref({ view })}
          icon={icon}
          label={t(label)}
          current={route.view === view}
        />
      ))}
      <RailLink
        href="#settings"
        icon={Settings}
        label={t('nav.settings')}
        current={route.view === 'settings'}
      />
      {/* The questionnaire of the demo. The local server has a page for feedback. */}
      {extraPages.length === 0 && <FeedbackButton />}
      {state && state.conversations.length > 0 && (
        <div className="rail-conversations">
          <p className="rail-heading">{t('nav.conversations')}</p>
          <ConversationList
            conversations={state.conversations}
            runs={state.workflowRuns}
            currentId={conversationId}
            onDelete={onDelete}
          />
        </div>
      )}
    </nav>
  );
};
