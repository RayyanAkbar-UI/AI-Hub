import {
  DEMO_ACTIONS,
  DEMO_SAMPLES,
  DEMO_STAGES,
  microIdr,
  simulatedCredits,
  UnavailableReasonSchema,
  type Artifact,
  type Citation,
  type LocalState,
  type Locale,
  type Message,
  type ModelDescriptor,
} from '@ai-hub/contracts';
import { catalogs, createTranslator } from '@ai-hub/i18n';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApprovalDialog } from '../src/ApprovalDialog.tsx';
import { branchOf } from '../src/branches.ts';
import { Composer } from '../src/Composer.tsx';
import { Conversation } from '../src/Conversation.tsx';
import { actionText, stageText } from '../src/demo-text.ts';
import { FilesContext } from '../src/files.ts';
import { PreferencesProvider, type PreferenceStores } from '../src/preferences.tsx';
import { newRun, type ActiveRun } from '../src/run-view.ts';

/*
 * States that the mock client cannot produce before P1-01 is merged. They are rendered here from
 * contract data. This checks what is shown, not how it looks or behaves in a browser.
 */
const uuid = (n: number): string => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-12-23T04:00:00.000Z';
const sha256 = 'a'.repeat(64);

const fixed = <T>(value: T) => ({
  get: () => value,
  set: () => undefined,
  migrate: () => undefined,
  adopt: () => undefined,
  subscribe: () => () => undefined,
});
const file: Artifact = {
  id: uuid(50),
  ownerId: null,
  jobId: null,
  displayName: 'laporan-contoh.docx',
  mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  extension: 'docx',
  sha256,
  sizeBytes: 1_234,
  storageKey: 'x',
  sourceMode: 'mock',
  createdAt: at,
  previewArtifactId: uuid(51),
};
const citation: Citation = {
  id: uuid(60),
  sourceUrl: 'https://contoh.example/sumber',
  title: 'Survei contoh',
  retrievedAt: at,
  excerptSha256: sha256,
  linkedClaim: 'Kopi susu paling sering dipilih.',
  sourceMode: 'mock',
};

const render = (locale: Locale, children: ReactNode): string => {
  // useSyncExternalStore needs a server snapshot here, so the provider gets fixed stores.
  const stores: PreferenceStores = {
    locale: fixed(locale),
    theme: fixed('dark'),
    intro: fixed('done'),
  };
  return renderToStaticMarkup(
    createElement(
      PreferencesProvider,
      { stores, children: null },
      createElement(
        FilesContext,
        {
          value: {
            samples: [file],
            download: async () => undefined,
            read: () => Promise.reject(new Error('unused')),
            isGone: () => true,
          },
        },
        children,
      ),
    ),
  );
};

const models = [
  { id: 'mock-model-a', displayName: 'Mock Model A' },
  { id: 'mock-model-b', displayName: 'Mock Model B' },
] as ModelDescriptor[];
const answer = (n: number, change: Partial<Message> = {}): Message => ({
  id: uuid(n),
  conversationId: uuid(2),
  role: 'assistant',
  contentParts: [{ type: 'text', text: `Jawaban ${n}` }],
  createdAt: at,
  parentId: uuid(1),
  modelId: 'mock-model-a',
  mode: 'mock',
  ...change,
});
const conversation = (
  locale: Locale,
  messages: Message[],
  run: ActiveRun | null = null,
  {
    chosen = null,
    edits = {},
    citations = [citation],
  }: { chosen?: string | null; edits?: Record<string, string>; citations?: Citation[] } = {},
): string =>
  render(
    locale,
    createElement(Conversation, {
      state: { citations } as unknown as LocalState,
      branch: branchOf(messages, chosen),
      storedCount: messages.length,
      models,
      run,
      canAnswerAgain: false,
      onAgain: () => undefined,
      edits,
      canEdit: true,
      canSendEdit: true,
      estimate: null,
      onEdit: () => undefined,
      onSendEdit: () => undefined,
      onVersion: () => undefined,
      liveEndRef: null,
    }),
  );

describe.each(['id', 'en'] as const)('in %s', (locale) => {
  const t = createTranslator(locale);

  it('shows compared answers side by side, with the failed one marked', () => {
    const html = conversation(locale, [
      answer(11, { runId: uuid(20) }),
      answer(12, { runId: uuid(20), modelId: 'mock-model-b', ending: 'failed' }),
    ]);
    expect(html.match(/class="comparison"/g)).toHaveLength(1);
    expect(html).toContain('Mock Model A');
    expect(html).toContain('Mock Model B');
    expect(html.split(t('history.failed'))).toHaveLength(2);
    expect(html.split(t('history.simulatedBadge')).length).toBeGreaterThanOrEqual(3);
  });

  it('keeps a real answer apart from simulated ones, and never shows its cost as nothing', () => {
    const asked = answer(1, { role: 'user', modelId: null, parentId: null, mode: 'live' });
    const real = (change: Partial<Message> = {}) =>
      conversation(locale, [asked, answer(11, { mode: 'live', modelId: 'invented', ...change })]);
    const charge = (amount: number) =>
      ({ kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(amount) }) as const;

    const known = real({ charge: charge(400_000), cutOff: 'output_limit' });
    expect(known).toContain(t('real.badge'));
    expect(known).not.toContain(t('history.simulatedBadge'));
    expect(known).toContain(t('real.cutOff'));
    expect(known).toMatch(/(?:Rp|IDR)\s?0[.,]4/);
    expect(known).not.toContain(t('real.costNotHere'));

    // Unknown, or the provider wrote nothing at all.
    for (const html of [
      real({ ending: 'failed' }),
      real({ ending: 'stopped' }),
      conversation(locale, [asked]),
    ]) {
      expect(html).toContain(t('real.costNotHere'));
      expect(html).not.toMatch(/(?:Rp|IDR)\s?\d/);
    }
    expect(conversation(locale, [answer(11)])).not.toContain(t('real.costNotHere'));
  });

  it('names the three parts of a joint answer', () => {
    const html = conversation(
      locale,
      (['draft', 'critique', 'synthesis'] as const).map((stage, n) =>
        answer(n + 11, { runId: uuid(20), stage }),
      ),
    );
    for (const stage of ['draft', 'critique', 'synthesis'] as const) {
      expect(html).toContain(t(`council.${stage}`));
    }
    expect(html).not.toContain('class="comparison"');
  });

  it('shows sources without a link, files with a label, and a denied action', () => {
    const html = conversation(locale, [
      answer(11, {
        contentParts: [
          { type: 'text', text: citation.linkedClaim },
          { type: 'citation_ref', citationId: citation.id },
          { type: 'artifact_ref', artifactId: file.id },
          { type: 'artifact_ref', artifactId: uuid(99) },
          { type: 'tool_call_result', toolCallId: uuid(7), outcome: 'denied', summary: 'S' },
        ],
      }),
    ]);
    expect(html).toMatch(/<sup>\[1\]<\/sup>/);
    expect(html).toContain(citation.sourceUrl);
    expect(html).not.toContain('href');
    for (const key of [
      'citation.note',
      'artifact.sample',
      'artifact.origin',
      'artifact.missing',
      'tool.denied',
    ] as const) {
      expect(html).toContain(t(key));
    }
    expect(html).toContain(t('artifact.preview', { name: file.displayName }));
  });

  it('names what no one sees in a report and its claims, live and stored, and keeps its lines', () => {
    const hidden = 'Satu\u200B\n\nDua\u202E <b>';
    const shown = 'Satu[U+200B]\n\nDua[U+202E] &lt;b&gt;';
    const claim = { ...citation, linkedClaim: hidden };
    const parts = [
      { type: 'citation_ref', citationId: citation.id },
      {
        type: 'source_check',
        source: { url: 'https://a.example/', title: null, outcome: 'used', reason: null },
      },
      {
        type: 'browser_step',
        step: {
          index: 0,
          action: { type: 'read' },
          outcome: 'done',
          reason: null,
          screenshotId: null,
        },
      },
    ] as const;
    for (const part of parts) {
      const stored = answer(11, { contentParts: [{ type: 'text', text: hidden }, part] });
      const html = conversation(locale, [stored], null, { citations: [claim] });
      expect(html.split(shown)).toHaveLength(part.type === 'citation_ref' ? 3 : 2);
      expect(html).not.toMatch(/[\u200B\u202E]/);
    }
    const live = (taskType: ActiveRun['taskType'], citations: Citation[]) =>
      conversation(locale, [], {
        ...newRun('mock-model-a', taskType),
        runId: uuid(20),
        answers: [
          {
            messageId: uuid(30),
            modelId: 'mock-model-a',
            stage: null,
            text: hidden,
            status: 'running',
          },
        ],
        citations,
      });
    for (const type of ['research', 'agent'] as const) {
      const html = live(type, [claim]);
      expect(html.split(shown)).toHaveLength(3);
      expect(html).not.toMatch(/[\u200B\u202E]/);
    }
    // An ordinary answer stays as it was written, such as a family emoji.
    expect(live('ask', [])).toContain('Satu\u200B\n\nDua');
  });

  it('shows progress with a step count only if it is known', () => {
    const run: ActiveRun = {
      ...newRun('mock-model-a'),
      runId: uuid(20),
      steps: [
        { kind: 'progress', stage: 'opening_page', completed: null, total: null },
        { kind: 'decision', outcome: 'approved' },
        { kind: 'progress', stage: 'a_new_code', completed: 1, total: 3 },
      ],
    };
    const html = conversation(locale, [answer(11)], run);
    expect(html).toContain(t('stage.opening_page'));
    expect(html).toContain(t('approval.approved'));
    expect(html).toContain(t('stage.other'));
    expect(html).not.toContain('a_new_code');
    expect(html.split(t('run.step', { current: 2, total: 3 }))).toHaveLength(2);
  });

  it('keeps a run below its own question if another one follows', () => {
    const question = (n: number, parentId: string | null) =>
      answer(n, { role: 'user', modelId: null, parentId });
    const messages = [question(1, null), question(2, uuid(1)), answer(11, { parentId: uuid(2) })];
    const run = (questionId: string | null): ActiveRun => ({
      ...newRun('mock-model-a'),
      runId: uuid(20),
      questionId,
      answers: [
        {
          messageId: uuid(30),
          modelId: 'mock-model-a',
          stage: null,
          text: 'Sedang ditulis',
          status: 'running',
        },
      ],
      steps: [{ kind: 'progress', stage: 'opening_page', completed: null, total: null }],
      artifacts: [file],
      citations: [citation],
    });
    const parts = [
      'Jawaban 1<',
      'Sedang ditulis',
      t('stage.opening_page'),
      file.displayName,
      citation.sourceUrl,
    ];
    const order = (questionId: string | null, last: string[]): boolean => {
      const html = conversation(locale, messages, run(questionId));
      const places = last.map((part) => html.indexOf(part));
      return places.every((place, n) => place > (places[n - 1] ?? 0));
    };
    expect(order(uuid(1), [...parts, 'Jawaban 2<', 'Jawaban 11<'])).toBe(true);
    const [first = '', ...live] = parts;
    expect(order(uuid(2), [first, 'Jawaban 2<', 'Jawaban 11<', ...live])).toBe(true);
    expect(order(null, [first, 'Jawaban 2<', 'Jawaban 11<', ...live])).toBe(true);
  });

  it('shows one version of a question and names its place among all of them', () => {
    const question = (n: number, words: string) =>
      answer(n, {
        role: 'user',
        modelId: null,
        parentId: null,
        contentParts: [{ type: 'text', text: words }],
      });
    const messages = [question(1, 'Pertama'), answer(11), question(2, 'Kedua')];
    const first = conversation(locale, messages, null, { chosen: uuid(1) });
    expect(first).toContain('Pertama');
    expect(first).toContain('Jawaban 11');
    expect(first).not.toContain('Kedua');
    expect(first).toContain(t('question.version', { current: 1, total: 2 }));
    expect(first).toContain(`role="group" aria-label="${t('question.versions')}"`);
    expect(first).toMatch(
      new RegExp(`aria-label="${t('question.previous')}"[^>]*aria-disabled="true"`),
    );
    expect(first).toMatch(
      new RegExp(`aria-label="${t('question.next')}"[^>]*aria-disabled="false"`),
    );
    // The number of stored messages includes the version that is not on the screen.
    expect(first).toContain(t('history.count', { count: 3 }));

    const editing = conversation(locale, messages, null, { edits: { [uuid(2)]: 'Ketiga' } });
    expect(editing).toContain('Ketiga');
    expect(editing).not.toContain('Kedua');
    expect(editing).toContain(t('question.editHint'));
    expect(conversation(locale, messages.slice(0, 2))).not.toContain(t('question.versions'));
  });

  describe('a model that is not available', () => {
    const composer = (modelId: string | null, isBlocked: boolean): string =>
      render(
        locale,
        createElement(Composer, {
          place: 'new',
          draft: { text: 'Halo', taskType: 'ask', modelId, editId: uuid(8) },
          taskType: 'ask',
          models: [
            ...models.map((model) => ({ ...model, enabled: true, unavailableReason: null })),
            ...UnavailableReasonSchema.options.map((reason) => ({
              ...(models[0] as ModelDescriptor),
              id: reason,
              displayName: `Model ${reason}`,
              enabled: false,
              unavailableReason: reason,
            })),
          ],
          modelId,
          isBlocked,
          choices: {
            second: null,
            critique: null,
            synthesis: null,
            format: null,
            attachmentId: null,
            useNotes: false,
          },
          attachments: [],
          notesAvailable: false,
          running: false,
          unavailable: false,
          estimate: null,
          promptRef: null,
          onDraft: () => undefined,
          onChoices: () => undefined,
          onStart: () => undefined,
          onStop: () => undefined,
        }),
      );

    it('is listed with its reason and cannot be chosen', () => {
      const html = composer('mock-model-a', false);
      for (const reason of UnavailableReasonSchema.options) {
        const name = t('composer.modelUnavailable', {
          name: `Model ${reason}`,
          reason: t(`model.${reason}`),
        });
        expect(t(`model.${reason}`)).not.toContain('_');
        expect(html).toContain(`<option value="${reason}" disabled="">${name}</option>`);
      }
      expect(html).not.toContain(t('composer.modelBlocked'));
    });

    it.each(['missing_price', 'removed-model'])('stays the choice and stops a start: %s', (id) => {
      const html = composer(id, true);
      expect(html).toMatch(new RegExp(`<option[^>]*value="${id}"[^>]*selected=""`));
      expect(html).toContain(t('composer.modelBlocked'));
      expect(html).toMatch(/<button type="submit"[^>]*disabled=""/);
      if (id === 'removed-model') expect(html).toContain(t('model.unlisted'));
    });
  });

  it('names action, destination, cost and time limit before an approval', () => {
    const html = render(
      locale,
      createElement(ApprovalDialog, {
        approval: {
          toolCallId: uuid(5),
          action: 'Submit the form',
          actionCode: 'submit_sample_form',
          destination: 'https://contoh.example/daftar',
          worstCaseCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(5) },
          expiresAt: at,
        },
        onDecide: () => undefined,
        onStop: () => undefined,
      }),
    );
    expect(html).toContain(t('action.submit_sample_form'));
    expect(html).toContain('https://contoh.example/daftar');
    expect(html).toContain(t('approval.costValue', { credits: 5 }));
    expect(html).toContain('23');
    // The first button gets the focus.
    expect(html.indexOf(t('approval.deny'))).toBeLessThan(html.indexOf(t('approval.approve')));
  });

  it('has its own text for every demo code', () => {
    const stages = DEMO_STAGES.map((stage) => stageText(t, stage));
    expect(new Set([...stages, t('stage.other')]).size).toBe(DEMO_STAGES.length + 1);
    for (const action of DEMO_ACTIONS) expect(actionText(t, 'raw', action)).not.toBe('raw');
    expect(actionText(t, 'raw', 'unknown_code')).toBe('raw');
    for (const sample of DEMO_SAMPLES) expect(catalogs[locale][`sample.${sample}`]).toBeTruthy();
  });
});
