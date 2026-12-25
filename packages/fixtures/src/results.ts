import type { Citation, CouncilStage, DemoSample, Locale, TaskType } from '@ai-hub/contracts';
import { variantFor, type Localized, type Script, type ScriptQuery } from './script.ts';

/*
 * The results of the prepared tasks. The interface holds their prompts. All names, places,
 * numbers and sources are invented. Plain text only, because nothing renders Markdown yet.
 */

/** One text for every model, or several that the models take in turn. */
type ByModel = Localized<string> | readonly [Localized<string>, ...Localized<string>[]];

export interface DemoResult {
  /** Another task type gets the general answer of that type. */
  readonly taskType: TaskType;
  readonly find: (query: ScriptQuery) => Script;
}

const text = (by: ByModel, { locale, modelId }: ScriptQuery): Script => {
  const localized = 'id' in by ? by : variantFor(by, modelId);
  return [localized[locale]];
};

const studyPlan: ByModel = [
  {
    id: `Jadwal belajar 7 hari untuk ujian statistika, sekitar 90 menit per hari:

Hari 1: Statistika deskriptif. Hitung rata-rata, median, dan simpangan baku dari satu set data kecil.
Hari 2: Peluang dasar. Kerjakan 10 soal tentang peluang bersyarat.
Hari 3: Distribusi normal. Latih membaca tabel z dan mengubah nilai ke skor z.
Hari 4: Sampel dan selang kepercayaan. Tulis arti selang 95% dengan kalimat sendiri.
Hari 5: Uji hipotesis. Kerjakan 3 soal lengkap, dari hipotesis sampai kesimpulan.
Hari 6: Ujian latihan 60 menit tanpa catatan, lalu bahas setiap kesalahan.
Hari 7: Ulangi dua topik terlemah, siapkan rumus, dan istirahat lebih awal.

Setiap hari, mulai dengan 10 menit mengulang materi kemarin. Jika waktu terbatas, dahulukan Hari 3 dan Hari 5.`,
    en: `A 7-day study plan for a statistics exam, about 90 minutes a day:

Day 1: Descriptive statistics. Work out the mean, median and standard deviation of one small data set.
Day 2: Basic probability. Solve 10 problems on conditional probability.
Day 3: The normal distribution. Practice reading a z table and turning values into z scores.
Day 4: Samples and confidence intervals. Write down what a 95% interval means in your own words.
Day 5: Hypothesis tests. Solve 3 full problems, from the hypotheses to the conclusion.
Day 6: A 60-minute practice exam without notes, then go through every mistake.
Day 7: Review your two weakest topics, prepare your formulas and rest early.

Start each day with 10 minutes on yesterday's material. If time is short, do Day 3 and Day 5 first.`,
  },
  {
    id: `Rencana ini membagi 7 hari menjadi tiga tahap, bukan satu topik per hari:

Hari 1–3, pahami: baca ringkasan statistika deskriptif, peluang, dan distribusi. Akhiri setiap hari dengan 5 soal mudah.
Hari 4–5, latih: kerjakan soal campuran tentang selang kepercayaan dan uji hipotesis. Catat jenis kesalahan, bukan hanya jawabannya.
Hari 6, uji: kerjakan satu ujian latihan dengan batas waktu.
Hari 7, rapikan: baca catatan kesalahan dan buat satu lembar rumus.

Pilih rencana ini jika Anda sudah mengenal sebagian besar materi. Jika materinya masih baru, jadwal dengan satu topik per hari lebih aman.`,
    en: `This plan splits the 7 days into three phases instead of one topic a day:

Days 1–3, understand: read a summary of descriptive statistics, probability and distributions. End each day with 5 easy problems.
Days 4–5, practice: solve mixed problems on confidence intervals and hypothesis tests. Note the type of each mistake, not only the answer.
Day 6, test: take one practice exam with a time limit.
Day 7, tidy up: read your list of mistakes and make one formula sheet.

Choose this plan if you already know most of the material. If it is still new, one topic a day is safer.`,
  },
];

const salesReport: Localized<string> = {
  id: `Laporan penjualan bulanan Kedai Kopi Arunika sudah siap sebagai berkas contoh. Semua angkanya fiktif.

Ringkasan November 2026:
• Total penjualan Rp61.740.000, naik 5,0% dari Oktober (Rp58.800.000).
• 3.240 item terjual. Kopi Susu Arunika menyumbang 36,2% dari penjualan.
• Minggu ke-4 paling ramai, dengan Rp16.990.000.

Saran: siapkan stok susu lebih banyak untuk minggu ke-4, dan coba paket Latte dengan Roti Bakar.`,
  en: `The monthly sales report for Kedai Kopi Arunika is ready as a sample file. All of its numbers are invented.

Summary for November 2026:
• Total sales were Rp61,740,000, up 5.0% from October (Rp58,800,000).
• 3,240 items were sold. Kopi Susu Arunika made up 36.2% of sales.
• Week 4 was the busiest, with Rp16,990,000.

Suggestion: stock more milk for week 4, and try a set of Latte and Roti Bakar.`,
};

const costComparison: ByModel = [
  {
    id: `Biaya tetap tidak berubah walaupun jumlah penjualan berubah. Biaya variabel naik dan turun mengikuti jumlah yang terjual.

Contoh kedai kopi dalam satu bulan:
• Biaya tetap: sewa Rp6.000.000 dan gaji Rp9.000.000. Totalnya Rp15.000.000, baik kedai menjual 100 maupun 2.000 cangkir.
• Biaya variabel: biji kopi, susu, dan gelas, Rp8.000 per cangkir. Untuk 1.000 cangkir, biayanya Rp8.000.000.

Dengan harga Rp18.000 per cangkir, setiap cangkir menyisakan Rp10.000 untuk menutup biaya tetap. Jadi, kedai mencapai titik impas pada 1.500 cangkir per bulan.`,
    en: `Fixed costs stay the same when sales change. Variable costs rise and fall with the number of items sold.

A coffee shop in one month, as an example:
• Fixed costs: rent of Rp6,000,000 and wages of Rp9,000,000. That is Rp15,000,000, whether the shop sells 100 or 2,000 cups.
• Variable costs: beans, milk and cups, at Rp8,000 a cup. For 1,000 cups, that is Rp8,000,000.

At a price of Rp18,000 a cup, each cup leaves Rp10,000 to cover the fixed costs. The shop therefore breaks even at 1,500 cups a month.`,
  },
  {
    id: `Cara cepat membedakannya: tanyakan, “Kalau kedai tutup sehari, apakah biaya ini tetap ada?”

Tetap ada, berarti biaya tetap: sewa tempat, gaji bulanan, langganan internet.
Hilang, berarti biaya variabel: biji kopi, susu, gelas, dan sedotan.

Ada juga biaya campuran. Listrik, misalnya, punya biaya langganan yang tetap dan pemakaian mesin espreso yang berubah.

Mengapa ini penting? Saat sepi, biaya variabel turun sendiri, tetapi biaya tetap harus tetap dibayar. Karena itu, periksa biaya tetap dahulu sebelum menambah cabang atau karyawan.`,
    en: `A quick way to tell them apart is to ask, “If the shop closes for a day, is this cost still there?”

Still there means fixed: rent, monthly wages, the internet subscription.
Gone means variable: beans, milk, cups and straws.

Some costs are mixed. Electricity, for example, has a fixed connection fee and a part that changes with the use of the espresso machine.

Why does it matter? In a quiet month, variable costs fall by themselves, but fixed costs still have to be paid. So check your fixed costs first, before you add a branch or staff.`,
  },
  {
    id: `Biaya tetap: sama setiap bulan, misalnya sewa.
Biaya variabel: berubah sesuai penjualan, misalnya biji kopi.`,
    en: `Fixed costs: the same every month, such as rent.
Variable costs: they change with sales, such as beans.`,
  },
  {
    id: `Biaya tetap tidak bergantung pada penjualan. Biaya variabel muncul bersama setiap penjualan. Perbedaan ini menentukan keputusan yang berbeda.

Contoh kedai kopi:
• Menerima pesanan besar dengan diskon: bandingkan harganya dengan biaya variabel. Dengan biaya Rp8.000 per cangkir, harga Rp12.000 masih menyisakan Rp4.000.
• Membuka cabang: hitung tambahan biaya tetap dahulu, karena biaya itu harus dibayar sejak hari pertama.
• Menaikkan harga: setiap tambahan harga langsung menutup biaya tetap, tetapi jumlah pembeli bisa turun.

Batasnya: hampir semua biaya berubah dalam jangka panjang. Sewa pun naik jika kedai pindah ke tempat yang lebih besar. Jadi, tentukan dahulu jangka waktunya, misalnya satu bulan atau satu tahun.`,
    en: `Fixed costs do not depend on sales. Variable costs come with every sale. The difference matters for different decisions.

A coffee shop as an example:
• Taking a large order at a discount: compare the price with the variable cost. At a cost of Rp8,000 a cup, a price of Rp12,000 still leaves Rp4,000.
• Opening a branch: work out the extra fixed costs first, because they have to be paid from the first day.
• Raising the price: every increase goes straight towards the fixed costs, but fewer people may buy.

The limit: in the long run, nearly every cost changes. Even rent goes up if the shop moves to a larger place. So choose the period first, such as one month or one year.`,
  },
];

const earlierOpening: Readonly<Record<CouncilStage | 'withoutCritique', Localized<string>>> = {
  draft: {
    id: `Draf: ya, Kedai Kopi Arunika sebaiknya mencoba buka pukul 06.30, bukan 08.00.

Alasan:
• Pekerja dan mahasiswa membeli kopi sebelum pukul 08.00.
• Sewa sudah dibayar, jadi jam tambahan memakai tempat yang sama.
• Pesaing terdekat dalam contoh ini baru buka pukul 07.30.

Risiko: biaya gaji bertambah dan karyawan harus datang lebih pagi.`,
    en: `Draft: yes, Kedai Kopi Arunika should try opening at 06:30 instead of 08:00.

Reasons:
• Workers and students buy coffee before 08:00.
• The rent is already paid, so extra hours use the same space.
• The nearest competitor in this example opens only at 07:30.

Risks: wages go up, and staff have to come in earlier.`,
  },
  critique: {
    id: `Kritik terhadap draf:
• Permintaan pagi hanya diasumsikan. Tidak ada data jumlah orang yang lewat sebelum pukul 08.00.
• Tambahan biaya tidak dihitung. Dua karyawan selama 1,5 jam per hari perlu dibandingkan dengan laba per cangkir.
• Penjualan pagi bisa jadi hanya pindahan dari jam lain, bukan penjualan baru.
• Draf tidak menyebutkan kapan uji coba harus dihentikan.`,
    en: `Critique of the draft:
• Morning demand is only assumed. There is no count of people passing before 08:00.
• The extra cost is not calculated. Two staff for 1.5 hours a day must be compared with the profit per cup.
• Morning sales may only move from other hours instead of being new.
• The draft does not say when a trial should be stopped.`,
  },
  synthesis: {
    id: `Jawaban bersama: jangan langsung mengubah jam buka. Lakukan uji coba empat minggu dengan batas yang jelas.

1. Selama satu minggu, hitung orang yang lewat antara pukul 06.30 dan 08.00.
2. Jika cukup ramai, buka pukul 06.30 pada Senin sampai Jumat dengan menu terbatas.
3. Hitung targetnya. Dengan tambahan gaji Rp90.000 per hari dan laba Rp10.000 per cangkir, kedai perlu menjual 9 cangkir tambahan per hari.
4. Bandingkan total penjualan harian, bukan hanya penjualan pagi.

Lanjutkan jika targetnya tercapai dalam tiga dari empat minggu. Jika tidak, kembali ke pukul 08.00.

Risiko utama: karyawan kelelahan dan penjualan hanya berpindah jam.`,
    en: `Joint answer: do not change the opening hours right away. Run a four-week trial with clear limits.

1. For one week, count the people passing between 06:30 and 08:00.
2. If there are enough, open at 06:30 from Monday to Friday with a short menu.
3. Set the target. With Rp90,000 of extra wages a day and Rp10,000 of profit a cup, the shop needs to sell 9 extra cups a day.
4. Compare the total sales of each day, not only the morning sales.

Continue if the target is met in three of the four weeks. If not, go back to 08:00.

Main risks: tired staff, and sales that only move to another hour.`,
  },
  withoutCritique: {
    id: `Tahap kritik gagal, jadi jawaban ini hanya berdasarkan draf dan belum diperiksa.

Kedai Kopi Arunika dapat mencoba buka lebih pagi selama empat minggu. Alasannya, sewa sudah dibayar dan pembeli pagi mungkin ada. Risikonya, biaya gaji bertambah.

Sebelum memulai, hitung jumlah orang yang lewat dan tentukan kapan uji coba dihentikan.`,
    en: `The critique stage failed, so this answer is based on the draft alone and has not been checked.

Kedai Kopi Arunika can try opening earlier for four weeks. The rent is already paid, and there may be morning customers. The risk is higher wages.

Before you start, count the people passing by and decide when to stop the trial.`,
  },
};

const SOURCE_HOST = 'https://arunika.example';

interface Source {
  readonly path: string;
  readonly title: Localized<string>;
  readonly claim: Localized<string>;
  readonly id: Localized<string>;
  readonly sha256: Localized<string>;
}

/** `.example` addresses are reserved and can never lead to a real site. */
const sources: readonly Source[] = [
  {
    path: '/survei-kopi',
    title: {
      id: 'Survei Kopi Kota Arunika (sumber contoh)',
      en: 'Arunika City Coffee Survey (sample source)',
    },
    claim: {
      id: '62 dari 100 responden minum kopi setiap hari, paling sering antara pukul 07.00 dan 09.00.',
      en: '62 of 100 respondents drink coffee every day, most often between 07:00 and 09:00.',
    },
    id: {
      id: 'c17a0001-0000-4000-8000-000000000001',
      en: 'c17a0001-0000-4000-8000-000000000002',
    },
    sha256: {
      id: '0f0920cbdbe0d8a8189ac38f05aa9f1f0d39599d5823e18cf942c83337976c26',
      en: 'e389f68ac706b386f52835cd33d988db42a81c286e3e05ea44f195119c4c7bb3',
    },
  },
  {
    path: '/laporan-kedai',
    title: {
      id: 'Laporan Kedai Arunika (sumber contoh)',
      en: 'Arunika Coffee Shop Report (sample source)',
    },
    claim: {
      id: 'Kopi susu dingin adalah pesanan paling umum, yaitu 4 dari 10 cangkir.',
      en: 'Iced milk coffee is the most common order, at 4 of every 10 cups.',
    },
    id: {
      id: 'c17a0002-0000-4000-8000-000000000001',
      en: 'c17a0002-0000-4000-8000-000000000002',
    },
    sha256: {
      id: '0dd26b070c25649ba5e44d7f295c5a43184019e303355c74278c244b12da4431',
      en: '05ed11b484a95fd5a0f591bdc960b4d9640bf631ab3abdb344439d2db51eeaed',
    },
  },
  {
    path: '/catatan-pasar',
    title: {
      id: 'Catatan Pasar Arunika (sumber contoh)',
      en: 'Arunika Market Notes (sample source)',
    },
    claim: {
      id: 'Pada akhir pekan, pengunjung duduk dua kali lebih lama daripada pada hari kerja.',
      en: 'At weekends, visitors stay twice as long as on working days.',
    },
    id: {
      id: 'c17a0003-0000-4000-8000-000000000001',
      en: 'c17a0003-0000-4000-8000-000000000002',
    },
    sha256: {
      id: '3c9b5be944c4e2356140d13f17efb5db1b9d9a53ec2c15717dbb56344db40277',
      en: '446cec9ab2389897ba65623586fbceda917888147cc156d07589213d20d77d85',
    },
  },
];

const cite = (index: number, locale: Locale): Script => {
  const source = sources[index];
  if (!source) return [];
  const citation: Citation = {
    id: source.id[locale],
    sourceUrl: `${SOURCE_HOST}${source.path}`,
    title: source.title[locale],
    retrievedAt: '2026-12-23T00:00:00.000Z',
    excerptSha256: source.sha256[locale],
    linkedClaim: source.claim[locale],
    sourceMode: 'mock',
  };
  return [source.claim[locale], { citation }];
};

const coffeeHabits = ({ locale }: ScriptQuery): Script => {
  const [intro, orders, weekend, end] = {
    id: [
      'Laporan contoh: kebiasaan minum kopi di kota fiktif Arunika. Sumbernya juga contoh dan tidak pernah diambil dari web.\n\nKapan: ',
      '\n\nApa: ',
      '\n\nDi mana: ',
      '\n\nKesimpulan: kopi pagi bersifat rutin, sedangkan kunjungan akhir pekan lebih santai.\n\nBatasan: satu survei kecil tidak mewakili seluruh kota.',
    ],
    en: [
      'Sample report: coffee drinking habits in the fictional city of Arunika. The sources are samples too and were never retrieved from the web.\n\nWhen: ',
      '\n\nWhat: ',
      '\n\nWhere: ',
      '\n\nConclusion: morning coffee is a routine, while weekend visits are more relaxed.\n\nLimits: one small survey does not represent the whole city.',
    ],
  }[locale] as [string, string, string, string];
  return [intro, ...cite(0, locale), orders, ...cite(1, locale), weekend, ...cite(2, locale), end];
};

const tastingPoster: Readonly<Record<'image' | 'video', Localized<string>>> = {
  image: {
    id: `Poster contoh untuk acara mencicipi kopi sudah siap, dengan gaya ilustrasi sederhana.

Isinya: cangkir kopi besar, matahari pagi, nama acara, waktu, dan tempat. Acara dan tempatnya fiktif.

Asal: digambar dengan kode untuk proyek AI Hub, bukan dibuat oleh model gambar.`,
    en: `A sample poster for a coffee tasting event is ready, in a simple illustration style.

It shows a large coffee cup, a morning sun, the name of the event, the time and the place. The event and the place are invented.

Origin: drawn with code for the AI Hub project, not made by an image model.`,
  },
  video: {
    id: `Video contoh berdurasi 6 detik untuk acara mencicipi kopi sudah siap. Video ini tidak bersuara.

Isinya: matahari terbit di belakang cangkir kopi, lalu nama acara muncul. Acaranya fiktif.

Asal: dianimasikan dengan kode untuk proyek AI Hub, bukan dibuat oleh model video.`,
    en: `A 6-second sample video for a coffee tasting event is ready. It has no sound.

It shows the sun rising behind a coffee cup, and then the name of the event. The event is invented.

Origin: animated with code for the AI Hub project, not made by a video model.`,
  },
};

const eventForm: Readonly<Record<'approved' | 'denied' | 'expired', Localized<string>>> = {
  approved: {
    id: `Simulasi selesai. Formulir pendaftaran acara di situs contoh diisi dan “dikirim” setelah Anda menyetujuinya.

• Nama: Peserta Contoh
• Acara: Mencicipi Kopi Arunika
• Jumlah peserta: 1

Situs ini tidak nyata. Tidak ada halaman yang dibuka dan tidak ada data yang dikirim.`,
    en: `The simulation is finished. The event registration form on the sample site was filled in and “sent” after you approved it.

• Name: Peserta Contoh
• Event: Arunika Coffee Tasting
• Number of people: 1

The site is not real. No page was opened and no data was sent.`,
  },
  denied: {
    id: `Anda menolak tindakan ini, jadi formulir tidak dikirim.

Dalam simulasi, agen sudah membuka situs contoh dan menyiapkan isian dengan nama Peserta Contoh, lalu berhenti. Jalankan tugas lagi jika Anda ingin menyetujuinya.

Kredit demo dipakai untuk simulasi ini, bukan untuk tindakan yang ditolak.`,
    en: `You denied this action, so the form was not sent.

In the simulation, the agent opened the sample site and prepared the form with the name Peserta Contoh, and then stopped. Run the task again if you want to approve it.

The demo credits were used for this simulation, not for the denied action.`,
  },
  expired: {
    id: `Waktu persetujuan habis, jadi formulir tidak dikirim.

Tanpa persetujuan Anda, agen tidak melakukan tindakan tersebut. Jalankan tugas lagi jika Anda ingin mencobanya.

Kredit demo dipakai untuk simulasi ini, bukan untuk tindakan tersebut.`,
    en: `The time to approve ran out, so the form was not sent.

Without your approval, the agent does not carry out the action. Run the task again if you want to try it.

The demo credits were used for this simulation, not for the action.`,
  },
};

const mondaySummary: Localized<string> = {
  id: `Contoh otomasi: ringkasan penjualan setiap Senin pukul 08.00.

Langkah yang disimulasikan:
1. Ambil data penjualan contoh minggu lalu.
2. Hitung total dan produk terlaris.
3. Susun ringkasan.

Contoh ringkasan: penjualan minggu lalu Rp16.990.000, naik 9,8% dari minggu sebelumnya. Produk terlaris: Kopi Susu Arunika.

Ini baru konsep. Tidak ada jadwal yang dibuat, dan tidak ada yang akan berjalan pada hari Senin.`,
  en: `Sample automation: a sales summary every Monday at 08:00.

Simulated steps:
1. Get last week's sample sales data.
2. Work out the total and the best-selling product.
3. Write the summary.

Sample summary: sales last week were Rp16,990,000, up 9.8% from the week before. Best seller: Kopi Susu Arunika.

This is only a concept. No schedule was created, and nothing will run on Monday.`,
};

/** `insufficient_credits` has no result, because it always ends with that error. */
export const DEMO_RESULTS: Readonly<
  Record<Exclude<DemoSample, 'insufficient_credits'>, DemoResult>
> = {
  study_plan: { taskType: 'ask', find: (query) => text(studyPlan, query) },
  sales_report: { taskType: 'create', find: (query) => text(salesReport, query) },
  cost_comparison: { taskType: 'compare', find: (query) => text(costComparison, query) },
  earlier_opening: {
    taskType: 'council',
    find: (query) => {
      const { stage, critiqueFailed } = query;
      const part = stage === 'synthesis' && critiqueFailed ? 'withoutCritique' : stage;
      // A council has no review.
      return text(earlierOpening[part === null || part === 'review' ? 'synthesis' : part], query);
    },
  },
  coffee_habits: { taskType: 'research', find: coffeeHabits },
  tasting_poster: {
    taskType: 'studio',
    find: (query) => text(tastingPoster[query.outputFormat === 'video' ? 'video' : 'image'], query),
  },
  event_form: {
    taskType: 'agent',
    find: (query) => text(eventForm[query.outcome ?? 'denied'], query),
  },
  monday_summary: { taskType: 'automation', find: (query) => text(mondaySummary, query) },
};
