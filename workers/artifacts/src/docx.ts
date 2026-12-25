import type { DocumentBlock, Locale } from '@ai-hub/contracts';
import { LANGUAGE } from './locale.ts';
import type { Pace } from './pace.ts';
import { MANY_COLUMNS, shareWidth } from './tables.ts';
import { COLOR, OFFICE_FONT, THEME } from './theme.ts';
import {
  contentTypes,
  CORE_TYPE,
  coreProperties,
  escapeXml,
  OFFICE_RELATIONS,
  relations,
  rootRelations,
  XML,
} from './xml.ts';
import { writeZip } from './zip.ts';

export interface TextDocument {
  readonly title: string;
  readonly blocks: readonly DocumentBlock[];
  readonly locale: Locale;
  readonly createdAt: string;
  /** Stands at the top of every page. */
  readonly label: string | undefined;
}

const MAIN = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const root = (name: string, content: string) =>
  `${XML}<w:${name} xmlns:w="${MAIN}" xmlns:r="${OFFICE_RELATIONS}">${content}</w:${name}>`;

/** A4 with 2 cm at each side, in twentieths of a point. */
const PAGE = { width: 11_906, height: 16_838, margin: 1_134 } as const;
const TEXT_WIDTH = PAGE.width - 2 * PAGE.margin;

/** A break of a line and a tab are elements of their own in Word. */
const run = (text: string, properties = ''): string =>
  `<w:r>${properties && `<w:rPr>${properties}</w:rPr>`}${text
    .split(/(\n|\t)/)
    .map((part) => {
      if (part === '\n') return '<w:br/>';
      if (part === '\t') return '<w:tab/>';
      return part && `<w:t xml:space="preserve">${escapeXml(part)}</w:t>`;
    })
    .join('')}</w:r>`;

const paragraph = (style: string, content: string, properties = ''): string =>
  `<w:p><w:pPr><w:pStyle w:val="${style}"/>${properties}</w:pPr>${content}</w:p>`;

const styles = (locale: Locale): string => {
  const style = (
    id: string,
    name: string,
    [size, color, isBold]: readonly [number, string, boolean],
    layout: string,
    more = '',
  ) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${more}<w:qFormat/><w:pPr>${layout}</w:pPr><w:rPr>${isBold ? '<w:b/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${size * 2}"/></w:rPr></w:style>`;
  const heading = (level: number, size: number) =>
    style(
      `Heading${level}`,
      `heading ${level}`,
      [size, COLOR.accent, true],
      `<w:keepNext/><w:keepLines/><w:spacing w:before="${360 - level * 60}" w:after="80"/><w:outlineLvl w:val="${level - 1}"/>`,
      '<w:next w:val="Normal"/>',
    );
  return root(
    'styles',
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${OFFICE_FONT}" w:hAnsi="${OFFICE_FONT}" w:cs="${OFFICE_FONT}"/><w:color w:val="${COLOR.text}"/><w:sz w:val="21"/><w:lang w:val="${LANGUAGE[locale]}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${style('Title', 'Title', [22, COLOR.accent, true], '<w:keepNext/><w:spacing w:after="240" w:line="240" w:lineRule="auto"/>')}${heading(1, 16)}${heading(2, 13)}${heading(3, 11)}${style('ListParagraph', 'List Paragraph', [10.5, COLOR.text, false], '<w:spacing w:after="60"/>')}${style('TableText', 'Table Text', [9, COLOR.text, false], '<w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/>')}${style('SmallTableText', 'Small Table Text', [7, COLOR.text, false], '<w:spacing w:before="20" w:after="20" w:line="240" w:lineRule="auto"/>')}${style('TableEnd', 'Table End', [6, COLOR.text, false], '<w:spacing w:after="60" w:line="240" w:lineRule="auto"/>')}${style('FootnoteText', 'footnote text', [8.5, COLOR.muted, false], '<w:spacing w:after="40" w:line="240" w:lineRule="auto"/>')}${style('Header', 'header', [9, COLOR.accent, true], '<w:spacing w:after="0"/>')}${style('Footer', 'footer', [8.5, COLOR.muted, false], '<w:jc w:val="right"/>')}`,
  );
};

/** One list of signs, and one numbering for each numbered list so that each begins at 1. */
const numbering = (numberedLists: number): string => {
  const abstract = (id: number, format: string, text: string) =>
    `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="567" w:hanging="425"/></w:pPr></w:lvl></w:abstractNum>`;
  return root(
    'numbering',
    `${abstract(0, 'bullet', '•')}${abstract(1, 'decimal', '%1.')}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${Array.from(
      { length: numberedLists },
      (_, index) =>
        `<w:num w:numId="${index + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`,
    ).join('')}`,
  );
};

const table = async (
  { header, rows }: Extract<DocumentBlock, { type: 'table' }>,
  pace: Pace,
): Promise<string> => {
  const [style, size] = header.length > MANY_COLUMNS ? ['SmallTableText', 7] : ['TableText', 9];
  const widths = shareWidth(header, rows, TEXT_WIDTH / 20 / size).map((share) =>
    Math.floor(share * TEXT_WIDTH),
  );
  const cell = (text: string, column: number, isHeader: boolean) =>
    `<w:tc><w:tcPr><w:tcW w:w="${widths[column] ?? 0}" w:type="dxa"/>${isHeader ? `<w:shd w:val="clear" w:color="auto" w:fill="${COLOR.accent}"/>` : ''}</w:tcPr>${paragraph(style, run(text, isHeader ? `<w:b/><w:color w:val="${COLOR.white}"/>` : ''))}</w:tc>`;
  const written: string[] = [];
  for (const row of rows) {
    written.push(`<w:tr>${row.map((text, column) => cell(text, column, false)).join('')}</w:tr>`);
    await pace.step(row.length * 20);
  }
  const border = (side: string) =>
    `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${COLOR.line}"/>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((sum, width) => sum + width, 0)}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>${header.map((text, column) => cell(text, column, true)).join('')}</w:tr>${written.join('')}</w:tbl>${paragraph('TableEnd', '')}`;
};

const RAISED = '<w:vertAlign w:val="superscript"/>';

export const renderDocx = async (document: TextDocument, pace: Pace): Promise<Buffer> => {
  const { title, blocks, locale, createdAt, label } = document;
  const body = [paragraph('Title', run(title))];
  const footnotes: string[] = [];
  let numberedLists = 0;
  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        body.push(paragraph(`Heading${block.level}`, run(block.text)));
        break;
      case 'paragraph': {
        let content = run(block.text);
        if (block.footnote !== undefined) {
          const id = footnotes.length + 1;
          content += `<w:r><w:rPr>${RAISED}</w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
          footnotes.push(
            `<w:footnote w:id="${id}">${paragraph('FootnoteText', `<w:r><w:rPr>${RAISED}</w:rPr><w:footnoteRef/></w:r>${run(` ${block.footnote}`)}`)}</w:footnote>`,
          );
        }
        body.push(paragraph('Normal', content));
        break;
      }
      case 'list': {
        if (block.isNumbered) numberedLists += 1;
        const list = block.isNumbered ? numberedLists + 1 : 1;
        for (const item of block.items) {
          body.push(
            paragraph(
              'ListParagraph',
              run(item),
              `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${list}"/></w:numPr>`,
            ),
          );
        }
        break;
      }
      case 'table':
        body.push(await table(block, pace));
        break;
      case 'page_break':
        body.push(paragraph('Normal', '<w:r><w:br w:type="page"/></w:r>'));
    }
    await pace.step(100);
  }
  const field = (name: string) =>
    `<w:fldSimple w:instr=" ${name} "><w:r><w:t>1</w:t></w:r></w:fldSimple>`;
  const separator = (id: number, type: string, mark: string) =>
    `<w:footnote w:type="${type}" w:id="${id}"><w:p><w:r><w:${mark}/></w:r></w:p></w:footnote>`;
  const word = 'officedocument.wordprocessingml';
  return writeZip(
    [
      [
        '[Content_Types].xml',
        contentTypes([
          ['word/document.xml', `${word}.document.main`],
          ['word/styles.xml', `${word}.styles`],
          ['word/numbering.xml', `${word}.numbering`],
          ['word/settings.xml', `${word}.settings`],
          ['word/footnotes.xml', `${word}.footnotes`],
          ['word/header1.xml', `${word}.header`],
          ['word/footer1.xml', `${word}.footer`],
          ['word/theme/theme1.xml', 'officedocument.theme'],
          CORE_TYPE,
        ]),
      ],
      ['_rels/.rels', rootRelations('word/document.xml')],
      ['docProps/core.xml', coreProperties(title, createdAt, LANGUAGE[locale])],
      [
        'word/document.xml',
        root(
          'document',
          `<w:body>${body.join('')}<w:sectPr><w:headerReference w:type="default" r:id="rId5"/><w:footerReference w:type="default" r:id="rId6"/><w:pgSz w:w="${PAGE.width}" w:h="${PAGE.height}"/><w:pgMar w:top="1418" w:right="${PAGE.margin}" w:bottom="1247" w:left="${PAGE.margin}" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body>`,
        ),
      ],
      [
        'word/_rels/document.xml.rels',
        relations([
          ['rId1', 'styles', 'styles.xml'],
          ['rId2', 'numbering', 'numbering.xml'],
          ['rId3', 'settings', 'settings.xml'],
          ['rId4', 'footnotes', 'footnotes.xml'],
          ['rId5', 'header', 'header1.xml'],
          ['rId6', 'footer', 'footer1.xml'],
          ['rId7', 'theme', 'theme/theme1.xml'],
        ]),
      ],
      ['word/styles.xml', styles(locale)],
      ['word/numbering.xml', numbering(numberedLists)],
      [
        'word/settings.xml',
        root(
          'settings',
          '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>',
        ),
      ],
      [
        'word/footnotes.xml',
        root(
          'footnotes',
          `${separator(-1, 'separator', 'separator')}${separator(0, 'continuationSeparator', 'continuationSeparator')}${footnotes.join('')}`,
        ),
      ],
      ['word/header1.xml', root('hdr', paragraph('Header', label === undefined ? '' : run(label)))],
      [
        'word/footer1.xml',
        root('ftr', paragraph('Footer', `${field('PAGE')}${run(' / ')}${field('NUMPAGES')}`)),
      ],
      ['word/theme/theme1.xml', THEME],
    ],
    pace,
  );
};
