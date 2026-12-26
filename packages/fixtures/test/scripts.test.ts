import {
  DEMO_SAMPLES,
  DocumentPlanSchema,
  MAX_PROMPT_CHARS,
  TaskTypeSchema,
  type AnswerStage,
  type Locale,
} from '@ai-hub/contracts';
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
          return (['image', 'video', 'audio'] as const).flatMap((outputFormat) =>
            [undefined, true].map((makesFile) => ({ ...base, outputFormat, makesFile })),
          );
        }
        return query.taskType === 'ask' ? [base, { ...base, stage: 'review' }] : [base];
      }),
  );

const textOf = findScript;

const samples = Object.entries(DEMO_RESULTS).map(([sample, { taskType }]) => ({
  sample: sample as keyof typeof DEMO_RESULTS,
  taskType,
}));
const scripted = TaskTypeSchema.exclude(['research']).options.map((taskType) => ({ taskType }));
const queries = [...scripted, ...samples].flatMap(variants);

describe('scripted results', () => {
  it('exist for every prepared task except an error and the report of the engine', () => {
    const others = ['insufficient_credits', 'coffee_habits'];
    expect([...Object.keys(DEMO_RESULTS), ...others].sort()).toEqual([...DEMO_SAMPLES].sort());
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

  describe('of media', () => {
    const base = { taskType: 'studio', modelId: 'mock-model-a', stage: null } as const;

    it('say in both languages that a video has a fixed length, if another one was asked for', () => {
      for (const sample of [undefined, 'tasting_poster'] as const) {
        for (const makesFile of [undefined, true]) {
          const query = { ...base, sample, makesFile, outputFormat: 'video' } as const;
          const media = { count: 1, seconds: 30 };
          expect(textOf({ ...query, locale: 'id', media })).toMatch(/meminta 30 detik.*6 detik/);
          expect(textOf({ ...query, locale: 'en', media })).toMatch(/for 30 seconds.*6 seconds/);
          expect(textOf({ ...query, locale: 'en', media: { count: 1, seconds: 1 } })).toContain(
            'for 1 second,',
          );
          const same = { count: 1, seconds: 6 };
          expect(textOf({ ...query, locale: 'id', media: same })).not.toContain('meminta');
        }
      }
    });

    it('describe the prepared poster only where it is delivered', () => {
      const query = { ...base, locale: 'en', sample: 'tasting_poster' } as const;
      const isPoster = (more: Partial<ScriptQuery>) =>
        textOf({ ...query, ...more }).includes('It shows a large coffee cup');
      expect(isPoster({ outputFormat: 'image' })).toBe(true);
      expect(isPoster({ outputFormat: 'image', makesFile: true })).toBe(false);
      expect(isPoster({ outputFormat: 'audio' })).toBe(false);
    });

    it('name the number of images that were made, and no difference', () => {
      const query = { ...base, outputFormat: 'image', makesFile: true, locale: 'en' } as const;
      const text = textOf({ ...query, media: { count: 3, shape: 'landscape' } });
      expect(text).toContain('The 3 images of this task');
      expect(text).not.toContain('always');
      expect(textOf(query)).toContain('The image of this task');
    });

    it('explain the signal of a sound that was made', () => {
      const query = { ...base, outputFormat: 'audio', makesFile: true } as const;
      expect(textOf({ ...query, locale: 'id' })).toContain('Tiga bunyi pendek');
      expect(textOf({ ...query, locale: 'en' })).toContain('Three short beeps');
    });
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
