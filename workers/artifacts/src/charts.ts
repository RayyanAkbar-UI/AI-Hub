import type { Locale, Sheet } from '@ai-hub/contracts';
import { LANGUAGE } from './locale.ts';
import { COLOR, OFFICE_FONT, seriesColor } from './theme.ts';
import { DRAWING, escapeCell, escapeXml, OFFICE_RELATIONS, XML } from './xml.ts';

/** A part of a sheet, and what is in it now. Office shows the values until a cell changes. */
interface Reference<T> {
  readonly cells: string;
  readonly values: readonly T[];
}

export interface Chart {
  readonly type: NonNullable<Sheet['chart']>['type'];
  readonly title: string | undefined;
  readonly labels: Reference<string>;
  /** For labels that are dates or numbers in the sheet, because Office reads them from there. */
  readonly labelNumbers?:
    { readonly format: string; readonly values: readonly number[] } | undefined;
  readonly series: readonly {
    readonly name: Reference<string>;
    readonly values: Reference<number | undefined>;
    readonly format: string;
  }[];
  /** Relation to the workbook with the data, when the chart is not in a workbook itself. */
  readonly workbook?: string;
}

export const CHART_TYPE = 'officedocument.drawingml.chart';

const textStyle = (size: number, color: string, isBold = false): string =>
  `<a:defRPr sz="${size}" b="${isBold ? 1 : 0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${OFFICE_FONT}"/></a:defRPr>`;
const text = (size: number, color: string) =>
  `<c:txPr><a:bodyPr/><a:p><a:pPr>${textStyle(size, color)}</a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
const stroke = (width: number, color: string) =>
  `<a:ln w="${width}" cap="rnd"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:round/></a:ln>`;
const fill = (color: string) => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;

const strings = ({ cells, values }: Reference<string>): string =>
  `<c:strRef><c:f>${escapeXml(cells)}</c:f><c:strCache><c:ptCount val="${values.length}"/>${values
    .map((value, index) => `<c:pt idx="${index}"><c:v>${escapeCell(value)}</c:v></c:pt>`)
    .join('')}</c:strCache></c:strRef>`;

const numbers = ({ cells, values }: Reference<number | undefined>, format: string): string =>
  `<c:numRef><c:f>${escapeXml(cells)}</c:f><c:numCache><c:formatCode>${escapeCell(format)}</c:formatCode><c:ptCount val="${values.length}"/>${values
    .map((value, index) =>
      value === undefined ? '' : `<c:pt idx="${index}"><c:v>${value}</c:v></c:pt>`,
    )
    .join('')}</c:numCache></c:numRef>`;

const shapeOf = (type: Chart['type'], index: number, points: number): string => {
  const color = seriesColor(index);
  if (type === 'bar') {
    return `<c:spPr>${fill(color)}</c:spPr><c:invertIfNegative val="0"/>`;
  }
  if (type === 'line') {
    return `<c:spPr>${stroke(25400, color)}</c:spPr><c:marker><c:symbol val="circle"/><c:size val="7"/><c:spPr>${fill(color)}<a:ln w="9525">${fill(COLOR.white)}</a:ln></c:spPr></c:marker>`;
  }
  return Array.from(
    { length: points },
    (_, point) =>
      `<c:dPt><c:idx val="${point}"/><c:bubble3D val="0"/><c:spPr>${fill(seriesColor(point))}<a:ln w="19050">${fill(COLOR.white)}</a:ln></c:spPr></c:dPt>`,
  ).join('');
};

/** Shares of a pie are written on it, unless there are too many to read. */
const MAX_LABELLED_SLICES = 6;
const NO_LABELS =
  '<c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>';

/** An editable chart. It has no macro, and the workbook is a part of the same file. */
export const chartXml = (chart: Chart, locale: Locale): string => {
  const { type, title, labels, labelNumbers, series, workbook } = chart;
  const points = labels.values.length;
  const isPie = type === 'pie';
  const [first] = series;
  const categories = labelNumbers
    ? numbers({ cells: labels.cells, values: labelNumbers.values }, labelNumbers.format)
    : strings(labels);
  const values = series.flatMap((one) => one.values.values).filter((value) => value !== undefined);
  // The length of a bar is its value, so bars always begin at zero.
  const edge =
    type !== 'bar' || !values.some((value) => value !== 0)
      ? ''
      : values.every((value) => value >= 0)
        ? '<c:min val="0"/>'
        : values.every((value) => value <= 0)
          ? '<c:max val="0"/>'
          : '';
  const body = series
    .map(
      ({ name, values, format }, index) =>
        `<c:ser><c:idx val="${index}"/><c:order val="${index}"/><c:tx>${strings(name)}</c:tx>${shapeOf(type, index, points)}<c:cat>${categories}</c:cat><c:val>${numbers(values, format)}</c:val>${type === 'line' ? '<c:smooth val="0"/>' : ''}</c:ser>`,
    )
    .join('');
  const axes = '<c:axId val="111111111"/><c:axId val="222222222"/>';
  const pieLabels =
    points <= MAX_LABELLED_SLICES
      ? `<c:dLbls><c:numFmt formatCode="0.0%" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${text(1000, COLOR.text)}<c:dLblPos val="outEnd"/>${NO_LABELS.replace('showPercent val="0"', 'showPercent val="1"')}</c:dLbls>`
      : `<c:dLbls>${NO_LABELS}</c:dLbls>`;
  const plot = {
    bar: `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${body}<c:gapWidth val="80"/><c:overlap val="-8"/>${axes}</c:barChart>`,
    line: `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${body}<c:marker val="1"/>${axes}</c:lineChart>`,
    pie: `<c:pieChart><c:varyColors val="1"/>${body}${pieLabels}<c:firstSliceAng val="0"/></c:pieChart>`,
  }[type];
  const axis = isPie
    ? ''
    : `<c:catAx><c:axId val="111111111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="${escapeCell(labelNumbers?.format ?? 'General')}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr>${stroke(9525, COLOR.line)}</c:spPr>${text(1000, COLOR.muted)}<c:crossAx val="222222222"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="1"/></c:catAx><c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/>${edge}</c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr>${stroke(9525, COLOR.line)}</c:spPr></c:majorGridlines><c:numFmt formatCode="${escapeCell(first?.format ?? 'General')}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${text(1000, COLOR.muted)}<c:crossAx val="111111111"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const legend =
    isPie || series.length > 1
      ? `<c:legend><c:legendPos val="${isPie ? 'r' : 'b'}"/><c:overlay val="0"/>${text(1000, COLOR.text)}</c:legend>`
      : '';
  const heading =
    title === undefined
      ? ''
      : `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr>${textStyle(1200, COLOR.text, true)}</a:pPr><a:r><a:rPr lang="${LANGUAGE[locale]}" sz="1200" b="1"/><a:t>${escapeXml(title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
  return `${XML}<c:chartSpace xmlns:c="${DRAWING}/chart" xmlns:a="${DRAWING}/main" xmlns:r="${OFFICE_RELATIONS}"><c:date1904 val="0"/><c:lang val="${LANGUAGE[locale]}"/><c:roundedCorners val="0"/><c:chart>${heading}<c:autoTitleDeleted val="${title === undefined ? 1 : 0}"/><c:plotArea><c:layout/>${plot}${axis}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>${workbook ? `<c:externalData r:id="${workbook}"><c:autoUpdate val="0"/></c:externalData>` : ''}</c:chartSpace>`;
};

/** The frame that shows a chart on a sheet or a slide. */
export const chartFrame = (relation: string): string =>
  `<a:graphic><a:graphicData uri="${DRAWING}/chart"><c:chart xmlns:c="${DRAWING}/chart" xmlns:r="${OFFICE_RELATIONS}" r:id="${relation}"/></a:graphicData></a:graphic>`;
