import {
  DEFAULT_LOCALE,
  DEMO_SAMPLES,
  type AiHubClient,
  type LocalState,
  type Message,
  type TaskType,
  type Uuid,
} from '@ai-hub/contracts';
import { CircleOff, Hourglass, Info } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArtifactTile } from './ArtifactTile.tsx';
import { EndedNote, useHasEnded } from './access.tsx';
import { branchOf } from './branches.ts';
import { Composer, CostLine, type Choices } from './Composer.tsx';
import { CreatedFiles, CreationRules } from './CreatedFile.tsx';
import { Conversation } from './Conversation.tsx';
import { exportConversation, exportFileName } from './conversation-export.ts';
import { isMedia, listedFiles, saveFile, useFiles } from './files.ts';
import { Introduction } from './Introduction.tsx';
import { mediaOptionsOf, mediaText, NO_MEDIA_CHOICE } from './media-choice.ts';
import { memoryConsentOf } from './memory.ts';
import { OutdatedConsent } from './MemoryConsent.tsx';
import { usePreferences } from './preferences.tsx';
import { RealEnd } from './RealEnd.tsx';
import { RealRunning } from './RealRunning.tsx';
import { isRealConversation, useReal } from './real-answers.ts';
import { navigate, type TaskView } from './route.ts';
import { textOf, visibleRun } from './run-view.ts';
import { SegmentedChoice } from './Segmented.tsx';
import { ScreenshotsStay } from './TaskLog.tsx';
import { TemporaryNotes } from './Temporary.tsx';
import {
  buildRequest,
  chosenModel,
  formatsOf,
  MAX_OUTPUT_TOKENS,
  SAMPLE_TASK,
  samplePrompts,
  VIEW_TASK,
  type TaskOptions,
} from './task-request.ts';
import { useEstimate } from './use-estimate.ts';
import { useSuggestion } from './use-suggestion.ts';
import type { StartInput, Workspace } from './use-workspace.ts';

const VIEW_TEXT = {
  chat: ['home.title', 'home.intro'],
  research: ['nav.research', 'view.researchIntro'],
  documents: ['nav.create', 'view.documentsIntro'],
  studio: ['nav.studio', 'view.studioIntro'],
  developer: ['nav.developer', 'view.developerIntro'],
  agent: ['nav.agent', 'view.agentIntro'],
  voice: ['nav.voice', 'view.voiceIntro'],
  automation: ['nav.automation', 'view.automationIntro'],
} as const satisfies Record<TaskView, readonly [string, string]>;

const CONCEPTS: readonly TaskView[] = ['developer', 'voice', 'automation'];

const NO_CHOICES: Choices = {
  modelChoice: 'manual',
  reviewer: null,
  second: null,
  third: null,
  critique: null,
  synthesis: null,
  format: null,
  attachmentId: null,
  fileIds: [],
  useNotes: false,
  media: NO_MEDIA_CHOICE,
};

/** Stands for a conversation that has not begun. */
const NEW = 'new';

type ChatMode = Extract<TaskType, 'ask' | 'compare' | 'council'>;
const isChatMode = (taskType: TaskType): taskType is ChatMode =>
  taskType === 'ask' || taskType === 'compare' || taskType === 'council';

/** One view with a composer. The caller gives it a new key for every view. */
export const TaskPage = ({
  client,
  view,
  conversationId,
  projectId,
  branchId,
  onBranch,
  state,
  workspace,
  estimateKey,
  isTemporary = false,
  isAskingReal = false,
  onAskReal,
}: {
  readonly client: AiHubClient;
  readonly view: TaskView;
  /** A stored conversation, or null for a new one. */
  readonly conversationId: Uuid | null;
  readonly projectId: Uuid | null;
  /** A question of the branch that was chosen or shown last. */
  readonly branchId: Uuid | null;
  readonly onBranch: (conversationId: Uuid, questionId: Uuid) => void;
  readonly state: LocalState;
  readonly workspace: Workspace;
  /** Asks for a new estimate when it changes. */
  readonly estimateKey?: string | undefined;
  /** The state and the workspace are those of the temporary chat of this page. */
  readonly isTemporary?: boolean;
  /** The person has chosen a real answer for this new task. */
  readonly isAskingReal?: boolean;
  /** Absent where a real answer cannot be chosen. */
  readonly onAskReal?: ((isReal: boolean) => void) | undefined;
}) => {
  const { t, locale, intro, setIntro } = usePreferences();
  const hasEnded = useHasEnded();
  const real = useReal();
  const { samples, created } = useFiles();
  const { draft, models, reloadModels, run, setDraft, start, startReal, stop, temporary } =
    workspace;
  const [chatMode, setChatMode] = useState<ChatMode>(() =>
    draft && isChatMode(draft.taskType) ? draft.taskType : 'ask',
  );
  const [choices, setChoices] = useState(NO_CHOICES);
  /** The unsent text of every question that is being edited. */
  const [edits, setEdits] = useState<Readonly<Record<Uuid, string>>>({});
  /** The instructions on the screen for each conversation, by its ID. Kept until they change. */
  const [chosenInstructions, setChosenInstructions] = useState<
    Readonly<Record<string, Uuid | null>>
  >({});
  const [hasLostInstruction, setHasLostInstruction] = useState(false);
  // After a reset the choices start again too. A new key would take the focus away instead.
  const [epoch, setEpoch] = useState(state.epoch);
  if (epoch !== state.epoch) {
    setEpoch(state.epoch);
    setChatMode('ask');
    setChoices(NO_CHOICES);
    setEdits({});
    setChosenInstructions({});
    setHasLostInstruction(false);
  }
  const prompt = useRef<HTMLTextAreaElement>(null);
  const liveEnd = useRef<HTMLDivElement>(null);

  const taskType = view === 'chat' ? chatMode : VIEW_TASK[view];
  const enabled = models.filter((model) => model.enabled);
  const outputFormat = choices.format ?? formatsOf(taskType)[0] ?? null;
  const makesFiles = created !== undefined;
  const media = mediaOptionsOf(outputFormat, choices.media ?? NO_MEDIA_CHOICE, makesFiles);

  // A suggestion names one model. In a comparison and a council, the person chooses every one.
  const canSuggest =
    client.suggestModel !== undefined && taskType !== 'compare' && taskType !== 'council';
  const preference =
    canSuggest && !hasEnded && choices.modelChoice !== 'manual'
      ? (choices.modelChoice ?? null)
      : null;
  const {
    shown: suggestion,
    round,
    askAgain,
  } = useSuggestion(
    client,
    preference && {
      preference,
      mode: client.mode,
      taskType,
      ...(outputFormat && { outputFormat }),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    },
    reloadModels,
    estimateKey,
  );
  const suggestedId = suggestion?.suggestion?.modelId ?? null;
  const manual = chosenModel(models, draft?.modelId ?? null);
  const model = preference
    ? models.find(({ id, enabled: isOn }) => id === suggestedId && isOn)
    : manual.model;

  const { reviewer = null, third = null } = choices;
  const canJoin = (id: string): boolean => id !== model?.id && enabled.some((one) => one.id === id);
  const second = choices.second !== null && choices.second !== model?.id ? choices.second : null;
  const conflict =
    !model || models.length === 0
      ? null
      : taskType === 'ask' && reviewer !== null && !canJoin(reviewer)
        ? 'review'
        : taskType === 'compare' && third !== null && (!canJoin(third) || third === second)
          ? 'third'
          : null;
  const isBlocked = hasEnded || conflict !== null || (preference ? !model : manual.isBlocked);
  const effective: Choices = {
    ...choices,
    second: second ?? enabled.find(({ id }) => id !== model?.id && id !== third)?.id ?? null,
    critique: choices.critique ?? enabled.find(({ id }) => id !== model?.id)?.id ?? null,
    synthesis: choices.synthesis ?? model?.id ?? null,
    format: outputFormat,
  };

  // The project of a stored conversation never changes. The address names it for a new one.
  const conversation = state.conversations.find(({ id }) => id === conversationId);
  const project = state.projects.find(
    ({ id }) => id === (conversation ? conversation.projectId : projectId),
  );
  // It holds one real question. Nothing simulated is ever added to it.
  const isRealOne = isRealConversation(conversation);
  const isReal = isRealOne || isAskingReal;
  const isRealHere =
    !isTemporary &&
    run?.mode === 'live' &&
    (run.conversationId === null || run.conversationId === conversation?.id);
  const { canStoreFiles } = workspace;
  const hasConsent = memoryConsentOf(state, canStoreFiles) !== undefined;
  const isInProject = (item: { readonly projectId: Uuid }): boolean =>
    item.projectId === project?.id;
  const projectFiles = hasConsent ? state.files.filter(isInProject) : [];
  const notesAvailable = hasConsent && (state.notes.some(isInProject) || projectFiles.length > 0);

  // What was chosen counts only for this project, these files and this consent. A task never uses
  // something else instead, and never leaves something out without a word.
  const basis = `${project?.id} ${state.memoryRevision}`;
  const [chosenBasis, setChosenBasis] = useState(basis);
  const [hasLostChoice, setHasLostChoice] = useState(false);
  const { fileIds = [], useNotes } = choices;
  const isLost =
    canStoreFiles &&
    ((useNotes && !notesAvailable) ||
      fileIds.some((id) => projectFiles.every((file) => file.id !== id)));
  if (chosenBasis !== basis || isLost) {
    const isSameProject = chosenBasis.split(' ')[0] === `${project?.id}`;
    setChosenBasis(basis);
    if (canStoreFiles && (useNotes || fileIds.length > 0)) {
      setChoices({ ...choices, fileIds: [], useNotes: false });
      setHasLostChoice(isSameProject);
    }
  }

  const canInstruct = !isTemporary && client.instructions !== undefined;
  const instructions = canInstruct && hasConsent ? state.instructions : [];
  const messages = useMemo(
    () => state.messages.filter((message) => message.conversationId === conversationId),
    [state.messages, conversationId],
  );
  const branch = useMemo(() => branchOf(messages, branchId), [messages, branchId]);
  // A new conversation begins with the default ones, and a stored one goes on with those of its
  // last answer. From then on nothing changes them without a word.
  const place = conversation?.id ?? NEW;
  const lastUsed = branch.messages
    .findLast(({ role }) => role === 'assistant')
    ?.usedContext?.find(({ source }) => source === 'instruction')?.sourceId;
  const proposed = instructions.find(({ id, isDefault }) =>
    conversation ? id === lastUsed : isDefault,
  );
  const instructionId = chosenInstructions[place];
  const instruction = instructions.find(({ id }) => id === instructionId);
  if (instructionId === undefined) {
    // Under an old consent nothing can be chosen yet. After the new one the proposal still counts.
    if (hasConsent) setChosenInstructions({ ...chosenInstructions, [place]: proposed?.id ?? null });
  } else if (instructionId !== null && !instruction) {
    setChosenInstructions({ ...chosenInstructions, [place]: null });
    setHasLostInstruction(true);
  }

  const additionalModelIds = (
    taskType === 'compare'
      ? [effective.second, third]
      : taskType === 'council'
        ? [effective.critique, effective.synthesis]
        : []
  ).filter((id) => id !== null);
  const options: TaskOptions = {
    taskType,
    conversationId: conversation?.id ?? null,
    projectId: project?.id ?? null,
    additionalModelIds,
    suggested: preference && model ? { modelId: model.id, preference } : null,
    reviewModelId: taskType === 'ask' ? reviewer : null,
    outputFormat,
    media,
    attachmentId: taskType === 'ask' && !isTemporary ? choices.attachmentId : null,
    fileIds,
    useNotes: notesAvailable && choices.useNotes,
    instructionId: instruction?.id ?? null,
    ...(isTemporary && { isTemporary }),
    memoryRevision: state.memoryRevision,
  };

  const text = draft?.text.trim() ?? '';
  const viewSamples = DEMO_SAMPLES.filter((sample) =>
    view === 'chat' ? isChatMode(SAMPLE_TASK[sample]) : SAMPLE_TASK[sample] === taskType,
  );
  const [titleKey, introKey] = VIEW_TEXT[view];
  const {
    shown,
    lastCost,
    replace: replaceEstimate,
  } = useEstimate(
    client,
    state.epoch,
    model && !isBlocked && !run && !isReal
      ? buildRequest({
          mode: client.mode,
          // Not the real text: this only finds out what such a task costs.
          prompt: view,
          model,
          options,
          state,
          // The price does not depend on it, so switching the language needs no new estimate.
          uiLocale: DEFAULT_LOCALE,
        })
      : null,
    `${estimateKey} ${round}`,
  );
  // A start may have to wait for its cost. The cost of the choice before is not shown for it.
  const [isQuoting, setIsQuoting] = useState(false);
  const estimate = run && isQuoting ? null : shown;
  const isBrowserMissing = estimate?.error === 'browser_not_installed';
  const unavailable =
    !hasEnded && (isBrowserMissing || estimate?.error === 'CAPABILITY_UNAVAILABLE');

  // The model, its cost and the total on the screen must belong to the same task.
  const isWaiting = preference !== null && !run && shown?.estimate == null;

  // Asks for a new suggestion on its own, but only once for each model, however often the answers
  // change between them. So it always ends, and the person has a button. What the person does
  // begins again: another choice, the button, or a start.
  const isRefused = shown?.error === 'suggestion_changed' && preference !== null;
  const refusedIds = useRef(new Set<string>());
  const wanted = `${preference} ${taskType} ${outputFormat}`;
  useEffect(() => refusedIds.current.clear(), [wanted]);
  useEffect(() => {
    if (!isRefused || suggestedId === null || refusedIds.current.has(suggestedId)) return;
    refusedIds.current.add(suggestedId);
    askAgain();
  }, [isRefused, suggestedId, askAgain]);
  const askAsPerson = (): void => {
    refusedIds.current.clear();
    askAgain();
  };

  const shownRun = visibleRun(run, state, conversationId, branch);

  // Keeps this branch on the screen when another tab edits a question.
  const { lastQuestionId } = branch;
  useEffect(() => {
    if (conversationId && lastQuestionId && lastQuestionId !== branchId) {
      onBranch(conversationId, lastQuestionId);
    }
  }, [conversationId, lastQuestionId, branchId, onBranch]);

  const begin = (
    task: Pick<StartInput, 'prompt' | 'questionId' | 'parentId'>,
    attached: Pick<TaskOptions, 'attachmentId' | 'fileIds'> = options,
    onStarted?: () => void,
  ): void => {
    setHasLostChoice(false);
    setHasLostInstruction(false);
    setIsQuoting(shown === null);
    // Whoever has moved to another view or conversation in the meantime stays there.
    const from = location.hash;
    void start({
      ...task,
      options: {
        ...options,
        attachmentId: attached.attachmentId,
        fileIds: attached.fileIds ?? [],
      },
      uiLocale: locale,
      accepted: lastCost,
      onQuoted: (quoted) => {
        replaceEstimate(quoted);
        setIsQuoting(false);
      },
      onSuggestionChanged: askAsPerson,
      onAccepted: (accepted, questionId) => {
        onStarted?.();
        // Before the address changes, so that the conversation begins with what it was given.
        flushSync(() =>
          setChosenInstructions((current) => {
            const others = Object.entries(current).filter(([id]) => id !== place);
            return { ...Object.fromEntries(others), [accepted]: options.instructionId ?? null };
          }),
        );
        if (questionId) onBranch(accepted, questionId);
        if (isTemporary || location.hash !== from) return;
        navigate({ view, conversation: accepted, project: null }, { replace: true });
      },
    });
  };

  const setEdit = (questionId: Uuid, text: string | null): void =>
    setEdits((current) => {
      const others = Object.entries(current).filter(([id]) => id !== questionId);
      return Object.fromEntries(text === null ? others : [...others, [questionId, text]]);
    });
  /** The uploads that a stored question was asked with and that still exist. */
  const filesOf = ({ contentParts }: Message): Uuid[] =>
    contentParts.flatMap((part) =>
      part.type === 'attachment_ref' && projectFiles.some(({ id }) => id === part.fileId)
        ? [part.fileId]
        : [],
    );
  const sendEdit = (question: Message): void => {
    const sample = question.contentParts.find(
      (part) =>
        part.type === 'attachment_ref' &&
        // The demo has only samples. Another file of this page may be deleted.
        (!canStoreFiles || samples.some(({ id }) => id === part.fileId)),
    );
    begin(
      {
        prompt: edits[question.id] ?? '',
        parentId: branch.turns.get(question.id)?.parentId ?? null,
      },
      {
        attachmentId: sample?.type === 'attachment_ref' ? sample.fileId : null,
        fileIds: filesOf(question),
      },
      () => setEdit(question.id, null),
    );
  };

  const chooseSample = (sample: (typeof DEMO_SAMPLES)[number]): void => {
    const sampleTask = SAMPLE_TASK[sample];
    if (view === 'chat' && isChatMode(sampleTask)) setChatMode(sampleTask);
    setDraft({ text: t(`sample.${sample}`), taskType: sampleTask });
    prompt.current?.focus();
  };

  // Follows a growing answer, but only for a person who is already reading its end.
  const liveLength = shownRun
    ? shownRun.answers.reduce((sum, answer) => sum + answer.text.length, 1) +
      shownRun.steps.length +
      shownRun.log.length +
      shownRun.sources.length
    : 0;
  const followed = useRef<Uuid | null>(null);
  const shownRunId = shownRun?.runId ?? null;
  useLayoutEffect(() => {
    const end = liveEnd.current;
    if (!end || shownRunId === null || liveLength === 0) return;
    const started = followed.current !== shownRunId;
    followed.current = shownRunId;
    const { top } = end.getBoundingClientRect();
    if (started || (top > 0 && top < innerHeight + 120)) end.scrollIntoView({ block: 'nearest' });
  }, [liveLength, shownRunId]);

  const setMode = (mode: ChatMode): void => {
    setChatMode(mode);
    setDraft({ taskType: mode });
  };

  /** Something is stored that a task may only use after a new consent. */
  const hasUnusedData =
    !isTemporary &&
    (state.instructions.length > 0 ||
      state.notes.some(isInProject) ||
      state.files.some(isInProject));

  const onExport = (): void => {
    if (!conversation) return;
    const now = new Date().toISOString();
    try {
      const text = exportConversation({ conversation, state, models, samples, t, locale, now });
      saveFile(exportFileName(t, now), 'text/markdown', new TextEncoder().encode(text));
      workspace.tell('exported');
    } catch {
      workspace.tell('export_failed');
    }
  };

  const files = listedFiles(samples).filter((file) => isMedia(file) === (view === 'studio'));
  const attachments =
    taskType === 'ask' && !isTemporary ? listedFiles(samples).filter((f) => !isMedia(f)) : [];
  // A sample must not replace something the person wrote.
  const canChooseSample = text === '' || samplePromptsInclude(text);

  return (
    <>
      <div className="page-title">
        <h1 tabIndex={-1}>{t(isTemporary ? 'temporary.title' : titleKey)}</h1>
        {CONCEPTS.includes(view) && (
          <span className="badge badge-warning">{t('mode.concept')}</span>
        )}
      </div>
      {/* It speaks of sample answers. */}
      {!isReal && <p className="intro">{t(isTemporary ? 'temporary.what' : introKey)}</p>}
      {isTemporary && temporary && (
        <TemporaryNotes temporary={temporary} isServer={canStoreFiles} />
      )}
      <p className={isReal ? 'warning' : 'mode-notice'}>
        <Info size={20} aria-hidden="true" />
        {t(isRealOne ? 'real.conversation' : isAskingReal ? 'real.notice' : 'mode.mockNotice')}
      </p>

      {/* The introduction comes first, also for the keyboard. */}
      {view === 'chat' && !isTemporary && temporary && intro !== 'pending' && !hasEnded && (
        <p>
          <a className="button button-secondary" href="#temporary">
            <Hourglass size={16} aria-hidden="true" />
            {t('temporary.start')}
          </a>
        </p>
      )}

      {view === 'chat' && !isTemporary && intro === 'pending' && !hasEnded && !isReal && (
        <Introduction
          onDone={() => {
            setIntro('done');
            prompt.current?.focus();
          }}
          onTrySample={() => {
            setIntro('done');
            if (canChooseSample) chooseSample('study_plan');
            else prompt.current?.focus();
          }}
        />
      )}

      {project && <p className="helper">{t('composer.project', { name: project.title })}</p>}

      <Conversation
        state={state}
        branch={branch}
        storedCount={messages.length}
        models={models}
        run={shownRun}
        canAnswerAgain={
          !isReal && !run && !isBlocked && !isWaiting && view === 'chat' && chatMode === 'ask'
        }
        onAgain={(question) =>
          begin(
            { questionId: question.id, prompt: textOf(question) },
            { attachmentId: null, fileIds: filesOf(question) },
          )
        }
        edits={hasEnded || isReal ? {} : edits}
        canEdit={!hasEnded && !isReal}
        canSendEdit={!run && !isBlocked && !isWaiting && !unavailable}
        estimate={
          isBlocked ? null : (
            <CostLine shown={estimate} made={media && mediaText(t, outputFormat, media)} />
          )
        }
        onEdit={setEdit}
        onSendEdit={sendEdit}
        liveEndRef={liveEnd}
        isTemporary={isTemporary}
        onExport={conversation && !isTemporary ? onExport : undefined}
        onVersion={(questionId) => conversationId && onBranch(conversationId, questionId)}
      />

      {unavailable && (
        <p className="warning">
          <CircleOff size={20} aria-hidden="true" />
          {t(isBrowserMissing ? 'browser.notInstalled' : 'view.unavailable')}
        </p>
      )}

      {hasEnded && <EndedNote text="access.noTask" />}

      {/* In one place from the confirmation to the end, so that it keeps the focus. */}
      {isRealHere && <RealRunning isNew={run.conversationId === null} onStop={stop} />}

      {isRealOne && !isRealHere && <RealEnd />}

      {onAskReal && (
        <div className="answer-mode">
          <SegmentedChoice
            legend={t('real.choice')}
            showLegend
            disabled={run !== null}
            options={[
              { value: 'simulated', label: t('real.choiceSimulated') },
              { value: 'real', label: t('real.choiceReal') },
            ]}
            value={isAskingReal ? 'real' : 'simulated'}
            onChange={(value) => onAskReal(value === 'real')}
          />
          <p className="helper">{t('real.choiceHint')}</p>
        </div>
      )}

      {view === 'chat' && !hasEnded && !isReal && (
        <div className="answer-mode">
          <SegmentedChoice
            legend={t('composer.taskMode')}
            showLegend
            disabled={run !== null}
            options={[
              { value: 'ask', label: t('composer.modeAsk') },
              { value: 'compare', label: t('composer.modeCompare') },
              { value: 'council', label: t('composer.modeCouncil') },
            ]}
            value={chatMode}
            onChange={setMode}
          />
          {chatMode === 'compare' && <p className="helper">{t('composer.compareHint')}</p>}
          {chatMode === 'council' && <p className="helper">{t('composer.councilHint')}</p>}
        </div>
      )}

      {(view === 'documents' || view === 'studio') && !hasEnded && (
        <CreationRules space={workspace.space} ofMedia={view === 'studio'} />
      )}

      {view === 'agent' && makesFiles && !hasEnded && <ScreenshotsStay />}

      {hasUnusedData && !isReal && <OutdatedConsent state={state} workspace={workspace} />}

      {draft && isAskingReal && real && (
        <real.Composer
          status={real.status}
          onQuote={workspace.quoteReal}
          question={draft.text}
          onQuestion={(question) => setDraft({ text: question })}
          hasOtherChoices={
            chatMode !== 'ask' ||
            options.reviewModelId !== null ||
            options.attachmentId !== null ||
            options.instructionId !== null
          }
          running={run !== null}
          onSend={(question) =>
            void startReal({
              question,
              uiLocale: locale,
              onAccepted: (accepted, questionId) => {
                onAskReal?.(false);
                if (questionId) onBranch(accepted, questionId);
                navigate({ view, conversation: accepted, project: null }, { replace: true });
              },
            })
          }
        />
      )}

      {draft && !hasEnded && !isReal && (
        <Composer
          place={conversation?.id ?? projectId ?? NEW}
          draft={draft}
          taskType={taskType}
          models={models}
          modelId={model?.id ?? (preference ? null : draft.modelId)}
          isBlocked={isBlocked}
          choices={effective}
          media={media}
          makesFiles={makesFiles}
          attachments={attachments}
          projectFiles={projectFiles}
          notesAvailable={notesAvailable}
          hasLostChoice={hasLostChoice}
          instructions={
            canInstruct
              ? {
                  items: instructions,
                  chosen: instruction,
                  isLost: hasLostInstruction,
                  onChoose: (id) => {
                    setHasLostInstruction(false);
                    setChosenInstructions((current) => ({ ...current, [place]: id }));
                  },
                }
              : undefined
          }
          suggestion={
            canSuggest ? { shown: suggestion, isRefused, onAskAgain: askAsPerson } : undefined
          }
          conflict={conflict}
          isWaiting={isWaiting}
          running={run !== null}
          unavailable={unavailable}
          estimate={estimate}
          promptRef={prompt}
          onDraft={(change) => setDraft({ taskType, ...change })}
          onChoices={(change) => {
            setHasLostChoice(false);
            setChoices((current) => ({ ...current, ...change }));
          }}
          onStart={() => begin({ parentId: branch.messages.at(-1)?.id ?? null })}
          onStop={stop}
        />
      )}

      {viewSamples.length > 0 && !hasEnded && !isReal && (
        <section className="samples" aria-labelledby="samples-title">
          <h2 id="samples-title">{t('sample.title')}</h2>
          <p className="helper">{t('sample.description')}</p>
          <ul>
            {viewSamples.map((sample) => (
              <li key={sample}>
                <button
                  type="button"
                  className="button button-secondary sample"
                  disabled={!canChooseSample || run !== null}
                  onClick={() => chooseSample(sample)}
                >
                  {t(`sample.${sample}`)}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(view === 'documents' || view === 'studio') && (
        <CreatedFiles space={workspace.space} ofMedia={view === 'studio'} />
      )}
      {(view === 'documents' || view === 'studio') && files.length > 0 && (
        <section className="panel" aria-labelledby="files-title">
          <h2 id="files-title">{t('artifact.title')}</h2>
          <p>{t('artifact.description')}</p>
          {files.map((file) => (
            <ArtifactTile key={file.id} artifact={file} />
          ))}
        </section>
      )}
    </>
  );
};

const samplePromptsInclude = (text: string): boolean =>
  DEMO_SAMPLES.some((sample) => samplePrompts(sample).includes(text));
