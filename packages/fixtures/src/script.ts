import type {
  AnswerStage,
  Citation,
  DemoSample,
  Locale,
  OutputFormat,
  TaskType,
} from '@ai-hub/contracts';

export type ApprovalOutcome = 'approved' | 'denied' | 'expired';

/** Text, or the source of the statement directly before it. */
export type ScriptPart = string | { readonly citation: Citation };
export type Script = readonly ScriptPart[];
export type Localized<T> = Readonly<Record<Locale, T>>;

export interface ScriptQuery {
  readonly taskType: TaskType;
  readonly sample?: DemoSample | undefined;
  readonly outputFormat?: OutputFormat | undefined;
  readonly locale: Locale;
  readonly modelId: string;
  readonly stage: AnswerStage | null;
  /** Set if the task asked for an approval. */
  readonly outcome?: ApprovalOutcome | undefined;
  /** The critique of a council failed, so the synthesis has only the draft. */
  readonly critiqueFailed?: boolean | undefined;
  /** The task creates a real file. Otherwise it delivers a prepared one. */
  readonly makesFile?: boolean | undefined;
}

/** Every scripted answer starts with this, also after it is copied out of the app. */
export const SCRIPT_LABEL: Localized<string> = {
  id: 'Contoh jawaban yang telah disiapkan, bukan keluaran model AI.\n\n',
  en: 'A prepared sample answer, not the output of an AI model.\n\n',
};

const VARIANTS = ['mock-model-a', 'mock-model-b', 'mock-model-c', 'mock-model-d'];

/** The text of one simulated model. If there are fewer texts than models, some models share one. */
export const variantFor = <T>(texts: readonly [T, ...T[]], modelId: string): T =>
  texts[Math.max(0, VARIANTS.indexOf(modelId)) % texts.length] ?? texts[0];
