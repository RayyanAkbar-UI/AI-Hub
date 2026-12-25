import type { AnswerStage, Locale, TaskType } from '@ai-hub/contracts';
import { DEMO_RESULTS } from './results.ts';
import {
  SCRIPT_LABEL,
  variantFor,
  type ApprovalOutcome,
  type Localized,
  type Script,
  type ScriptQuery,
} from './script.ts';

/** The page of the simulated agent. `.example` can never lead to a real site. */
export const FORM_DESTINATION = 'https://arunika.example/pendaftaran';

/** For a question the person wrote. It never pretends to have read it. */
const askAnswer: Localized<string> = {
  id: 'Ini adalah contoh jawaban yang telah disiapkan, bukan keluaran model AI. Untuk hasil yang berguna, nyatakan tujuan Anda, berikan konteks yang relevan, lalu jelaskan bentuk keluaran yang Anda butuhkan.',
  en: 'This is a prepared sample answer, not the output of an AI model. For a useful result, state your goal, give the relevant context, then describe the output you need.',
};

const NOT_READ: Localized<string> = {
  id: 'Demo ini tidak membaca instruksi Anda, jadi isinya tidak mengikuti permintaan Anda. ',
  en: 'This demo does not read your instructions, so the content does not follow your request. ',
};

type GeneralTask = Exclude<TaskType, 'ask' | 'compare' | 'council'>;

const general: Readonly<Record<GeneralTask, Localized<string>>> = {
  create: {
    id: 'Berkas yang dilampirkan adalah contoh tetap dengan data fiktif. Unduh berkas itu untuk melihat bentuk hasilnya.',
    en: 'The attached file is a fixed sample with invented data. Download it to see what a result looks like.',
  },
  research: {
    id: 'Laporan riset akan menampilkan sumber di samping setiap pernyataan. Tidak ada pencarian web yang dilakukan. Jalankan tugas contoh riset untuk melihat laporan dengan sumber contoh.',
    en: 'A research report shows its sources next to each statement. No web search was made. Run the prepared research task to see a report with sample sources.',
  },
  studio: {
    id: 'Media yang dilampirkan adalah contoh tetap. Media itu dibuat dengan kode untuk proyek AI Hub, bukan oleh model AI.',
    en: 'The attached media is a fixed sample. It was made with code for the AI Hub project, not by an AI model.',
  },
  agent: {
    id: 'Agen hanya disimulasikan. Tidak ada halaman yang dibuka dan tidak ada data yang dikirim.',
    en: 'The agent is only simulated. No page was opened and no data was sent.',
  },
  code: {
    id: 'Tidak ada kode yang ditulis khusus untuk Anda atau dijalankan. Contoh fungsi:\n\nconst total = (items) => items.reduce((sum, item) => sum + item.price, 0);\n\nFungsi ini menjumlahkan harga semua item. Pemeriksaannya hanya simulasi.',
    en: 'No code was written for you or run. A sample function:\n\nconst total = (items) => items.reduce((sum, item) => sum + item.price, 0);\n\nIt adds up the prices of all items. The checks were only simulated.',
  },
  voice: {
    id: 'Ini baru konsep. Mikrofon tidak digunakan dan tidak ada suara yang direkam.\n\nContoh transkrip:\nAnda: “Apa agenda hari ini?”\nAI Hub: “Ada dua rapat. Rapat pertama dimulai pukul 09.00.”',
    en: 'This is only a concept. The microphone was not used and nothing was recorded.\n\nSample transcript:\nYou: “What is on today?”\nAI Hub: “There are two meetings. The first one starts at 09:00.”',
  },
  automation: {
    id: 'Ini baru konsep. Tidak ada jadwal yang dibuat dan tidak ada yang akan berjalan nanti. Langkah yang ditampilkan hanya simulasi.',
    en: 'This is only a concept. No schedule was created and nothing will run later. The steps shown were only simulated.',
  },
};

/** For a file that the task really creates. */
const CREATED: Localized<string> = {
  id: 'Berkas untuk tugas ini berisi laporan contoh dengan nama dan angka fiktif.',
  en: 'The file of this task holds a sample report with invented names and numbers.',
};

const compared: readonly [Localized<string>, ...Localized<string>[]] = [
  {
    id: 'Contoh jawaban pertama: singkat dan langsung ke inti. Cocok jika Anda sudah mengenal topiknya.',
    en: 'First sample answer: short and to the point. It suits you if you already know the topic.',
  },
  {
    id: 'Contoh jawaban kedua: lebih panjang, dengan alasan di balik setiap langkah. Cocok jika topiknya masih baru bagi Anda.',
    en: 'Second sample answer: longer, with the reason behind each step. It suits you if the topic is new to you.',
  },
  {
    id: 'Contoh jawaban ketiga: hanya satu kalimat ringkas. Cocok jika Anda hanya perlu arah awal.',
    en: 'Third sample answer: just one short sentence. It suits you if you only need a first direction.',
  },
  {
    id: 'Contoh jawaban keempat: paling lengkap, dengan pilihan lain dan risikonya. Cocok jika keputusannya penting.',
    en: 'Fourth sample answer: the most complete, with other options and their risks. It suits you if the decision matters.',
  },
];

const stages: Readonly<Record<AnswerStage, Localized<string>>> = {
  draft: {
    id: 'Draf: tahap ini menulis jawaban pertama secara utuh.',
    en: 'Draft: this stage writes a complete first answer.',
  },
  critique: {
    id: 'Kritik: tahap ini mencari kesalahan dan hal yang belum dibahas dalam draf.',
    en: 'Critique: this stage looks for mistakes in the draft and for what it left out.',
  },
  synthesis: {
    id: 'Sintesis: tahap ini menggabungkan draf dan kritik menjadi satu jawaban akhir.',
    en: 'Synthesis: this stage combines the draft and the critique into one final answer.',
  },
  review: {
    id: 'Pemeriksaan ini hanya simulasi. Model simulasi menerima jawaban pertama, tetapi tidak membaca atau memeriksanya. Jadi, jangan anggap jawaban itu sudah benar.\n\nPemeriksaan sungguhan akan mencari kesalahan, hal yang belum dibahas, dan pernyataan tanpa dasar. Model yang memeriksa juga bisa salah.',
    en: 'This review is only simulated. The simulated model was given the first answer, but did not read or check it. So do not take that answer as correct.\n\nA real review would look for mistakes, for what was left out and for statements without a basis. A model that reviews can be wrong as well.',
  },
};

const CRITIQUE_FAILED: Localized<string> = {
  id: 'Tahap kritik gagal, jadi jawaban ini hanya berdasarkan draf dan belum diperiksa.',
  en: 'The critique stage failed, so this answer is based on the draft alone and has not been checked.',
};

const NOT_APPROVED: Localized<string> = {
  id: 'Tindakan ini tidak disetujui, jadi tidak dilakukan. Kredit demo dipakai untuk simulasi ini, bukan untuk tindakan tersebut. ',
  en: 'The action was not approved, so it was not carried out. The demo credits were used for this simulation, not for the action. ',
};

const generalText = (query: ScriptQuery): string => {
  const { taskType, locale, modelId, stage, outcome, critiqueFailed } = query;
  if (taskType === 'compare') return variantFor(compared, modelId)[locale];
  if (stage) {
    return (stage === 'synthesis' && critiqueFailed ? CRITIQUE_FAILED : stages[stage])[locale];
  }
  if (taskType === 'create' && query.makesFile) return CREATED[locale];
  const prefix = outcome && outcome !== 'approved' ? NOT_APPROVED[locale] : '';
  return prefix + general[taskType as GeneralTask][locale];
};

export const findScript = (query: ScriptQuery): Script => {
  const { locale, taskType, sample } = query;
  const label = SCRIPT_LABEL[locale];
  // Prepared tasks have no review of their own, and this text is true for every answer.
  if (query.stage === 'review') return [label + stages.review[locale]];
  if (sample && sample !== 'insufficient_credits' && DEMO_RESULTS[sample].taskType === taskType) {
    const [first, ...rest] = DEMO_RESULTS[sample].find(query);
    return [label + (typeof first === 'string' ? first : ''), ...rest];
  }
  if (taskType === 'ask') return [askAnswer[locale]];
  return [label + NOT_READ[locale] + generalText(query)];
};

const summaries: Readonly<Record<ApprovalOutcome, Localized<string>>> = {
  approved: {
    id: 'Formulir contoh dikirim (simulasi).',
    en: 'The sample form was sent (simulated).',
  },
  denied: {
    id: 'Formulir contoh tidak dikirim, karena Anda menolak.',
    en: 'The sample form was not sent, because you denied it.',
  },
  expired: {
    id: 'Formulir contoh tidak dikirim, karena waktu persetujuan habis.',
    en: 'The sample form was not sent, because the time to approve ran out.',
  },
};

/** What happened to the action, for the stored answer. */
export const toolSummary = (outcome: ApprovalOutcome, locale: Locale): string =>
  summaries[outcome][locale];

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/** What the simulated model says if the person has chosen instructions. */
export const instructionSummary = (locale: Locale): string =>
  ({
    id: 'Model simulasi menerima instruksi khusus Anda, tetapi tidak membaca atau mengikutinya.',
    en: 'The simulated model was given your custom instructions, but does not read or follow them.',
  })[locale];

/** What the simulated model says about the notes and files that it was given. Never their text. */
export const contextSummary = (
  { notes, files }: { readonly notes: number; readonly files: number },
  locale: Locale,
): string => {
  if (notes + files === 0) {
    return {
      id: 'Tidak ada catatan atau berkas dari proyek ini yang cocok dengan permintaan Anda, jadi tidak ada yang dipakai.',
      en: 'Nothing in the notes and files of this project fits your request, so nothing was used.',
    }[locale];
  }
  const given = {
    id: [notes > 0 && `${notes} catatan`, files > 0 && `${files} berkas`],
    en: [notes > 0 && plural(notes, 'note', 'notes'), files > 0 && plural(files, 'file', 'files')],
  }[locale]
    .filter((part) => part !== false)
    .join({ id: ' dan ', en: ' and ' }[locale]);
  return {
    id: `Dari proyek ini, model simulasi menerima ${given}. Isinya tidak dibaca dan tidak memengaruhi jawaban ini.`,
    en: `From this project, the simulated model was given ${given}. It does not read them, and they do not change this answer.`,
  }[locale];
};
