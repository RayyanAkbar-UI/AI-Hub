import type { ArtifactPreview, DocumentPlan, RenderRequest } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { checkRequest } from './check.ts';
import { renderDocx } from './docx.ts';
import { RenderRefusedError } from './errors.ts';
import { calculateSheet, type CellValue } from './formulas.ts';
import { RENDER_LIMITS } from './limits.ts';
import { LANGUAGE } from './locale.ts';
import { Pace } from './pace.ts';
import { renderPdf } from './pdf.ts';
import { renderPptx } from './pptx.ts';
import { renderPreview } from './preview.ts';
import { renderWorkbook, withFreeNames } from './xlsx.ts';

export { parseRequest } from './check.ts';
export { type RenderRefusal, RenderRefusedError } from './errors.ts';
export { RENDER_LIMITS } from './limits.ts';

/** A finished file. The caller adds the owner, the hash and the place where it is stored. */
export interface RenderedFile {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mime: string;
  readonly extension: RenderRequest['plan']['format'];
  /** What the file holds, as text (contract 2.6.0). */
  readonly preview: ArtifactPreview;
}

/**
 * Turns a plan into a file (ADR-015, ADR-016). It checks the plan again, reads no file, opens no
 * connection and runs nothing from the plan. The same request gives the same bytes.
 *
 * It throws `RenderRefusedError` for a request that it does not accept, and the reason of `signal`
 * when the caller stops it. In both cases there is no file, not even a part of one.
 */
export type RenderDocument = (request: RenderRequest, signal: AbortSignal) => Promise<RenderedFile>;

const OFFICE = 'application/vnd.openxmlformats-officedocument';
const MIME: Readonly<Record<RenderedFile['extension'], string>> = {
  docx: `${OFFICE}.wordprocessingml.document`,
  xlsx: `${OFFICE}.spreadsheetml.sheet`,
  pptx: `${OFFICE}.presentationml.presentation`,
  pdf: 'application/pdf',
};

/** The names that the file has, so that the preview has them too. */
const withFinalNames = (plan: DocumentPlan): DocumentPlan =>
  plan.format === 'xlsx' ? { ...plan, sheets: withFreeNames(plan.sheets) } : plan;

const render = (
  { plan, locale, sourceMode, createdAt }: RenderRequest,
  values: readonly CellValue[][][],
  pace: Pace,
) => {
  const label = sourceMode === 'mock' ? createTranslator(locale)('document.simulated') : undefined;
  const shared = { locale, createdAt, label };
  switch (plan.format) {
    case 'docx':
      return renderDocx({ ...shared, title: plan.title, blocks: plan.blocks }, pace);
    case 'pdf':
      return renderPdf({ ...shared, title: plan.title, blocks: plan.blocks }, pace);
    case 'pptx':
      return renderPptx({ ...shared, title: plan.title, slides: plan.slides }, pace);
    case 'xlsx':
      return renderWorkbook(
        { ...shared, language: LANGUAGE[locale], title: plan.title, sheets: plan.sheets, values },
        pace,
      );
  }
};

export const renderDocument: RenderDocument = async (request, signal) => {
  const pace = new Pace(signal);
  const checked = checkRequest(request);
  const plan = withFinalNames(checked.plan);
  // Once for the file and the preview.
  const values: CellValue[][][] = [];
  if (plan.format === 'xlsx') {
    for (const sheet of plan.sheets) values.push(await calculateSheet(sheet, pace));
  }
  const file = await render({ ...checked, plan }, values, pace);
  await pace.pause();
  if (file.length > RENDER_LIMITS.fileBytes) {
    throw new RenderRefusedError('too_large', 'The finished file is too large');
  }
  const { format } = plan;
  return {
    bytes: new Uint8Array(file),
    mime: MIME[format],
    extension: format,
    preview: await renderPreview(plan, checked.locale, values, pace),
  };
};
