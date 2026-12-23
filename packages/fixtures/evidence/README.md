# Manual check of the sample files

Run on 2026-12-23. These checks need software that is not part of CI. The unit tests compare the same SHA-256 values in every CI run, so the results stay valid for as long as `src/catalog.ts` does not change.

To repeat them, build the demo, start `pnpm exec vite preview --host 127.0.0.1 --port 4173` in `apps/web-demo`, and then:

```
node packages/fixtures/scripts/check-in-browser.ts OUTPUT http://127.0.0.1:4173/
python3 packages/fixtures/scripts/check-files.py OUTPUT
```

## Tools

Ubuntu 24.04.5 LTS (Linux 6.18.44), Node 26.15.1, Chromium 159.0.8154.112, Python 3.13.18, LibreOffice 24.2.7.2, ffmpeg 6.1.1, Poppler, python-docx 1.2.0, openpyxl 3.1.5, python-pptx 1.0.2, pdfplumber 0.11.10, Pillow 13.0.0.

## Files

Each file was downloaded from the built demo with its button, while the browser was offline. "Pass" means that the SHA-256 of the download is the one in the catalog. The other checks used these downloads.

| File                             | Language | Offline download | Opened with                               | Drawn or played             | SHA-256                                                            |
| -------------------------------- | -------- | ---------------- | ----------------------------------------- | --------------------------- | ------------------------------------------------------------------ |
| `ai-hub-contoh-sample.md`        | both     | Pass             | Read as UTF-8 text                        | Not needed                  | `cc25be1b4bf424ecd45de2092eac3e3cf7349dedae7b3e3123c6264270bbe21a` |
| `contoh-laporan-penjualan.docx`  | id       | Pass             | python-docx: 10 paragraphs, 2 tables      | LibreOffice: 1 page         | `dcbed31e19a66ff01263e6856ed75b4be0964f8854e202d54704bb50ca4a4bbb` |
| `contoh-laporan-penjualan.xlsx`  | id       | Pass             | openpyxl: 3 sheets, total 61,740,000      | LibreOffice: 3 pages        | `0d16f1b450de24c17d9a9b5032c21fb1c8f9ea172d0a001b03ff0c93e9a9b60f` |
| `contoh-laporan-penjualan.pptx`  | id       | Pass             | python-pptx: 4 slides                     | LibreOffice: 4 slides       | `660d847ba715d628f26524afaf9f0383cb618dcb4b21ac55f1f675d1db80eff4` |
| `contoh-laporan-penjualan.pdf`   | id       | Pass             | pdfplumber: 1 page                        | Poppler: 1 page             | `c61ae009db2272627363cb6dac0dbd45b24529ec198bb86a9cbaef2bd6f920c7` |
| `contoh-poster-acara-kopi.png`   | id       | Pass             | Pillow: 1080 × 1350                       | Pillow                      | `d0d17146c375fdb69605dd7ff0ecf48f06698a997977511211450fec3767c1ac` |
| `contoh-video-acara-kopi.webm`   | id       | Pass             | ffprobe: VP9, 1280 × 720, 144 frames, 6 s | Chromium: played to the end | `acf850c28c4c1e989632ef4c50763fd33aad4da186fe0a89eced9a62a4fb769c` |
| `sample-sales-report.docx`       | en       | Pass             | python-docx: 10 paragraphs, 2 tables      | LibreOffice: 1 page         | `24985a1d477b8ca45844d21840aa669c356b13911245aea6644e07cbf0a27f01` |
| `sample-sales-report.xlsx`       | en       | Pass             | openpyxl: 3 sheets, total 61,740,000      | LibreOffice: 3 pages        | `cffdba5344d9ba78c3593755e7373286d86252fd28e70517f1e19dac2f008a8c` |
| `sample-sales-report.pptx`       | en       | Pass             | python-pptx: 4 slides                     | LibreOffice: 4 slides       | `dda351c901f032e81ce1a942d53cb6bc6277a3ab7cea76aa4434148320b25e39` |
| `sample-sales-report.pdf`        | en       | Pass             | pdfplumber: 1 page                        | Poppler: 1 page             | `1890910dc7444bfabfdce2c496d00306565ac7ed8cc8aff838c7c09d6d713531` |
| `sample-coffee-event-poster.png` | en       | Pass             | Pillow: 1080 × 1350                       | Pillow                      | `251c1595083aad7710c2e0afe5a28788b4777f1da8e523ac48aae64c1a4bd8ee` |
| `sample-coffee-event-video.webm` | en       | Pass             | ffprobe: VP9, 1280 × 720, 144 frames, 6 s | Chromium: played to the end | `a07ad5dbacf2542e3580093512bc4fe6a34952e62ec3ab69563587b2cec62515` |

The checks also found the sample label in the header and footer of the DOCX, on a sheet of the XLSX, on every slide and on the page of the PDF. The poster and the video show it in the pictures below.

- `renders.webp`: all 22 pages, slides and pictures, and a still of each video.
- `demo-offline.webp`: the demo after the last download, still offline.

## Previews

Chromium decoded each one. `previews.webp` shows them all. The current interface does not show them yet (P1-02).

| Preview                                      | Size       | SHA-256                                                            |
| -------------------------------------------- | ---------- | ------------------------------------------------------------------ |
| `contoh-laporan-penjualan-docx-preview.webp` | 800 × 1132 | `a1b3d1129d2c8b2e4cbb44c65814d8cbd7a327d4d3a1fc0753ec36e5f04bb438` |
| `contoh-laporan-penjualan-xlsx-preview.webp` | 800 × 566  | `51d7f0ebe4219dfd1e986990e5755b392083126a036594ae616923e1e006f975` |
| `contoh-laporan-penjualan-pptx-preview.webp` | 800 × 450  | `946e2bf0de12a0c79458bca3fdf521014d83021e95775b3497cab59550beb5bf` |
| `contoh-laporan-penjualan-pdf-preview.webp`  | 800 × 1132 | `a235708420815d2f3ef751beeb40e63ff7b5c4b7f8fe84d748ad9ddd41533109` |
| `contoh-poster-acara-kopi-preview.webp`      | 800 × 1000 | `261e8505e5b437fba2f9adf8912b3c335e23273f83e8020120308c040837b196` |
| `contoh-video-acara-kopi-preview.webp`       | 800 × 450  | `6cbb9970068e2b4fd0ddd368378d017229a973ca5a4f81655b84d62c1f16696a` |
| `sample-sales-report-docx-preview.webp`      | 800 × 1132 | `a36c26933f3029dfb9f42158e17e026d9d6b983638dc776102d2fab12c8b4203` |
| `sample-sales-report-xlsx-preview.webp`      | 800 × 566  | `5dd69df17ecb85880bec51c71602f85dc8c2cec2897ec49e89ac946bbabb4b3e` |
| `sample-sales-report-pptx-preview.webp`      | 800 × 450  | `610bb548ba1ed8233d6e119181b604e0a779c143ccacfaea420fbdde46318ba7` |
| `sample-sales-report-pdf-preview.webp`       | 800 × 1132 | `23b9f99bc99f5d1aa62fd085cae4cc9951871b9b520de8731bf711bbcaf830ba` |
| `sample-coffee-event-poster-preview.webp`    | 800 × 1000 | `4b693611291f807a14bdf0f6ebe9abdd74d0ac118aaf4ed7bf3087e8a7b02da0` |
| `sample-coffee-event-video-preview.webp`     | 800 × 450  | `84bfbeb243125d604012036b3996608cf7f3a93387439ece86d2dc99637cb24f` |

## Network

- Offline: 13 of 13 downloads worked, with 0 requests to another address.
- Online: a `fetch` to another address was refused by the network guard of the demo, and a picture from another address by its content security policy.
- The browser ran with name resolution switched off for every address except the demo, as a second barrier.

```
PASS external requests while the demo was used: 0
PASS requests refused by the network guard and by the content security policy: {
  error: 'NetworkBlockedError: Blocked outbound network access to network-check.example. Mock mode only allows loopback.',
  violations: [ 'img-src https://network-check.example/x.png' ]
}
PASS played to the end contoh-video-acara-kopi.webm { videoWidth: 1280, videoHeight: 720, duration: 6, currentTime: 6 }
PASS played to the end sample-coffee-event-video.webm { videoWidth: 1280, videoHeight: 720, duration: 6, currentTime: 6 }
All checks passed
```

## Not run

Microsoft Office, Windows, Safari and Firefox.
