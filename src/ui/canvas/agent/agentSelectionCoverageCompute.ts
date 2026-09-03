import type { Selection } from '@/model/Selection';
import { selectionValue } from '@/ui/canvas/pixelOps/coverage';
import type {
  AgentImageInspectionRect,
  AgentSelectionCoverageInputV1,
} from '@/lib/automation/agent/agentImageInspection';
import {
  AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS,
  agentImageInspectionMaxEdge,
} from './agentImageInspectionSample';

/**
 * ADR 0031 `selection-coverage`: samples the document selection on a bounded
 * grid (≤ the readback pixel cap) and reports coverage as basis points of the
 * whole document and of the supplied selection bounds rect. Pure over the
 * `Selection` model — no GPU readback, no pixels, no identity. Returns null
 * for invalid dimensions or an out-of-document bounds rect.
 *
 * Bundle note: this module is reached only through dynamic imports (the
 * CanvasView inspection seam and the Agent Run workspace) and is routed into
 * the on-demand agent segment — coverage math is agent-run traffic and must
 * not ride the install-precached set.
 */
/**
 * The CanvasView inspection seam: derives the clamped selection-bounds rect
 * from a live document and answers coverage, or null when there is no live
 * bounded selection. Kept here (not in the entry chunk) with the math it uses.
 */
export function readAgentSelectionCoverageV1(
  document: Readonly<{ width: number; height: number; selection: Selection | null }>,
): AgentSelectionCoverageInputV1 | null {
  const selection = document.selection;
  const bounds = selection?.bounds;
  if (!selection || !bounds) return null;
  const x = Math.max(0, Math.floor(bounds.x));
  const y = Math.max(0, Math.floor(bounds.y));
  return computeAgentSelectionCoverageV1(selection, document.width, document.height, {
    x,
    y,
    width: Math.min(document.width - x, Math.max(1, Math.ceil(bounds.w))),
    height: Math.min(document.height - y, Math.max(1, Math.ceil(bounds.h))),
  });
}

export function computeAgentSelectionCoverageV1(
  selection: Selection,
  documentWidth: number,
  documentHeight: number,
  bounds: AgentImageInspectionRect,
): AgentSelectionCoverageInputV1 | null {
  if (!Number.isSafeInteger(documentWidth) || !Number.isSafeInteger(documentHeight)
    || documentWidth < 1 || documentHeight < 1
    || !Number.isSafeInteger(bounds.x) || !Number.isSafeInteger(bounds.y)
    || !Number.isSafeInteger(bounds.width) || !Number.isSafeInteger(bounds.height)
    || bounds.x < 0 || bounds.y < 0 || bounds.width < 1 || bounds.height < 1
    || bounds.x + bounds.width > documentWidth || bounds.y + bounds.height > documentHeight) return null;
  const edge = agentImageInspectionMaxEdge(documentWidth, documentHeight);
  if (edge === null) return null;
  const scale = Math.min(1, edge / Math.max(documentWidth, documentHeight));
  const gridWidth = Math.max(1, Math.round(documentWidth * scale));
  const gridHeight = Math.max(1, Math.round(documentHeight * scale));
  if (gridWidth * gridHeight > AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS) return null;
  let documentCoverage = 0;
  let boundsCoverage = 0;
  let boundsCells = 0;
  for (let y = 0; y < gridHeight; y += 1) {
    const documentY = Math.min(documentHeight - 1, Math.floor(((y + 0.5) * documentHeight) / gridHeight));
    for (let x = 0; x < gridWidth; x += 1) {
      const documentX = Math.min(documentWidth - 1, Math.floor(((x + 0.5) * documentWidth) / gridWidth));
      const coverage = Math.max(0, Math.min(1, selectionValue(selection, documentX, documentY)));
      documentCoverage += coverage;
      if (documentX >= bounds.x && documentX < bounds.x + bounds.width
        && documentY >= bounds.y && documentY < bounds.y + bounds.height) {
        boundsCoverage += coverage;
        boundsCells += 1;
      }
    }
  }
  const cells = gridWidth * gridHeight;
  const bp = (numerator: number, denominator: number): number =>
    denominator <= 0 ? 0 : Math.max(0, Math.min(10_000, Math.round((numerator * 10_000) / denominator)));
  return {
    coverageOfBoundsBp: bp(boundsCoverage, boundsCells),
    coverageOfDocumentBp: bp(documentCoverage, cells),
  };
}
