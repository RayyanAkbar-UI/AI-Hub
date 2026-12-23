import {
  DEFAULT_LOCALE,
  DEMO_SAMPLES,
  type AiHubClient,
  type LocalState,
  type TaskType,
  type Uuid,
} from '@ai-hub/contracts';
import { CircleOff, Info } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { ArtifactTile } from './ArtifactTile.tsx';
import { Composer, type Choices } from './Composer.tsx';
import { Conversation } from './Conversation.tsx';
import { isMedia, listedFiles, useFiles } from './files.ts';
import { Introduction } from './Introduction.tsx';
import { usePreferences } from './preferences.tsx';
import { navigate, type TaskView } from './route.ts';
import { textOf, visibleRun } from './run-view.ts';
import { SegmentedChoice } from './Segmented.tsx';
import {
  buildRequest,
  formatsOf,
  SAMPLE_TASK,
  samplePrompts,
  VIEW_TASK,
  type TaskOptions,
} from './task-request.ts';
import { useEstimate } from './use-estimate.ts';
import type { Workspace } from './use-workspace.ts';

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
  second: null,
  critique: null,
  synthesis: null,
  format: null,
  attachmentId: null,
  useNotes: false,
};

type ChatMode = Extract<TaskType, 'ask' | 'compare' | 'council'>;
const isChatMode = (taskType: TaskType): taskType is ChatMode =>
  taskType === 'ask' || taskType === 'compare' || taskType === 'council';

/** One view with a composer. The caller gives it a new key for every view. */
export const TaskPage = ({
  client,
  view,
  conversationId,
  projectId,
  state,
  workspace,
}: {
  readonly client: AiHubClient;
  readonly view: TaskView;
  /** A stored conversation, or null for a new one. */
  readonly conversationId: Uuid | null;
  readonly projectId: Uuid | null;
  readonly state: LocalState;
  readonly workspace: Workspace;
}) => {
  const { t, locale, intro, setIntro } = usePreferences();
  const { samples } = useFiles();
  const { draft, models, run, setDraft, start, stop } = workspace;
  const [chatMode, setChatMode] = useState<ChatMode>(() =>
    draft && isChatMode(draft.taskType) ? draft.taskType : 'ask',
  );
  const [choices, setChoices] = useState(NO_CHOICES);
  // After a reset the choices start again too. A new key would take the focus away instead.
  const [epoch, setEpoch] = useState(state.epoch);
  if (epoch !== state.epoch) {
    setEpoch(state.epoch);
    setChatMode('ask');
    setChoices(NO_CHOICES);
  }
  const prompt = useRef<HTMLTextAreaElement>(null);
  const threadEnd = useRef<HTMLDivElement>(null);

  const taskType = view === 'chat' ? chatMode : VIEW_TASK[view];
  const enabled = models.filter((model) => model.enabled);
  const model = enabled.find(({ id }) => id === draft?.modelId) ?? enabled[0];
  const second = choices.second !== null && choices.second !== model?.id ? choices.second : null;
  const effective: Choices = {
    ...choices,
    second: second ?? enabled.find(({ id }) => id !== model?.id)?.id ?? null,
    critique: choices.critique ?? enabled.find(({ id }) => id !== model?.id)?.id ?? null,
    synthesis: choices.synthesis ?? model?.id ?? null,
    format: choices.format ?? formatsOf(taskType)[0] ?? null,
  };

  // The project of a stored conversation never changes. The address names it for a new one.
  const conversation = state.conversations.find(({ id }) => id === conversationId);
  const project = state.projects.find(
    ({ id }) => id === (conversation ? conversation.projectId : projectId),
  );
  const notesAvailable =
    project !== undefined &&
    state.notes.some((note) => note.projectId === project.id) &&
    state.consents.some(
      ({ purpose, revokedAt }) => purpose === 'project_memory' && revokedAt === null,
    );

  const additionalModelIds = (
    taskType === 'compare'
      ? [effective.second]
      : taskType === 'council'
        ? [effective.critique, effective.synthesis]
        : []
  ).filter((id) => id !== null);
  const options: TaskOptions = {
    taskType,
    conversationId: conversation?.id ?? null,
    projectId: project?.id ?? null,
    additionalModelIds,
    outputFormat: effective.format,
    attachmentId: taskType === 'ask' ? choices.attachmentId : null,
    useNotes: notesAvailable && choices.useNotes,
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
    model && !run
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
  );
  // A start may have to wait for its cost. The cost of the choice before is not shown for it.
  const [isQuoting, setIsQuoting] = useState(false);
  const estimate = run && isQuoting ? null : shown;
  const unavailable = estimate?.error === 'CAPABILITY_UNAVAILABLE';

  const messages = conversation
    ? state.messages.filter((message) => message.conversationId === conversation.id)
    : [];
  const shownRun = visibleRun(run, state, conversationId);

  const begin = (again?: { questionId: Uuid; prompt: string }): void => {
    setIsQuoting(shown === null);
    // Whoever has moved to another view or conversation in the meantime stays there.
    const from = location.hash;
    void start({
      options: again ? { ...options, attachmentId: null } : options,
      uiLocale: locale,
      accepted: lastCost,
      onQuoted: (quoted) => {
        replaceEstimate(quoted);
        setIsQuoting(false);
      },
      ...(again && { again }),
      onAccepted: (accepted) => {
        if (location.hash !== from) return;
        navigate({ view, conversation: accepted, project: null }, { replace: true });
      },
    });
  };

  const chooseSample = (sample: (typeof DEMO_SAMPLES)[number]): void => {
    const sampleTask = SAMPLE_TASK[sample];
    if (view === 'chat' && isChatMode(sampleTask)) setChatMode(sampleTask);
    setDraft({ text: t(`sample.${sample}`), taskType: sampleTask });
    prompt.current?.focus();
  };

  // Follows a growing answer, but only for a person who is already reading its end.
  const liveLength = shownRun
    ? shownRun.answers.reduce((sum, answer) => sum + answer.text.length, 1) + shownRun.steps.length
    : 0;
  const wasLive = useRef(false);
  useLayoutEffect(() => {
    const end = threadEnd.current;
    const started = liveLength > 0 && !wasLive.current;
    wasLive.current = liveLength > 0;
    if (!end || liveLength === 0) return;
    const { top } = end.getBoundingClientRect();
    if (started || (top > 0 && top < innerHeight + 120)) end.scrollIntoView({ block: 'nearest' });
  }, [liveLength]);

  const setMode = (mode: ChatMode): void => {
    setChatMode(mode);
    setDraft({ taskType: mode });
  };

  const files = listedFiles(samples).filter((file) => isMedia(file) === (view === 'studio'));
  const attachments = taskType === 'ask' ? listedFiles(samples).filter((f) => !isMedia(f)) : [];
  // A sample must not replace something the person wrote.
  const canChooseSample = text === '' || samplePromptsInclude(text);

  return (
    <>
      <div className="page-title">
        <h1 tabIndex={-1}>{t(titleKey)}</h1>
        {CONCEPTS.includes(view) && (
          <span className="badge badge-warning">{t('mode.concept')}</span>
        )}
      </div>
      <p className="intro">{t(introKey)}</p>
      <p className="mode-notice">
        <Info size={20} aria-hidden="true" />
        {t('mode.mockNotice')}
      </p>

      {view === 'chat' && intro === 'pending' && (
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
        messages={messages}
        models={models}
        run={shownRun}
        canAnswerAgain={!run && view === 'chat' && chatMode === 'ask'}
        onAgain={(question) => begin({ questionId: question.id, prompt: textOf(question) })}
      />
      <div ref={threadEnd} className="thread-end" />

      {unavailable && (
        <p className="warning">
          <CircleOff size={20} aria-hidden="true" />
          {t('view.unavailable')}
        </p>
      )}

      {view === 'chat' && (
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

      {draft && (
        <Composer
          draft={draft}
          taskType={taskType}
          models={models}
          model={model}
          choices={effective}
          attachments={attachments}
          notesAvailable={notesAvailable}
          running={run !== null}
          unavailable={unavailable}
          estimate={estimate}
          promptRef={prompt}
          onDraft={(change) => setDraft({ taskType, ...change })}
          onChoices={(change) => setChoices((current) => ({ ...current, ...change }))}
          onStart={() => begin()}
          onStop={stop}
        />
      )}

      {viewSamples.length > 0 && (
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
