import type { DocumentPlan, Formula, Locale, SheetCell } from '@ai-hub/contracts';
import type { Localized } from './script.ts';

/*
 * What the simulated model describes for every "create" task: the fictional sales report that the
 * prepared sample files show too. It never follows the request, and says so.
 */

const PRODUCTS: readonly (readonly [name: string, units: number, price: number])[] = [
  ['Kopi Susu Arunika', 1_240, 18_000],
  ['Latte', 540, 25_000],
  ['Americano', 620, 20_000],
  ['Roti Bakar', 460, 17_000],
  ['Teh Tarik', 380, 15_000],
];
const WEEKS = [14_210_000, 15_060_000, 15_480_000, 16_990_000] as const;
const PREVIOUS = 58_800_000;
const TOTAL = PRODUCTS.reduce((sum, [, units, price]) => sum + units * price, 0);
const UNITS = PRODUCTS.reduce((sum, [, units]) => sum + units, 0);
const MILLION = 1_000_000;

interface Texts {
  readonly title: string;
  readonly notice: string;
  readonly subtitle: string;
  readonly summary: string;
  readonly summaryText: string;
  readonly products: string;
  readonly weeks: string;
  readonly week: string;
  readonly columns: readonly [string, string, string, string, string];
  readonly total: string;
  readonly item: string;
  readonly value: string;
  readonly previous: string;
  readonly change: string;
  readonly units: string;
  readonly millions: string;
  readonly next: string;
  readonly advice: readonly string[];
  readonly findings: readonly string[];
  readonly sheets: readonly [string, string, string];
  readonly productsHeadline: string;
  readonly weeksHeadline: string;
}

const TEXTS: Localized<Texts> = {
  id: {
    title: 'Contoh laporan penjualan bulanan',
    notice:
      'Isi berkas ini adalah contoh yang telah disiapkan, bukan jawaban atas permintaan tertentu. Nama kedai dan semua angka fiktif.',
    subtitle: 'Kedai Kopi Arunika, November 2026. Nama dan angka fiktif.',
    summary: 'Ringkasan',
    summaryText:
      'Penjualan November mencapai Rp61.740.000, naik 5,0% dari Oktober (Rp58.800.000). Kedai menjual 3.240 item. Kopi Susu Arunika adalah produk terlaris, dengan 36,2% dari penjualan.',
    products: 'Penjualan per produk',
    weeks: 'Penjualan per minggu',
    week: 'Minggu',
    columns: ['Produk', 'Terjual', 'Harga (Rp)', 'Penjualan (Rp)', 'Porsi'],
    total: 'Total',
    item: 'Keterangan',
    value: 'Nilai',
    previous: 'Oktober 2026',
    change: 'Perubahan',
    units: 'Item terjual',
    millions: 'Penjualan dalam juta rupiah',
    next: 'Saran untuk Desember',
    advice: [
      'Siapkan stok susu lebih banyak untuk minggu ke-4, minggu paling ramai.',
      'Coba paket Latte dengan Roti Bakar untuk menaikkan penjualan makanan.',
      'Catat penjualan per jam agar jadwal karyawan sesuai dengan jam ramai.',
    ],
    findings: [
      'Total penjualan: Rp61.740.000',
      'Dibanding Oktober: naik 5,0%',
      'Item terjual: 3.240',
    ],
    sheets: ['Ringkasan', 'Produk', 'Minggu'],
    productsHeadline: 'Sepertiga penjualan berasal dari Kopi Susu Arunika',
    weeksHeadline: 'Penjualan naik setiap minggu, tertinggi di minggu ke-4',
  },
  en: {
    title: 'Sample monthly sales report',
    notice:
      'The content of this file is a prepared sample and not an answer to a particular request. The shop and all numbers are invented.',
    subtitle: 'Kedai Kopi Arunika, November 2026. Invented names and numbers.',
    summary: 'Summary',
    summaryText:
      'Sales in November reached Rp61,740,000, up 5.0% from October (Rp58,800,000). The shop sold 3,240 items. Kopi Susu Arunika was the best seller, with 36.2% of sales.',
    products: 'Sales by product',
    weeks: 'Sales by week',
    week: 'Week',
    columns: ['Product', 'Sold', 'Price (Rp)', 'Sales (Rp)', 'Share'],
    total: 'Total',
    item: 'Item',
    value: 'Value',
    previous: 'October 2026',
    change: 'Change',
    units: 'Items sold',
    millions: 'Sales in millions of rupiah',
    next: 'Suggestions for December',
    advice: [
      'Stock more milk for week 4, the busiest week.',
      'Try a set of Latte and Roti Bakar to raise food sales.',
      'Record sales by hour, so that staff schedules match the busy hours.',
    ],
    findings: ['Total sales: Rp61,740,000', 'Compared with October: up 5.0%', 'Items sold: 3,240'],
    sheets: ['Summary', 'Products', 'Weeks'],
    productsHeadline: 'A third of sales came from Kopi Susu Arunika',
    weeksHeadline: 'Sales rose every week and were highest in week 4',
  },
};

const numberIn = (locale: Locale) => {
  const language = locale === 'id' ? 'id-ID' : 'en-US';
  const digits = { minimumFractionDigits: 1, maximumFractionDigits: 1 };
  return {
    whole: (value: number): string => value.toLocaleString(language),
    percent: (value: number): string =>
      value.toLocaleString(language, { style: 'percent', ...digits }),
  };
};

type Blocks = Extract<DocumentPlan, { format: 'docx' }>['blocks'];

const reportBlocks = (texts: Texts, locale: Locale): Blocks => {
  const { whole, percent } = numberIn(locale);
  const heading = (text: string): Blocks[number] => ({ type: 'heading', level: 1, text });
  return [
    { type: 'paragraph', text: texts.notice },
    heading(texts.summary),
    { type: 'paragraph', text: texts.summaryText },
    heading(texts.products),
    {
      type: 'table',
      header: [...texts.columns],
      rows: [
        ...PRODUCTS.map(([name, units, price]) => [
          name,
          whole(units),
          whole(price),
          whole(units * price),
          percent((units * price) / TOTAL),
        ]),
        [texts.total, whole(UNITS), '', whole(TOTAL), percent(1)],
      ],
    },
    heading(texts.weeks),
    {
      type: 'table',
      header: [texts.week, texts.columns[3]],
      rows: [
        ...WEEKS.map((sales, index) => [String(index + 1), whole(sales)]),
        [texts.total, whole(TOTAL)],
      ],
    },
    heading(texts.next),
    { type: 'list', isNumbered: false, items: [...texts.advice] },
  ];
};

const text = (value: string): SheetCell => ({ type: 'text', value });
const number = (value: number): SheetCell => ({ type: 'number', value });
const EMPTY: SheetCell = { type: 'empty' };
const calculate = (formula: Formula): SheetCell => ({ type: 'formula', formula });
const at = (column: number, row: number) => ({ column, row });
const sumOf = (column: number, rows: number): SheetCell =>
  calculate({ type: 'aggregate', function: 'SUM', column, firstRow: 0, lastRow: rows - 1 });

const workbook = (texts: Texts): DocumentPlan => {
  const [summary, products, weeks] = texts.sheets;
  const [product, sold, price, sales, share] = texts.columns;
  const last = PRODUCTS.length;
  return {
    format: 'xlsx',
    title: texts.title,
    sheets: [
      {
        name: summary,
        columns: [
          { header: texts.item, format: 'general' },
          { header: texts.value, format: 'integer' },
          { header: '%', format: 'percent' },
        ],
        rows: [
          [text(sales), number(TOTAL), EMPTY],
          [text(texts.previous), number(PREVIOUS), EMPTY],
          [
            text(texts.change),
            calculate({ type: 'arithmetic', operator: '-', left: at(1, 0), right: at(1, 1) }),
            calculate({ type: 'arithmetic', operator: '/', left: at(1, 2), right: at(1, 1) }),
          ],
          [text(texts.units), number(UNITS), EMPTY],
          [text(texts.notice), EMPTY, EMPTY],
        ],
      },
      {
        name: products,
        columns: [
          { header: product, format: 'general' },
          { header: sold, format: 'integer' },
          { header: price, format: 'integer' },
          { header: sales, format: 'integer' },
          { header: share, format: 'percent' },
        ],
        rows: [
          ...PRODUCTS.map(([name, units, cost], row) => [
            text(name),
            number(units),
            number(cost),
            calculate({ type: 'arithmetic', operator: '*', left: at(1, row), right: at(2, row) }),
            calculate({ type: 'arithmetic', operator: '/', left: at(3, row), right: at(3, last) }),
          ]),
          [text(texts.total), sumOf(1, last), EMPTY, sumOf(3, last), sumOf(4, last)],
        ],
        chart: {
          type: 'bar',
          title: texts.products,
          labelColumn: 0,
          valueColumns: [3],
          firstRow: 0,
          lastRow: last - 1,
        },
      },
      {
        name: weeks,
        columns: [
          { header: texts.week, format: 'general' },
          { header: sales, format: 'integer' },
        ],
        rows: [
          ...WEEKS.map((amount, index) => [text(String(index + 1)), number(amount)]),
          [text(texts.total), sumOf(1, WEEKS.length)],
        ],
        chart: {
          type: 'bar',
          title: texts.weeks,
          labelColumn: 0,
          valueColumns: [1],
          firstRow: 0,
          lastRow: WEEKS.length - 1,
        },
      },
    ],
  };
};

const slides = (texts: Texts): DocumentPlan => {
  const chart = (title: string, labels: string[], values: number[]) => ({
    layout: 'chart' as const,
    title,
    chartType: 'bar' as const,
    labels,
    series: [{ name: texts.millions, values: values.map((value) => value / MILLION) }],
  });
  return {
    format: 'pptx',
    title: texts.title,
    slides: [
      { layout: 'title', title: texts.title, subtitle: texts.subtitle, notes: texts.notice },
      { layout: 'bullets', title: texts.summary, bullets: [...texts.findings] },
      chart(
        texts.productsHeadline,
        PRODUCTS.map(([name]) => name),
        PRODUCTS.map(([, units, price]) => units * price),
      ),
      chart(
        texts.weeksHeadline,
        WEEKS.map((_, index) => `${texts.week} ${index + 1}`),
        [...WEEKS],
      ),
      { layout: 'bullets', title: texts.next, bullets: [...texts.advice] },
    ],
  };
};

/** A new object for each call, in the language of the answer. */
export const samplePlanFor = (format: DocumentPlan['format'], locale: Locale): DocumentPlan => {
  const texts = TEXTS[locale];
  if (format === 'xlsx') return workbook(texts);
  if (format === 'pptx') return slides(texts);
  return { format, title: texts.title, blocks: reportBlocks(texts, locale) };
};
