import type { DocumentPlan, Locale, RenderRequest } from '@ai-hub/contracts';

type Blocks = Extract<DocumentPlan, { format: 'docx' }>['blocks'];
type Sheets = Extract<DocumentPlan, { format: 'xlsx' }>['sheets'];
type Slides = Extract<DocumentPlan, { format: 'pptx' }>['slides'];

/** Looks like code, a formula, a link or a path, and has to stay text in every file. */
export const HOSTILE = [
  '=HYPERLINK("https://example.com","x")',
  '+1+1',
  '-2',
  '@SUM(A1)',
  '</w:t><script>alert(1)</script>',
  ']]> & <!ENTITY x SYSTEM "file:///etc/passwd">',
  '..\\..\\windows\\system32 ../../etc/passwd',
  '_x0041_ stays',
  ') Tj ET /JavaScript (x)',
] as const;

const TEXTS = {
  id: {
    title: 'Laporan Penjualan Kedai Kopi',
    summary: 'Ringkasan',
    paragraph:
      'Penjualan bulan November mencapai Rp61.740.000 dan naik 5,0% dari bulan sebelumnya. Kedai menjual 3.240 item. Kopi susu tetap menjadi produk terlaris, sementara penjualan roti naik karena paket sarapan yang baru.',
    footnote: 'Semua angka dalam contoh ini fiktif dan hanya menunjukkan cara kerja berkas.',
    next: 'Langkah berikutnya',
    items: [
      'Tambah stok kopi susu untuk akhir pekan',
      'Uji paket sarapan selama dua minggu',
      'Bandingkan hasil dengan bulan Desember',
    ],
    details: 'Rincian produk',
    header: ['Produk', 'Terjual', 'Harga', 'Pendapatan'],
    products: ['Kopi Susu', 'Latte', 'Americano', 'Roti Bakar', 'Teh Tarik'],
    week: 'Minggu',
    date: 'Tanggal',
    income: 'Pendapatan',
    target: 'Target',
    share: 'Bagian',
    total: 'Total',
    average: 'Rata-rata',
    weekly: 'Pendapatan mingguan',
    notes: 'Mulai dengan hasil utama.\nLalu jelaskan paket sarapan.',
    symbols: 'Tanda khusus: ≤ ≥ → ✓ √ € ½ é ế Ω Ж',
  },
  en: {
    title: 'Coffee Shop Sales Report',
    summary: 'Summary',
    paragraph:
      'Sales in November reached IDR 61,740,000, up 5.0% from the month before. The shop sold 3,240 items. Milk coffee is still the best-selling product, while sales of toast grew because of the new breakfast set.',
    footnote: 'All numbers in this example are made up and only show how the file works.',
    next: 'Next steps',
    items: [
      'Stock more milk coffee for the weekend',
      'Test the breakfast set for two weeks',
      'Compare the result with December',
    ],
    details: 'Product details',
    header: ['Product', 'Sold', 'Price', 'Income'],
    products: ['Milk Coffee', 'Latte', 'Americano', 'Toast', 'Milk Tea'],
    week: 'Week',
    date: 'Date',
    income: 'Income',
    target: 'Target',
    share: 'Share',
    total: 'Total',
    average: 'Average',
    weekly: 'Weekly income',
    notes: 'Begin with the main result.\nThen explain the breakfast set.',
    symbols: 'Special signs: ≤ ≥ → ✓ √ € ½ é ế Ω Ж',
  },
} as const;

const SOLD = [1240, 540, 620, 460, 380];
const PRICES = [18_000, 25_000, 20_000, 17_000, 15_000];
const WEEKS = [14_210_000, 15_060_000, 15_480_000, 16_990_000];

export const exampleBlocks = (locale: Locale): Blocks => {
  const t = TEXTS[locale];
  const amount = new Intl.NumberFormat(locale === 'id' ? 'id-ID' : 'en-US');
  return [
    { type: 'heading', level: 1, text: t.summary },
    { type: 'paragraph', text: t.paragraph, footnote: t.footnote },
    { type: 'heading', level: 2, text: t.next },
    { type: 'list', isNumbered: true, items: [...t.items] },
    { type: 'list', isNumbered: false, items: [...t.items] },
    { type: 'heading', level: 3, text: t.details },
    {
      type: 'table',
      header: [...t.header],
      rows: t.products.map((product, index) => [
        product,
        amount.format(SOLD[index] ?? 0),
        amount.format(PRICES[index] ?? 0),
        amount.format((SOLD[index] ?? 0) * (PRICES[index] ?? 0)),
      ]),
    },
    { type: 'paragraph', text: t.symbols },
    { type: 'page_break' },
    { type: 'paragraph', text: `${t.paragraph}\n\t${t.paragraph}` },
  ];
};

export const exampleSheets = (locale: Locale): Sheets => {
  const t = TEXTS[locale];
  return [
    {
      name: t.details,
      columns: [
        { header: t.header[0], format: 'general' },
        { header: t.header[1], format: 'integer' },
        { header: t.header[2], format: 'idr' },
        { header: t.header[3], format: 'idr' },
        { header: t.share, format: 'percent' },
      ],
      rows: [
        ...t.products.map((product, row): Sheets[number]['rows'][number] => [
          { type: 'text', value: product },
          { type: 'number', value: SOLD[row] ?? 0 },
          { type: 'number', value: PRICES[row] ?? 0 },
          {
            type: 'formula',
            formula: {
              type: 'arithmetic',
              operator: '*',
              left: { column: 1, row },
              right: { column: 2, row },
            },
          },
          {
            type: 'formula',
            formula: {
              type: 'arithmetic',
              operator: '/',
              left: { column: 3, row },
              right: { column: 3, row: 5 },
            },
          },
        ]),
        [
          { type: 'text', value: t.total },
          {
            type: 'formula',
            formula: { type: 'aggregate', function: 'SUM', column: 1, firstRow: 0, lastRow: 4 },
          },
          { type: 'empty' },
          {
            type: 'formula',
            formula: { type: 'aggregate', function: 'SUM', column: 3, firstRow: 0, lastRow: 4 },
          },
          { type: 'empty' },
        ],
      ],
      chart: {
        type: 'pie',
        title: t.header[3],
        labelColumn: 0,
        valueColumns: [3],
        firstRow: 0,
        lastRow: 4,
      },
    },
    {
      name: `${t.week} '26`,
      columns: [
        { header: t.date, format: 'date' },
        { header: t.income, format: 'idr' },
        { header: t.target, format: 'idr' },
      ],
      rows: WEEKS.map((income, index) => [
        { type: 'date', value: `2026-11-${String(index * 7 + 2).padStart(2, '0')}` },
        { type: 'number', value: income },
        { type: 'number', value: 15_000_000 },
      ]),
      chart: {
        type: 'bar',
        title: t.weekly,
        labelColumn: 0,
        valueColumns: [1, 2],
        firstRow: 0,
        lastRow: 3,
      },
    },
  ];
};

export const exampleSlides = (locale: Locale): Slides => {
  const t = TEXTS[locale];
  const labels = WEEKS.map((_, index) => `${t.week} ${index + 1}`);
  const series = [
    { name: t.income, values: WEEKS },
    { name: t.target, values: WEEKS.map(() => 15_000_000) },
  ];
  return [
    { layout: 'title', title: t.title, subtitle: 'November 2026', notes: t.notes },
    { layout: 'bullets', title: t.next, bullets: [...t.items], notes: t.notes },
    {
      layout: 'table',
      title: t.details,
      header: [t.header[0], t.header[1]],
      rows: t.products.map((product, index) => [product, String(SOLD[index])]),
    },
    { layout: 'chart', title: t.weekly, chartType: 'bar', labels, series },
    { layout: 'chart', title: t.weekly, chartType: 'line', labels, series },
    {
      layout: 'chart',
      title: t.share,
      chartType: 'pie',
      labels: [...t.products],
      series: [{ name: t.header[1], values: SOLD }],
    },
  ];
};

export const examplePlan = (format: DocumentPlan['format'], locale: Locale): DocumentPlan => {
  const { title } = TEXTS[locale];
  switch (format) {
    case 'xlsx':
      return { format, title, sheets: exampleSheets(locale) };
    case 'pptx':
      return { format, title, slides: exampleSlides(locale) };
    default:
      return { format, title, blocks: exampleBlocks(locale) };
  }
};

export const requestFor = (plan: DocumentPlan, locale: Locale = 'id'): RenderRequest => ({
  plan,
  locale,
  sourceMode: 'mock',
  createdAt: '2026-12-25T04:00:00.000Z',
});

const LONG_WORD = 'Pertanggungjawabankeuangan'.repeat(8).slice(0, 200);
const words = (length: number): string =>
  'kata panjang untuk mengisi sel '.repeat(40).slice(0, length).trim();

/** Everything as long as the contract allows. For looking at the result, not for its speed. */
export const crowdedPlan = (format: DocumentPlan['format']): DocumentPlan => {
  const title = LONG_WORD;
  const table = (columns: number, rows: number, length: number) => ({
    header: Array.from({ length: columns }, (_, index) =>
      index === 0 ? LONG_WORD.slice(0, 60) : `Kolom ${index + 1}`,
    ),
    rows: Array.from({ length: rows }, (_, row) =>
      Array.from({ length: columns }, (_unused, column) =>
        column === 1 ? words(length) : `${row + 1}.${column + 1}`,
      ),
    ),
  });
  switch (format) {
    case 'pptx':
      return {
        format,
        title,
        slides: [
          { layout: 'title', title: words(120), subtitle: words(200) },
          { layout: 'title', title: LONG_WORD.slice(0, 120), subtitle: LONG_WORD },
          {
            layout: 'bullets',
            title: words(120),
            bullets: Array.from({ length: 8 }, () => words(200)),
          },
          { layout: 'table', title: words(120), ...table(6, 10, 1000) },
          { layout: 'table', title: 'Baris', ...table(6, 10, 60) },
          {
            layout: 'chart',
            title: words(120),
            chartType: 'line',
            labels: Array.from({ length: 24 }, (_, index) => `${index + 1} ${words(50)}`),
            series: Array.from({ length: 6 }, (_, index) => ({
              name: `${index + 1} ${words(50)}`,
              values: Array.from(
                { length: 24 },
                (_unused, point) => Math.sin(point + index) * 1000,
              ),
            })),
          },
          {
            layout: 'chart',
            title: 'Pai',
            chartType: 'pie',
            labels: Array.from({ length: 24 }, (_, index) => `Bagian ${index + 1}`),
            series: [
              { name: 'Nilai', values: Array.from({ length: 24 }, (_, index) => index + 1) },
            ],
          },
        ],
      };
    case 'xlsx':
      return {
        format,
        title,
        sheets: [
          {
            name: 'Panjang',
            columns: [
              { header: LONG_WORD, format: 'general' },
              { header: words(200), format: 'idr' },
              { header: 'Tanggal', format: 'date' },
            ],
            rows: [
              [
                { type: 'text', value: words(1000) },
                { type: 'number', value: 123_456_789_012_345 },
                { type: 'date', value: '1899-12-31' },
              ],
              [
                { type: 'text', value: LONG_WORD },
                { type: 'number', value: -1.5e200 },
                { type: 'date', value: '9999-12-31' },
              ],
            ],
          },
        ],
      };
    default:
      return {
        format,
        title,
        blocks: [
          { type: 'heading', level: 1, text: words(300) },
          { type: 'paragraph', text: `${LONG_WORD} ${words(1000)}`, footnote: words(1000) },
          { type: 'table', ...table(12, 8, 1000) },
          { type: 'table', ...table(3, 60, 300) },
          { type: 'list', isNumbered: true, items: Array.from({ length: 100 }, () => words(150)) },
          ...Array.from({ length: 12 }, () => ({
            type: 'paragraph' as const,
            text: words(500),
            footnote: words(900),
          })),
          { type: 'paragraph', text: 'Tanpa huruf: 中文 😀 שלום' },
        ],
      };
  }
};
