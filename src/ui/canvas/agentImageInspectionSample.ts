import type { ReadbackPixels } from '@/engine/Compositor';
import type { Selection } from '@/model/Selection';
import { selectionValue } from './pixelOps/coverage';
import type {
  AgentImageInspectionRect,
  AgentSelectionCoverageInputV1,
} from '@/lib/automation/agent/agentImageInspection';

/**
 * The inspection primitive deliberately reads at most 256 KiB from the GPU.
 * This is separate from its metric sample cap: the latter limits CPU work,
 * while this cap prevents a provider request from first materialising a large
 * document-sized Uint8Array.
 */
export const AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS = 65_536;

export function agentImageInspectionMaxEdge(width: number, height: number): number | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  const longest = Math.max(width, height);
  const shortest = Math.min(width, height);
  let edge = Math.min(longest, Math.max(1, Math.floor(Math.sqrt((AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS * longest) / shortest))));
  while (edge > 1) {
    const scale = Math.min(1, edge / longest);
    if (Math.max(1, Math.round(width * scale)) * Math.max(1, Math.round(height * scale)) <= AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS) return edge;
    edge -= 1;
  }
  return 1;
}

/** Returns false instead of trusting a compositor implementation to respect the cap. */
export function agentImageInspectionReadbackIsBounded(pixels: ReadbackPixels): boolean {
  return Number.isSafeInteger(pixels.width)
    && Number.isSafeInteger(pixels.height)
    && pixels.width > 0
    && pixels.height > 0
    && pixels.width * pixels.height <= AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS
    && pixels.data.byteLength >= pixels.width * pixels.height * 4;
}

/**
 * Applies the document selection at the already-downsampled readback grid.
 * RGB outside the selection is zeroed as defense in depth; alpha carries the
 * product of composited opacity and feather coverage, which the numerical
 * inspector uses as its statistical weight. No unselected RGB can influence
 * a metric even if a later consumer mishandles alpha.
 */
export function maskAgentImageInspectionSelectionSample(
  pixels: ReadbackPixels,
  documentWidth: number,
  documentHeight: number,
  selection: Selection,
): ReadbackPixels | null {
  if (!agentImageInspectionReadbackIsBounded(pixels)
    || !Number.isSafeInteger(documentWidth) || !Number.isSafeInteger(documentHeight)
    || documentWidth < 1 || documentHeight < 1) return null;

  const data = new Uint8Array(pixels.width * pixels.height * 4);
  for (let y = 0; y < pixels.height; y += 1) {
    const documentY = Math.min(documentHeight - 1, Math.floor(((y + 0.5) * documentHeight) / pixels.height));
    for (let x = 0; x < pixels.width; x += 1) {
      const documentX = Math.min(documentWidth - 1, Math.floor(((x + 0.5) * documentWidth) / pixels.width));
      const coverage = Math.max(0, Math.min(1, selectionValue(selection, documentX, documentY)));
      if (coverage <= 0) continue;
      const offset = (y * pixels.width + x) * 4;
      const sourceAlpha = pixels.data[offset + 3] ?? 0;
      data[offset] = pixels.data[offset] ?? 0;
      data[offset + 1] = pixels.data[offset + 1] ?? 0;
      data[offset + 2] = pixels.data[offset + 2] ?? 0;
      data[offset + 3] = Math.round(sourceAlpha * coverage);
    }
  }
  return { width: pixels.width, height: pixels.height, data };
}

/**
 * ADR 0031 `selection-coverage`: samples the document selection on a bounded
 * grid (≤ the readback pixel cap) and reports coverage as basis points of the
 * whole document and of the supplied selection bounds rect. Pure over the
 * `Selection` model — no GPU readback, no pixels, no identity. Returns null
 * for invalid dimensions or an out-of-document bounds rect.
 */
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

/**
 * Retains only pixels whose downsampled cell centres fall in trusted document
 * bounds. The input was already GPU-capped, so this never materialises a
 * document-sized readback or returns source coordinates/pixels to a caller.
 */
export function cropAgentImageInspectionRectSample(
  pixels: ReadbackPixels,
  documentWidth: number,
  documentHeight: number,
  rect: AgentImageInspectionRect,
): ReadbackPixels | null {
  if (!agentImageInspectionReadbackIsBounded(pixels)
    || !Number.isSafeInteger(documentWidth) || !Number.isSafeInteger(documentHeight)
    || documentWidth < 1 || documentHeight < 1 || !Number.isSafeInteger(rect.x)
    || !Number.isSafeInteger(rect.y) || !Number.isSafeInteger(rect.width)
    || !Number.isSafeInteger(rect.height) || rect.x < 0 || rect.y < 0
    || rect.width < 1 || rect.height < 1 || rect.x + rect.width > documentWidth
    || rect.y + rect.height > documentHeight) return null;
  const columns: number[] = []; const rows: number[] = [];
  for (let x = 0; x < pixels.width; x += 1) {
    const documentX = Math.min(documentWidth - 1, Math.floor(((x + 0.5) * documentWidth) / pixels.width));
    if (documentX >= rect.x && documentX < rect.x + rect.width) columns.push(x);
  }
  for (let y = 0; y < pixels.height; y += 1) {
    const documentY = Math.min(documentHeight - 1, Math.floor(((y + 0.5) * documentHeight) / pixels.height));
    if (documentY >= rect.y && documentY < rect.y + rect.height) rows.push(y);
  }
  if (columns.length === 0 || rows.length === 0 || columns.length * rows.length > AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS) return null;
  const data = new Uint8Array(columns.length * rows.length * 4);
  for (let y = 0; y < rows.length; y += 1) for (let x = 0; x < columns.length; x += 1) {
    const source = ((rows[y] ?? 0) * pixels.width + (columns[x] ?? 0)) * 4;
    const destination = (y * columns.length + x) * 4;
    data[destination] = pixels.data[source] ?? 0; data[destination + 1] = pixels.data[source + 1] ?? 0;
    data[destination + 2] = pixels.data[source + 2] ?? 0; data[destination + 3] = pixels.data[source + 3] ?? 0;
  }
  return { width: columns.length, height: rows.length, data };
}
