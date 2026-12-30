import {
  microIdr,
  simulatedCredits,
  type Artifact,
  type LocalState,
  type Message,
  type ModelDescriptor,
  type Uuid,
} from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { describe, expect, it } from 'vitest';
import {
  exportConversation,
  exportFileName,
  type ConversationExport,
} from '../src/conversation-export.ts';

const uuid = (n: number): Uuid => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CONVERSATION = uuid(1);
const at = '2026-12-26T04:00:00.000Z';

const question = (n: number, parent: number | null, text = `Tanya ${n}`): Message => ({
  id: uuid(n),
  conversationId: CONVERSATION,
  role: 'user',
  contentParts: [{ type: 'text', text }],
  createdAt: at,
  parentId: parent === null ? null : uuid(parent),
  modelId: null,
  mode: 'mock',
});
const answer = (n: number, parent: number, change: Partial<Message> = {}): Message => ({
  ...question(n, parent, `Jawab ${n}`),
  role: 'assistant',
  modelId: 'mock-model-a',
  ...change,
});
const MODELS = [
  { id: 'mock-model-a', displayName: 'Mock Model A' },
] as unknown as readonly ModelDescriptor[];

const write = (
  messages: readonly Message[],
  {
    title = 'Judul',
    locale = 'id',
    mode = 'mock',
    ...state
  }: Partial<ConversationExport['state']> & {
    title?: string;
    locale?: 'id' | 'en';
    mode?: 'mock' | 'live';
  } = {},
): string =>
  exportConversation({
    conversation: {
      id: CONVERSATION,
      projectId: null,
      title,
      mode,
      createdAt: at,
      updatedAt: at,
    },
    state: {
      messages: [...messages],
      citations: [],
      files: [],
      artifacts: [],
      instructions: [],
      notes: [],
      ...state,
    },
    models: MODELS,
    samples: [{ id: uuid(90), displayName: 'contoh.pdf' }],
    t: createTranslator(locale),
    locale,
    now: at,
  });
const headings = (text: string): string[] => {
  let fence: string | null = null;
  return text.split('\n').filter((line) => {
    const row = /^`{3,}/.exec(line)?.[0];
    if (fence === null && row) fence = row;
    else if (fence !== null && line === fence) fence = null;
    return fence === null && line.startsWith('#');
  });
};

describe('the file of one conversation', () => {
  it('says that everything is simulated and names the model of each answer', () => {
    for (const [locale, words] of [
      ['id', ['Semua jawaban di berkas ini adalah simulasi', 'Jawaban simulasi dari Mock Model A']],
      ['en', ['All answers in this file are simulated', 'Simulated answer from Mock Model A']],
    ] as const) {
      const text = write([question(2, null), answer(3, 2)], { locale });
      for (const word of words) expect(text).toContain(word);
      expect(text).toContain('```text\nJawab 3\n```');
    }
  });

  it.each(['id', 'en'] as const)(
    'names the real cost, and an unknown one as unknown (%s)',
    (locale) => {
      const t = createTranslator(locale);
      const asked = { ...question(2, null), mode: 'live' as const };
      const real = (messages: Message[]) => write(messages, { locale, mode: 'live' });
      const charge = { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(400_000) } as const;
      const known = real([asked, answer(3, 2, { mode: 'live', charge, cutOff: 'output_limit' })]);
      expect(known).toContain(t('real.exportNotice'));
      expect(known).not.toContain(t('export.simulated'));
      expect(known).toContain(t('real.exportAnswer', { model: 'Mock Model A' }));
      expect(known).toMatch(/(?:Rp|IDR)\s?0[.,]4/);
      expect(known).toContain(t('real.cutOff'));
      for (const text of [
        real([asked, answer(3, 2, { mode: 'live', ending: 'failed' })]),
        real([asked]),
      ]) {
        expect(text).toContain(t('real.costNotHere'));
        expect(text).not.toMatch(/(?:Rp|IDR)\s?\d/);
      }
    },
  );

  it('has every version of a question, each with its own answers', () => {
    const text = write([
      question(2, null),
      answer(3, 2),
      question(4, 3),
      answer(5, 4),
      question(6, null, 'Tanya lain'),
      answer(7, 6),
      question(8, 7),
      answer(9, 8, { ending: 'stopped' }),
    ]);
    expect(headings(text)).toEqual([
      '# Judul',
      '## Pertanyaan 1, versi 1 dari 2',
      '### Jawaban simulasi dari Mock Model A',
      '## Pertanyaan 2',
      '### Jawaban simulasi dari Mock Model A',
      '## Pertanyaan 1, versi 2 dari 2',
      '### Jawaban simulasi dari Mock Model A',
      '## Pertanyaan 3',
      '### Jawaban simulasi dari Mock Model A',
    ]);
    expect(text).toContain('Lanjutan dari pertanyaan 1, versi 1');
    expect(text).toContain('Lanjutan dari pertanyaan 1, versi 2');
    expect(text.match(/Jawaban ini tidak selesai/g)).toHaveLength(1);
    for (let n = 2; n < 10; n += 1) if (n !== 6) expect(text).toContain(` ${n}\n`);
  });

  it('has the cost of an answer if it is known, and claims none otherwise', () => {
    const charge = { kind: 'simulated', simulatedCredits: simulatedCredits(12) } as const;
    const messages = [question(2, null), answer(3, 2), answer(4, 2, { charge })];
    const id = write(messages);
    expect(id.match(/^Biaya: .*$/gm)).toEqual(['Biaya: 12 kredit demo']);
    expect(id.indexOf('Biaya')).toBeGreaterThan(id.indexOf('Jawab 4'));
    expect(write(messages, { locale: 'en' })).toContain('Cost: 12 demo credits');
    const free = { kind: 'simulated', simulatedCredits: simulatedCredits(0) } as const;
    expect(write([question(2, null), answer(3, 2, { charge: free })])).toContain(
      'Biaya: 0 kredit demo',
    );
    const real = { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(5) } as const;
    expect(write([question(2, null), answer(3, 2, { charge: real })])).not.toContain('Biaya');
  });

  it('keeps a question whose answer is missing', () => {
    expect(write([question(2, null)])).toContain('Tidak ada jawaban.');
  });

  it('never lets a title, a name or a text become a part of the document', () => {
    const hostile = '# Palsu\n\n![x](https://example.com/a.png) <script>alert(1)</script>\u202e';
    const fenced = `\`\`\`\`\n${hostile}\n\`\`\`\n## Pertanyaan 99`;
    const instructionId = uuid(20);
    const text = write(
      [
        question(2, null, fenced),
        answer(3, 2, {
          contentParts: [{ type: 'text', text: fenced }],
          usedContext: [
            { source: 'instruction', sourceId: instructionId, usedChars: 3, isPartial: false },
          ],
        }),
      ],
      {
        title: hostile,
        instructions: [
          {
            id: instructionId,
            title: hostile.slice(0, 60),
            text: 'isi rahasia',
            isDefault: false,
            createdAt: at,
            updatedAt: at,
          },
        ],
      },
    );
    expect(headings(text)).toHaveLength(3);
    expect(text).toContain(`\`\`\`\`\`text\n${fenced}\n\`\`\`\`\``);
    const own = text.split(fenced).join('');
    expect(own).not.toMatch(/(?<!\\)[<\]!]/);
    expect(own).not.toContain('\u202e');
    expect(own).not.toContain('isi rahasia');
  });

  it('names a note, a file or instructions only while they exist, and never what is in them', () => {
    const used = (['note', 'file', 'instruction'] as const).map((source, index) => ({
      source,
      sourceId: uuid(30 + index),
      usedChars: 5,
      isPartial: source === 'file',
    }));
    const messages = [question(2, null), answer(3, 2, { usedContext: used })];
    const stored = {
      projectId: uuid(40),
      createdAt: at,
      updatedAt: at,
    };
    const text = write(messages, {
      notes: [{ id: uuid(30), text: 'isi catatan', ...stored }],
      files: [{ id: uuid(31), displayName: 'harga.csv' }] as unknown as LocalState['files'],
      instructions: [
        {
          id: uuid(32),
          title: 'Singkat',
          text: 'isi instruksi',
          isDefault: true,
          createdAt: at,
          updatedAt: at,
        },
      ],
    });
    expect(text).toContain('- Catatan proyek\n- Berkas: harga\\.csv (hanya sebagian)');
    expect(text).toContain('- Instruksi khusus: Singkat');
    expect(text).not.toMatch(/isi (?:catatan|instruksi)/);
    const later = write(messages);
    expect(later).toContain(
      '- Catatan yang sudah dihapus\n- Berkas yang sudah dihapus (hanya sebagian)\n- Instruksi khusus yang sudah dihapus',
    );
  });

  it('names attachments, created files and sources', () => {
    const citationId = uuid(50);
    const text = write(
      [
        {
          ...question(2, null),
          contentParts: [
            { type: 'text', text: 'Tanya' },
            { type: 'attachment_ref', fileId: uuid(90) },
          ],
        },
        answer(3, 2, {
          contentParts: [
            { type: 'text', text: 'Jawab' },
            { type: 'citation_ref', citationId },
            { type: 'artifact_ref', artifactId: uuid(51) },
            { type: 'artifact_ref', artifactId: uuid(52) },
          ],
        }),
      ],
      {
        artifacts: [{ id: uuid(51), displayName: 'laporan.docx' }] as unknown as Artifact[],
        citations: [
          {
            id: citationId,
            linkedClaim: 'Klaim',
            title: 'Sumber',
            sourceUrl: 'https://contoh.invalid/a',
          },
        ] as unknown as LocalState['citations'],
      },
    );
    expect(text).toContain('Lampiran: contoh\\.pdf');
    expect(text).toContain('Jawab[1]');
    expect(text).toContain('Berkas yang dibuat: laporan\\.docx');
    expect(text).toContain('Berkas yang sudah dihapus');
    expect(text).toContain('1. Klaim · Sumber · https\\:\\/\\/contoh\\.invalid\\/a');
  });

  it('names what no one sees in a report, and leaves an ordinary answer as it is', () => {
    const text = 'Satu\u202E\nDua';
    const source = {
      url: 'https://a.example/',
      title: null,
      outcome: 'used' as const,
      reason: null,
    };
    const of = (parts: Message['contentParts']): string =>
      write([
        question(2, null),
        answer(3, 2, { contentParts: [{ type: 'text', text }, ...parts] }),
      ]);
    expect(of([{ type: 'source_check', source }])).toContain('Satu[U+202E]\nDua');
    expect(of([])).toContain(text);
  });

  it('has the pages, the passages and the log, as plain text in one line each', () => {
    const step = (index: number, change: object) => ({
      type: 'browser_step' as const,
      step: {
        index,
        action: { type: 'read' as const },
        outcome: 'done' as const,
        reason: null,
        screenshotId: null,
        ...change,
      },
    });
    const text = write(
      [
        question(2, null),
        answer(3, 2, {
          contentParts: [
            { type: 'text', text: 'Jawab' },
            { type: 'citation_ref', citationId: uuid(50) },
            {
              type: 'source_check',
              source: {
                url: 'https://a.example/',
                title: '# A\n<b>',
                outcome: 'used',
                reason: null,
              },
            },
            {
              type: 'source_check',
              source: {
                url: 'http://192.168.1.1/admin',
                title: null,
                outcome: 'blocked',
                reason: 'address_not_allowed',
              },
            },
            step(0, { action: { type: 'follow_link', target: '[x](y)\n# Z' } }),
            step(1, { action: { type: 'screenshot' }, screenshotId: uuid(51) }),
            step(2, { action: { type: 'screenshot' }, screenshotId: uuid(52) }),
            step(3, {
              action: { type: 'submit', target: 'Masuk' },
              outcome: 'blocked',
              reason: 'sensitive_action',
            }),
            { type: 'artifact_ref', artifactId: uuid(51) },
          ],
        }),
      ],
      {
        artifacts: [{ id: uuid(51), displayName: 'layar.png' }] as unknown as Artifact[],
        citations: [
          {
            id: uuid(50),
            linkedClaim: 'Klaim',
            title: 'A',
            sourceUrl: 'https://a.example/',
            excerpt: 'Bagian <i>',
          },
        ] as unknown as LocalState['citations'],
      },
    );
    expect(text).toContain(String.raw`· Kutipan: “Bagian \<i\>”`);
    expect(text).toContain(String.raw`- \# A \<b\> · https\:\/\/a\.example\/: Dipakai`);
    expect(text).toContain('Tidak dibuka · Alamat ini tidak boleh dibuka AI Hub.');
    expect(text).toContain(String.raw`1. Mengikuti tautan “\[x\]\(y\) \# Z”: Selesai`);
    expect(text).toContain(String.raw`2. Mengambil tangkapan layar: Selesai · layar\.png`);
    expect(text).toContain('3. Mengambil tangkapan layar: Selesai · Berkas yang sudah dihapus');
    expect(text).toContain('4. Mengirim formulir dengan tombol “Masuk”: Ditolak AI Hub');
    expect(text.match(/layar\\\.png/g)).toHaveLength(1);
    expect(headings(text)).toHaveLength(3);
  });

  it('leaves out every other conversation, and its name says nothing about the content', () => {
    const other = { ...question(8, null, 'Percakapan lain'), conversationId: uuid(77) };
    expect(write([question(2, null), other])).not.toContain('Percakapan lain');
    expect(exportFileName(createTranslator('id'), at)).toBe('percakapan-2026-12-26.md');
    expect(exportFileName(createTranslator('en'), at)).toBe('conversation-2026-12-26.md');
  });
});
