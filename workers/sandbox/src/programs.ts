/**
 * The prepared programs. A caller names one of them, and nobody can send code of their own. Each
 * runs inside the engine and knows only `inputNames`, `readText`, `writeText` and `print`.
 */
export const PROGRAMS: ReadonlyMap<string, string> = new Map([
  [
    'summarize-csv',
    `
const summary = [['file', 'column', 'count', 'sum']];
for (const name of inputNames) {
  const [header, ...rows] = readText(name).trim().split(/\\r?\\n/).map((line) => line.split(','));
  header.forEach((title, column) => {
    const numbers = rows.map((row) => Number(row[column])).filter((value) => Number.isFinite(value));
    if (numbers.length === 0) return;
    const sum = numbers.reduce((total, value) => total + value, 0);
    summary.push([name, title, numbers.length, sum]);
  });
}
writeText('summary.csv', summary.map((row) => row.join(',')).join('\\n') + '\\n');
print(String(summary.length - 1));
`,
  ],
]);
