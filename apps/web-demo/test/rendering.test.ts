import {
  DEMO_ACTIONS,
  DEMO_SAMPLES,
  DEMO_STAGES,
  simulatedCredits,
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
const conversation = (locale: Locale, messages: Message[], run: ActiveRun | null = null): string =>
  render(
    locale,
    createElement(Conversation, {
      state: { citations: [citation] } as unknown as LocalState,
      messages,
      models,
      run,
      canAnswerAgain: false,
      onAgain: () => undefined,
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
