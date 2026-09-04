import type { ReadbackPixels } from '@/engine/Compositor';
import type { Selection } from '@/model/Selection';
import { selectionValue } from '@/ui/canvas/pixelOps/coverage';
import type { AgentImageInspectionRect } from '@/lib/automation/agent/agentImageInspection';

/**
 * The inspection primitive deliberately reads at most 256 KiB from the GPU.
 * This is separate from its metric sample cap: the latter limits CPU work,
 * while this cap prevents a provider request from first materialising a large
 * document-sized Uint8Array.
 */
export const AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS = 65_536;

/**
 * CR6 — narrows the shipped readback cap for one call, never widens it.
 *
 * The ceiling above is per call, so a caller issuing a ten-read batch would
 * otherwise be authorised for ten times that many pixels. A caller that wants
 * the WHOLE batch inside one 256 KiB envelope asks for a smaller number here;
 * anything absent, non-integral, zero, negative, or larger than the shipped
 * cap falls back to the shipped cap. There is deliberately no path by which a
 * request can raise it.
 */
export function agentImageInspectionBoundedMaxSamples(requested: number | undefined): number {
  if (typeof requested !== 'number' || !Number.isSafeInteger(requested) || requested < 1) {
    return AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS;
  }
  return Math.min(requested, AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS);
}

export function agentImageInspectionMaxEdgeForSamples(width: number, height: number, maxSamples: number): number | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  const cap = agentImageInspectionBoundedMaxSamples(maxSamples);
  const longest = Math.max(width, height);
  const shortest = Math.min(width, height);
  let edge = Math.min(longest, Math.max(1, Math.floor(Math.sqrt((cap * longest) / shortest))));
  while (edge > 1) {
    const scale = Math.min(1, edge / longest);
    if (Math.max(1, Math.round(width * scale)) * Math.max(1, Math.round(height * scale)) <= cap) return edge;
    edge -= 1;
  }
  return 1;
}

export function agentImageInspectionMaxEdge(width: number, height: number): number | null {
  return agentImageInspectionMaxEdgeForSamples(width, height, AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS);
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

// ADR 0031 `selection-coverage` math lives in `./agentSelectionCoverageCompute`
// (reached only via dynamic import and routed to the on-demand agent segment)
// so its grid-sampling loop never rides the install-precached entry chunk.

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
