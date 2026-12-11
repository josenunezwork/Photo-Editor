import { deltaE2000Lab, srgb8ToLab, type CieLab } from '@/lib/marketplace/color';
import type { PixelRect } from './layerProgramTypes';

/**
 * Measured leftover of the old surface colour after a recolour. A recolour can leave small islands of the original
 * finish (star-shaped silver at door-gap junctions under a bronze recolour) that a wider matte, an `over` touch-up and
 * a model repair all miss. The residue is measured, not judged: pixels inside the part's box that were the surface
 * colour before the edit and still are after it.
 */
interface ResidueRaster { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** CIEDE2000 within which a draft pixel still reads as the pre-recolour surface colour. */
export const RESIDUE_MAX_DE00 = 8;
/** Smaller connected islands are anti-aliasing at a gap, not a visible residue. */
export const RESIDUE_MIN_COMPONENT_PIXELS = 9;
/** The residue is widened by this many pixels so its soft rim is recoloured too. */
export const RESIDUE_DILATE_PX = 1;
/** Fewer recoloured pixels than this cannot name the surface colour. */
const MIN_RECOLORED_SAMPLES = 32;

export interface ResidueMatteInput {
  /** Photo before the recolour (RGBA). */
  readonly source: ResidueRaster;
  /** Reviewed draft after the recolour, same grid as `source` (RGBA). */
  readonly draft: ResidueRaster;
  /** The recoloured part's box on this grid. */
  readonly box: PixelRect;
  /** The recoloured part (nonzero = inside); null reads the whole box. */
  readonly part: Uint8Array | null;
  /** Protected parts and hardware (nonzero = never written), applied after dilation. */
  readonly exclude: Uint8Array | null;
}

export interface ResidueMatte {
  /** 255 where the residue `over` layer may write, else 0; full-grid. */
  readonly alpha: Uint8Array;
  readonly pixels: number;
  readonly components: number;
  /** The measured pre-recolour surface colour. */
  readonly surface: readonly [number, number, number];
}

const lab = (d: ResidueRaster['data'], o: number): CieLab => srgb8ToLab(d[o]!, d[o + 1]!, d[o + 2]!);

function medianChannel(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}

/**
 * Residue matte: pixels inside `box` (and `part`) whose draft colour stays within dE00 < 8 of the pre-recolour surface
 * colour and whose source colour was that surface colour, kept as 8-connected components of at least 9 px, dilated
 * 1 px, never on an `exclude` pixel. The surface colour is the per-channel median of the source pixels the recolour
 * visibly changed. Null when nothing was recoloured, the grids differ, or no residue component survives.
 */
export function measureRecolorResidueMatte(input: ResidueMatteInput): ResidueMatte | null {
  const { source, draft, part, exclude } = input;
  const { width, height } = source;
  const total = width * height;
  if (draft.width !== width || draft.height !== height || source.data.length < total * 4 || draft.data.length < total * 4
    || (part && part.length !== total) || (exclude && exclude.length !== total)) return null;
  const x0 = Math.max(0, Math.floor(input.box.x)), y0 = Math.max(0, Math.floor(input.box.y));
  const x1 = Math.min(width, Math.ceil(input.box.x + input.box.width));
  const y1 = Math.min(height, Math.ceil(input.box.y + input.box.height));
  if (x1 <= x0 || y1 <= y0) return null;
  const inScope = (p: number) => (!part || part[p] !== 0) && (!exclude || exclude[p] === 0);

  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = y * width + x;
      if (!inScope(p)) continue;
      const o = p * 4;
      if (deltaE2000Lab(lab(source.data, o), lab(draft.data, o)) < RESIDUE_MAX_DE00) continue;
      rs.push(source.data[o]!); gs.push(source.data[o + 1]!); bs.push(source.data[o + 2]!);
    }
  }
  if (rs.length < MIN_RECOLORED_SAMPLES) return null;
  const surface = [medianChannel(rs), medianChannel(gs), medianChannel(bs)] as const;
  const surfaceLab = srgb8ToLab(surface[0], surface[1], surface[2]);

  const seed = new Uint8Array(total);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = y * width + x;
      if (!inScope(p)) continue;
      const o = p * 4;
      if (deltaE2000Lab(surfaceLab, lab(draft.data, o)) < RESIDUE_MAX_DE00
        && deltaE2000Lab(surfaceLab, lab(source.data, o)) < RESIDUE_MAX_DE00) seed[p] = 1;
    }
  }

  // 8-connected components; islands below the minimum are dropped.
  const kept = new Uint8Array(total);
  const stack: number[] = [];
  const members: number[] = [];
  let components = 0;
  for (let start = 0; start < total; start++) {
    if (seed[start] !== 1) continue;
    seed[start] = 2;
    stack.push(start);
    members.length = 0;
    while (stack.length) {
      const p = stack.pop()!;
      members.push(p);
      const px = p % width, py = (p - px) / width;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = py + dy;
        if (ny < y0 || ny >= y1) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx;
          if (nx < x0 || nx >= x1) continue;
          const q = ny * width + nx;
          if (seed[q] === 1) { seed[q] = 2; stack.push(q); }
        }
      }
    }
    if (members.length < RESIDUE_MIN_COMPONENT_PIXELS) continue;
    components++;
    for (const p of members) kept[p] = 1;
  }
  if (components === 0) return null;

  const alpha = new Uint8Array(total);
  let pixels = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = y * width + x;
      if (!inScope(p)) continue;
      let hit = kept[p] === 1;
      for (let dy = -RESIDUE_DILATE_PX; !hit && dy <= RESIDUE_DILATE_PX; dy++) {
        const ny = y + dy;
        if (ny < y0 || ny >= y1) continue;
        for (let dx = -RESIDUE_DILATE_PX; dx <= RESIDUE_DILATE_PX; dx++) {
          const nx = x + dx;
          if (nx >= x0 && nx < x1 && kept[ny * width + nx] === 1) { hit = true; break; }
        }
      }
      if (hit) { alpha[p] = 255; pixels++; }
    }
  }
  return Object.freeze({ alpha, pixels, components, surface });
}
