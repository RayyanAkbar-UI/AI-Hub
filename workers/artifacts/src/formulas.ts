import type { Formula, Sheet } from '@ai-hub/contracts';
import { RenderRefusedError } from './errors.ts';
import type { Pace } from './pace.ts';

export type FormulaError = '#DIV/0!' | '#VALUE!' | '#NUM!';

/** What a cell holds after the calculation. A date is the number of its day, as in Excel. */
export type CellValue =
  | { readonly type: 'empty' }
  | { readonly type: 'text'; readonly value: string }
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'error'; readonly value: FormulaError };

const EMPTY: CellValue = { type: 'empty' };
/** The largest number a cell of Excel can hold. */
const MAX_NUMBER = 9.999_999_999_999_99e307;
const MIN_NUMBER = 2.2250738585072014e-308;
/** Excel counts a 29 February 1900 that never was, so its days are right only from March 1900. */
const FIRST_DATE = '1900-03-01';
const DAY = 86_400_000;

const numberOr = (value: number): CellValue => {
  if (Number.isNaN(value) || Math.abs(value) > MAX_NUMBER) return { type: 'error', value: '#NUM!' };
  return { type: 'number', value: Math.abs(value) < MIN_NUMBER ? 0 : value };
};

export const assertNumber = (value: number): number => {
  const checked = numberOr(value);
  if (checked.type !== 'number') {
    throw new RenderRefusedError('invalid', 'A number is too large for a spreadsheet');
  }
  return checked.value;
};

export const toSerialDate = (date: string): number | undefined =>
  date < FIRST_DATE ? undefined : Date.parse(`${date}T00:00:00Z`) / DAY + 25_569;

/** The day of a serial number, to show it as a label. */
export const fromSerialDate = (serial: number): Date => new Date((serial - 25_569) * DAY);

const aggregate = (name: string, values: readonly CellValue[]): CellValue => {
  let count = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const cell of values) {
    // COUNT passes over a fault, as in Excel. The others hand it on.
    if (cell.type === 'error' && name !== 'COUNT') return cell;
    if (cell.type !== 'number') continue;
    count += 1;
    sum += cell.value;
    min = Math.min(min, cell.value);
    max = Math.max(max, cell.value);
  }
  switch (name) {
    case 'COUNT':
      return numberOr(count);
    case 'AVERAGE':
      return count === 0 ? { type: 'error', value: '#DIV/0!' } : numberOr(sum / count);
    case 'MIN':
      return numberOr(count === 0 ? 0 : min);
    case 'MAX':
      return numberOr(count === 0 ? 0 : max);
    default:
      return numberOr(sum);
  }
};

const arithmetic = (operator: string, left: CellValue, right: CellValue): CellValue => {
  for (const side of [left, right]) {
    if (side.type === 'error') return side;
    if (side.type === 'text') return { type: 'error', value: '#VALUE!' };
  }
  const a = left.type === 'number' ? left.value : 0;
  const b = right.type === 'number' ? right.value : 0;
  switch (operator) {
    case '+':
      return numberOr(a + b);
    case '-':
      return numberOr(a - b);
    case '*':
      return numberOr(a * b);
    default:
      return b === 0 ? { type: 'error', value: '#DIV/0!' } : numberOr(a / b);
  }
};

/**
 * Calculates every cell of a sheet. It walks along the cells a formula uses without recursion, so
 * a long chain needs no deep stack, and refuses a formula that comes back to itself.
 */
export const calculateSheet = async (
  { rows, columns }: Sheet,
  pace: Pace,
): Promise<CellValue[][]> => {
  const width = columns.length;
  const known: (CellValue | undefined)[] = Array.from({ length: rows.length * width });
  const formulas = new Map<number, Formula>();
  for (const [row, cells] of rows.entries()) {
    for (const [column, cell] of cells.entries()) {
      const at = row * width + column;
      if (cell.type === 'formula') formulas.set(at, cell.formula);
      else if (cell.type === 'number') {
        known[at] = { type: 'number', value: assertNumber(cell.value) };
      } else if (cell.type === 'date') {
        const serial = toSerialDate(cell.value);
        known[at] =
          serial === undefined
            ? { type: 'text', value: cell.value }
            : { type: 'number', value: serial };
      } else known[at] = cell.type === 'empty' || cell.value === '' ? EMPTY : cell;
    }
  }

  /** The cells a formula uses, counted out when needed. A list for each would take much memory. */
  const usesOf = (formula: Formula): { length: number; at: (index: number) => number } => {
    if (formula.type === 'aggregate') {
      const first = formula.firstRow * width + formula.column;
      return {
        length: formula.lastRow - formula.firstRow + 1,
        at: (index) => first + index * width,
      };
    }
    const cells = [formula.left, formula.right]
      .filter((part) => typeof part === 'object')
      .map(({ column, row }) => row * width + column);
    return { length: cells.length, at: (index) => cells[index] ?? 0 };
  };
  const valueAt = (at: number): CellValue => known[at] ?? EMPTY;
  const side = (part: number | { readonly column: number; readonly row: number }): CellValue =>
    typeof part === 'number'
      ? { type: 'number', value: assertNumber(part) }
      : valueAt(part.row * width + part.column);

  const open = new Set<number>();
  const path: { at: number; formula: Formula; uses: ReturnType<typeof usesOf>; next: number }[] =
    [];
  const enter = (at: number): void => {
    const formula = formulas.get(at);
    if (!formula) return;
    if (open.has(at)) {
      throw new RenderRefusedError('circular_formula', 'A formula depends on itself');
    }
    open.add(at);
    path.push({ at, formula, uses: usesOf(formula), next: 0 });
  };
  for (const start of formulas.keys()) {
    if (!known[start]) enter(start);
    for (let step = path.at(-1); step; step = path.at(-1)) {
      const { at, formula, uses } = step;
      while (step.next < uses.length && known[uses.at(step.next)]) step.next += 1;
      if (step.next < uses.length) {
        enter(uses.at(step.next));
        continue;
      }
      known[at] =
        formula.type === 'aggregate'
          ? aggregate(
              formula.function,
              Array.from({ length: uses.length }, (_, index) => valueAt(uses.at(index))),
            )
          : arithmetic(formula.operator, side(formula.left), side(formula.right));
      open.delete(at);
      path.pop();
      await pace.step(uses.length + 1);
    }
  }
  return rows.map((_, row) =>
    Array.from({ length: width }, (_unused, column) => valueAt(row * width + column)),
  );
};

/** A, B, … Z, AA, AB … */
export const columnName = (column: number): string =>
  (column >= 26 ? columnName(Math.floor(column / 26) - 1) : '') +
  String.fromCharCode(65 + (column % 26));

/**
 * The text of a formula, made only from its structure. `offset` is the number of rows above the
 * first row of data. Excel would read a text such as "5" as a number, in a way that depends on the
 * computer. So a cell that holds text gives #VALUE! by itself, until a person puts a number in.
 */
export const formulaText = (
  formula: Formula,
  offset: number,
  values: readonly (readonly CellValue[])[],
): string => {
  const cell = (column: number, row: number) => `${columnName(column)}${row + 1 + offset}`;
  if (formula.type === 'aggregate') {
    const { function: name, column, firstRow, lastRow } = formula;
    return `${name}(${cell(column, firstRow)}:${cell(column, lastRow)})`;
  }
  const side = (part: typeof formula.left): string => {
    if (typeof part === 'number') {
      const text = String(assertNumber(part)).toUpperCase();
      return text.startsWith('-') ? `(${text})` : text;
    }
    const name = cell(part.column, part.row);
    return values[part.row]?.[part.column]?.type === 'text'
      ? `IF(ISTEXT(${name}),#VALUE!,${name})`
      : name;
  };
  return `${side(formula.left)}${formula.operator}${side(formula.right)}`;
};
