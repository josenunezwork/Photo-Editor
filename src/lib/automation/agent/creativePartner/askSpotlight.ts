import { photoGradientTolerance } from '@/lib/automation/generalImage/photoPhysicsProfile';
import type { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';

export const ASK_LOUPE_EDGE = 192;
export const ASK_RISK_EDIT = 1;
export const ASK_RISK_PROTECTED = 2;

export interface AskPeakRiskWindow extends PixelRect {
  readonly peak: Readonly<{ x: number; y: number }>;
  readonly score: number;
  readonly kind: 'seam' | 'protected-edge';
}

export interface AskSpotlightImage {
  readonly beforeUrl: string;
  readonly afterUrl: string;
  readonly width: number;
  readonly height: number;
}

/** A pixel-aligned window; near an image edge the window moves inwards without shrinking. */
export function centerAskRiskWindow(x: number, y: number, width: number, height: number, edge = ASK_LOUPE_EDGE): PixelRect {
  const w = Math.min(width, edge);
  const h = Math.min(height, edge);
  return {
    x: Math.max(0, Math.min(width - w, Math.floor(x - w / 2))),
    y: Math.max(0, Math.min(height - h, Math.floor(y - h / 2))),
    width: w,
    height: h,
  };
}

function rgbStep(a: Uint8Array, b: Uint8Array, from: number, to: number): number {
  return (Math.abs(a[from]! - b[to]!) + Math.abs(a[from + 1]! - b[to + 1]!) + Math.abs(a[from + 2]! - b[to + 2]!)) / 3;
}

/**
 * Whether a mark repair writes a document pixel: its core, or any pixel its rendered patch gives alpha. Above the
 * initial strength the blend collar around the core is painted too, and the collar's outer edge is where the repair
 * meets untouched photo, so a scope of the core alone never inspects that seam. Pixels that do not match the patch
 * leave the core as the whole scope.
 */
export function askMarkRepairWritesAt(
  patch: Readonly<{ x: number; y: number; width: number; height: number; core: Uint8Array }>,
  pixels: Uint8Array,
): (x: number, y: number) => boolean {
  const { x: left, y: top, width, height, core } = patch;
  const painted = pixels.length === width * height * 4;
  return (x, y) => {
    if (x < left || y < top || x >= left + width || y >= top + height) return false;
    const i = (y - top) * width + x - left;
    return Boolean(core[i]) || (painted && pixels[i * 4 + 3]! > 0);
  };
}

/** Orders inspection windows from separate search tiles by their strongest introduced step or changed protected edge. */
export function computePeakRiskWindows(input: Readonly<{
  before: Raster;
  after: Raster;
  scopeAt: (x: number, y: number) => number;
  sigmaFlat: number;
  edge?: number;
}>): readonly AskPeakRiskWindow[] {
  const { before, after, scopeAt, sigmaFlat, edge = ASK_LOUPE_EDGE } = input;
  const { width, height, data: source } = before;
  const draft = after.data;
  if (width !== after.width || height !== after.height || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1 || source.length !== width * height * 4 || draft.length !== source.length
    || !Number.isFinite(sigmaFlat) || sigmaFlat < 0 || !Number.isSafeInteger(edge) || edge < 1) return [];

  const columns = Math.ceil(width / edge);
  const tiles: (AskPeakRiskWindow | undefined)[] = new Array(columns * Math.ceil(height / edge));
  const scanPair = (x: number, y: number, bx: number, by: number, scope: number, offset: number) => {
    const neighbour = scopeAt(bx, by);
    const boundary = (scope ^ neighbour) & ASK_RISK_EDIT;
    const protectedEdge = (scope ^ neighbour) & ASK_RISK_PROTECTED;
    const insideEdit = (scope & neighbour & ASK_RISK_EDIT) && !((scope | neighbour) & ASK_RISK_PROTECTED);
    if (!boundary && !protectedEdge && !insideEdit) return;
    const other = (by * width + bx) * 4;
    const originalStep = rgbStep(source, source, offset, other);
    const step = rgbStep(draft, draft, offset, other);
    const alphaAdded = Math.abs(draft[offset + 3]! - draft[other + 3]!) - Math.abs(source[offset + 3]! - source[other + 3]!);
    const visible = source[offset + 3]! > 0 && source[other + 3]! > 0 && draft[offset + 3]! > 0 && draft[other + 3]! > 0;
    // A synthesis splice can sit wholly inside the authorized area. On textured interiors
    // the source already contains strong steps and the matte edge is the reliable witness.
    const seam = boundary || (insideEdit && originalStep < 4)
      ? Math.max(visible ? step - originalStep : 0, alphaAdded) : 0;
    const protectedOffset = scope & ASK_RISK_PROTECTED ? offset : other;
    const protectedChange = protectedEdge ? Math.max(
      visible ? rgbStep(source, draft, protectedOffset, protectedOffset) : 0,
      Math.abs(draft[protectedOffset + 3]! - source[protectedOffset + 3]!),
    ) : 0;
    const score = Math.max(seam, protectedChange) - Math.max(4, 2.5 * photoGradientTolerance(sigmaFlat, originalStep));
    if (score <= 0) return;
    const tile = Math.floor(y / edge) * columns + Math.floor(x / edge);
    if ((tiles[tile]?.score ?? 0) >= score) return;
    tiles[tile] = {
      ...centerAskRiskWindow(x, y, width, height, edge),
      peak: { x, y }, score, kind: protectedChange > seam ? 'protected-edge' : 'seam',
    };
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const scope = scopeAt(x, y);
      const offset = (y * width + x) * 4;
      if (x + 1 < width) scanPair(x, y, x + 1, y, scope, offset);
      if (y + 1 < height) scanPair(x, y, x, y + 1, scope, offset);
    }
  }
  return tiles.filter((item): item is AskPeakRiskWindow => item !== undefined).sort((a, b) => b.score - a.score);
}
