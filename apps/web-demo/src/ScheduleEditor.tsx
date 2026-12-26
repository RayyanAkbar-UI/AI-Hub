import { WORKFLOW_LIMITS, type Schedule, type Workflow } from '@ai-hub/contracts';
import { nextTimes } from '@ai-hub/workflow';
import { CircleAlert, Save } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { navigate } from './route.ts';
import {
  needsInput,
  newScheduleDraft,
  ownTimeZone,
  PREVIEW_TIMES,
  scheduleDraftOf,
  scheduleFaultsOf,
  scheduleFaultText,
  scheduleOf,
  timingOf,
  type ScheduleDraft,
  type ScheduleFault,
} from './schedule-draft.ts';
import { momentText, weekdayName, zoneText } from './schedule-text.ts';
import { SegmentedChoice } from './Segmented.tsx';
import { useNow } from './use-now.ts';
import type { Schedules } from './use-schedules.ts';

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const INDONESIA = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;

/** The three time zones of Indonesia first, because most people here need one of them. */
const TimeZoneSelect = ({
  id,
  value,
  onChange,
}: {
  readonly id: string;
  readonly value: string;
  readonly onChange: (timeZone: string) => void;
}) => {
  const { t, locale } = usePreferences();
  const [own] = useState(ownTimeZone);
  const [all] = useState(() => Intl.supportedValuesOf('timeZone'));
  const isFirst = (zone: string): boolean =>
    zone === own || INDONESIA.some((known) => known === zone);
  const others = all.filter((zone) => !isFirst(zone));
  // A stored name can be one that this browser accepts and does not list.
  const listed = isFirst(value) || others.includes(value) ? others : [value, ...others];
  return (
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
      <optgroup label={t('schedule.zoneOwn')}>
        <option value={own}>{zoneText(locale, own)}</option>
      </optgroup>
      <optgroup label={t('schedule.zoneIndonesia')}>
        {INDONESIA.filter((zone) => zone !== own).map((zone) => (
          <option key={zone} value={zone}>
            {zoneText(locale, zone)}
          </option>
        ))}
      </optgroup>
      <optgroup label={t('schedule.zoneOther')}>
        {listed.map((zone) => (
          <option key={zone} value={zone}>
            {zone}
          </option>
        ))}
      </optgroup>
    </select>
  );
};

/** What the choices mean, before anything is stored. */
const NextTimes = ({ draft, now }: { readonly draft: ScheduleDraft; readonly now: string }) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const [own] = useState(ownTimeZone);
  const timing = timingOf(draft);
  const times = timing ? nextTimes(timing, now, PREVIEW_TIMES) : [];
  return (
    <section className="schedule-preview" aria-labelledby={id}>
      <h2 id={id}>{t('schedule.previewTitle')}</h2>
      {timing ? (
        <>
          <p className="helper">
            {t('schedule.previewZone', { zone: zoneText(locale, timing.timeZone) })}
          </p>
          {times.length === 0 ? (
            <p>{t('schedule.noNext')}</p>
          ) : (
            <ul>
              {times.map((at) => {
                const there = momentText(locale, at, timing.timeZone);
                const here = momentText(locale, at, own);
                return (
                  <li key={at}>
                    {there}
                    {here !== there && (
                      <span className="helper">{t('schedule.previewLocal', { time: here })}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : (
        <p className="helper">{t('schedule.previewWait')}</p>
      )}
    </section>
  );
};

/** Keeps what was written until it is saved or discarded, also while other views are shown. */
export const ScheduleEditor = ({
  draftKey,
  stored,
  chosenWorkflow,
  workflows,
  schedules,
}: {
  /** The schedule, or `new`. */
  readonly draftKey: string;
  /** The saved version, if there is one now. */
  readonly stored: Schedule | undefined;
  /** For a new schedule. */
  readonly chosenWorkflow: string | null;
  readonly workflows: readonly Workflow[];
  readonly schedules: Schedules;
}) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const now = useNow();
  const [start] = useState(() =>
    stored
      ? scheduleDraftOf(stored, new Date())
      : newScheduleDraft(
          (workflows.find((item) => item.id === chosenWorkflow) ?? workflows[0])?.id ?? '',
          new Date(),
        ),
  );
  const [hasTried, setHasTried] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const summary = useRef<HTMLElement>(null);
  const focusSummary = useRef(false);
  useLayoutEffect(() => {
    if (!focusSummary.current) return;
    focusSummary.current = false;
    summary.current?.focus();
  });

  const { [draftKey]: changed } = schedules.drafts;
  const draft = changed ?? start;
  const setDraft = (change: Partial<ScheduleDraft>): void =>
    schedules.setDraft(draftKey, { ...draft, ...change });
  const workflow = workflows.find((item) => item.id === draft.workflowId);
  const faults = hasTried ? scheduleFaultsOf(draft, workflow, now) : [];
  const isChangedElsewhere =
    !isSaving && draft.basedOn !== null && stored?.updatedAt !== draft.basedOn;
  const isOpen = schedules.open.some(({ scheduleId }) => scheduleId === draft.id);

  const fields = {
    workflow: `${id}-workflow`,
    input: `${id}-input`,
    date: `${id}-date`,
    days: `${id}-days`,
    time: `${id}-time`,
    past: draft.repeat === 'once' ? `${id}-date` : `${id}-time`,
    other: `${id}-workflow`,
  } as const satisfies Record<ScheduleFault, string>;
  const invalid = (...own: ScheduleFault[]): boolean => own.some((fault) => faults.includes(fault));

  const save = (): void => {
    if (isSaving) return;
    const at = new Date().toISOString();
    const schedule =
      scheduleFaultsOf(draft, workflow, at).length > 0 ? null : scheduleOf(draft, workflow, at);
    if (!schedule) {
      setHasTried(true);
      focusSummary.current = true;
      return;
    }
    setIsSaving(true);
    void schedules.save(schedule, stored).then((isStored) => {
      setIsSaving(false);
      if (!isStored) return;
      schedules.setDraft(draftKey, null);
      navigate({ view: 'schedules', page: 'list', id: null, dueAt: null });
    });
  };

  return (
    <>
      <h1 tabIndex={-1}>{t(draft.basedOn === null ? 'schedule.new' : 'schedule.edit')}</h1>
      <p className="intro">{t('schedule.never')}</p>
      {isChangedElsewhere && (
        <p className="warning">
          <CircleAlert size={20} aria-hidden="true" />
          {t('schedule.changedElsewhere')}
        </p>
      )}
      {isOpen && (
        <p className="warning">
          <CircleAlert size={20} aria-hidden="true" />
          {t('schedule.openWarning')}
        </p>
      )}
      {faults.length > 0 && (
        <section
          ref={summary}
          tabIndex={-1}
          className="warning workflow-summary"
          aria-labelledby={`${id}-faults`}
        >
          <CircleAlert size={20} aria-hidden="true" />
          <div>
            <h2 id={`${id}-faults`}>{t('schedule.faultsTitle')}</h2>
            <ul className="workflow-faults">
              {faults.map((fault) => (
                <li key={fault}>
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => document.getElementById(fields[fault])?.focus()}
                  >
                    {scheduleFaultText(t, fault)}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
      <form
        className="panel schedule-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="field">
          <label htmlFor={fields.workflow}>{t('schedule.workflow')}</label>
          <select
            id={fields.workflow}
            value={workflow ? workflow.id : ''}
            aria-invalid={invalid('workflow')}
            onChange={(event) => setDraft({ workflowId: event.target.value })}
          >
            {!workflow && <option value="">{t('schedule.faultWorkflow')}</option>}
            {workflows.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </div>
        {workflow && needsInput(workflow) && (
          <div className="field field-wide">
            <label htmlFor={fields.input}>{t('workflow.input')}</label>
            <textarea
              id={fields.input}
              rows={4}
              value={draft.input}
              maxLength={WORKFLOW_LIMITS.inputChars}
              aria-invalid={invalid('input')}
              aria-describedby={`${id}-input-hint`}
              onChange={(event) => setDraft({ input: event.target.value })}
            />
            <p id={`${id}-input-hint`} className="helper">
              {t('schedule.inputHint', { limit: WORKFLOW_LIMITS.inputChars })}
            </p>
          </div>
        )}
        <SegmentedChoice
          legend={t('schedule.repeat')}
          showLegend
          options={[
            { value: 'once', label: t('schedule.repeatOnce') },
            { value: 'daily', label: t('schedule.repeatDaily') },
            { value: 'weekly', label: t('schedule.repeatWeekly') },
          ]}
          value={draft.repeat}
          onChange={(repeat) => setDraft({ repeat })}
        />
        {draft.repeat === 'weekly' && (
          <fieldset className="file-choice">
            <legend>{t('schedule.weekdays')}</legend>
            <div className="schedule-days">
              {WEEKDAYS.map((weekday) => {
                const isChosen = draft.weekdays.includes(weekday);
                return (
                  <label key={weekday} className="checkbox">
                    <input
                      type="checkbox"
                      id={weekday === 1 ? fields.days : undefined}
                      checked={isChosen}
                      aria-invalid={invalid('days')}
                      onChange={() =>
                        setDraft({
                          weekdays: isChosen
                            ? draft.weekdays.filter((other) => other !== weekday)
                            : [...draft.weekdays, weekday],
                        })
                      }
                    />
                    {weekdayName(locale, weekday)}
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
        <div className="schedule-when">
          {draft.repeat === 'once' && (
            <div className="field">
              <label htmlFor={fields.date}>{t('schedule.date')}</label>
              <input
                type="date"
                id={fields.date}
                value={draft.date}
                max="9999-12-31"
                aria-invalid={invalid('date', 'past')}
                onChange={(event) => setDraft({ date: event.target.value })}
              />
            </div>
          )}
          <div className="field">
            <label htmlFor={fields.time}>{t('schedule.time')}</label>
            <input
              type="time"
              id={fields.time}
              value={draft.time}
              aria-invalid={invalid('time', 'past')}
              onChange={(event) => setDraft({ time: event.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-zone`}>{t('schedule.timeZone')}</label>
            <TimeZoneSelect
              id={`${id}-zone`}
              value={draft.timeZone}
              onChange={(timeZone) => setDraft({ timeZone })}
            />
          </div>
        </div>
        <NextTimes draft={draft} now={now} />
        <div className="button-row">
          <button type="submit" className="button" aria-disabled={isSaving}>
            <Save size={16} aria-hidden="true" />
            {t('schedule.save')}
          </button>
          {changed && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setIsDiscarding(true)}
            >
              {t('workflow.discard')}
            </button>
          )}
        </div>
      </form>
      {isDiscarding && (
        <ConfirmDialog
          title={t('workflow.discardTitle')}
          body={t('workflow.discardBody')}
          cancel={t('workflow.keepEditing')}
          confirm={t('workflow.discard')}
          onCancel={() => setIsDiscarding(false)}
          onConfirm={() => {
            setIsDiscarding(false);
            schedules.setDraft(draftKey, null);
            navigate({ view: 'schedules', page: 'list', id: null, dueAt: null });
          }}
        />
      )}
    </>
  );
};
