/** Reads finished files for the tests, without a library and strictly: what is odd is an error. */
import { inflateSync } from 'node:zlib';
import { readZip } from '../../../packages/fixtures/test/zip.ts';

export const partsOf = (bytes: Uint8Array): Map<string, string> => {
  const parts = new Map<string, string>();
  for (const [name, content] of readZip(bytes)) {
    if (name.endsWith('.xlsx')) {
      for (const [inner, text] of partsOf(content)) parts.set(`${name}!${inner}`, text);
    } else parts.set(name, content.toString('utf8'));
  }
  return parts;
};

const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};
const unescape = (text: string): string => {
  if (/[<>]|&(?!(?:amp|lt|gt|quot|apos);)/.test(text)) throw new Error(`Not escaped: ${text}`);
  return text.replace(/&\w+;/g, (entity) => ENTITIES[entity] ?? '');
};

export interface Element {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: Element[];
  text: string;
}

/** Fails on XML that is not well formed, and on a DOCTYPE, a comment or another instruction. */
export const readXml = (xml: string): Element => {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  if (!xml.startsWith(head)) throw new Error('No XML header');
  const root: Element = { name: '', attributes: {}, children: [], text: '' };
  const path = [root];
  const pattern = /<(\/?)([A-Za-z][\w:]*)((?:\s+[\w:]+="[^"]*")*)\s*(\/?)>|([^<]+)/gy;
  pattern.lastIndex = head.length;
  while (pattern.lastIndex < xml.length) {
    const at = pattern.lastIndex;
    const match = pattern.exec(xml);
    if (!match) throw new Error(`Not well formed: ${xml.slice(at, at + 80)}`);
    const [, close, name = '', attributes = '', single, text] = match;
    const parent = path.at(-1) as Element;
    if (text !== undefined) parent.text += unescape(text);
    else if (close) {
      if (path.pop()?.name !== name) throw new Error(`Closed in the wrong order: ${name}`);
    } else {
      const pairs = [...attributes.matchAll(/([\w:]+)="([^"]*)"/g)].map(
        ([, key = '', value = '']) => [key, unescape(value)] as const,
      );
      if (new Set(pairs.map(([key]) => key)).size !== pairs.length) {
        throw new Error(`An attribute twice: ${name}`);
      }
      const element = { name, attributes: Object.fromEntries(pairs), children: [], text: '' };
      parent.children.push(element);
      if (!single) path.push(element);
    }
  }
  if (path.length !== 1 || root.children.length !== 1) throw new Error('Not one closed element');
  return root.children[0] as Element;
};

export const findAll = (element: Element, name: string): Element[] => [
  ...(element.name === name ? [element] : []),
  ...element.children.flatMap((child) => findAll(child, name)),
];

/** The text of a paragraph or a cell, with its breaks. */
export const textOf = (element: Element): string => {
  if (/:br$/.test(element.name)) return '\n';
  if (element.name === 'w:tab') return '\t';
  return element.text + element.children.map(textOf).join('');
};

export interface ReadPdf {
  /** Everything outside of the packed streams. */
  readonly structure: string;
  readonly streams: readonly string[];
  /** The text of each page, one entry for each line on it. */
  readonly pages: readonly (readonly string[])[];
}

/** Reads the PDF by its table of objects, so a wrong offset is an error. */
export const readPdf = (bytes: Uint8Array): ReadPdf => {
  const file = Buffer.from(bytes);
  const raw = file.toString('latin1');
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(raw)?.[1]);
  const [, count = '0'] = /^xref\n0 (\d+)\n/.exec(raw.slice(start)) ?? [];
  const table = raw.slice(raw.indexOf('\n', start + 5) + 1);
  const objects = new Map<number, { text: string; stream: Buffer | undefined }>();
  for (let number = 1; number < Number(count); number += 1) {
    const at = Number(table.slice(number * 20, number * 20 + 10));
    const head = `${number} 0 obj\n`;
    if (!raw.startsWith(head, at)) throw new Error(`Object ${number} is not where it should be`);
    const body = raw.slice(at + head.length);
    const length = /^<< \/Length (\d+) .*?>>\nstream\n/.exec(body);
    if (length) {
      const from = at + head.length + length[0].length;
      const packed = file.subarray(from, from + Number(length[1]));
      if (!raw.startsWith('\nendstream\nendobj\n', from + packed.length)) {
        throw new Error(`Stream ${number} has a wrong length`);
      }
      objects.set(number, { text: length[0], stream: inflateSync(packed) });
    } else {
      objects.set(number, { text: body.slice(0, body.indexOf('\nendobj\n')), stream: undefined });
    }
  }
  const object = (reference: string | undefined) => {
    const found = objects.get(Number(reference));
    if (!found) throw new Error(`No object ${reference ?? ''}`);
    return found;
  };
  const fromHex = (hex: string) => Buffer.from(hex, 'hex').swap16().toString('utf16le');

  const [root] = [...raw.matchAll(/\/Root (\d+) 0 R/g)].map(([, number]) => number);
  const tree = object(/\/Pages (\d+)/.exec(object(root).text)?.[1]).text;
  const kids = [...(/\/Kids \[(.*?)\]/.exec(tree)?.[1] ?? '').matchAll(/(\d+) 0 R/g)];
  const fonts = new Map<string, Map<string, string>>();
  const pages = kids.map(([, kid]) => {
    const page = object(kid).text;
    const resources = object(/\/Resources (\d+)/.exec(page)?.[1]).text;
    for (const [, name = '', number] of resources.matchAll(/\/(F\w+) (\d+) 0 R/g)) {
      if (fonts.has(name)) continue;
      const map = object(/\/ToUnicode (\d+)/.exec(object(number).text)?.[1]).stream;
      const pairs = [...(map?.toString() ?? '').matchAll(/^<(\w{4})> <(\w+)>$/gm)];
      fonts.set(name, new Map(pairs.map(([, code = '', text = '']) => [code, fromHex(text)])));
    }
    const content = object(/\/Contents (\d+)/.exec(page)?.[1]).stream?.toString() ?? '';
    return [...content.matchAll(/BT (.*?) ET/g)].map(([, line = '']) => {
      let font: Map<string, string> | undefined;
      let text = '';
      for (const [, name, codes = ''] of line.matchAll(/\/(F\w+) [\d.]+ Tf|<([0-9A-F]+)> Tj/g)) {
        if (name) font = fonts.get(name);
        for (const code of codes.match(/.{4}/g) ?? []) {
          const letter = font?.get(code);
          if (letter === undefined) throw new Error(`No text for ${code}`);
          text += letter;
        }
      }
      return text;
    });
  });
  return {
    structure: [...objects.values()].map(({ text }) => text).join('\n'),
    streams: [...objects.values()].flatMap(({ stream }) =>
      stream ? [stream.toString('latin1')] : [],
    ),
    pages,
  };
};
