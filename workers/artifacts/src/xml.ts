const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

/** Text of a plan never gets into a file in another way. The contract refuses control characters. */
export const escapeXml = (text: string): string =>
  text.replace(/[&<>"']/g, (sign) => ENTITIES[sign] ?? sign);

/** Spreadsheets and charts read `_x0041_` as the letter A, so the underscore itself is escaped. */
export const escapeCell = (text: string): string =>
  escapeXml(text.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_'));

export const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006';
export const OFFICE_RELATIONS =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';

/** Every target is another part of the same file. There is no way to name an outside address. */
export type Relation = readonly [id: string, type: string, target: string];

export const relations = (list: readonly Relation[]): string =>
  `${XML}<Relationships xmlns="${PACKAGE}/relationships">${list
    .map(
      ([id, type, target]) =>
        `<Relationship Id="${id}" Type="${type.includes('/') ? PACKAGE : OFFICE_RELATIONS}/${type}" Target="${target}"/>`,
    )
    .join('')}</Relationships>`;

export const contentTypes = (parts: readonly (readonly [name: string, type: string])[]): string =>
  `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>${parts
    .map(
      ([name, type]) =>
        `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-${type}+xml"/>`,
    )
    .join('')}</Types>`;

export const CORE_TYPE = ['docProps/core.xml', 'package.core-properties'] as const;

/** Relations of the whole file: its main part and its properties. */
export const rootRelations = (main: string): string =>
  relations([
    ['rId1', 'officeDocument', main],
    ['rId2', 'relationships/metadata/core-properties', 'docProps/core.xml'],
  ]);

export const coreProperties = (title: string, createdAt: string, language: string): string => {
  const time = `${new Date(createdAt).toISOString().slice(0, 19)}Z`;
  return `${XML}<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeXml(title)}</dc:title><dc:creator>AI Hub</dc:creator><cp:lastModifiedBy>AI Hub</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${time}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${time}</dcterms:modified><dc:language>${language}</dc:language></cp:coreProperties>`;
};
