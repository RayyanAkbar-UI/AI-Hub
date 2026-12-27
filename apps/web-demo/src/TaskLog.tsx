import type { Artifact, BrowserPlanStep, BrowserStepResult, SourceCheck } from '@ai-hub/contracts';
import { CircleAlert, CircleCheck, CircleDashed, Hand, Info, OctagonX } from 'lucide-react';
import { useId } from 'react';
import { ArtifactReference } from './ArtifactTile.tsx';
import {
  browserActionText,
  browserReasonText,
  loggedSteps,
  sourceOutcomeText,
  sourceReasonText,
} from './browser-text.ts';
import { plainText } from './plain-text.ts';
import { usePreferences } from './preferences.tsx';

const SOURCE_ICONS = {
  used: CircleCheck,
  unused: CircleDashed,
  blocked: OctagonX,
  failed: CircleAlert,
} as const satisfies Record<SourceCheck['outcome'], unknown>;

/** Every page of a research task, also those that it could not read or was not allowed to open. */
export const CheckedSources = ({ sources }: { readonly sources: readonly SourceCheck[] }) => {
  const { t } = usePreferences();
  const id = useId();
  if (sources.length === 0) return null;
  return (
    <section className="task-log" aria-labelledby={id}>
      <p id={id} className="sources-title">
        {t('research.sources')}
      </p>
      <ul>
        {sources.map((source, index) => {
          const Icon = SOURCE_ICONS[source.outcome];
          const reason = sourceReasonText(t, source);
          return (
            <li key={index}>
              <Icon size={16} aria-hidden="true" />
              <div>
                {source.title && <p>{plainText(source.title)}</p>}
                {/* Text and not a link, because nothing is ever opened from here. */}
                <p className="mono">{plainText(source.url)}</p>
                <p className="helper">
                  <strong>{sourceOutcomeText(t, source)}</strong>
                  {reason && ` · ${reason}`}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

const STEP_ICONS = {
  done: CircleCheck,
  denied: OctagonX,
  blocked: OctagonX,
  failed: CircleAlert,
  skipped: CircleDashed,
} as const satisfies Record<BrowserStepResult['outcome'], unknown>;

/** The plan while the task runs, and then what really happened. A screenshot stands at its step. */
export const BrowserLog = ({
  plan = null,
  log,
  arrived = [],
}: {
  /** Only while the task runs. */
  readonly plan?: readonly BrowserPlanStep[] | null;
  readonly log: readonly BrowserStepResult[];
  /** Files that the running task has just delivered. */
  readonly arrived?: readonly Artifact[];
}) => {
  const { t } = usePreferences();
  const id = useId();
  const steps = loggedSteps(plan, log);
  if (steps.length === 0) return null;
  return (
    <section className="task-log" aria-labelledby={id}>
      <p id={id} className="sources-title">
        {t(plan ? 'browser.plan' : 'browser.log')}
      </p>
      <ol>
        {steps.map(({ action, needsApproval, result }, index) => {
          const Icon = result ? STEP_ICONS[result.outcome] : CircleDashed;
          const reason = result && browserReasonText(t, result);
          const file = result?.screenshotId ?? null;
          return (
            <li key={index}>
              <Icon size={16} aria-hidden="true" />
              <div>
                <p>{browserActionText(t, action)}</p>
                <p className="helper">
                  <strong>{t(`browser.${result?.outcome ?? 'planned'}`)}</strong>
                  {reason && ` · ${reason}`}
                </p>
                {!result && needsApproval && (
                  <p>
                    <span className="badge badge-warning">
                      <Hand size={14} aria-hidden="true" />
                      {t('browser.needsApproval')}
                    </span>
                  </p>
                )}
                {file !== null && (
                  <ArtifactReference id={file} arrived={arrived.find((one) => one.id === file)} />
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
};

export const ScreenshotsStay = () => {
  const { t } = usePreferences();
  return (
    <p className="mode-notice">
      <Info size={20} aria-hidden="true" />
      {t('browser.keeps')}
    </p>
  );
};
