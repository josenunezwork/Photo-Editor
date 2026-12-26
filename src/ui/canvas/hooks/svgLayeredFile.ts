import type { Compositor } from '@/engine/Compositor';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { createSvgExport, SVG_MIME_TYPE, SvgExportEmpty } from '@/lib/project/svgExport';
import type { Document } from '@/model/Document';

import type { SavedSelection } from '@/model/SavedSelection';
import { LAYERED_EXPORT_COPY } from './layeredExportCopy';
import { LayeredExportPreflightRefusal } from './layeredExportRefusal';

/** The document, or only some of its layers, as the SVG file of a layered export. */
export async function svgLayeredFile(document: Document, only: ReadonlySet<string> | undefined, requestedFileName: string | undefined,
  { assertSource, compositor, savedSelections }: { readonly assertSource: () => void; readonly compositor: Compositor; readonly savedSelections?: readonly SavedSelection[] }) {
  assertSource();
  const result = await createSvgExport({ document, only, savedSelections, drawPixels: (part) => {
    assertSource();
    compositor.invalidate();
    try { return compositor.readCompositePixelsSrgb(part); } finally { compositor.invalidate(); }
  } }).catch((error: unknown) => {
    throw error instanceof SvgExportEmpty ? new LayeredExportPreflightRefusal(LAYERED_EXPORT_COPY.nothingShown, 'error') : error;
  });
  const lost = result.warnings.filter(({ severity }) => severity === 'lossy');
  return { data: result.blob, page: result, mimeType: SVG_MIME_TYPE, warnings: result.warnings,
    fileName: `${sanitizeFileName(requestedFileName?.trim().replace(/(?:\.svg)+$/i, '') || document.name || 'Untitled')}.svg`,
    fidelity: lost.length > 0 ? 'lossy' as const : 'full' as const, warningSummary: lost[0]?.message ?? null };
}
