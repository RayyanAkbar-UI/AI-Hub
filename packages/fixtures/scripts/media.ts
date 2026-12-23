/**
 * Step 2: writes the PDF, the posters, the videos and all previews.
 * Usage: node media.ts OUTPUT_DIRECTORY, after office.py. Needs ffmpeg with libvpx-vp9 and
 * libwebp, LibreOffice and pdftoppm. See ../README.md.
 */
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2];
if (!out) throw new Error('Name the output directory');
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'ai-hub-media-'));

const font = (family: string, name: string): string => {
  const path = `../../ui/node_modules/@fontsource-variable/${name}/files/${name}-latin-wght-normal.woff2`;
  const data = readFileSync(new URL(path, import.meta.url)).toString('base64');
  return `@font-face { font-family: '${family}'; font-weight: 100 900; src: url(data:font/woff2;base64,${data}); }`;
};
const FONTS = font('Inter', 'inter') + font('Space Grotesk', 'space-grotesk');

const PRODUCTS = [
  ['Kopi Susu Arunika', 1240, 18_000],
  ['Latte', 540, 25_000],
  ['Americano', 620, 20_000],
  ['Roti Bakar', 460, 17_000],
  ['Teh Tarik', 380, 15_000],
] as const;
const WEEKS = [14_210_000, 15_060_000, 15_480_000, 16_990_000];
const TOTAL = PRODUCTS.reduce((sum, [, units, price]) => sum + units * price, 0);

const TEXTS = {
  id: {
    lang: 'id-ID',
    report: 'contoh-laporan-penjualan',
    poster: 'contoh-poster-acara-kopi',
    video: 'contoh-video-acara-kopi',
    label: 'CONTOH SIMULASI. Bukan hasil AI. Semua data fiktif.',
    title: 'Laporan Penjualan Bulanan',
    period: 'November 2026',
    summary:
      'Penjualan November mencapai Rp61.740.000, naik 5,0% dari Oktober (Rp58.800.000). Kopi Susu Arunika adalah produk terlaris, dengan 36,2% dari penjualan.',
    facts: ['Total penjualan', 'Dibanding Oktober', 'Item terjual'],
    products: 'Penjualan per produk',
    head: ['Produk', 'Terjual', 'Harga (Rp)', 'Penjualan (Rp)', 'Porsi'],
    total: 'Total',
    weeks: 'Penjualan per minggu, dalam juta rupiah',
    week: 'Minggu',
    next: 'Saran untuk Desember',
    advice: [
      'Siapkan stok susu lebih banyak untuk minggu ke-4, minggu paling ramai.',
      'Coba paket Latte dengan Roti Bakar untuk menaikkan penjualan makanan.',
      'Catat penjualan per jam agar jadwal karyawan sesuai dengan jam ramai.',
    ],
    event: ['Mencicipi', 'Kopi Arunika'],
    when: 'Sabtu, 16 Januari 2027 · 09.00–11.00',
    where: 'Kedai Kopi Arunika',
    mediaLabel: 'CONTOH · Bukan hasil AI · Acara fiktif',
  },
  en: {
    lang: 'en-US',
    report: 'sample-sales-report',
    poster: 'sample-coffee-event-poster',
    video: 'sample-coffee-event-video',
    label: 'SIMULATED SAMPLE. Not an AI result. All data is invented.',
    title: 'Monthly Sales Report',
    period: 'November 2026',
    summary:
      'Sales in November reached Rp61,740,000, up 5.0% from October (Rp58,800,000). Kopi Susu Arunika was the best seller, with 36.2% of sales.',
    facts: ['Total sales', 'Compared with October', 'Items sold'],
    products: 'Sales by product',
    head: ['Product', 'Sold', 'Price (Rp)', 'Sales (Rp)', 'Share'],
    total: 'Total',
    weeks: 'Sales by week, in millions of rupiah',
    week: 'Week',
    next: 'Suggestions for December',
    advice: [
      'Stock more milk for week 4, the busiest week.',
      'Try a set of Latte and Roti Bakar to raise food sales.',
      'Record sales by hour, so that staff schedules match the busy hours.',
    ],
    event: ['Arunika', 'Coffee Tasting'],
    when: 'Saturday, January 16, 2027 · 09:00–11:00',
    where: 'Kedai Kopi Arunika',
    mediaLabel: 'SAMPLE · Not an AI result · Invented event',
  },
} as const;
type Texts = (typeof TEXTS)[keyof typeof TEXTS];

const report = (t: Texts): string => {
  const number = (value: number) => value.toLocaleString(t.lang);
  const share = (value: number) =>
    value.toLocaleString(t.lang, { style: 'percent', minimumFractionDigits: 1 });
  const rows = PRODUCTS.map(([name, units, price]) =>
    [name, number(units), number(price), number(units * price), share((units * price) / TOTAL)]
      .map((value) => `<td>${value}</td>`)
      .join(''),
  );
  const units = number(PRODUCTS.reduce((sum, [, count]) => sum + count, 0));
  const facts = [`Rp${number(TOTAL)}`, `+${share(0.05)}`, units];
  return `<!doctype html><html lang="${t.lang}"><title>${t.title} - Kedai Kopi Arunika</title><style>${FONTS}
@page { size: A4; margin: 0 }
* { box-sizing: border-box; margin: 0 }
body { width: 210mm; height: 296mm; padding: 16mm 18mm; font: 10.5pt/1.5 Inter; color: #191d17; display: flex; flex-direction: column; gap: 5.5mm; -webkit-print-color-adjust: exact }
h1 { font: 600 28pt/1.15 'Space Grotesk'; color: #365414 } h2 { font: 600 14pt/1.3 'Space Grotesk'; color: #365414; margin-bottom: 2mm }
.label { font-weight: 600; font-size: 9pt; color: #51574b } .facts { display: flex; gap: 4mm }
.facts div { flex: 1; background: #e4edcf; padding: 4mm } .facts b { display: block; font: 600 17pt/1.3 'Space Grotesk'; color: #365414 }
table { width: 100%; border-collapse: collapse } td, th { padding: 2mm; text-align: right; border-bottom: 1px solid #d0d4c9 } td:first-child, th:first-child { text-align: left }
th, tfoot td { background: #e4edcf; font-weight: 600 }
.bars { display: flex; gap: 8mm; align-items: flex-end; height: 44mm } .bars div { flex: 1; text-align: center } .bars i { display: block; background: #365414 }
ul { padding-left: 5mm } footer { margin-top: auto }
</style><p class="label">${t.label}</p>
<header><h1>${t.title}</h1><p>Kedai Kopi Arunika · ${t.period}</p></header>
<p>${t.summary}</p>
<div class="facts">${facts.map((fact, index) => `<div><b>${fact}</b>${t.facts[index] ?? ''}</div>`).join('')}</div>
<section><h2>${t.products}</h2><table><thead><tr>${t.head.map((name) => `<th>${name}</th>`).join('')}</tr></thead>
<tbody>${rows.map((row) => `<tr>${row}</tr>`).join('')}</tbody>
<tfoot><tr><td>${t.total}</td><td>${units}</td><td></td><td>${number(TOTAL)}</td><td>${share(1)}</td></tr></tfoot></table></section>
<section><h2>${t.weeks}</h2><div class="bars">${WEEKS.map((value, index) => `<div>${(value / 1e6).toLocaleString(t.lang, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}<i style="height:${((value / 17e6) * 31).toFixed(1)}mm"></i>${t.week} ${index + 1}</div>`).join('')}</div></section>
<section><h2>${t.next}</h2><ul>${t.advice.map((line) => `<li>${line}</li>`).join('')}</ul></section>
<footer class="label">${t.label}</footer></html>`;
};

/** The cup, 520 wide and 440 high. */
const cup = (steam: number): string => `
<g fill="none" stroke="#E7E4DE" stroke-width="14" stroke-linecap="round">${[170, 250, 330]
  .map((x, index) => {
    const sway = 14 * Math.sin(steam + index);
    return `<path d="M${x} 60 q${(-26 + sway).toFixed(1)} -32 0 -62 t0 -62"/>`;
  })
  .join('')}</g>
<path d="M410 150 h38 a62 62 0 0 1 0 124 h-58" fill="none" stroke="#E7E4DE" stroke-width="26"/>
<path d="M70 100 h360 v120 a150 150 0 0 1 -150 150 h-60 a150 150 0 0 1 -150 -150 z" fill="#E7E4DE"/>
<ellipse cx="250" cy="102" rx="180" ry="34" fill="#F5F3EE"/><ellipse cx="250" cy="104" rx="154" ry="24" fill="#6B4226"/>
<ellipse cx="236" cy="102" rx="70" ry="9" fill="#C89B6D"/>
<rect x="10" y="388" width="480" height="26" rx="13" fill="#C8E88D"/>`;

const svg = (width: number, height: number, content: string): string =>
  `<!doctype html><style>${FONTS} * { margin: 0 } svg { display: block }</style><svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${content}</svg>`;

const poster = (t: Texts): string =>
  svg(
    1080,
    1350,
    `<rect width="1080" height="1350" fill="#F5F3EE"/>
<rect width="1080" height="800" fill="#1D201B"/><clipPath id="sky"><rect width="1080" height="800"/></clipPath>
<circle cx="540" cy="560" r="330" fill="#C8E88D" clip-path="url(#sky)"/>
<circle cx="540" cy="560" r="410" fill="none" stroke="#C8E88D" stroke-width="4" clip-path="url(#sky)"/>
<rect y="700" width="1080" height="100" fill="#28391D"/>
<g transform="translate(262 318)"><g style="mix-blend-mode:normal">${cup(0.6).replaceAll('stroke="#E7E4DE" stroke-width="14"', 'stroke="#1D201B" stroke-width="14"')}</g></g>
<g fill="#191D17"><text x="80" y="930" font-family="Space Grotesk" font-weight="700" font-size="104">${t.event[0]}</text>
<text x="80" y="1040" font-family="Space Grotesk" font-weight="700" font-size="104">${t.event[1]}</text>
<g font-family="Inter" font-size="36"><text x="80" y="1130" font-weight="600">${t.when}</text><text x="80" y="1182">${t.where}</text></g></g>
<rect y="1250" width="1080" height="100" fill="#365414"/>
<text x="540" y="1311" text-anchor="middle" font-family="Inter" font-weight="600" font-size="32" fill="#FFFFFF">${t.mediaLabel}</text>`,
  );

const FRAMES_PER_SECOND = 24;
const FRAMES = 6 * FRAMES_PER_SECOND;
const ease = (value: number): number => {
  const x = Math.min(1, Math.max(0, value));
  return x * x * (3 - 2 * x);
};

const frame = (t: Texts, index: number): string => {
  const seconds = index / FRAMES_PER_SECOND;
  const sun = 620 - 300 * ease(seconds / 2.5);
  const words = ease((seconds - 2.2) / 0.9);
  const cupX = 390 - 280 * ease((seconds - 1.6) / 1.2);
  return svg(
    1280,
    720,
    `<rect width="1280" height="720" fill="#1D201B"/><clipPath id="sky"><rect width="1280" height="540"/></clipPath>
<circle cx="${(cupX + 250).toFixed(1)}" cy="${sun.toFixed(1)}" r="210" fill="#C8E88D" clip-path="url(#sky)"/>
<rect y="540" width="1280" height="100" fill="#28391D"/>
<g transform="translate(${cupX.toFixed(1)} 170)">${cup(seconds * 2.1).replaceAll('stroke="#E7E4DE" stroke-width="14"', 'stroke="#51574B" stroke-width="14"')}</g>
<g opacity="${words.toFixed(3)}" fill="#E7E4DE" transform="translate(0 ${(24 * (1 - words)).toFixed(1)})">
<g font-family="Space Grotesk" font-weight="700" font-size="76"><text x="680" y="270">${t.event[0]}</text><text x="680" y="352">${t.event[1]}</text></g>
<g font-family="Inter" font-size="24"><text x="682" y="412" font-weight="600">${t.when}</text><text x="682" y="448">${t.where}</text></g></g>
<rect y="640" width="1280" height="80" fill="#365414"/>
<text x="640" y="690" text-anchor="middle" font-family="Inter" font-weight="600" font-size="28" fill="#FFFFFF">${t.mediaLabel}</text>`,
  );
};

const run = (command: string, args: readonly string[]): void => {
  execFileSync(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
};
const ffmpeg = (...args: string[]): void => run('ffmpeg', ['-v', 'error', '-y', ...args]);

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const shoot = async (html: string, width: number, height: number, path: string) => {
    await page.setViewportSize({ width, height });
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path });
  };
  /** At most 800 pixels wide, because it is only shown on the screen. */
  const preview = (source: string, name: string): void =>
    ffmpeg(
      '-i',
      source,
      '-vf',
      'scale=800:-2',
      '-quality',
      '80',
      join(out, `${name}-preview.webp`),
    );

  for (const t of Object.values(TEXTS)) {
    await page.setContent(report(t));
    await page.evaluate(() => document.fonts.ready);
    // Chromium writes the current time. This is the date of all samples.
    const pdf = (await page.pdf({ preferCSSPageSize: true, tagged: true })).toString('latin1');
    writeFileSync(
      join(out, `${t.report}.pdf`),
      pdf.replace(/(Date \(D:)\d{14}/g, '$120261223000000'),
      'latin1',
    );
    // The page that says most about the file.
    for (const [extension, number] of [
      ['docx', '1'],
      ['xlsx', '2'],
      ['pptx', '1'],
      ['pdf', '1'],
    ] as const) {
      const file = join(out, `${t.report}.${extension}`);
      if (extension !== 'pdf') {
        run('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', work, file]);
      }
      const source = extension === 'pdf' ? file : join(work, `${t.report}.pdf`);
      const image = join(work, 'page');
      run('pdftoppm', [
        '-r',
        '120',
        '-png',
        '-singlefile',
        '-f',
        number,
        '-l',
        number,
        source,
        image,
      ]);
      preview(`${image}.png`, `${t.report}-${extension}`);
    }

    const image = join(work, 'poster.png');
    await shoot(poster(t), 1080, 1350, image);
    ffmpeg(
      '-i',
      image,
      '-vf',
      'split[a][b];[a]palettegen=stats_mode=single[p];[b][p]paletteuse=dither=none',
      join(out, `${t.poster}.png`),
    );
    preview(image, t.poster);

    for (let index = 0; index < FRAMES; index += 1) {
      await shoot(frame(t, index), 1280, 720, join(work, `${String(index).padStart(3, '0')}.png`));
    }
    const input = ['-framerate', String(FRAMES_PER_SECOND), '-i', join(work, '%03d.png')];
    const codec = ['-c:v', 'libvpx-vp9', '-crf', '34', '-b:v', '0', '-pix_fmt', 'yuv420p'];
    ffmpeg(
      ...input,
      ...codec,
      '-metadata',
      `title=${t.mediaLabel}`,
      '-fflags',
      '+bitexact',
      join(out, `${t.video}.webm`),
    );
    preview(join(work, `${FRAMES - 1}.png`), t.video);
  }
} finally {
  await browser.close();
  rmSync(work, { recursive: true });
}
