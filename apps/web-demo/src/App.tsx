import type { AiHubClient, Uuid } from '@ai-hub/contracts';
import { CircleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { About } from './About.tsx';
import { useHasEnded } from './access.tsx';
import { ApprovalDialog } from './ApprovalDialog.tsx';
import type { ExtraPage, Extension } from './extension.ts';
import { useBrowserVoice, VoiceContext } from './voice.ts';
import { FilesContext, type CreatedFiles } from './files.ts';
import { Header } from './Header.tsx';
import { isErrorNotice, noticeText } from './notice-text.ts';
import { usePreferences } from './preferences.tsx';
import { isRealConversation, RealContext } from './real-answers.ts';
import { ProjectsPage } from './ProjectsPage.tsx';
import { ConversationList, newestFirst, Rail } from './Rail.tsx';
import { navigate, parseRoute, useHash, useMoved } from './route.ts';
import { ScheduleQuestions, SchedulesPage } from './SchedulesPage.tsx';
import { SettingsPage } from './SettingsPage.tsx';
import { TaskBar } from './TaskBar.tsx';
import { TaskPage } from './TaskPage.tsx';
import { VIEW_TASK, viewOfTask } from './task-request.ts';
import { useSchedules } from './use-schedules.ts';
import { useWorkflows, type CostOf } from './use-workflows.ts';
import { TemporaryBanner } from './Temporary.tsx';
import { InstructionsPage, useInstructionEdits } from './InstructionsPage.tsx';
import { temporaryStateOf, useWorkspace, type Workspace } from './use-workspace.ts';
import { WorkflowBanner, WorkflowsPage } from './WorkflowsPage.tsx';

const START = { view: 'chat', conversation: null, project: null } as const;

const NO_PAGES: readonly ExtraPage[] = [];

export const App = ({
  client,
  costOf,
  extension,
}: {
  readonly client: AiHubClient;
  /** What a task of a workflow has cost that failed or was stopped. */
  readonly costOf: CostOf;
  readonly extension?: Extension;
}) => {
  const { t, locale, intro, adoptEpoch } = usePreferences();
  const hasEnded = useHasEnded();
  const workspace = useWorkspace(client, adoptEpoch, extension?.service);
  const workflows = useWorkflows(
    client,
    workspace.state,
    costOf,
    workspace.change,
    extension?.service.readBalance,
  );
  const schedules = useSchedules(client, workspace.state, workspace.change);
  const { temporary } = workspace;
  const [instructionEdits, setInstructionEdits] = useInstructionEdits(workspace.state?.epoch);
  const extraPages = extension?.pages ?? NO_PAGES;
  const { state, draft, samples, run, notice, clearNotice, download, reset } = workspace;
  const [railOpen, setRailOpen] = useState(false);
  /** Never stored: a reload, another view and another state begin with a simulated answer. */
  const [isRealChosen, setIsRealChosen] = useState(false);
  /** Until the first state or the message that there is none. */
  const [isLoading, setIsLoading] = useState(true);
  if (isLoading && (state || isErrorNotice(notice))) setIsLoading(false);
  /** The last question of the branch on the screen, for each conversation shown so far. */
  const [branches, setBranches] = useState<Readonly<Record<Uuid, Uuid>>>({});
  const showBranch = useCallback(
    (conversation: Uuid, question: Uuid): void =>
      setBranches((current) => ({ ...current, [conversation]: question })),
    [],
  );
  const main = useRef<HTMLElement>(null);
  const hash = useHash();
  const route = useMemo(
    () =>
      parseRoute(
        hash,
        extraPages.map(({ view }) => view),
      ),
    [hash, extraPages],
  );

  // Without a conversation in its address, the chat view shows the latest one. An address of a
  // deleted conversation shows a new, empty one, and never another conversation by surprise.
  const latest = state ? newestFirst(state.conversations)[0]?.id : undefined;
  const conversationId: Uuid | null =
    !('conversation' in route) || !state
      ? null
      : route.conversation === null
        ? ((route.view === 'chat' ? latest : undefined) ?? null)
        : (state.conversations.find(({ id }) => id === route.conversation)?.id ?? null);

  // Keeps this conversation on the screen when another tab starts a newer one.
  const pinned = route.view === 'chat' && route.conversation === null ? conversationId : null;
  useEffect(() => {
    if (pinned) {
      navigate({ view: 'chat', conversation: pinned, project: null }, { replace: true });
    }
  }, [pinned]);

  const epoch = state?.epoch;
  const shownEpoch = useRef<Uuid>(undefined);
  useEffect(() => {
    if (epoch === undefined || shownEpoch.current === epoch) return;
    setIsRealChosen(false);
    const isFirst = shownEpoch.current === undefined;
    shownEpoch.current = epoch;
    const current = parseRoute(location.hash);
    if (!isFirst) {
      // Nothing that an address of the old state names exists any more.
      if ('conversation' in current) navigate({ ...START, view: current.view }, { replace: true });
      else if (current.view === 'projects') {
        navigate({ view: 'projects', project: null }, { replace: true });
      } else if (current.view === 'workflows') {
        navigate({ view: 'workflows', page: 'list', id: null }, { replace: true });
      } else if (current.view === 'schedules') {
        navigate({ view: 'schedules', page: 'list', id: null, dueAt: null }, { replace: true });
      }
    } else if (location.hash === '' && draft && draft.text.trim() !== '') {
      // Opens where the unfinished instructions were written.
      const view = viewOfTask(draft.taskType);
      if (view !== 'chat') navigate({ ...START, view }, { replace: true });
    }
  }, [epoch, draft]);

  const takesFocus = extension?.takesFocus === true && epoch !== undefined;
  useEffect(() => {
    if (takesFocus) main.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }, [takesFocus]);

  useMoved((byLink) => {
    setRailOpen(false);
    setIsRealChosen(false);
    // A move made by code follows an action, and its notice tells the result.
    if (byLink) clearNotice();
    scrollTo(0, 0);
    main.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  });

  const { stop } = workspace;
  const realView = extension?.real ?? null;
  // Only for a new task, and gone with every move to another view.
  const canAskReal =
    realView !== null &&
    !hasEnded &&
    route.view === 'chat' &&
    route.project === null &&
    conversationId === null;
  const isAskingReal = canAskReal && isRealChosen;
  const isReal =
    isAskingReal ||
    isRealConversation(state?.conversations.find(({ id }) => id === conversationId)) ||
    route.view === 'real';
  // After the end of the access, a task can only be stopped. Nothing is started or approved.
  const pausing = hasEnded ? undefined : workspace.pausing;
  const running = run !== null;
  useEffect(() => {
    if (!running) return;
    const stopOnEscape = (event: KeyboardEvent): void => {
      // In a dialog, Escape belongs to the dialog.
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) stop();
    };
    document.addEventListener('keydown', stopOnEscape);
    return () => document.removeEventListener('keydown', stopOnEscape);
  }, [running, stop]);

  // Only what this tab carries on. A task of another tab goes on there.
  const hasSeveral = workflows.countHere + (running ? 1 : 0) > 1;
  const stopAll = (): void => {
    stop();
    workflows.stopHere();
  };
  const pausedUntil = run?.pausedUntil ?? null;

  const stored = client.files ? state?.files : undefined;
  const { downloadCreated, deleteCreated, gone } = workspace;
  const createdItems = state?.artifacts;
  const created = useMemo((): CreatedFiles | undefined => {
    const { files: store } = client;
    if (!store || !createdItems) return undefined;
    return {
      items: createdItems,
      download: downloadCreated,
      remove: deleteCreated,
      preview: (id) => store.previewArtifact(id),
      read: (id) => store.downloadArtifact(id),
    };
  }, [client, createdItems, downloadCreated, deleteCreated]);
  const files = useMemo(
    () => ({
      samples,
      stored,
      created,
      download,
      read: (id: Uuid) => client.downloadSampleArtifact(id),
      isGone: (id: Uuid) => gone?.has(id) ?? true,
    }),
    [samples, stored, created, gone, download, client],
  );

  const voice = useBrowserVoice(state?.epoch);

  const onDelete = (id: Uuid): void => void workspace.deleteConversation(id);
  const onReset = (): void => {
    void reset().then(() => {
      navigate(START, { replace: true });
      scrollTo(0, 0);
    });
  };

  const isTemporary = route.view === 'temporary' && temporary !== null;
  const temporaryChat = temporary?.chat ?? null;
  const temporaryState = useMemo(
    () => state && temporaryStateOf(state, temporaryChat),
    [state, temporaryChat],
  );
  /** The same workspace with another draft, which is never stored. */
  const temporaryWorkspace: Workspace = temporary
    ? { ...workspace, draft: temporary.draft, setDraft: temporary.setDraft }
    : workspace;

  const Selection = extension?.selection;
  /** Leads to the question, or to the title of a view without one. */
  const focusQuestion = (): void =>
    void setTimeout(() => {
      const find = (selector: string) => main.current?.querySelector<HTMLElement>(selector);
      (find('.composer textarea') ?? find('h1'))?.focus();
    });
  const useSelection = (text: string): void => {
    if (route.view === 'temporary' && temporary) {
      temporary.setDraft({ text });
      focusQuestion();
      return;
    }
    const view = 'conversation' in route ? route.view : 'chat';
    const isShownHere = draft !== null && viewOfTask(draft.taskType) === view;
    workspace.setDraft({ text, ...(!isShownHere && { taskType: VIEW_TASK[view] }) });
    if (view !== route.view) navigate(START);
    focusQuestion();
  };

  return (
    <RealContext value={realView}>
      <VoiceContext value={voice}>
        <FilesContext value={files}>
          <a
            className="skip-link"
            href="#main"
            onClick={(event) => {
              // The fragment of the address names the view, so it must not change.
              event.preventDefault();
              main.current?.focus();
            }}
          >
            {t('app.skipToContent')}
          </a>
          <Header
            credits={state?.simulatedCreditBalance ?? null}
            // The introduction has its own. While loading, one here would vanish under the focus.
            showLanguage={
              !(
                (state || isLoading) &&
                route.view === 'chat' &&
                intro === 'pending' &&
                !hasEnded &&
                !isReal
              )
            }
            railOpen={railOpen}
            onToggleRail={() => setRailOpen(!railOpen)}
            isReal={isReal}
          />
          <div className="layout" data-rail={railOpen ? 'open' : 'closed'}>
            <Rail
              route={route}
              conversationId={conversationId}
              state={state}
              open={railOpen}
              extraPages={extraPages}
              hasWorkflows={client.workflows !== undefined}
              hasSchedules={client.schedules !== undefined}
              onDelete={onDelete}
            />
            <main id="main" ref={main} tabIndex={-1}>
              {extension?.banner}
              {/* Always present, so screen readers announce each change. */}
              <div
                role="status"
                className={isErrorNotice(notice) ? 'status status-error' : 'status'}
              >
                {isErrorNotice(notice) && <CircleAlert size={16} aria-hidden="true" />}
                {notice
                  ? noticeText(t, locale, notice)
                  : run
                    ? t(
                        pausedUntil !== null
                          ? 'pause.on'
                          : pausing?.isAsked
                            ? 'pause.waiting'
                            : run.mode === 'live'
                              ? 'real.running'
                              : 'run.running',
                      )
                    : null}
                {!state && !notice && t('app.loading')}
              </div>

              {state && draft && Selection && !hasEnded && (
                <Selection
                  question={isTemporary ? temporary.draft.text : draft.text}
                  onUse={useSelection}
                  onDismiss={focusQuestion}
                />
              )}

              {/* The views with a composer have their own stop button, which is enough for a short task. */}
              {(pausing ||
                hasSeveral ||
                (running && (hasEnded || (!('conversation' in route) && !isTemporary)))) && (
                <TaskBar
                  onStop={running ? stop : undefined}
                  pausing={pausing}
                  pausedUntil={pausedUntil}
                  onStopAll={hasSeveral ? stopAll : undefined}
                />
              )}

              {state && client.schedules && (
                <ScheduleQuestions route={route} state={state} schedules={schedules} />
              )}

              {state && route.view !== 'workflows' && (
                <WorkflowBanner runs={state.workflowRuns} workflows={workflows} />
              )}

              {state && temporary && !isTemporary && <TemporaryBanner temporary={temporary} />}

              {!state && (
                <>
                  <h1>{t('home.title')}</h1>
                  {notice?.kind === 'error' && notice.code === 'storage' && (
                    <section className="panel" aria-labelledby="storage-title">
                      <h2 id="storage-title">{t('error.storageBlockedTitle')}</h2>
                      <p>{t('error.storageBlockedBody')}</p>
                      <div className="button-row">
                        <button type="button" className="button" onClick={() => location.reload()}>
                          {t('error.reload')}
                        </button>
                      </div>
                    </section>
                  )}
                </>
              )}

              {state && 'conversation' in route && (
                <TaskPage
                  key={route.view}
                  client={client}
                  view={route.view}
                  conversationId={conversationId}
                  projectId={route.project}
                  branchId={(conversationId && branches[conversationId]) ?? null}
                  onBranch={showBranch}
                  state={state}
                  workspace={workspace}
                  estimateKey={extension?.estimateKey}
                  isAskingReal={isAskingReal}
                  onAskReal={canAskReal ? setIsRealChosen : undefined}
                />
              )}
              {state && isTemporary && (
                <TaskPage
                  key="temporary"
                  client={client}
                  view="chat"
                  conversationId={temporary.chat?.conversation.id ?? null}
                  projectId={null}
                  branchId={temporary.chat && (branches[temporary.chat.conversation.id] ?? null)}
                  onBranch={showBranch}
                  state={temporaryState ?? state}
                  workspace={temporaryWorkspace}
                  estimateKey={extension?.estimateKey}
                  isTemporary
                />
              )}
              {state && route.view === 'instructions' && client.instructions && (
                <InstructionsPage
                  state={state}
                  workspace={workspace}
                  edits={instructionEdits}
                  onEdits={setInstructionEdits}
                />
              )}
              {state && extraPages.find(({ view }) => view === route.view)?.content}
              {state && route.view === 'conversations' && (
                <>
                  <h1 tabIndex={-1}>{t('nav.conversations')}</h1>
                  <p className="intro">{t('view.conversationsIntro')}</p>
                  {state.conversations.length === 0 ? (
                    <p className="helper">{t('empty.history')}</p>
                  ) : (
                    <ConversationList
                      conversations={state.conversations}
                      runs={state.workflowRuns}
                      currentId={null}
                      onDelete={onDelete}
                    />
                  )}
                </>
              )}
              {state && route.view === 'projects' && (
                <ProjectsPage projectId={route.project} state={state} workspace={workspace} />
              )}
              {state && route.view === 'workflows' && client.workflows && (
                <WorkflowsPage
                  route={route}
                  state={state}
                  models={workspace.models}
                  workflows={workflows}
                />
              )}
              {state && route.view === 'schedules' && client.schedules && (
                <SchedulesPage
                  route={route}
                  state={state}
                  models={workspace.models}
                  workflows={workflows}
                  schedules={schedules}
                />
              )}
              {state && route.view === 'settings' && (
                <SettingsPage
                  state={state}
                  workspace={workspace}
                  hasInstructions={client.instructions !== undefined}
                />
              )}

              {(route.view === 'chat' || route.view === 'settings') && (
                <About running={running} onReset={onReset} />
              )}
            </main>
          </div>
          {run?.approval && !hasEnded && (
            <ApprovalDialog
              key={run.approval.toolCallId}
              approval={run.approval}
              onDecide={(decision) => void workspace.decide(decision)}
              onStop={workspace.stop}
              onStopAll={hasSeveral ? stopAll : undefined}
            />
          )}
        </FilesContext>
      </VoiceContext>
    </RealContext>
  );
};
