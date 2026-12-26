import { WORKFLOW_LIMITS, type LocalState, type ModelDescriptor } from '@ai-hub/contracts';
import { FORMAT_LOCALE, formatTimestamp } from '@ai-hub/i18n';
import { ArrowLeft, FileText, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from './Modal.tsx';
import { ruleText } from './schedule-text.ts';
import { usePreferences } from './preferences.tsx';
import { routeHref, type Route } from './route.ts';
import type { Workflows } from './use-workflows.ts';
import { draftOf, exampleDraft, newDraft } from './workflow-draft.ts';
import { WorkflowEditor } from './WorkflowEditor.tsx';
import { RunBadge, WorkflowRunPage } from './WorkflowRunPage.tsx';
import { WorkflowStart } from './WorkflowStart.tsx';

const List = ({
  state,
  workflows,
}: {
  readonly state: LocalState;
  readonly workflows: Workflows;
}) => {
  const { t, locale } = usePreferences();
  const [deleting, setDeleting] = useState<string | null>(null);
  const lostSchedules = state.schedules.filter(({ workflowId }) => workflowId === deleting);
  const runs = state.workflowRuns.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      <h1 tabIndex={-1}>{t('nav.workflows')}</h1>
      <p className="intro">{t('workflow.intro')}</p>
      <div className="button-row">
        <a className="button" href="#workflows/new">
          <Plus size={16} aria-hidden="true" />
          {t('workflow.new')}
        </a>
        <a className="button button-secondary" href="#workflows/example">
          <FileText size={16} aria-hidden="true" />
          {t('workflow.openExample')}
        </a>
      </div>
      {Object.entries(workflows.drafts).map(([key, { title }]) => (
        <p key={key} className="warning">
          <Pencil size={20} aria-hidden="true" />
          <span>
            {t('workflow.unsaved')}
            {': '}
            <a
              href={routeHref(
                key === 'new' || key === 'example'
                  ? { view: 'workflows', page: key, id: null }
                  : { view: 'workflows', page: 'edit', id: key },
              )}
            >
              {t('workflow.continueEditing', {
                title: title.trim() === '' ? t('workflow.untitled') : title,
              })}
            </a>
          </span>
        </p>
      ))}
      <section className="panel" aria-labelledby="workflows-saved">
        <h2 id="workflows-saved">{t('workflow.saved')}</h2>
        {state.workflows.length === 0 ? (
          <p className="helper">{t('workflow.empty')}</p>
        ) : (
          <ul className="notes">
            {state.workflows.map(({ id, title, steps }) => (
              <li key={id}>
                <div>
                  <p>
                    <strong>{title}</strong>
                  </p>
                  <p className="helper">{t('workflow.steps', { count: steps.length })}</p>
                </div>
                <div className="button-row">
                  <a
                    className="button"
                    aria-label={t('workflow.openNamed', { title })}
                    href={routeHref({ view: 'workflows', page: 'start', id })}
                  >
                    {t('workflow.open')}
                  </a>
                  <a
                    className="button button-secondary button-icon"
                    aria-label={t('workflow.editNamed', { title })}
                    title={t('workflow.edit')}
                    href={routeHref({ view: 'workflows', page: 'edit', id })}
                  >
                    <Pencil size={16} aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    className="button button-secondary button-icon"
                    aria-label={t('workflow.delete', { title })}
                    onClick={() => setDeleting(id)}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {runs.length > 0 && (
        <section className="panel" aria-labelledby="workflows-runs">
          <h2 id="workflows-runs">{t('workflow.runs')}</h2>
          <p className="helper">{t('workflow.runsNote', { count: WORKFLOW_LIMITS.runs })}</p>
          <ul className="cards">
            {runs.map((run) => (
              <li key={run.id}>
                <a href={routeHref({ view: 'workflows', page: 'run', id: run.id })}>
                  <span>
                    {run.workflow.title}{' '}
                    <span className="helper">{formatTimestamp(locale, run.createdAt)}</span>
                  </span>
                  <RunBadge status={run.status} isInterrupted={workflows.isInterrupted(run)} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {deleting !== null && state.workflows.some(({ id }) => id === deleting) && (
        <ConfirmDialog
          title={t('workflow.deleteTitle')}
          body={
            <>
              <p>{t('workflow.deleteBody')}</p>
              {lostSchedules.length > 0 && (
                <p>
                  {t('schedule.withWorkflow', {
                    count: lostSchedules.length,
                    names: new Intl.ListFormat(FORMAT_LOCALE[locale]).format(
                      lostSchedules.map((schedule) => ruleText(t, locale, schedule)),
                    ),
                  })}
                </p>
              )}
            </>
          }
          cancel={t('reset.cancel')}
          confirm={t('workflow.deleteConfirm')}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setDeleting(null);
            void workflows.remove(deleting);
          }}
        />
      )}
    </>
  );
};

type WorkflowRoute = Extract<Route, { readonly view: 'workflows' }>;

export const WorkflowsPage = ({
  route: { page, id },
  state,
  models,
  workflows,
}: {
  readonly route: WorkflowRoute;
  readonly state: LocalState;
  readonly models: readonly ModelDescriptor[];
  readonly workflows: Workflows;
}) => {
  const { t } = usePreferences();
  if (page === 'list') return <List state={state} workflows={workflows} />;

  const back = (
    <p>
      <a className="back" href="#workflows">
        <ArrowLeft size={16} aria-hidden="true" />
        {t('workflow.back')}
      </a>
    </p>
  );
  const missing = (text: 'workflow.missing' | 'workflow.runMissing') => (
    <>
      {back}
      <h1 tabIndex={-1}>{t('nav.workflows')}</h1>
      <p className="warning">{t(text)}</p>
    </>
  );

  if (page === 'run') {
    const run = state.workflowRuns.find((item) => item.id === id);
    if (!run) return missing('workflow.runMissing');
    return (
      <>
        {back}
        <WorkflowRunPage
          key={run.id}
          run={run}
          state={state}
          models={models}
          workflows={workflows}
        />
      </>
    );
  }

  const stored = state.workflows.find((item) => item.id === id);
  if (page === 'start') {
    if (!stored) return missing('workflow.missing');
    return (
      <>
        {back}
        <WorkflowStart
          key={stored.id}
          workflow={stored}
          state={state}
          models={models}
          workflows={workflows}
        />
      </>
    );
  }

  const draftKey = page === 'edit' && id !== null ? id : page;
  // Changes that are not saved can outlive their workflow.
  if (page === 'edit' && !stored && !workflows.drafts[draftKey]) return missing('workflow.missing');
  const titles = {
    new: 'workflow.newTitle',
    example: 'workflow.exampleTitle',
    edit: 'workflow.editTitle',
  } as const;
  return (
    <>
      {back}
      {/* Every new step needs a model, so the list has to be there first. */}
      {models.length === 0 ? (
        <h1 tabIndex={-1}>{t(titles[page])}</h1>
      ) : (
        <WorkflowEditor
          key={`${state.epoch} ${draftKey}`}
          draftKey={draftKey}
          title={t(titles[page])}
          {...(page === 'example' && { note: t('workflow.exampleNote') })}
          initial={() =>
            stored
              ? draftOf(stored, models)
              : page === 'example'
                ? exampleDraft(t, models)
                : newDraft(models)
          }
          stored={stored}
          models={models}
          workflows={workflows}
        />
      )}
    </>
  );
};

/** On every other view, so that nobody forgets a workflow that runs or waits. */
export const WorkflowBanner = ({
  runs,
  workflows,
}: {
  readonly runs: LocalState['workflowRuns'];
  readonly workflows: Workflows;
}) => {
  const { t } = usePreferences();
  return runs
    .filter(({ finishedAt }) => finishedAt === null)
    .map((run) => {
      const { title } = run.workflow;
      return (
        <p key={run.id} className="mode-notice workflow-banner" aria-live="polite">
          <span>
            {workflows.isInterrupted(run)
              ? t('workflow.bannerInterrupted', { title })
              : run.status === 'waiting_approval'
                ? t('workflow.bannerWaiting', { title })
                : t('workflow.bannerRunning', { title })}{' '}
            <a href={routeHref({ view: 'workflows', page: 'run', id: run.id })}>
              {t('workflow.bannerOpen')}
            </a>
          </span>
        </p>
      );
    });
};
