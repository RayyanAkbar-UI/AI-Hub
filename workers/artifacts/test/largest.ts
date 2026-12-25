import { DOCUMENT_LIMITS as LIMITS, type DocumentPlan } from '@ai-hub/contracts';

const words = (seed: number, length: number): string =>
  Array.from({ length: Math.ceil(length / 7) }, (_, i) =>
    ((seed * 7919 + i * 104729) % 1e6).toString(36).padStart(6, 'k'),
  )
    .join(' ')
    .slice(0, length)
    .trim();

/** Plans at the limits of the contract that cost the most work, one or two for each format. */
export const largestPlans = (): [name: string, plan: DocumentPlan][] => {
  const tables = Array.from({ length: 27 }, (_, index) => ({
    type: 'table' as const,
    header: Array.from({ length: LIMITS.tableColumns }, (_unused, column) => `K${column}`),
    rows: Array.from({ length: LIMITS.tableRows }, (_unused, row) =>
      Array.from({ length: LIMITS.tableColumns }, (_cell, column) =>
        words(index + row + column, 2),
      ),
    ),
  }));
  const text = [
    ...tables,
    ...Array.from({ length: 6 }, (_, index) => ({
      type: 'paragraph' as const,
      text: words(index, 10_000),
    })),
  ];
  const sheet = (index: number) => ({
    name: `Lembar ${index}`,
    columns: Array.from({ length: 5 }, (_, column) => ({
      header: `K${column}`,
      format: 'idr' as const,
    })),
    rows: Array.from({ length: LIMITS.sheetRows }, (_, row) =>
      Array.from({ length: 5 }, (_unused, column) =>
        column === 0
          ? { type: 'number' as const, value: row * 1.1 }
          : {
              type: 'formula' as const,
              formula: {
                type: 'aggregate' as const,
                function: 'SUM' as const,
                column: column - 1,
                firstRow: 0,
                lastRow: LIMITS.sheetRows - 1,
              },
            },
      ),
    ),
  });
  const cells = {
    name: 'Teks',
    columns: Array.from({ length: 10 }, (_, column) => ({
      header: `K${column}`,
      format: 'general' as const,
    })),
    rows: Array.from({ length: LIMITS.sheetRows }, (_, row) =>
      Array.from({ length: 10 }, (_unused, column) => ({
        type: 'text' as const,
        value: words(row * 10 + column, 5),
      })),
    ),
  };
  const labels = Array.from({ length: LIMITS.chartPoints }, (_, index) => `Titik ${index}`);
  return [
    ['docx', { format: 'docx', title: 'x', blocks: text }],
    ['pdf', { format: 'pdf', title: 'x', blocks: text }],
    ['xlsx formulas', { format: 'xlsx', title: 'x', sheets: [sheet(1)] }],
    ['xlsx text', { format: 'xlsx', title: 'x', sheets: [cells] }],
    [
      'pptx charts',
      {
        format: 'pptx',
        title: 'x',
        slides: Array.from({ length: LIMITS.slides }, () => ({
          layout: 'chart' as const,
          title: 'Grafik',
          chartType: 'line' as const,
          labels,
          series: Array.from({ length: LIMITS.chartSeries }, (_, index) => ({
            name: `Seri ${index}`,
            values: labels.map((_label, point) => Math.sin(index + point) * 1e6),
          })),
        })),
      },
    ],
    [
      'pptx tables',
      {
        format: 'pptx',
        title: 'x',
        slides: Array.from({ length: 5 }, (_, slide) => ({
          layout: 'table' as const,
          title: 'Tabel',
          header: Array.from({ length: 6 }, (_unused, column) => `K${column}`),
          rows: Array.from({ length: 10 }, (_unused, row) =>
            Array.from({ length: 6 }, (_cell, column) => words(slide + row + column, 600)),
          ),
        })),
      },
    ],
  ];
};
