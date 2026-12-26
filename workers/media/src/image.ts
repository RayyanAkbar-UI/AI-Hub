import type { Locale, MediaOptions } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { describeMedia, type MediaFile } from './file.ts';
import { hasDot, LETTER_ROWS, widthOf } from './letters.ts';
import { pause } from './pause.ts';
import { writePng } from './png.ts';

export type ImageShape = NonNullable<MediaOptions['shape']>;

export const IMAGE_SIZES: Readonly<
  Record<ImageShape, { readonly width: number; readonly height: number }>
> = {
  square: { width: 1024, height: 1024 },
  portrait: { width: 1024, height: 1536 },
  landscape: { width: 1536, height: 1024 },
};

export interface ImageRequest {
  readonly shape: ImageShape;
  /** Counted from 1. Each number has its own colors and hills. */
  readonly number: number;
  readonly count: number;
  readonly locale: Locale;
  readonly createdAt: string;
}

type Color = readonly [red: number, green: number, blue: number];

const INK: Color = [25, 29, 23];
const PAPER: Color = [245, 243, 238];
/** Sky, disc, and the hills from the back to the front. */
const SCENES: readonly (readonly [Color, Color, readonly [Color, Color, Color]])[] = [
  [
    [228, 237, 207],
    [200, 232, 141],
    [
      [150, 178, 106],
      [94, 128, 58],
      [54, 84, 20],
    ],
  ],
  [
    [29, 32, 27],
    [231, 228, 222],
    [
      [58, 78, 92],
      [40, 57, 70],
      [28, 41, 52],
    ],
  ],
  [
    [250, 220, 190],
    [226, 121, 74],
    [
      [201, 150, 128],
      [150, 92, 84],
      [92, 52, 58],
    ],
  ],
  [
    [203, 224, 236],
    [255, 246, 214],
    [
      [138, 172, 192],
      [84, 124, 150],
      [44, 82, 108],
    ],
  ],
];

const ROWS_PER_PAUSE = 32;
const MARGIN = 48;

/** The label as large as it fits, one sentence in each line. */
const labelLines = (label: string, width: number) =>
  label
    .toUpperCase()
    .split(/(?<=\.) /)
    .map((text) => ({
      text,
      scale: Math.min(10, Math.floor((width - 2 * MARGIN) / widthOf(text))),
    }));

/**
 * Draws one simple picture with code (ADR-025). It reads nothing that the person wrote. The same
 * request gives the same bytes.
 */
export const renderImage = async (
  request: ImageRequest,
  signal: AbortSignal,
): Promise<MediaFile> => {
  signal.throwIfAborted();
  const { shape, number, count, locale, createdAt } = request;
  const { width, height } = IMAGE_SIZES[shape];
  const scene = SCENES[number - 1];
  if (!scene) throw new RangeError('There is no picture with this number');
  const [sky, disc, hills] = scene;
  const t = createTranslator(locale);
  const label = t('document.simulated');

  // The band with the label, which hides a part of the picture and is never hidden itself.
  const lines = labelLines(label, width);
  const bandHeight = lines.reduce((sum, { scale }) => sum + scale * (LETTER_ROWS + 4), MARGIN);
  const ground = height - bandHeight;
  let top = ground + MARGIN / 2;
  const placed = lines.map((line) => {
    const lineTop = top + line.scale * 2;
    top += line.scale * (LETTER_ROWS + 4);
    return {
      ...line,
      top: lineTop,
      left: Math.floor((width - widthOf(line.text) * line.scale) / 2),
    };
  });

  const radius = Math.min(width, ground) * 0.22;
  const centerX = width * (0.3 + 0.13 * (number - 1));
  const centerY = ground * 0.38;
  const outlines = hills.map((color, index) => ({
    color,
    heights: Float64Array.from({ length: width }, (_, x) => {
      const phase = number * 1.7 + index * 2.3;
      const wave = Math.sin((x / width) * (5 + 2 * index) + phase);
      const ripple = Math.sin((x / width) * (13 - 2 * index) + 2 * phase);
      return ground * (0.6 + 0.13 * index + 0.05 * wave + 0.02 * ripple);
    }),
  }));

  // Each row starts with its filter, and 0 stands for none.
  const stride = 1 + 3 * width;
  const rows = Buffer.alloc(stride * height);
  /** Covers a pixel with a color, from 0 for not at all to 1. */
  const paint = (at: number, color: Color, amount: number): void => {
    if (amount <= 0) return;
    const share = Math.min(1, amount);
    for (let part = 0; part < 3; part += 1) {
      const before = rows[at + part] ?? 0;
      rows[at + part] = Math.round(before + ((color[part] ?? 0) - before) * share);
    }
  };
  for (let y = 0; y < height; y += 1) {
    if (y % ROWS_PER_PAUSE === 0) await pause(signal);
    const line = placed.find((one) => y >= one.top && y < one.top + LETTER_ROWS * one.scale);
    for (let x = 0; x < width; x += 1) {
      const at = y * stride + 1 + 3 * x;
      if (y >= ground) {
        const isLetter =
          line !== undefined &&
          hasDot(
            line.text,
            Math.floor((x - line.left) / line.scale),
            Math.floor((y - line.top) / line.scale),
          );
        paint(at, isLetter ? PAPER : INK, 1);
        continue;
      }
      paint(at, sky, 1);
      paint(at, disc, radius - Math.hypot(x - centerX, y - centerY) + 0.5);
      for (const { color, heights } of outlines) paint(at, color, y - (heights[x] ?? 0) + 0.5);
    }
  }

  const title = t('media.imageTitle', { number });
  const facts = t('media.imageFacts', { number, count, width, height });
  const bytes = await writePng({
    width,
    height,
    rows,
    texts: { Title: title, Description: label, Software: 'AI Hub', 'Creation Time': createdAt },
    language: locale,
  });
  await pause(signal);
  return {
    bytes,
    mime: 'image/png',
    extension: 'png',
    title,
    preview: describeMedia(title, facts, locale),
  };
};
