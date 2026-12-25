import { UploadKindSchema, type UploadFileRequest, type UploadKind } from '@ai-hub/contracts';
import { Refusal } from './errors.ts';

export interface CheckedUpload {
  readonly kind: UploadKind;
  readonly content: Buffer;
}

/** All control characters but tab, line feed and carriage return. Binary files contain them. */
const NOT_TEXT = /[^\P{Cc}\t\n\r]/u;

/**
 * The browser says nothing about the kind of a file that would count. The ending decides, and the
 * content has to be text that a person can read. The contract has already limited the size.
 */
export const checkUpload = ({
  name,
  contentBase64,
}: Pick<UploadFileRequest, 'name' | 'contentBase64'>): CheckedUpload => {
  const kind = UploadKindSchema.safeParse(/[^.]\.([^.]+)$/.exec(name)?.[1]?.toLowerCase());
  if (!kind.success) throw new Refusal('INVALID_INPUT');
  const content = Buffer.from(contentBase64, 'base64');
  // Two texts can mean the same bytes. Only the normal one is accepted.
  if (content.toString('base64') !== contentBase64) throw new Refusal('INVALID_INPUT');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    throw new Refusal('INVALID_INPUT');
  }
  if (text.trim() === '' || NOT_TEXT.test(text)) throw new Refusal('INVALID_INPUT');
  return { kind: kind.data, content };
};

/** The database cannot store these characters, and no keyboard writes them. */
export const requireStorable = (...texts: readonly string[]): void => {
  if (texts.some((text) => text.includes('\0') || !text.isWellFormed())) {
    throw new Refusal('INVALID_INPUT');
  }
};

/**
 * Every file is saved and never shown, whatever is in it. The type says nothing about the content,
 * so that no browser opens it by itself.
 */
export const downloadHeaders = (displayName: string): Readonly<Record<string, string>> => {
  // For programs that do not know the second form, and without any character with a meaning.
  const plain = displayName.replaceAll(/[^A-Za-z0-9._ -]/g, '_');
  const encoded = encodeURIComponent(displayName).replaceAll(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
};
