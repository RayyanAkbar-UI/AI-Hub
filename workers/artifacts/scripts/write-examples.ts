/**
 * Writes example files to look at in an Office program and a PDF reader. Manual check, not part of
 * CI. Usage: node scripts/write-examples.ts OUTPUT_DIRECTORY
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderDocument } from '../src/index.ts';
import { crowdedPlan, examplePlan, requestFor } from '../test/plans.ts';

const [output] = process.argv.slice(2);
if (!output) throw new Error('Name a directory for the files');
mkdirSync(output, { recursive: true });
const { signal } = new AbortController();
for (const format of ['docx', 'xlsx', 'pptx', 'pdf'] as const) {
  for (const locale of ['id', 'en'] as const) {
    const { bytes } = await renderDocument(requestFor(examplePlan(format, locale), locale), signal);
    writeFileSync(join(output, `example-${locale}.${format}`), bytes);
  }
  const { bytes } = await renderDocument(requestFor(crowdedPlan(format)), signal);
  writeFileSync(join(output, `crowded.${format}`), bytes);
}
