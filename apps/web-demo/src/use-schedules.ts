import {
  AiHubError,
  type AiHubClient,
  type LocalState,
  type Schedule,
  type Uuid,
} from '@ai-hub/contracts';
import { watchSchedules, type OpenTime } from '@ai-hub/workflow';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { keepOpenSince, takeOpenSince } from './open-since.ts';
import type { ScheduleDraft } from './schedule-draft.ts';
import { setEditing } from './unsaved.ts';
import type { ChangeState, SimpleNotice } from './use-workspace.ts';

export interface Schedules {
  /** What the person can decide now. It never starts by itself. */
  readonly open: readonly OpenTime[];
  /** By the schedule, or by `new`. They stay while the person looks at other views. */
  readonly drafts: Readonly<Record<string, ScheduleDraft>>;
  /** Null discards the changes. */
  readonly setDraft: (key: string, draft: ScheduleDraft | null) => void;
  /** Refused if another version than `seen` is stored, or if that one is gone. */
  readonly save: (schedule: Schedule, seen: Schedule | undefined) => Promise<boolean>;
  readonly setActive: (id: Uuid, isActive: boolean) => Promise<boolean>;
  readonly remove: (id: Uuid) => Promise<boolean>;
  readonly skip: (time: OpenTime) => Promise<boolean>;
}

/** Why the store has refused a decision. A code that is not known yet has a general text. */
export const refusalOf = ({ data }: AiHubError): SimpleNotice => {
  switch (data.details.reason) {
    case 'superseded':
      return 'schedule_superseded';
    case 'already_decided':
      return 'schedule_decided';
    case 'unknown_schedule':
    case 'unknown_workflow':
      return 'schedule_gone';
    // Only a run can be too many here. The time stays open.
    case 'too_many':
      return 'workflow_run_limit';
    default:
      return 'schedule_changed';
  }
};

const saveRefusalOf = ({ data }: AiHubError): SimpleNotice => {
  switch (data.details.reason) {
    case 'unknown_workflow':
      return 'schedule_workflow_gone';
    case 'too_many':
      return 'schedule_limit';
    default:
      return 'schedule_changed';
  }
};

/** Watches the clock for as long as the app is on the screen, whatever view it shows. */
export const useSchedules = (
  client: AiHubClient,
  state: LocalState | null,
  change: ChangeState,
): Schedules => {
  const epoch = state?.epoch;
  const [found, setFound] = useState<{
    readonly epoch: Uuid;
    readonly times: readonly OpenTime[];
  } | null>(null);
  const [stored, setStored] = useState<{
    readonly epoch: Uuid | undefined;
    readonly drafts: Schedules['drafts'];
  }>({ epoch, drafts: {} });
  // What was written for deleted data is gone with it.
  const drafts = useMemo(() => (stored.epoch === epoch ? stored.drafts : {}), [stored, epoch]);
  const isEditing = Object.keys(drafts).length > 0;
  useEffect(() => {
    setEditing('schedule', isEditing);
    return () => setEditing('schedule', false);
  }, [isEditing]);

  const store = client.schedules;
  useEffect(() => {
    if (!store || epoch === undefined) return;
    const openSince = takeOpenSince(epoch);
    const watch = watchSchedules({
      client,
      locks: navigator.locks,
      now: () => new Date(),
      openSince,
      onOpen: (times) => setFound({ epoch, times }),
    });
    const forget = keepOpenSince(epoch, openSince);
    return () => {
      forget();
      watch.close();
    };
  }, [client, store, epoch]);

  return {
    open: useMemo(() => (found && found.epoch === epoch ? found.times : []), [found, epoch]),
    drafts,
    setDraft: useCallback(
      (key, draft) =>
        setStored((current) => {
          const base = current.epoch === epoch ? current.drafts : {};
          const others = Object.entries(base).filter(([other]) => other !== key);
          return {
            epoch,
            drafts: Object.fromEntries(draft ? [...others, [key, draft]] : others),
          };
        }),
      [epoch],
    ),
    save: useCallback(
      (schedule, seen) =>
        change(
          async (now) => {
            try {
              await store?.save({ schedule, replaces: seen?.updatedAt ?? null, epoch: now });
            } catch (error) {
              // Shows what is stored now, and with it the notice of the editor.
              await client.loadState().catch(() => undefined);
              throw error;
            }
          },
          'schedule_saved',
          { INVALID_INPUT: saveRefusalOf },
        ),
      [change, client, store],
    ),
    setActive: useCallback(
      (id, isActive) =>
        change(
          async (now) => store?.setActive({ id, isActive, epoch: now }),
          isActive ? 'schedule_on' : 'schedule_off',
          { INVALID_INPUT: refusalOf },
        ),
      [change, store],
    ),
    remove: useCallback(
      (id) => change(async (now) => store?.delete({ id, epoch: now }), 'schedule_deleted'),
      [change, store],
    ),
    skip: useCallback(
      ({ scheduleId, dueAt }) =>
        change(
          async (now) =>
            store?.decide({
              occurrence: {
                scheduleId,
                dueAt,
                outcome: 'skipped',
                workflowRunId: null,
                maxCharge: null,
                decidedAt: new Date().toISOString(),
              },
              epoch: now,
            }),
          'schedule_skipped',
          { INVALID_INPUT: refusalOf },
        ),
      [change, store],
    ),
  };
};
