import {
  SCHEDULE_LIMITS,
  type LocalState,
  type ModelDescriptor,
  type Occurrence,
  type Schedule,
} from '@ai-hub/contracts';
import { lastDueTime, MISSED_LIMIT, nextTimes, type OpenTime } from '@ai-hub/workflow';
import {
  ArrowLeft,
  CircleAlert,
  CircleDashed,
  CirclePlay,
  CircleSlash,
  Info,
  ListChecks,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { routeHref, type Route } from './route.ts';
import { momentText, ruleText, scheduleName, zoneText } from './schedule-text.ts';
import { ScheduleEditor } from './ScheduleEditor.tsx';
import { useNow } from './use-now.ts';
import type { Schedules } from './use-schedules.ts';
import type { Workflows } from './use-workflows.ts';
import { WorkflowStart } from './WorkflowStart.tsx';

type ScheduleRoute = Extract<Route, { readonly view: 'schedules' }>;

const dueHref = ({ scheduleId, dueAt }: OpenTime): string =>
  routeHref({ view: 'schedules', page: 'due', id: scheduleId, dueAt: Date.parse(dueAt) });

/** The question is gone with its button, so the focus goes to the title. It is never taken away. */
const keepFocus = (button: HTMLElement): void => {
  const { activeElement } = document;
  if (activeElement === button || activeElement === document.body) {
    document.querySelector<HTMLElement>('main h1')?.focus();
  }
};

/** Leads to the cost, or skips this one time. Nothing starts here. */
const Answers = ({
  time,
  schedule,
  title,
  schedules,
}: {
  readonly time: OpenTime;
  readonly schedule: Schedule;
  readonly title: string;
  readonly schedules: Schedules;
}) => {
  const { t, locale } = usePreferences();
  const [isBusy, setIsBusy] = useState(false);
  const name = { title, time: momentText(locale, time.dueAt, schedule.timeZone) };
  return (
    <div className="button-row">
      <a className="button" href={dueHref(time)} aria-label={t('schedule.runNamed', name)}>
        <ListChecks size={16} aria-hidden="true" />
        {t('schedule.run')}
      </a>
      <button
        type="button"
        className="button button-secondary"
        aria-label={t('schedule.skipNamed', name)}
        aria-disabled={isBusy}
        onClick={({ currentTarget }) => {
          if (isBusy) return;
          setIsBusy(true);
          void schedules.skip(time).then((isSkipped) => {
            setIsBusy(false);
            if (isSkipped) keepFocus(currentTarget);
          });
        }}
      >
        {t('schedule.skip')}
      </button>
    </div>
  );
};

/** On every view. It is announced, but never takes the focus from what the person writes. */
export const ScheduleQuestions = ({
  route,
  state,
  schedules,
}: {
  readonly route: Route;
  readonly state: LocalState;
  readonly schedules: Schedules;
}) => {
  const { t, locale } = usePreferences();
  // The list and the page of one time say it themselves.
  const isListed = route.view === 'schedules' && route.page === 'list';
  const isShown = ({ scheduleId, dueAt }: OpenTime): boolean =>
    route.view === 'schedules' &&
    route.page === 'due' &&
    route.id === scheduleId &&
    route.dueAt === Date.parse(dueAt);
  const known = schedules.open.flatMap((time) => {
    if (isListed || isShown(time)) return [];
    const schedule = state.schedules.find(({ id }) => id === time.scheduleId);
    const workflow = state.workflows.find(({ id }) => id === schedule?.workflowId);
    return schedule && workflow ? [{ time, schedule, title: workflow.title }] : [];
  });
  const [first] = known;
  return (
    // Always present, so screen readers announce each change.
    <div aria-live="polite" className="schedule-questions">
      {first && (
        <div className="mode-notice">
          <Info size={20} aria-hidden="true" />
          <div>
            {known.length === 1 ? (
              <>
                <p>
                  {t('schedule.question', {
                    title: first.title,
                    time: momentText(locale, first.time.dueAt, first.schedule.timeZone),
                  })}
                </p>
                <Answers {...first} schedules={schedules} />
              </>
            ) : (
              <p>
                {t('schedule.questions', { count: known.length })}{' '}
                <a href="#schedules">{t('schedule.questionsOpen')}</a>
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const OutcomeBadge = ({ outcome }: { readonly outcome: Occurrence['outcome'] }) => {
  const { t } = usePreferences();
  const [Icon, tone, key] = (
    {
      started: [CirclePlay, 'badge-neutral', 'schedule.outcomeStarted'],
      skipped: [CircleDashed, 'badge-neutral', 'schedule.outcomeSkipped'],
      missed: [CircleSlash, 'badge-warning', 'schedule.outcomeMissed'],
    } as const
  )[outcome];
  return (
    <span className={`badge ${tone}`}>
      <Icon size={14} aria-hidden="true" />
      {t(key)}
    </span>
  );
};

/** Leads to the run of a decided time while it is still stored. */
const RunLink = ({
  occurrence: { workflowRunId },
  state,
  title,
  time,
}: {
  readonly occurrence: Occurrence;
  readonly state: LocalState;
  readonly title: string;
  readonly time: string;
}) => {
  const { t } = usePreferences();
  if (workflowRunId === null) return null;
  if (!state.workflowRuns.some(({ id }) => id === workflowRunId)) {
    return <span className="helper">{t('schedule.runGone')}</span>;
  }
  return (
    <a href={routeHref({ view: 'workflows', page: 'run', id: workflowRunId })}>
      {t('schedule.openRun', { title, time })}
    </a>
  );
};

const History = ({
  state,
  titleOf,
}: {
  readonly state: LocalState;
  readonly titleOf: (schedule: Schedule) => string;
}) => {
  const { t, locale } = usePreferences();
  const items = state.occurrences
    .flatMap((occurrence) => {
      const schedule = state.schedules.find(({ id }) => id === occurrence.scheduleId);
      return schedule ? [{ occurrence, schedule }] : [];
    })
    .toSorted((a, b) => Date.parse(b.occurrence.dueAt) - Date.parse(a.occurrence.dueAt));
  return (
    <section className="panel" aria-labelledby="schedules-history">
      <h2 id="schedules-history">{t('schedule.history')}</h2>
      {items.length === 0 ? (
        <p className="helper">{t('schedule.historyEmpty')}</p>
      ) : (
        <>
          <p className="helper">
            {t('schedule.historyNote', {
              count: SCHEDULE_LIMITS.occurrences,
              missed: MISSED_LIMIT,
            })}
          </p>
          <ul className="notes">
            {items.map(({ occurrence, schedule }) => {
              const title = titleOf(schedule);
              const time = momentText(locale, occurrence.dueAt, schedule.timeZone);
              return (
                <li key={`${schedule.id} ${occurrence.dueAt}`} className="schedule-past">
                  <div>
                    <p>
                      <strong>{title}</strong> <span className="helper">{time}</span>
                    </p>
                    <RunLink occurrence={occurrence} state={state} title={title} time={time} />
                  </div>
                  <OutcomeBadge outcome={occurrence.outcome} />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
};

const Item = ({
  schedule,
  title,
  time,
  now,
  schedules,
  onDelete,
}: {
  readonly schedule: Schedule;
  readonly title: string;
  /** The one that waits for a decision. */
  readonly time: OpenTime | undefined;
  readonly now: string;
  readonly schedules: Schedules;
  readonly onDelete: () => void;
}) => {
  const { t, locale } = usePreferences();
  const [isBusy, setIsBusy] = useState(false);
  const { id, isActive, timeZone } = schedule;
  const [next] = isActive ? nextTimes(schedule, now, 1) : [];
  const name = scheduleName(t, locale, schedule, title);
  return (
    <li className="schedule-item">
      <div className="message-meta">
        <strong>{title}</strong>
        <span className={isActive ? 'badge' : 'badge badge-neutral'}>
          {t(isActive ? 'schedule.on' : 'schedule.off')}
        </span>
        {time && <span className="badge badge-warning">{t('schedule.waiting')}</span>}
      </div>
      <p>{ruleText(t, locale, schedule)}</p>
      <p className="helper">{t('schedule.zone', { zone: zoneText(locale, timeZone) })}</p>
      {isActive && (
        <p className="helper">
          {next === undefined
            ? t('schedule.noNext')
            : t('schedule.next', { time: momentText(locale, next, timeZone) })}
        </p>
      )}
      {time && (
        <div className="suggestion">
          <p>{t('schedule.question', { title, time: momentText(locale, time.dueAt, timeZone) })}</p>
          <Answers time={time} schedule={schedule} title={title} schedules={schedules} />
          <p className="helper">{t('schedule.openWarning')}</p>
        </div>
      )}
      <div className="button-row">
        <button
          type="button"
          className="button button-secondary"
          aria-label={t(isActive ? 'schedule.turnOffNamed' : 'schedule.turnOnNamed', { name })}
          aria-disabled={isBusy}
          onClick={() => {
            if (isBusy) return;
            setIsBusy(true);
            void schedules.setActive(id, !isActive).then(() => setIsBusy(false));
          }}
        >
          {t(isActive ? 'schedule.turnOff' : 'schedule.turnOn')}
        </button>
        <a
          className="button button-secondary button-icon"
          aria-label={t('schedule.editNamed', { name })}
          title={t('schedule.edit')}
          href={routeHref({ view: 'schedules', page: 'edit', id, dueAt: null })}
        >
          <Pencil size={16} aria-hidden="true" />
        </a>
        <button
          type="button"
          className="button button-secondary button-icon"
          aria-label={t('schedule.deleteNamed', { name })}
          title={t('schedule.delete')}
          onClick={onDelete}
        >
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
};

const List = ({
  state,
  schedules,
}: {
  readonly state: LocalState;
  readonly schedules: Schedules;
}) => {
  const { t } = usePreferences();
  const now = useNow();
  const [deleting, setDeleting] = useState<string | null>(null);
  const titleOf = ({ workflowId }: Pick<Schedule, 'workflowId'>): string =>
    state.workflows.find(({ id }) => id === workflowId)?.title ?? '';
  const isFull = state.schedules.length >= SCHEDULE_LIMITS.schedules;
  return (
    <>
      <h1 tabIndex={-1}>{t('nav.schedules')}</h1>
      <p className="intro">{t('schedule.intro')}</p>
      <p className="mode-notice">
        <Info size={20} aria-hidden="true" />
        {t('schedule.never')}
      </p>
      {state.workflows.length === 0 ? (
        <>
          <p>{t('schedule.needsWorkflow')}</p>
          <div className="button-row">
            <a className="button" href="#workflows">
              {t('schedule.toWorkflows')}
            </a>
          </div>
        </>
      ) : isFull ? (
        <p className="helper">{t('schedule.limit', { count: SCHEDULE_LIMITS.schedules })}</p>
      ) : (
        <div className="button-row">
          <a className="button" href="#schedules/new">
            <Plus size={16} aria-hidden="true" />
            {t('schedule.new')}
          </a>
        </div>
      )}
      {Object.entries(schedules.drafts).map(([key, draft]) => (
        <p key={key} className="warning">
          <Pencil size={20} aria-hidden="true" />
          <span>
            {t('workflow.unsaved')}
            {': '}
            <a
              href={routeHref(
                key === 'new'
                  ? { view: 'schedules', page: 'new', id: null, dueAt: null }
                  : { view: 'schedules', page: 'edit', id: key, dueAt: null },
              )}
            >
              {t('workflow.continueEditing', {
                title: titleOf(draft) || t('schedule.new'),
              })}
            </a>
          </span>
        </p>
      ))}
      <section className="panel" aria-labelledby="schedules-saved">
        <h2 id="schedules-saved">{t('schedule.saved')}</h2>
        {state.schedules.length === 0 ? (
          <p className="helper">{t('schedule.empty')}</p>
        ) : (
          <ul className="schedule-list">
            {state.schedules.map((schedule) => (
              <Item
                key={schedule.id}
                schedule={schedule}
                title={titleOf(schedule)}
                time={schedules.open.find(({ scheduleId }) => scheduleId === schedule.id)}
                now={now}
                schedules={schedules}
                onDelete={() => setDeleting(schedule.id)}
              />
            ))}
          </ul>
        )}
      </section>
      {state.schedules.length > 0 && <History state={state} titleOf={titleOf} />}
      {deleting !== null && state.schedules.some(({ id }) => id === deleting) && (
        <ConfirmDialog
          title={t('schedule.deleteTitle')}
          body={t('schedule.deleteBody')}
          cancel={t('reset.cancel')}
          confirm={t('schedule.delete')}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setDeleting(null);
            void schedules.remove(deleting);
          }}
        />
      )}
    </>
  );
};

/** One planned time: its cost and the start, or what became of it. */
const DuePage = ({
  schedule,
  dueAt,
  state,
  models,
  workflows,
  schedules,
}: {
  readonly schedule: Schedule;
  readonly dueAt: string;
  readonly state: LocalState;
  readonly models: readonly ModelDescriptor[];
  readonly workflows: Workflows;
  readonly schedules: Schedules;
}) => {
  const { t, locale } = usePreferences();
  const now = useNow();
  const workflow = state.workflows.find(({ id }) => id === schedule.workflowId);
  const title = workflow?.title ?? '';
  const time = momentText(locale, dueAt, schedule.timeZone);
  // The rule of the store, so that a link that is opened in a new tab works there too.
  if (workflow && lastDueTime(schedule, now) === dueAt) {
    return (
      <WorkflowStart
        key={`${schedule.id} ${dueAt}`}
        workflow={workflow}
        state={state}
        models={models}
        workflows={workflows}
        planned={{ schedule, dueAt, schedules }}
      />
    );
  }
  const occurrence = state.occurrences.find(
    (item) => item.scheduleId === schedule.id && Date.parse(item.dueAt) === Date.parse(dueAt),
  );
  return (
    <>
      <h1 tabIndex={-1}>{t('workflow.startTitle', { title })}</h1>
      <p className="warning">
        <CircleAlert size={20} aria-hidden="true" />
        {t('schedule.dueClosed')}
      </p>
      <section className="panel">
        <p>
          <strong>{title}</strong> <span className="helper">{time}</span>
        </p>
        {occurrence && (
          <>
            <p>
              <OutcomeBadge outcome={occurrence.outcome} />
            </p>
            <RunLink occurrence={occurrence} state={state} title={title} time={time} />
          </>
        )}
      </section>
    </>
  );
};

export const SchedulesPage = ({
  route: { page, id, dueAt },
  state,
  models,
  workflows,
  schedules,
}: {
  readonly route: ScheduleRoute;
  readonly state: LocalState;
  readonly models: readonly ModelDescriptor[];
  readonly workflows: Workflows;
  readonly schedules: Schedules;
}) => {
  const { t } = usePreferences();
  if (page === 'list') return <List state={state} schedules={schedules} />;
  const back = (
    <p>
      <a className="back" href="#schedules">
        <ArrowLeft size={16} aria-hidden="true" />
        {t('schedule.back')}
      </a>
    </p>
  );
  const stored = state.schedules.find((item) => item.id === id);
  // Changes that are not saved can outlive their schedule.
  const isMissing =
    page !== 'new' && !stored && !(page === 'edit' && id !== null && schedules.drafts[id]);
  const moment = new Date(dueAt ?? Number.NaN);
  if (isMissing || (page === 'due' && Number.isNaN(moment.getTime()))) {
    return (
      <>
        {back}
        <h1 tabIndex={-1}>{t('nav.schedules')}</h1>
        <p className="warning">{t('schedule.missing')}</p>
      </>
    );
  }
  if (page === 'due' && stored) {
    return (
      <>
        {back}
        <DuePage
          schedule={stored}
          dueAt={moment.toISOString()}
          state={state}
          models={models}
          workflows={workflows}
          schedules={schedules}
        />
      </>
    );
  }
  const draftKey = page === 'edit' && id !== null ? id : 'new';
  return (
    <>
      {back}
      {state.workflows.length === 0 ? (
        <>
          <h1 tabIndex={-1}>{t('nav.schedules')}</h1>
          <p>{t('schedule.needsWorkflow')}</p>
          <div className="button-row">
            <a className="button" href="#workflows">
              {t('schedule.toWorkflows')}
            </a>
          </div>
        </>
      ) : (
        <ScheduleEditor
          key={`${state.epoch} ${draftKey}`}
          draftKey={draftKey}
          stored={page === 'edit' ? stored : undefined}
          chosenWorkflow={page === 'new' ? id : null}
          workflows={state.workflows}
          schedules={schedules}
        />
      )}
    </>
  );
};
