import type { Locale, Slide } from '@ai-hub/contracts';
import { CHART_TYPE, chartFrame, chartXml } from './charts.ts';
import { RenderRefusedError } from './errors.ts';
import { type Line, type Weight, wrap } from './fonts.ts';
import { assertNumber } from './formulas.ts';
import { RENDER_LIMITS } from './limits.ts';
import { EXCEL_FORMATS, LANGUAGE } from './locale.ts';
import type { Pace } from './pace.ts';
import { shareWidth } from './tables.ts';
import { COLOR, OFFICE_FONT, THEME } from './theme.ts';
import { renderWorkbook } from './xlsx.ts';
import {
  contentTypes,
  CORE_TYPE,
  coreProperties,
  DRAWING,
  escapeXml,
  OFFICE_RELATIONS,
  type Relation,
  relations,
  rootRelations,
  XML,
} from './xml.ts';
import { type Part, writeZip } from './zip.ts';

export interface Presentation {
  readonly title: string;
  readonly slides: readonly Slide[];
  readonly locale: Locale;
  readonly createdAt: string;
  /** Stands at the bottom of every slide. */
  readonly label: string | undefined;
}

const MAIN = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const root = (name: string, content: string, attributes = '') =>
  `${XML}<p:${name} xmlns:p="${MAIN}" xmlns:a="${DRAWING}/main" xmlns:r="${OFFICE_RELATIONS}"${attributes}>${content}</p:${name}>`;

/** Places and sizes are in points on a slide of 960 by 540. */
const emu = (points: number): number => Math.round(points * 12_700);
interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const SLIDE = { width: 960, height: 540 } as const;
const TITLE: Box = { x: 48, y: 30, width: 864, height: 72 };
const BODY: Box = { x: 48, y: 116, width: 864, height: 368 };
const FRONT_TITLE: Box = { x: 72, y: 130, width: 816, height: 150 };
const FRONT_SUBTITLE: Box = { x: 72, y: 300, width: 816, height: 90 };
const LABEL: Box = { x: 48, y: 500, width: 700, height: 24 };
const NUMBER: Box = { x: 812, y: 500, width: 100, height: 24 };

const LINE_HEIGHT = 1.2;
/** Letters of Arial are a little narrower than those of Noto Sans, which are measured here. */
const linesAt = (text: string, weight: Weight, size: number, width: number): Line[] =>
  wrap(text, weight, width / size);

/** The largest of the sizes at which all texts fit, or the smallest one. */
const fit = (
  texts: readonly string[],
  weight: Weight,
  sizes: readonly number[],
  { width, height }: Box,
  gap = 0,
): number =>
  sizes.find(
    (size) =>
      texts.reduce(
        (sum, text) => sum + linesAt(text, weight, size, width).length * size * LINE_HEIGHT + gap,
        0,
      ) <= height,
  ) ??
  sizes.at(-1) ??
  12;

const frame = (tag: 'a' | 'p', { x, y, width, height }: Box): string =>
  `<${tag}:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></${tag}:xfrm>`;

/** One paragraph for each line that the text itself has. */
const paragraphs = (text: string, properties: string, layout = ''): string =>
  text
    .split('\n')
    .map(
      (line) =>
        `<a:p>${layout}${line && `<a:r><a:rPr ${properties}/><a:t>${escapeXml(line)}</a:t></a:r>`}</a:p>`,
    )
    .join('');

const placeholder = (id: number, name: string, type: string, text: string, size?: string): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${type}/></p:nvPr></p:nvSpPr><p:spPr>${size ?? ''}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${text}</p:txBody></p:sp>`;

const textBox = (id: number, name: string, box: Box, content: string): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${frame('a', box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/><a:lstStyle/>${content}</p:txBody></p:sp>`;

const TREE =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const canvas = (shapes: string) =>
  `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${COLOR.white}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}${shapes}</p:spTree></p:cSld>`;
const inkOf = (color: string) => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;
const COLOR_MAP =
  'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';
const KEEP_COLORS = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';

const LAYOUTS = [
  {
    type: 'title',
    name: 'Title',
    shapes: () =>
      placeholder(2, 'Title', 'type="ctrTitle"', '<a:p/>', frame('a', FRONT_TITLE)) +
      placeholder(3, 'Subtitle', 'type="subTitle" idx="1"', '<a:p/>', frame('a', FRONT_SUBTITLE)),
  },
  {
    type: 'obj',
    name: 'Title and text',
    shapes: () =>
      placeholder(2, 'Title', 'type="title"', '<a:p/>') +
      placeholder(3, 'Text', 'idx="1"', '<a:p/>'),
  },
  {
    type: 'titleOnly',
    name: 'Title only',
    shapes: () => placeholder(2, 'Title', 'type="title"', '<a:p/>'),
  },
] as const;

const master = (): string => {
  const level = (size: number, color: string, isBold: boolean, layout: string) =>
    `<a:lvl1pPr ${layout}<a:defRPr sz="${size * 100}" b="${isBold ? 1 : 0}">${inkOf(color)}<a:latin typeface="${OFFICE_FONT}"/></a:defRPr></a:lvl1pPr>`;
  const flat = 'marL="0" indent="0" algn="l"><a:buNone/>';
  return root(
    'sldMaster',
    `${canvas(
      placeholder(
        2,
        'Title',
        'type="title"',
        '<a:p/>',
        `${frame('a', TITLE)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`,
      ).replace('<a:bodyPr/>', '<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/>') +
        placeholder(
          3,
          'Text',
          'type="body" idx="1"',
          '<a:p/>',
          `${frame('a', BODY)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`,
        ).replace('<a:bodyPr/>', '<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"/>'),
    )}<p:clrMap ${COLOR_MAP}/><p:sldLayoutIdLst>${LAYOUTS.map((_, index) => `<p:sldLayoutId id="${2_147_483_649 + index}" r:id="rId${index + 1}"/>`).join('')}</p:sldLayoutIdLst><p:txStyles><p:titleStyle>${level(28, COLOR.accent, true, flat)}</p:titleStyle><p:bodyStyle>${level(20, COLOR.text, false, 'marL="285750" indent="-285750" algn="l"><a:buFont typeface="Arial"/><a:buChar char="•"/>')}</p:bodyStyle><p:otherStyle/></p:txStyles>`,
  );
};

const NOTES_TEXT: Box = { x: 54, y: 380, width: 432, height: 300 };
const NOTES_SLIDE: Box = { x: 54, y: 60, width: 432, height: 243 };
const notesShapes = (text: string, label: string): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr>${frame('a', NOTES_SLIDE)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp>${placeholder(3, 'Notes', 'type="body" idx="1"', text, `${frame('a', NOTES_TEXT)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`)}${label}`;

/** Rows of a table on one slide, and their height. */
interface TablePage {
  readonly size: number;
  readonly rows: readonly { readonly cells: readonly string[]; readonly height: number }[];
}
const CELL = { x: 6, y: 4 } as const;
const TABLE_SIZES = [16, 14, 12, 11] as const;
/** A cell of a slide can hold 1,000 characters, so a large table goes on on the next slide. */
const SPLIT_SIZE = 11;

const layoutTable = async (
  { header, rows }: Extract<Slide, { layout: 'table' }>,
  widths: readonly number[],
  pace: Pace,
): Promise<{ headerHeight: number; pages: TablePage[] }> => {
  const measure = (cells: readonly string[], size: number, weight: Weight) =>
    cells.map((text, column) => linesAt(text, weight, size, (widths[column] ?? 0) - 2 * CELL.x));
  const heightOf = (lines: number, size: number) => lines * size * LINE_HEIGHT + 2 * CELL.y;
  const tallest = (cells: readonly Line[][]) => Math.max(...cells.map(({ length }) => length));

  for (const size of TABLE_SIZES) {
    await pace.pause();
    const headerHeight = heightOf(tallest(measure(header, size, 'bold')), size);
    const measured = rows.map((cells) => ({
      cells,
      height: heightOf(tallest(measure(cells, size, 'regular')), size),
    }));
    const height = measured.reduce((sum, row) => sum + row.height, headerHeight);
    if (height <= BODY.height) return { headerHeight, pages: [{ size, rows: measured }] };
  }

  const size = SPLIT_SIZE;
  const headerHeight = heightOf(tallest(measure(header, size, 'bold')), size);
  const room = BODY.height - headerHeight;
  const most = Math.max(1, Math.floor((room - 2 * CELL.y) / (size * LINE_HEIGHT)));
  const pages: { size: number; rows: { cells: string[]; height: number }[] }[] = [];
  let left = 0;
  for (const cells of rows) {
    const lines = measure(cells, size, 'regular');
    // A row that is taller than a slide is cut between two lines of its text.
    for (let from = 0; from < tallest(lines); from += most) {
      const piece = lines.map((cell) => cell.slice(from, from + most));
      const height = heightOf(tallest(piece), size);
      let page = pages.at(-1);
      if (!page || height > left) {
        page = { size, rows: [] };
        pages.push(page);
        left = room;
      }
      page.rows.push({
        cells: piece.map((cell) =>
          cell
            .map(
              ({ glyphs, join }, index) =>
                glyphs.map(({ text }) => text).join('') + (index < cell.length - 1 ? join : ''),
            )
            .join(''),
        ),
        height,
      });
      left -= height;
    }
    await pace.pause();
  }
  return { headerHeight, pages };
};

/** One finished slide, before the parts all slides have. */
interface Drawn {
  readonly layout: 1 | 2 | 3;
  readonly shapes: string;
  readonly notes?: string | undefined;
  readonly chart?: { readonly xml: string; readonly workbook: Buffer };
}

const graphicFrame = (name: string, box: Box, graphic: string): string =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="3" name="${name}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${frame('p', box)}${graphic}</p:graphicFrame>`;

export const renderPptx = async (deck: Presentation, pace: Pace): Promise<Buffer> => {
  const { slides, title, locale, createdAt, label } = deck;
  const language = LANGUAGE[locale];
  const properties = (size: number) => `lang="${language}" sz="${size * 100}"`;
  const titleShape = (text: string) =>
    placeholder(
      2,
      'Title',
      'type="title"',
      paragraphs(text, properties(fit([text], 'bold', [28, 24, 20], TITLE))),
    );

  const drawTable = async (slide: Extract<Slide, { layout: 'table' }>): Promise<Drawn[]> => {
    const { header, rows, notes } = slide;
    const widths = shareWidth(header, rows, BODY.width / 14).map((share) => share * BODY.width);
    const { headerHeight, pages } = await layoutTable(slide, widths, pace);
    const border = ['L', 'R', 'T', 'B']
      .map((side) => `<a:ln${side} w="9525">${inkOf(COLOR.line)}</a:ln${side}>`)
      .join('');
    const cell = (text: string, size: number, isHeader: boolean) =>
      `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${text
        .split('\n')
        .map((line) => {
          const run = `${properties(size)} b="${isHeader ? 1 : 0}"`;
          const ink = `${inkOf(isHeader ? COLOR.white : COLOR.text)}<a:latin typeface="${OFFICE_FONT}"/>`;
          return line
            ? `<a:p><a:r><a:rPr ${run}>${ink}</a:rPr><a:t>${escapeXml(line)}</a:t></a:r></a:p>`
            : `<a:p><a:endParaRPr ${run}/></a:p>`;
        })
        .join(
          '',
        )}</a:txBody><a:tcPr marL="${emu(CELL.x)}" marR="${emu(CELL.x)}" marT="${emu(CELL.y)}" marB="${emu(CELL.y)}">${border}${isHeader ? inkOf(COLOR.accent) : '<a:noFill/>'}</a:tcPr></a:tc>`;
    const row = (cells: readonly string[], height: number, size: number, isHeader: boolean) =>
      `<a:tr h="${emu(height)}">${cells.map((text) => cell(text, size, isHeader)).join('')}</a:tr>`;
    return pages.map(({ size, rows: shown }, index) => {
      const height = shown.reduce((sum, one) => sum + one.height, headerHeight);
      const table = `<a:graphic><a:graphicData uri="${DRAWING}/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${widths.map((width) => `<a:gridCol w="${emu(width)}"/>`).join('')}</a:tblGrid>${row(header, headerHeight, size, true)}${shown.map((one) => row(one.cells, one.height, size, false)).join('')}</a:tbl></a:graphicData></a:graphic>`;
      const counter = pages.length > 1 ? ` (${index + 1}/${pages.length})` : '';
      return {
        layout: 3,
        shapes:
          titleShape(slide.title + counter) + graphicFrame('Table', { ...BODY, height }, table),
        notes: index === 0 ? notes : undefined,
      };
    });
  };

  const drawChart = async (slide: Extract<Slide, { layout: 'chart' }>): Promise<Drawn> => {
    const { chartType, labels, series, notes } = slide;
    // PowerPoint edits a chart in a workbook, so the file brings one with the same values.
    const sheet = 'Data';
    const top = label === undefined ? 1 : 2;
    const range = (column: string) =>
      `${sheet}!$${column}$${top + 1}:$${column}$${top + labels.length}`;
    const columnOf = (index: number) => String.fromCharCode(66 + index);
    const workbook = await renderWorkbook(
      {
        title: slide.title,
        locale,
        language,
        createdAt,
        label,
        sheets: [
          {
            name: sheet,
            columns: [
              { header: slide.title, format: 'general' },
              ...series.map(({ name }) => ({ header: name, format: 'general' as const })),
            ],
            rows: labels.map((text, index) => [
              { type: 'text', value: text },
              ...series.map(({ values }) => ({
                type: 'number' as const,
                value: values[index] ?? 0,
              })),
            ]),
          },
        ],
      },
      pace,
    );
    const all = series.flatMap(({ values }) => values);
    const isWhole = all.every((value) => Number.isInteger(value) && Math.abs(value) < 1e15);
    const xml = chartXml(
      {
        type: chartType,
        // The slide has a title of its own, so the chart only names what it shows.
        title: series.length === 1 ? series[0]?.name : undefined,
        labels: { cells: range('A'), values: labels },
        series: series.map(({ name, values }, index) => ({
          name: { cells: `${sheet}!$${columnOf(index)}$${top}`, values: [name] },
          values: { cells: range(columnOf(index)), values: values.map(assertNumber) },
          format: EXCEL_FORMATS[locale][isWhole ? 'integer' : 'general'],
        })),
        workbook: 'rId1',
      },
      locale,
    );
    return {
      layout: 3,
      shapes: titleShape(slide.title) + graphicFrame('Chart', BODY, chartFrame('rId2')),
      notes,
      chart: { xml, workbook },
    };
  };

  const draw = async (slide: Slide): Promise<Drawn[]> => {
    switch (slide.layout) {
      case 'title': {
        const { subtitle, notes } = slide;
        const front = fit([slide.title], 'bold', [40, 34, 28], FRONT_TITLE);
        const second = subtitle && fit([subtitle], 'regular', [22, 18, 16], FRONT_SUBTITLE);
        const flat = '<a:pPr marL="0" indent="0"><a:buNone/></a:pPr>';
        return [
          {
            layout: 1,
            shapes:
              placeholder(
                2,
                'Title',
                'type="ctrTitle"',
                paragraphs(slide.title, properties(front)),
              ) +
              (subtitle && second
                ? placeholder(
                    3,
                    'Subtitle',
                    'type="subTitle" idx="1"',
                    paragraphs(subtitle, properties(second), flat),
                  )
                : ''),
            notes,
          },
        ];
      }
      case 'bullets': {
        const { bullets, notes } = slide;
        const gap = 10;
        const inner = { ...BODY, width: BODY.width - 24 };
        const size = fit(bullets, 'regular', [24, 20, 18, 16, 14, 12], inner, gap);
        const layout = `<a:pPr><a:spcAft><a:spcPts val="${gap * 100}"/></a:spcAft></a:pPr>`;
        return [
          {
            layout: 2,
            shapes:
              titleShape(slide.title) +
              placeholder(
                3,
                'Text',
                'idx="1"',
                bullets.map((text) => paragraphs(text, properties(size), layout)).join(''),
              ),
            notes,
          },
        ];
      }
      case 'table':
        return drawTable(slide);
      case 'chart':
        return [await drawChart(slide)];
    }
  };

  const parts: Part[] = [];
  const type = 'officedocument.presentationml';
  const types: [string, string][] = [
    ['ppt/presentation.xml', `${type}.presentation.main`],
    ['ppt/slideMasters/slideMaster1.xml', `${type}.slideMaster`],
    ['ppt/notesMasters/notesMaster1.xml', `${type}.notesMaster`],
    ['ppt/theme/theme1.xml', 'officedocument.theme'],
    ['ppt/theme/theme2.xml', 'officedocument.theme'],
    [...CORE_TYPE],
  ];
  const small = (text: string, color: string, layout = '') =>
    `<a:p>${layout}<a:r><a:rPr lang="${language}" sz="1100" b="1">${inkOf(color)}<a:latin typeface="${OFFICE_FONT}"/></a:rPr><a:t>${escapeXml(text)}</a:t></a:r></a:p>`;
  const labelBox = (id: number, box: Box) =>
    label === undefined ? '' : textBox(id, 'Label', box, small(label, COLOR.accent));

  let count = 0;
  for (const slide of slides) {
    for (const { layout, shapes, notes, chart } of await draw(slide)) {
      count += 1;
      if (count > RENDER_LIMITS.slides) {
        throw new RenderRefusedError('too_large', 'The presentation has too many slides');
      }
      const path = `ppt/slides/slide${count}.xml`;
      const number = textBox(
        5,
        'Number',
        NUMBER,
        `<a:p><a:pPr algn="r"/><a:fld id="{00000000-0000-4000-8000-000000000001}" type="slidenum"><a:rPr lang="${language}" sz="1100">${inkOf(COLOR.muted)}<a:latin typeface="${OFFICE_FONT}"/></a:rPr><a:t>${count}</a:t></a:fld></a:p>`,
      );
      parts.push([path, root('sld', canvas(shapes + labelBox(4, LABEL) + number) + KEEP_COLORS)]);
      types.push([path, `${type}.slide`]);
      const links: Relation[] = [
        ['rId9', 'slideLayout', `../slideLayouts/slideLayout${layout}.xml`],
      ];
      if (chart) {
        const chartPath = `ppt/charts/chart${count}.xml`;
        links.push(['rId2', 'chart', `../charts/chart${count}.xml`]);
        types.push([chartPath, CHART_TYPE]);
        parts.push(
          [chartPath, chart.xml],
          [
            `ppt/charts/_rels/chart${count}.xml.rels`,
            relations([['rId1', 'package', `../embeddings/data${count}.xlsx`]]),
          ],
          [`ppt/embeddings/data${count}.xlsx`, chart.workbook],
        );
      }
      if (notes !== undefined) {
        const notesPath = `ppt/notesSlides/notesSlide${count}.xml`;
        links.push(['rId3', 'notesSlide', `../notesSlides/notesSlide${count}.xml`]);
        types.push([notesPath, `${type}.notesSlide`]);
        parts.push(
          [
            notesPath,
            root(
              'notes',
              canvas(
                notesShapes(
                  paragraphs(notes, properties(12)),
                  labelBox(4, { x: 54, y: 20, width: 432, height: 24 }),
                ),
              ) + KEEP_COLORS,
            ),
          ],
          [
            `ppt/notesSlides/_rels/notesSlide${count}.xml.rels`,
            relations([
              ['rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'],
              ['rId2', 'slide', `../slides/slide${count}.xml`],
            ]),
          ],
        );
      }
      parts.push([`ppt/slides/_rels/slide${count}.xml.rels`, relations(links)]);
      await pace.pause();
    }
  }

  for (const [index, { type: kind, name, shapes }] of LAYOUTS.entries()) {
    const path = `ppt/slideLayouts/slideLayout${index + 1}.xml`;
    types.push([path, `${type}.slideLayout`]);
    parts.push(
      [
        path,
        root(
          'sldLayout',
          canvas(shapes()).replace('<p:cSld>', `<p:cSld name="${name}">`) + KEEP_COLORS,
          ` type="${kind}"`,
        ),
      ],
      [
        `ppt/slideLayouts/_rels/slideLayout${index + 1}.xml.rels`,
        relations([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
      ],
    );
  }
  const presentation = root(
    'presentation',
    `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst><p:sldIdLst>${Array.from({ length: count }, (_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 10}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${emu(SLIDE.width)}" cy="${emu(SLIDE.height)}"/><p:notesSz cx="${emu(540)}" cy="${emu(720)}"/>`,
  );
  return writeZip(
    [
      ['[Content_Types].xml', contentTypes(types)],
      ['_rels/.rels', rootRelations('ppt/presentation.xml')],
      ['docProps/core.xml', coreProperties(title, createdAt, language)],
      ['ppt/presentation.xml', presentation],
      [
        'ppt/_rels/presentation.xml.rels',
        relations([
          ['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'],
          ['rId2', 'notesMaster', 'notesMasters/notesMaster1.xml'],
          ['rId3', 'theme', 'theme/theme1.xml'],
          ...Array.from({ length: count }, (_, index): Relation => [
            `rId${index + 10}`,
            'slide',
            `slides/slide${index + 1}.xml`,
          ]),
        ]),
      ],
      ['ppt/slideMasters/slideMaster1.xml', master()],
      [
        'ppt/slideMasters/_rels/slideMaster1.xml.rels',
        relations([
          ...LAYOUTS.map((_, index): Relation => [
            `rId${index + 1}`,
            'slideLayout',
            `../slideLayouts/slideLayout${index + 1}.xml`,
          ]),
          ['rId9', 'theme', '../theme/theme1.xml'],
        ]),
      ],
      ['ppt/theme/theme1.xml', THEME],
      [
        'ppt/notesMasters/notesMaster1.xml',
        root('notesMaster', `${canvas(notesShapes('<a:p/>', ''))}<p:clrMap ${COLOR_MAP}/>`),
      ],
      [
        'ppt/notesMasters/_rels/notesMaster1.xml.rels',
        relations([['rId1', 'theme', '../theme/theme2.xml']]),
      ],
      ['ppt/theme/theme2.xml', THEME],
      ...parts,
    ],
    pace,
  );
};
