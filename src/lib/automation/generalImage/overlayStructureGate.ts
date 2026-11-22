import { overlayStrokeFootprint, type TextBadgeColour } from './overlayStrokeFootprint';
import type { GeneralImageInspectionRect } from './types';

const TILE = 24;
const STEP = TILE / 2;
const STRONG_EDGE = 22;
const MIN_DAMAGED_EDGES = 24;
const MAX_DAMAGED_FRACTION = 0.55;
const MIN_LOST_VISIBLE_EDGES = 36;
const MAX_LOST_VISIBLE_FRACTION = 0.88;
const MIN_ADDED_LUMA_EDGES = 24;
const MIN_ADDED_CHROMA_EDGES = 8;

export interface OverlayDetailConcern {
  readonly kind: 'overlay-artifacts';
  readonly rect: GeneralImageInspectionRect;
}

export interface OverlayStructureCheck {
  readonly pass: boolean;
  readonly worstTile: GeneralImageInspectionRect | null;
  readonly worstFraction: number;
  readonly damagedEdges: number;
  readonly detailConcern?: OverlayDetailConcern;
}

const lightness = (rgba: Uint8Array, i: number) => {
  const o = i * 4;
  return (54 * rgba[o]! + 183 * rgba[o + 1]! + 19 * rgba[o + 2]!) >> 8;
};

function edgeChromaContrast(source: Uint8Array, start: number, end: number): number {
  const left = start * 4;
  const right = end * 4;
  const r = source[right]! - source[left]!;
  const g = source[right + 1]! - source[left + 1]!;
  const b = source[right + 2]! - source[left + 2]!;
  return Math.max(r, g, b) - Math.min(r, g, b);
}

/**
 * Compare native-scale, signed horizontal and vertical edges through overlapping tiles. Small plate text or an
 * isolated lock must be able to fail on its own without averaging away its damage across the rest of the photo.
 */
export function evaluateOverlayStructure(
  source: Uint8Array,
  candidate: Uint8Array,
  width: number,
  height: number,
  footprint: Uint8Array | null,
  strokeCore?: Uint8Array,
  inspectDetail = false,
): OverlayStructureCheck {
  const count = width * height;
  if (source.length !== count * 4 || candidate.length !== source.length || (footprint && footprint.length !== count) || (strokeCore && strokeCore.length !== count)) {
    return { pass: false, worstTile: null, worstFraction: 0, damagedEdges: 0 };
  }

  const columns = Math.ceil(width / STEP);
  const rows = Math.ceil(height / STEP);
  const edges = new Uint16Array(columns * rows);
  const damaged = new Uint16Array(edges.length);
  const visible = new Uint16Array(edges.length);
  const lost = new Uint16Array(edges.length);
  const detail = inspectDetail ? {
    samples: new Uint16Array(edges.length),
    lumaEdges: new Uint16Array(edges.length),
    chromaEdges: new Uint16Array(edges.length),
  } : null;
  let damagedEdges = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      const inside = Boolean(footprint?.[i]);
      if (!inside && source[i * 4 + 3] !== candidate[i * 4 + 3]) {
        return { pass: false, worstTile: { x, y, width: 1, height: 1 }, worstFraction: 1, damagedEdges };
      }
      if (source[i * 4 + 3]! < 128) continue;
      // A translucent stroke can still reveal a seam or a letter below it. Only compare source edges well
      // inside the tint, where a lightness change without a chroma change is evidence of underlying detail.
      if (inside && !(strokeCore?.[i] && strokeCore[i - 2] && strokeCore[i + 2]
        && strokeCore[i - 2 * width] && strokeCore[i + 2 * width])) continue;
      let localEdges = 0;
      let localDamage = 0;
      let comparable = 0;
      let addedLumaEdges = 0;
      let addedChromaEdges = 0;
      for (let axis = 0; axis < 2; axis++) {
        const step = axis === 0 ? 1 : width;
        const start = i - step;
        const end = i + step;
        if (!inside && (footprint?.[start] || footprint?.[end])) continue;
        const a = lightness(source, end) - lightness(source, start);
        const b = lightness(candidate, end) - lightness(candidate, start);
        if (inside) {
          if ((!detail && Math.abs(a) < STRONG_EDGE) || edgeChromaContrast(source, start, end) > 12) continue;
          // The translucent stroke leaves comparable contrast on either side of the edge. A coarse
          // structure pass can still hide a cluster of bright scratches or color speckling there.
          if (detail && source[start * 4 + 3]! >= 128 && source[end * 4 + 3]! >= 128
            && candidate[start * 4 + 3]! >= 128 && candidate[end * 4 + 3]! >= 128) {
            comparable++;
            if (Math.abs(a) <= 3 && Math.abs(b) >= 24) addedLumaEdges++;
            if (Math.abs(a) <= 6 && Math.abs(b) >= 3 && edgeChromaContrast(candidate, start, end) >= 16) addedChromaEdges++;
          }
          if (Math.abs(a) < STRONG_EDGE) continue;
          localEdges++;
          if (b * Math.sign(a) < Math.abs(a) * 0.65) localDamage++;
        } else {
          const strength = Math.max(Math.abs(a), Math.abs(b));
          if (strength < STRONG_EDGE) continue;
          localEdges++;
          if (Math.abs(a - b) > Math.max(STRONG_EDGE, strength * 0.55)) localDamage++;
        }
      }
      if (!localEdges && !comparable) continue;
      damagedEdges += localDamage;
      const edgeCounts = inside ? visible : edges;
      const damageCounts = inside ? lost : damaged;
      const tx = Math.floor(x / STEP);
      const ty = Math.floor(y / STEP);
      for (let by = Math.max(0, ty - 1); by <= ty; by++) {
        for (let bx = Math.max(0, tx - 1); bx <= tx; bx++) {
          const tile = by * columns + bx;
          edgeCounts[tile] = edgeCounts[tile]! + localEdges;
          damageCounts[tile] = damageCounts[tile]! + localDamage;
          if (detail && comparable) {
            detail.samples[tile] = detail.samples[tile]! + comparable;
            detail.lumaEdges[tile] = detail.lumaEdges[tile]! + addedLumaEdges;
            detail.chromaEdges[tile] = detail.chromaEdges[tile]! + addedChromaEdges;
          }
        }
      }
    }
  }

  let worstTile: GeneralImageInspectionRect | null = null;
  let worstFraction = 0;
  let worstRelativeDamage = 0;
  let detailConcern: OverlayDetailConcern | undefined;
  let concernStrength = 0;
  for (let i = 0; i < edges.length; i++) {
    const x = i % columns * STEP;
    const y = Math.floor(i / columns) * STEP;
    if (detail) {
      const addedLuma = detail.lumaEdges[i]!, addedChroma = detail.chromaEdges[i]!;
      const lumaStrength = addedLuma >= MIN_ADDED_LUMA_EDGES && addedLuma >= 0.04 * detail.samples[i]! ? addedLuma / MIN_ADDED_LUMA_EDGES : 0;
      const chromaStrength = addedChroma >= MIN_ADDED_CHROMA_EDGES ? addedChroma / MIN_ADDED_CHROMA_EDGES : 0;
      const strength = Math.max(lumaStrength, chromaStrength);
      if (strength > concernStrength) {
        concernStrength = strength;
        detailConcern = { kind: 'overlay-artifacts',
          rect: { x, y, width: Math.min(TILE, width - x), height: Math.min(TILE, height - y) } };
      }
    }
    const outsideFraction = damaged[i]! >= MIN_DAMAGED_EDGES ? damaged[i]! / edges[i]! : 0;
    const visibleFraction = lost[i]! >= MIN_LOST_VISIBLE_EDGES ? lost[i]! / visible[i]! : 0;
    const outsideDamage = outsideFraction / MAX_DAMAGED_FRACTION;
    const visibleDamage = visibleFraction / MAX_LOST_VISIBLE_FRACTION;
    const relativeDamage = Math.max(outsideDamage, visibleDamage);
    if (relativeDamage <= worstRelativeDamage) continue;
    worstRelativeDamage = relativeDamage;
    worstFraction = outsideDamage >= visibleDamage ? outsideFraction : visibleFraction;
    worstTile = { x, y, width: Math.min(TILE, width - x), height: Math.min(TILE, height - y) };
  }
  return { pass: worstRelativeDamage <= 1, worstTile, worstFraction, damagedEdges, ...(detailConcern ? { detailConcern } : {}) };
}

export interface OverlayStructureScope {
  readonly colour: TextBadgeColour | null;
  /** A source-bound text segmentation already includes its antialias and shadow collar. */
  readonly detectedFootprint?: Uint8Array;
  readonly inspectDetail?: true;
}

export function checkOverlayStructure(
  source: Uint8Array | null,
  candidate: Uint8Array | null,
  width: number,
  height: number,
  scope: OverlayStructureScope,
  permissionRgba: Uint8Array | null,
): OverlayStructureCheck {
  if (!source || !candidate) return { pass: false, worstTile: null, worstFraction: 0, damagedEdges: 0 };
  const permission = permissionRgba?.filter((_, index) => index % 4 === 3);
  const measured = scope.colour === null ? null : overlayStrokeFootprint(source, width, height, scope.colour, undefined, permission);
  let footprint = measured?.alpha ?? scope.detectedFootprint ?? null;
  if (footprint && scope.colour === null && permission) {
    footprint = Uint8Array.from(footprint, (alpha, i) => Math.min(alpha, permission[i]!));
  }
  return evaluateOverlayStructure(source, candidate, width, height, footprint, measured?.core, scope.inspectDetail === true);
}
