import type { MediaOptions } from '@ai-hub/contracts';
import type { Localized, ScriptQuery } from './script.ts';

/** The prepared video and sound always have this length. */
export const SAMPLE_SECONDS = { video: 6, audio: 6 } as const;
const SAMPLE_SHAPE: MediaOptions['shape'] = 'portrait';

const secondsIn: Localized<(seconds: number) => string> = {
  id: (seconds) => `${seconds} detik`,
  en: (seconds) => (seconds === 1 ? '1 second' : `${seconds} seconds`),
};

const PREPARED: Localized<string> = {
  id: 'Media yang dilampirkan adalah contoh tetap. Media itu dibuat dengan kode untuk proyek AI Hub, bukan oleh model AI.',
  en: 'The attached media is a fixed sample. It was made with code for the AI Hub project, not by an AI model.',
};

const drawn: Localized<(count: number) => string> = {
  id: (count) =>
    count === 1
      ? 'Gambar untuk tugas ini digambar dengan kode, bukan oleh model AI. Di gambar itu tertulis bahwa hasilnya simulasi.'
      : `${count} gambar untuk tugas ini digambar dengan kode, bukan oleh model AI. Di setiap gambar tertulis bahwa hasilnya simulasi.`,
  en: (count) =>
    count === 1
      ? 'The image of this task was drawn with code, not by an AI model. It says that it is simulated.'
      : `The ${count} images of this task were drawn with code, not by an AI model. Each one says that it is simulated.`,
};

const SOUND: Localized<string> = {
  id: 'Audio untuk tugas ini berisi nada yang dibuat dengan kode, bukan oleh model AI. Tiga bunyi pendek menandakan bahwa hasilnya simulasi.',
  en: 'The audio of this task holds tones made with code, not by an AI model. Three short beeps say that it is simulated.',
};

const otherLength: Localized<(asked: string, fixed: string) => string> = {
  id: (asked, fixed) =>
    `Anda meminta ${asked}, tetapi contoh ini selalu berdurasi ${fixed}. Kredit demo dihitung dari durasi yang Anda minta.`,
  en: (asked, fixed) =>
    `You asked for ${asked}, but this sample is always ${fixed} long. The demo credits follow from the length you asked for.`,
};

const OTHER_IMAGES: Localized<string> = {
  id: 'Contoh ini selalu satu gambar tegak, berapa pun jumlah dan apa pun bentuk yang Anda pilih. Kredit demo dihitung dari jumlah yang Anda pilih.',
  en: 'This sample is always one portrait image, whatever number and shape you choose. The demo credits follow from the number you chose.',
};

type MediaQuery = Pick<ScriptQuery, 'outputFormat' | 'media' | 'makesFile' | 'locale'>;

/** Whether the task delivers a prepared file, and not one that was made for it. */
export const isPreparedMedia = ({ outputFormat, makesFile }: MediaQuery): boolean =>
  outputFormat === 'video' || !makesFile;

/** What the person asked for and does not get, because the file is a prepared one. */
export const mediaDifference = (query: MediaQuery): string | undefined => {
  const { outputFormat = 'image', media, locale } = query;
  if (!media || !isPreparedMedia(query)) return undefined;
  if (outputFormat === 'video' || outputFormat === 'audio') {
    const fixed = SAMPLE_SECONDS[outputFormat];
    if (media.seconds === undefined || media.seconds === fixed) return undefined;
    const inWords = secondsIn[locale];
    return otherLength[locale](inWords(media.seconds), inWords(fixed));
  }
  const isSame = media.count === 1 && (media.shape ?? SAMPLE_SHAPE) === SAMPLE_SHAPE;
  return isSame ? undefined : OTHER_IMAGES[locale];
};

/** What a media task delivers, if nothing was prepared for its prompt. */
export const mediaText = (query: MediaQuery): string => {
  const { outputFormat, media, locale } = query;
  if (isPreparedMedia(query)) return PREPARED[locale];
  return outputFormat === 'audio' ? SOUND[locale] : drawn[locale](media?.count ?? 1);
};
