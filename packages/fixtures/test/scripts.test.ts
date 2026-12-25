import {
  CitationSchema,
  DEMO_SAMPLES,
  DocumentPlanSchema,
  MAX_PROMPT_CHARS,
  TaskTypeSchema,
  type AnswerStage,
  type Locale,
} from '@ai-hub/contracts';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  contextSummary,
  DEMO_RESULTS,
  findScript,
  mockModels,
  samplePlanFor,
  type ScriptQuery,
} from '../src/index.ts';

const LABELS: Readonly<Record<Locale, string>> = {
  id: 'bukan keluaran model AI',
  en: 'not the output of an AI model',
};
const STAGES = ['draft', 'critique', 'synthesis'] as const satisfies readonly AnswerStage[];

/** Every variant that a task type can ask for. */
const variants = (query: Pick<ScriptQuery, 'taskType' | 'sample'>): ScriptQuery[] =>
  (['id', 'en'] as const).flatMap((locale) =>
    mockModels
      .map(({ id }) => id)
      .flatMap((modelId): ScriptQuery[] => {
        const base = { ...query, locale, modelId, stage: null };
        if (query.taskType === 'council') {
          return [false, true].flatMap((critiqueFailed) =>
            STAGES.map((stage) => ({ ...base, stage, critiqueFailed })),
          );
        }
        if (query.taskType === 'agent') {
          return (['approved', 'denied', 'expired'] as const).map((outcome) => ({
            ...base,
            outcome,
          }));
        }
        if (query.taskType === 'studio') {
          return (['image', 'video'] as const).map((outputFormat) => ({ ...base, outputFormat }));
        }
        return query.taskType === 'ask' ? [base, { ...base, stage: 'review' }] : [base];
      }),
  );

const textOf = (query: ScriptQuery): string =>
  findScript(query)
    .map((part) => (typeof part === 'string' ? part : ''))
    .join('');

const samples = Object.entries(DEMO_RESULTS).map(([sample, { taskType }]) => ({
  sample: sample as keyof typeof DEMO_RESULTS,
  taskType,
}));
const queries = [...TaskTypeSchema.options.map((taskType) => ({ taskType })), ...samples].flatMap(
  variants,
);

describe('scripted results', () => {
  it('exist for every prepared task except the one that ends with an error', () => {
    expect([...Object.keys(DEMO_RESULTS), 'insufficient_credits'].sort()).toEqual(
      [...DEMO_SAMPLES].sort(),
    );
  });

  it('say in their own language that they are samples, and are short enough', () => {
    for (const query of queries) {
      const text = textOf(query);
      expect(text).toContain(LABELS[query.locale]);
      expect(text).not.toContain(LABELS[query.locale === 'id' ? 'en' : 'id']);
      expect(text).not.toContain('undefined');
      expect(text.length).toBeLessThan(1_600);
      expect(text.length).toBeLessThan(MAX_PROMPT_CHARS);
    }
  });

  it('name no real provider or model', () => {
    const all = queries.map(textOf).join('\n');
    expect(all).not.toMatch(/openai|gpt|claude|anthropic|gemini|google|llama|mistral|deepseek/i);
  });

  it('have the same structure and numbers in both languages', () => {
    const shape = (text: string) => ({
      lines: text.split('\n').length,
      // Without separators, because Rp61.740.000 is Rp61,740,000 in English.
      digits: (text.replace(/[.,:](?=\d)/g, '').match(/\d+/g) ?? []).sort(),
    });
    for (const { sample, taskType } of samples) {
      const [first, second] = [
        variants({ sample, taskType }).filter(({ locale }) => locale === 'id'),
        variants({ sample, taskType }).filter(({ locale }) => locale === 'en'),
      ];
      for (const [index, query] of first.entries()) {
        const english = second[index];
        if (!english) throw new Error('No English variant');
        expect(shape(textOf(query)), sample).toEqual(shape(textOf(english)));
      }
    }
  });

  it('differ between all models of a comparison and between the decisions', () => {
    for (const locale of ['id', 'en'] as const) {
      const base = { locale, stage: null } as const;
      const compare = { ...base, taskType: 'compare' } as const;
      for (const sample of ['cost_comparison', undefined] as const) {
        const texts = mockModels.map(({ id }) => textOf({ ...compare, sample, modelId: id }));
        expect(new Set(texts).size).toBe(mockModels.length);
      }
      const agent = { ...base, taskType: 'agent', modelId: 'mock-model-a' } as const;
      for (const sample of ['event_form', undefined] as const) {
        const [approved, denied] = (['approved', 'denied'] as const).map((outcome) =>
          textOf({ ...agent, sample, outcome }),
        );
        expect(approved).not.toBe(denied);
      }
    }
  });

  it('say that a review is only simulated and can be wrong, whatever it reviews', () => {
    const base = { taskType: 'ask', modelId: 'mock-model-b', stage: 'review' } as const;
    for (const [locale, said] of [
      ['id', ['hanya simulasi', 'bisa salah']],
      ['en', ['only simulated', 'can be wrong']],
    ] as const) {
      const text = textOf({ ...base, locale });
      for (const part of said) expect(text).toContain(part);
      expect(textOf({ ...base, locale, sample: 'study_plan' })).toBe(text);
    }
  });

  it('give the general answer if the person chose another type of task', () => {
    const query = { locale: 'id', modelId: 'mock-model-a', stage: null, taskType: 'ask' } as const;
    expect(findScript({ ...query, sample: 'sales_report' })).toEqual(findScript(query));
    expect(findScript({ ...query, sample: 'insufficient_credits' })).toEqual(findScript(query));
  });
});

describe('sample sources', () => {
  it('follow the statement they belong to, and can never be a real page', () => {
    const ids = new Set<string>();
    for (const locale of ['id', 'en'] as const) {
      const script = findScript({
        taskType: 'research',
        sample: 'coffee_habits',
        locale,
        modelId: 'mock-model-a',
        stage: null,
      });
      const found = script.flatMap((part, index) => {
        if (typeof part === 'string') return [];
        const citation = CitationSchema.parse(part.citation);
        expect(script[index - 1]).toBe(citation.linkedClaim);
        expect(citation.sourceMode).toBe('mock');
        expect(new URL(citation.sourceUrl).hostname).toMatch(/\.example$/);
        expect(citation.excerptSha256).toBe(
          createHash('sha256').update(citation.linkedClaim).digest('hex'),
        );
        ids.add(citation.id);
        return [citation];
      });
      expect(found).toHaveLength(3);
    }
    expect(ids.size).toBe(6);
  });
});

describe('a task that creates a real file', () => {
  it.each(['id', 'en'] as const)('describes a valid file of each kind in "%s"', (locale) => {
    for (const format of ['docx', 'xlsx', 'pptx', 'pdf'] as const) {
      const plan = samplePlanFor(format, locale);
      expect(DocumentPlanSchema.parse(plan)).toEqual(plan);
      expect(plan.format).toBe(format);
      // It never pretends to be about the topic of the person.
      expect(JSON.stringify(plan)).toContain(
        locale === 'id'
          ? 'bukan jawaban atas permintaan tertentu'
          : 'not an answer to a particular request',
      );
    }
  });

  it('says what is in the file, and the demo keeps its own text', () => {
    const query = { taskType: 'create', modelId: 'mock-model-a', stage: null } as const;
    expect(textOf({ ...query, locale: 'id', makesFile: true })).toContain(
      'Berkas untuk tugas ini berisi laporan contoh dengan nama dan angka fiktif.',
    );
    expect(textOf({ ...query, locale: 'en', makesFile: true })).toContain(
      'The file of this task holds a sample report with invented names and numbers.',
    );
    expect(textOf({ ...query, locale: 'id' })).toContain('contoh tetap');
  });
});

it.each([
  ['id', 2, 1, 'menerima 2 catatan dan 1 berkas.'],
  ['id', 0, 1, 'menerima 1 berkas.'],
  ['id', 0, 0, 'tidak ada yang dipakai.'],
  ['en', 2, 1, 'was given 2 notes and 1 file.'],
  ['en', 1, 0, 'was given 1 note.'],
  ['en', 0, 3, 'was given 3 files.'],
  ['en', 0, 0, 'nothing was used.'],
] as const)('counts in "%s" %i notes and %i files', (locale, notes, files, expected) => {
  expect(contextSummary({ notes, files }, locale)).toContain(expected);
});
