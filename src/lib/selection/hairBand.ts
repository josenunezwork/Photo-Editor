import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';

/** One stroke of Refine Edge's hair brush, in document pixels. `take` gives the edge back as it was. */
export interface HairStroke {
  /** x, y pairs. */
  readonly points: readonly number[];
  readonly size: number;
  readonly take: boolean;
}

/** The photo the selection lies on: straight sRGB RGBA, top row first. */
export interface HairPhoto {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** The strokes on a small grid over the part of the photo they touch. */
interface HairPaint {
  readonly left: number;
  readonly top: number;
  readonly cell: number;
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

const MAX_CELLS = 1_000_000;
/** Colors of hair and background are read in squares of up to this many pixels. */
const MAX_SQUARE = 16;
/** Below and above these shares of hair a pixel is wholly background, or wholly hair. */
const NO_HAIR = 0.08, ALL_HAIR = 0.9;
/** Each pass reads the colors again, nearer to the edge the last one found. */
const PASSES = 3;

function paintStrokes(width: number, height: number, strokes: readonly HairStroke[]): HairPaint | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { points, size, take } of strokes) {
    if (take) continue;
    for (let at = 0; at < points.length; at += 2) {
      x0 = Math.min(x0, points[at]! - size); x1 = Math.max(x1, points[at]! + size);
      y0 = Math.min(y0, points[at + 1]! - size); y1 = Math.max(y1, points[at + 1]! + size);
    }
  }
  const left = Math.max(0, Math.floor(x0)), top = Math.max(0, Math.floor(y0));
  const w = Math.min(width, Math.ceil(x1)) - left, h = Math.min(height, Math.ceil(y1)) - top;
  if (!(w > 0 && h > 0)) return null;
  const cell = Math.max(1, Math.ceil(Math.sqrt(w * h / MAX_CELLS)));
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const data = new Float32Array(gw * gh);
  for (const { points, size, take } of strokes) {
    const radius = size / 2, soft = Math.max(cell, radius * 0.15);
    for (let at = 0; at < points.length; at += 2) {
      const ax = points[Math.max(0, at - 2)]!, ay = points[Math.max(0, at - 2) + 1]!, bx = points[at]!, by = points[at + 1]!;
      const dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy;
      const fromX = Math.max(0, Math.floor((Math.min(ax, bx) - radius - left) / cell)), toX = Math.min(gw - 1, Math.ceil((Math.max(ax, bx) + radius - left) / cell));
      const fromY = Math.max(0, Math.floor((Math.min(ay, by) - radius - top) / cell)), toY = Math.min(gh - 1, Math.ceil((Math.max(ay, by) + radius - top) / cell));
      for (let y = fromY; y <= toY; y += 1) {
        const py = top + (y + 0.5) * cell;
        for (let x = fromX; x <= toX; x += 1) {
          const px = left + (x + 0.5) * cell;
          const along = length2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2)) : 0;
          const value = Math.min(1, (radius - Math.hypot(px - ax - along * dx, py - ay - along * dy)) / soft);
          if (value <= 0) continue;
          const index = y * gw + x;
          data[index] = take ? Math.min(data[index]!, 1 - value) : Math.max(data[index]!, value);
        }
      }
    }
  }
  return { left, top, cell, width: gw, height: gh, data };
}

/** How far a pixel's color pulls against where it lies: small, so it only speaks up where hair and background look alike. */
const PLACE = 0.012;
/** What each square of distance to a color costs, against the squared difference in color. */
const FAR = 0.00004;
/** Shares of hair, 0 to 255, this near to each other are the same strand's. */
const ALIKE = 80;
/** Hair shines: this much lighter than its square's mean, 0 to 1, a pixel is hair in the light, a color of its own that costs this much more. */
const SHINE = 0.05, SHINE_COSTS = 0.0006;
/** Ground seen between strands comes near its own color somewhere close by. Where the least share of hair around is above the second of these there is no gap, below the first there may be. */
const GAP = 0.12, NO_GAP = 0.4;
/** The directions a painted square looks in for the hair on one side and the background on the other. */
const LOOKS = Array.from({ length: 16 }, (_, at) => [Math.cos(at * Math.PI / 8), Math.sin(at * Math.PI / 8)] as const);

/** The colors a square finds round it: r, g, b and what its distance costs, one after the other. */
interface Found { readonly colors: number[]; nearest: number }

/** Mean color of the sure pixels in every square, and how many they are. */
function squareColors(count: number): { readonly rgb: Float32Array; readonly sure: Float32Array; readonly shine: Float32Array; readonly shines: Float32Array } {
  return { rgb: new Float32Array(count * 3), sure: new Float32Array(count), shine: new Float32Array(count * 3), shines: new Float32Array(count) };
}

/**
 * Pure mask form of {@link refineHair}: returns the refined normalized mask without wrapping it in a `Selection`, so
 * workers that do not need the document selection model stay light.
 */
export function refineHairMask(sourceData: Float32Array, sourceWidth: number, sourceHeight: number, photo: HairPhoto, strokes: readonly HairStroke[]): Float32Array {
  const paint = paintStrokes(sourceWidth, sourceHeight, strokes);
  if (!paint || photo.width !== sourceWidth || photo.height !== sourceHeight) return sourceData;
  const { left, top } = paint, pixels = photo.data;
  const width = Math.min(sourceWidth - left, paint.width * paint.cell), height = Math.min(sourceHeight - top, paint.height * paint.cell);
  const painted = paintedShare(paint, width, height), kept = new Uint8Array(width * height);
  let widest = 0;
  for (const stroke of strokes) if (!stroke.take) widest = Math.max(widest, stroke.size);
  const square = Math.max(1, Math.min(MAX_SQUARE, Math.round(widest / 20)));
  const across = Math.ceil(width / square), along = Math.ceil(height / square), reach = Math.ceil(widest * 1.25 / square);
  let changed = false;
  for (let pass = 0; pass < PASSES; pass += 1) {
    const hair = squareColors(across * along), back = squareColors(across * along), busy = new Uint8Array(across * along);
    for (let y = 0, at = 0; y < height; y += 1) {
      for (let x = 0, from = (y + top) * sourceWidth + left; x < width; x += 1, at += 1, from += 1) {
        const to = Math.floor(y / square) * across + Math.floor(x / square), under = painted[at]! > 0;
        if (under) busy[to] = 1;
        if (pixels[from * 4 + 3] === 0 || (under && pass === 0)) continue;
        const share = under ? kept[at]! / 255 : sourceData[from]!;
        const side = share >= 0.95 ? hair : share <= 0.05 ? back : null;
        if (!side) continue;
        side.sure[to]! += 1;
        for (let channel = 0; channel < 3; channel += 1) side.rgb[to * 3 + channel]! += pixels[from * 4 + channel]! / 255;
      }
    }
    for (const { rgb, sure } of [hair, back]) {
      for (let to = 0; to < sure.length; to += 1) if (sure[to]! > 0) for (let channel = 0; channel < 3; channel += 1) rgb[to * 3 + channel]! /= sure[to]!;
    }
    for (let y = 0, at = 0; y < height; y += 1) {
      for (let x = 0, from = ((y + top) * sourceWidth + left) * 4; x < width; x += 1, at += 1, from += 4) {
        const under = painted[at]! > 0;
        if (pixels[from + 3] === 0 || (under && pass === 0) || (under ? kept[at]! < 242 : sourceData[from / 4]! < 0.95)) continue;
        const to = Math.floor(y / square) * across + Math.floor(x / square), more = (pixels[from]! + pixels[from + 1]! + pixels[from + 2]!) / 255 - hair.rgb[to * 3]! - hair.rgb[to * 3 + 1]! - hair.rgb[to * 3 + 2]!;
        if (more < SHINE * 3) continue;
        hair.shines[to]! += 1;
        for (let channel = 0; channel < 3; channel += 1) hair.shine[to * 3 + channel]! += pixels[from + channel]! / 255;
      }
    }
    const enough = Math.max(1, square * square * (pass === 0 ? 0.25 : 0.6));
    const look = ({ rgb, sure, shine, shines }: typeof hair, x: number, y: number): Found => {
      const found: Found = { colors: [], nearest: Infinity }, seen = new Set<number>();
      for (const [dx, dy] of LOOKS) {
        for (let step = pass === 0 ? 1 : 0; step <= reach; step += 1) {
          const nx = Math.round(x + dx * step), ny = Math.round(y + dy * step);
          if (nx < 0 || ny < 0 || nx >= across || ny >= along) break;
          const at = ny * across + nx;
          if (sure[at]! < enough) continue;
          found.nearest = Math.min(found.nearest, step);
          if (!seen.has(at)) { seen.add(at); found.colors.push(rgb[at * 3]!, rgb[at * 3 + 1]!, rgb[at * 3 + 2]!, step * FAR);
            if (shines[at]! >= 3) found.colors.push(shine[at * 3]! / shines[at]!, shine[at * 3 + 1]! / shines[at]!, shine[at * 3 + 2]! / shines[at]!, step * FAR + SHINE_COSTS); }
          break;
        }
      }
      return found;
    };
    const place = new Float32Array(across * along), sides: (readonly [Found, Found] | null)[] = [];
    for (let at = 0; at < busy.length; at += 1) {
      const x = at % across, y = (at - x) / across;
      if (!busy[at]) { place[at] = sourceData[Math.min(sourceHeight - 1, top + y * square + (square >> 1)) * sourceWidth + Math.min(sourceWidth - 1, left + x * square + (square >> 1))]!; sides.push(null); continue; }
      const hairs = look(hair, x, y), backs = look(back, x, y);
      place[at] = hairs.nearest === Infinity ? 0 : backs.nearest === Infinity ? 1 : backs.nearest / Math.max(1, hairs.nearest + backs.nearest);
      sides.push(hairs.nearest === Infinity || backs.nearest === Infinity ? null : [hairs, backs]);
    }
    for (let y = 0, at = 0; y < height; y += 1) {
      const gy = Math.max(0, Math.min(along - 1, (y + 0.5) / square - 0.5)), y0 = Math.floor(gy), fy = gy - y0, row0 = y0 * across, row1 = Math.min(along - 1, y0 + 1) * across;
      for (let x = 0; x < width; x += 1, at += 1) {
        if (painted[at] === 0) continue;
        const from = (y + top) * sourceWidth + left + x, side = sides[Math.floor(y / square) * across + Math.floor(x / square)];
        if (!side) { kept[at] = Math.round(sourceData[from]! * 255); continue; }
        changed = true;
        const gx = Math.max(0, Math.min(across - 1, (x + 0.5) / square - 0.5)), x0 = Math.floor(gx), fx = gx - x0, x1 = Math.min(across - 1, x0 + 1);
        const lies = (place[row0 + x0]! * (1 - fx) + place[row0 + x1]! * fx) * (1 - fy) + (place[row1 + x0]! * (1 - fx) + place[row1 + x1]! * fx) * fy;
        const r = pixels[from * 4]! / 255, g = pixels[from * 4 + 1]! / 255, b = pixels[from * 4 + 2]! / 255;
        const hairs = side[0].colors, backs = side[1].colors;
        let best = Infinity, share = lies;
        for (let h = 0; h < hairs.length; h += 4) {
          for (let k = 0; k < backs.length; k += 4) {
            const br = backs[k]!, bg = backs[k + 1]!, bb = backs[k + 2]!, dr = hairs[h]! - br, dg = hairs[h + 1]! - bg, db = hairs[h + 2]! - bb;
            const cr = r - br, cg = g - bg, cb = b - bb;
            const mix = Math.max(0, Math.min(1, (cr * dr + cg * dg + cb * db + PLACE * lies) / (dr * dr + dg * dg + db * db + PLACE)));
            const cost = (cr - mix * dr) ** 2 + (cg - mix * dg) ** 2 + (cb - mix * db) ** 2 + PLACE * (mix - lies) ** 2 + hairs[h + 3]! + backs[k + 3]!;
            if (cost < best) { best = cost; share = mix; }
          }
        }
        kept[at] = Math.round(255 * Math.max(0, Math.min(1, (share - NO_HAIR) / (ALL_HAIR - NO_HAIR))));
      }
    }
    dropSpecks(kept, painted, width, height);
  }
  if (changed) settleGaps(kept, painted, sourceData, sourceWidth, left, top, width, height, square);
  if (!changed) return sourceData;
  const data = sourceData.slice();
  for (let y = 0, at = 0; y < height; y += 1) {
    for (let x = 0, to = (y + top) * sourceWidth + left; x < width; x += 1, at += 1, to += 1) {
      const weight = painted[at]! / 255;
      if (weight > 0) data[to] = data[to]! + (kept[at]! / 255 - data[to]!) * weight;
    }
  }
  return data;
}

/**
 * The selection with the painted hair in it, strand by strand. Beside the paint the selection says what is hair and
 * what is background. Each painted pixel is explained as a mix of one color of either side near it, and takes the
 * share of hair of the mix that fits best. Everywhere else the selection stays as it was.
 */
export function refineHair(source: Selection, photo: HairPhoto, strokes: readonly HairStroke[]): Selection {
  const data = refineHairMask(source.data, source.width, source.height, photo, strokes);
  return data === source.data ? source : createSelectionFromNormalizedMask(source.width, source.height, data, source.feather);
}

/**
 * A streak of light in dark hair is no gap: where the ground's own color comes through nowhere near, the hair is whole.
 * And a ground in its own shade is no thin hair: what lies evenly over a place without a strand is taken away.
 */
function settleGaps(kept: Uint8Array, painted: Uint8Array, sourceData: Float32Array, sourceWidth: number, left: number, top: number, width: number, height: number, reach: number): void {
  let least = new Uint8Array(width * height);
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 1) least[at] = painted[at] ? kept[at]! : Math.round(sourceData[(y + top) * sourceWidth + left + x]! * 255);
  for (const [step, length, next, lines] of [[1, width, width, height], [width, height, 1, width]] as const) {
    const to = new Uint8Array(least.length);
    for (let line = 0; line < lines; line += 1) for (let k = 0; k < length; k += 1) {
      let low = 255;
      for (let n = Math.max(0, k - reach); n <= Math.min(length - 1, k + reach); n += 1) low = Math.min(low, least[line * next + n * step]!);
      to[line * next + k * step] = low;
    }
    least = to;
  }
  for (let at = 0; at < kept.length; at += 1) if (painted[at] && kept[at]! < 255) {
    const low = least[at]!, whole = Math.max(0, Math.min(1, (low / 255 - GAP) / (NO_GAP - GAP))), bare = Math.max(0, kept[at]! - low) * 255 / Math.max(1, 255 - low);
    kept[at] = Math.round(bare + (255 - bare) * whole);
  }
}

/** A strand runs on from pixel to pixel; one that is like none, or only one, of its neighbors is noise and takes their middle value. */
function dropSpecks(kept: Uint8Array, painted: Uint8Array, width: number, height: number): void {
  const before = kept.slice(), beside = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1], values = new Uint8Array(8);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1, at = y * width + 1; x < width - 1; x += 1, at += 1) {
      if (painted[at] === 0) continue;
      let alike = 0;
      for (let n = 0; n < 8; n += 1) {
        values[n] = before[at + beside[n]!]!;
        if (Math.abs(values[n]! - before[at]!) < ALIKE) alike += 1;
      }
      if (alike < 2) kept[at] = values.sort()[4]!;
    }
  }
}

/** How much of each pixel under the paint's grid the brush covers, 0 to 255. */
function paintedShare({ cell, data, height: gridHeight, width: gridWidth }: HairPaint, width: number, height: number): Uint8Array {
  const share = new Uint8Array(width * height);
  for (let y = 0, at = 0; y < height; y += 1) {
    const gy = Math.max(0, Math.min(gridHeight - 1, (y + 0.5) / cell - 0.5)), y0 = Math.floor(gy), fy = gy - y0;
    const row0 = y0 * gridWidth, row1 = Math.min(gridHeight - 1, y0 + 1) * gridWidth;
    for (let x = 0; x < width; x += 1, at += 1) {
      const gx = Math.max(0, Math.min(gridWidth - 1, (x + 0.5) / cell - 0.5)), x0 = Math.floor(gx), fx = gx - x0, x1 = Math.min(gridWidth - 1, x0 + 1);
      share[at] = Math.round(255 * ((data[row0 + x0]! * (1 - fx) + data[row0 + x1]! * fx) * (1 - fy) + (data[row1 + x0]! * (1 - fx) + data[row1 + x1]! * fx) * fy));
    }
  }
  return share;
}
