import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { isMarkOrOverlayNoun } from './markSegmentGrounding';
import { isRemovalRequest } from './removalRequest';
import { isStructuralRemovalFill } from './structuralRemovalFill';
import type { MatteExpr, MatteGrid, PartAtlas, PartAtlasPartMeta, ResolvedMatte, Source } from './layerProgramTypes';
import type { Size } from '@/lib/marketplace/types';

/**
 * Highest share of a reliable product a local removal may cover solidly (deeper inside its writes than
 * `LOCAL_REMOVAL_SOLID_DEPTH_SHARE`) when the layer does not name that product as the thing to remove. A local fill
 * rebuilds the matte from what surrounds it, so a solid matte spanning the product paints the backdrop over it:
 * lettering printed across a white product on a white sweep took the lettering's extent as its matte and the whole
 * product came back white. Depth, not area, separates the two: glyph strokes plus a shadow margin are thin however
 * dense the lettering (on the failed caption, glyph mattes with 0-10 px margins held 0-4% of the product solidly, and
 * 25-46% by area), while the extent held 90% solidly. An area share would refuse dense small type with a shadow margin.
 */
export const LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE = 0.5;
/** Solid means farther than this share of the product's shorter side from any unwritten pixel (at least 8 px). */
export const LOCAL_REMOVAL_SOLID_DEPTH_SHARE = 0.05;
const MIN_SOLID_DEPTH_PX = 8;

/**
 * Sources the product-cover check applies to: every local removal (the same set the person check refuses), and a flat
 * colour fill whose layer intent is a removal, since painting the backdrop colour over a caption is a removal too. A
 * flat fill with any other intent (painting a door) may cover most of a product.
 */
export function isProductCoverCheckedSource(source: Source, intent: string | undefined): boolean {
  if ('inpaint' in source) return true;
  if ('op' in source) return source.op === 'remove-mark' || source.op === 'remove-corner-mark';
  if (!('fill' in source)) return false;
  if (source.fill === 'match-ring' || isStructuralRemovalFill(source.fill)) return true;
  return Array.isArray(source.fill) && intent !== undefined && isRemovalRequest(intent);
}

export interface ProductRemovalCover {
  readonly partId: string;
  readonly productPixels: number;
  /** Share of the product the writes cover. */
  readonly share: number;
  /** Share of the product the writes cover deeper than `solidDepthPx`; the refused quantity. */
  readonly solidShare: number;
  readonly solidDepthPx: number;
}

/** Chessboard distance from each written pixel of the roi to the nearest unwritten pixel (outside the roi is unwritten). */
function writtenDepth(written: Uint8Array, width: number, height: number): Uint16Array {
  const depth = new Uint16Array(width * height);
  const at = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height ? 0 : depth[y * width + x]!;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (written[i]) depth[i] = 1 + Math.min(at(x - 1, y), at(x - 1, y - 1), at(x, y - 1), at(x + 1, y - 1));
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (written[i]) depth[i] = Math.min(depth[i]!, 1 + Math.min(at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1)));
  }
  return depth;
}

/** Whether `where` selects the whole product itself (alone, in a union, or less some detail), not something on it. */
export function namesProductAsRemovalTarget(where: MatteExpr, part: Pick<PartAtlasPartMeta, 'id' | 'pick'>): boolean {
  if ('part' in where) return where.part === part.id;
  if ('pick' in where) return part.pick !== undefined && where.pick === part.pick;
  if ('union' in where) return where.union.some(term => namesProductAsRemovalTarget(term, part));
  if ('minus' in where) return namesProductAsRemovalTarget(where.minus[0], part);
  return false;
}

/**
 * The reliable product a local removal's writes would cover solidly past `LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE`, or null. A layer
 * whose `where` names the product is removing that product and is exempt, unless its stated intent is a mark or
 * lettering: then the product pick stood in for the mark. `limit`, when given, is the layer's write limit in the matte's
 * roi; pixels it forbids are not counted.
 */
export function localRemovalProductCover(
  atlas: PartAtlas, grid: MatteGrid, size: Size, matte: Pick<ResolvedMatte, 'roi' | 'alpha'>,
  where: MatteExpr, intent: string | undefined, limit?: Uint8Array,
): ProductRemovalCover | null {
  const { roi, alpha } = matte;
  if (!alpha.length || alpha.length !== roi.width * roi.height) return null;
  const framePixels = size.width * size.height;
  const markIntent = intent !== undefined && isMarkOrOverlayNoun(intent);
  let worst: ProductRemovalCover | null = null;
  let written: Uint8Array | undefined, depth: Uint16Array | undefined;
  for (const part of atlas.listPartMeta?.() ?? []) {
    if (part.kind !== 'product' || !part.reliable || !atlas.isReliable({ part: part.id })) continue;
    if (!markIntent && namesProductAsRemovalTarget(where, part)) continue;
    let mask = atlas.getMask({ part: part.id }, grid);
    if (mask?.length !== framePixels && size.width === atlas.workingSize.width && size.height === atlas.workingSize.height) {
      mask = atlas.getMask({ part: part.id }, 'working');
    }
    if (mask?.length !== framePixels) continue;
    let productPixels = 0, left = size.width, top = size.height, right = -1, bottom = -1;
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
      if (mask[y * size.width + x]! < 128) continue;
      productPixels++;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (!productPixels) continue;
    written ??= Uint8Array.from(alpha, (value, i) => value && (!limit || limit[i]) ? 1 : 0);
    depth ??= writtenDepth(written, roi.width, roi.height);
    const solidDepthPx = Math.max(MIN_SOLID_DEPTH_PX,
      Math.round(LOCAL_REMOVAL_SOLID_DEPTH_SHARE * Math.min(right - left + 1, bottom - top + 1)));
    let coveredPixels = 0, solidPixels = 0;
    for (let y = 0; y < roi.height; y++) {
      const fy = roi.y + y;
      if (fy < 0 || fy >= size.height) continue;
      for (let x = 0; x < roi.width; x++) {
        const fx = roi.x + x;
        if (fx < 0 || fx >= size.width) continue;
        const i = y * roi.width + x;
        if (!written[i] || mask[fy * size.width + fx]! < 128) continue;
        coveredPixels++;
        if (depth[i]! > solidDepthPx) solidPixels++;
      }
    }
    const solidShare = solidPixels / productPixels;
    if (solidShare > LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE && (!worst || solidShare > worst.solidShare)) {
      worst = { partId: part.id, productPixels, share: coveredPixels / productPixels, solidShare, solidDepthPx };
    }
  }
  return worst;
}

/** Refusal text: the fixed copy (which `failureBrief.ts` classifies by prefix) followed by the measured share. */
export function localProductRemovalRefusal(cover: Pick<ProductRemovalCover, 'share' | 'solidShare'>): string {
  const percent = (value: number) => Math.round(value * 100);
  return `${COPY.localProductRemovalRefused} It covered ${percent(cover.share)}% of the product, ${percent(cover.solidShare)}% `
    + `as one solid area; at most ${percent(LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE)}% may be solid.`;
}

export function isLocalProductRemovalRefusal(reason: string | undefined): boolean {
  return reason?.startsWith(COPY.localProductRemovalRefused) === true;
}
