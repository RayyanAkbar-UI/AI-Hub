# Fixtures

Prepared results, sample files and sample sources of the demo, in Bahasa Indonesia and English. Everything is invented. Nothing here was made by an AI model at run time, and nothing is retrieved.

| File                           | Content                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------ |
| `src/results.ts`               | Results of the prepared tasks, by the codes in `DEMO_SAMPLES`                  |
| `src/scripts.ts`               | Answers to everything else. They say that the prompt was not read.             |
| `src/samples.ts`               | List of sample files, and how to load one                                      |
| `src/catalog.ts`, `src/files/` | Generated: SHA-256, sizes and the files as Base64 script modules (see ADR-010) |

## Origin and license of the sample files

All text, numbers and drawings were written for AI Hub. The code in `scripts/` draws the poster and the video. `workers/media` makes the tones. No stock material, photo, recording or model output is used.

| Files, each in both languages                            | Made with                    | Third-party parts inside                                                                      |
| -------------------------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------- |
| Sales report, DOCX                                       | python-docx 1.2.0            | Style template of python-docx (MIT)                                                           |
| Sales report, XLSX                                       | openpyxl 3.1.5               | None                                                                                          |
| Sales report, PPTX                                       | python-pptx 1.0.2            | Slide template of python-pptx (MIT)                                                           |
| Sales report, PDF                                        | Chromium                     | Subsets of Inter and Space Grotesk (OFL-1.1)                                                  |
| Event poster, PNG 1080 × 1350                            | Chromium, ffmpeg             | Letters drawn from the same fonts                                                             |
| Event video, WebM (VP9), 6 seconds, 1280 × 720, no sound | Chromium, ffmpeg             | Letters drawn from the same fonts                                                             |
| Tones, WAV, 6 seconds                                    | `scripts/audio.ts`           | None                                                                                          |
| Previews, WebP                                           | LibreOffice, Poppler, ffmpeg | Letters drawn from the fonts of the file, or from Liberation Sans in place of Arial (OFL-1.1) |

AI Hub's own content has no open-source license (ADR-005).

Each file says that it is a simulated sample: on the page, slide, sheet, image or video, and in the properties of the Office files.

## Building the files again

This is needed only to change a file. It is not part of the build or of CI. The tools above are not dependencies of the repository.

```
python3 scripts/office.py OUTPUT
node scripts/media.ts OUTPUT
node scripts/audio.ts OUTPUT
node scripts/write-modules.ts OUTPUT
```

The content is the same each time, but some files contain the time or random IDs of their tool, so their SHA-256 changes. IDs stay the same. Look at every page again after a change. All modules together must stay below 3 MB, because the offline worker stores them.

The two `check-` scripts open the finished files in a browser and in other software. `evidence/README.md` has the last results. Run them again after a change.
