/** A photo's background past its own edges: the color, falling light and grain measured along each edge, carried on. */
import type { RgbaImage, Size } from './types';

type Rgb = readonly [number, number, number];
/** In pixels of the photo; the far ends are left out. */
export type PhotoBox = Readonly<{ left: number; top: number; right: number; bottom: number }>;
/** Writes the background at a place outside the photo, in its pixels. */
export type BackdropSampler = (x: number, y: number, rgb: Float64Array) => void;

interface Track {
  readonly colour: Rgb;
  readonly slope: Rgb;
}

interface Edge {
  readonly tracks: readonly Track[];
  readonly step: number;
  readonly reach: number;
  readonly noise: readonly Rgb[];
}

/** What was measured along the edges that have room past them. */
export type BackdropEdges = Readonly<Record<'left' | 'right' | 'top' | 'bottom', Edge | null>>;

const ZERO: Rgb = [0, 0, 0];
const CHANNELS = [0, 1, 2] as const;
/** Out of 255. Nobody sees a step this small between two plain areas, and saving a photo as JPEG makes as much. */
const EVEN = 2;

function rgbFrom(read: (channel: 0 | 1 | 2) => number): Rgb {
  return [read(0), read(1), read(2)];
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return (values[mid]! + values[(values.length - 1) >> 1]!) / 2;
}

function fitEdge(source: RgbaImage, vertical: boolean, far: boolean, excluded: readonly PhotoBox[], fallback: Rgb): Edge {
  const length = vertical ? source.height : source.width;
  const thickness = vertical ? source.width : source.height;
  const band = Math.min(thickness - 1, Math.max(12, Math.round(Math.min(length, thickness) / 32)));
  const steps = Math.max(1, Math.min(96, Math.ceil((length - 1) / 4)));
  const step = Math.max(1, (length - 1) / steps);
  const positions = new Set(Array.from({ length: 7 }, (_, index) => Math.round(index * band / 6)));
  const noise: Rgb[] = [];
  const tracks: Array<Track | null> = [];
  const read = (along: number, inward: number) => {
    const normal = far ? thickness - 1 - inward : inward;
    const x = vertical ? normal : along;
    const y = vertical ? along : normal;
    const p = (y * source.width + x) * 4;
    if (source.data[p + 3]! < 250 || excluded.some(box => x >= box.left && x < box.right && y >= box.top && y < box.bottom)) return -1;
    return p;
  };

  for (let i = 0; i <= steps; i++) {
    const along = Math.min(length - 1, i * step);
    const neighbours = new Set(Array.from({ length: 9 }, (_, sample) =>
      Math.round(Math.max(0, Math.min(length - 1, along + (sample - 4) * step / 8)))));
    const lines: Track[] = [];
    for (const neighbour of neighbours) {
      const pixels = [...positions].flatMap(inward => {
        const p = read(neighbour, inward);
        return p < 0 ? [] : [{ inward, p }];
      });
      if (!pixels.length || pixels[0]!.inward > band / 3) continue;
      const meanDepth = pixels.reduce((sum, pixel) => sum + pixel.inward, 0) / pixels.length;
      const variance = pixels.reduce((sum, pixel) => sum + (pixel.inward - meanDepth) ** 2, 0);
      const slope = rgbFrom(channel => variance === 0 ? 0
        : pixels.reduce((sum, { p, inward }) => sum + source.data[p + channel]! * (meanDepth - inward), 0) / variance);
      const colour = rgbFrom(channel => pixels.reduce((sum, { p }) => sum + source.data[p + channel]!, 0) / pixels.length
        + slope[channel] * meanDepth);
      lines.push({ colour, slope });

      // First differences subtract the locally fitted slope. Keeping RGB together also preserves chroma correlation.
      for (const { inward, p } of pixels) {
        if (inward >= band) continue;
        const next = read(neighbour, inward + 1);
        if (next >= 0) noise.push(rgbFrom(channel =>
          (source.data[p + channel]! - source.data[next + channel]! - slope[channel]) * Math.SQRT1_2));
      }
    }
    tracks.push(lines.length ? {
      colour: rgbFrom(channel => median(lines.map(line => line.colour[channel]))),
      slope: rgbFrom(channel => median(lines.map(line => line.slope[channel]))),
    } : null);
  }

  const first = tracks.findIndex(track => track !== null);
  if (first < 0) return { tracks: [{ colour: fallback, slope: ZERO }], step, reach: 0, noise: [] };
  // Carry the measured backdrop across gaps where the subject or a mark touches the source boundary.
  tracks.fill(tracks[first]!, 0, first);
  let previous = first;
  for (let i = first + 1; i < tracks.length; i++) {
    const next = tracks[i];
    if (!next) continue;
    const from = tracks[previous]!;
    for (let j = previous + 1; j < i; j++) {
      const t = (j - previous) / (i - previous);
      tracks[j] = {
        colour: rgbFrom(channel => from.colour[channel] * (1 - t) + next.colour[channel] * t),
        slope: rgbFrom(channel => from.slope[channel] * (1 - t) + next.slope[channel] * t),
      };
    }
    previous = i;
  }
  tracks.fill(tracks[previous]!, previous + 1);
  // Smooth only the outward slope. A small local slope error becomes a stripe when projected
  // far from the edge, but the edge colours still need to follow the adjacent source pixels.
  const radius = Math.max(1, Math.ceil(steps / 8));
  const smoothed = tracks.map((track, index) => {
    const firstIndex = Math.max(0, index - radius);
    const lastIndex = Math.min(tracks.length - 1, index + radius);
    const sum = [0, 0, 0];
    let weightSum = 0;
    for (let i = firstIndex; i <= lastIndex; i++) {
      const weight = radius + 1 - Math.abs(index - i);
      for (const c of CHANNELS) sum[c] = sum[c]! + weight * tracks[i]!.slope[c];
      weightSum += weight;
    }
    return { colour: track!.colour, slope: rgbFrom(c => sum[c]! / weightSum) };
  });
  const noiseLimit = noise.length ? median(noise.map(sample => Math.max(...sample.map(Math.abs)))) * 4 + 1 : 0;
  return {
    tracks: smoothed, step, reach: Math.max(1, band) * 4,
    noise: noise.filter(sample => sample.every(value => Math.abs(value) <= noiseLimit)),
  };
}

function extrapolationDepth(distance: number, reach: number): number {
  return reach > 0 ? distance * reach / (reach + distance) : 0;
}

function coordinateHash(x: number, y: number): number {
  let hash = Math.imul(Math.floor(x), 0x6c50b47c) ^ Math.imul(Math.floor(y), 0xb82f1e52);
  hash = Math.imul(hash ^ (hash >>> 16), 0x21f0aaad);
  return (hash ^ (hash >>> 15)) >>> 0;
}

/** Measures the edges that `window`, what is shown of the photo and the room around it, goes past. Pixels in `excluded` are not background. */
export function fitBackdropEdges(source: RgbaImage, excluded: readonly PhotoBox[], fallback: Rgb, window: PhotoBox): BackdropEdges {
  return {
    left: window.left < -1e-8 ? fitEdge(source, true, false, excluded, fallback) : null,
    right: window.right > source.width + 1e-8 ? fitEdge(source, true, true, excluded, fallback) : null,
    top: window.top < -1e-8 ? fitEdge(source, false, false, excluded, fallback) : null,
    bottom: window.bottom > source.height + 1e-8 ? fitEdge(source, false, true, excluded, fallback) : null,
  };
}

/** Whether the background is this one color all along the measured edges. */
export function isEvenBackdrop({ left, right, top, bottom }: BackdropEdges, color: Rgb): boolean {
  return [left, right, top, bottom].every(edge => edge === null
    || edge.tracks.every(({ colour }) => CHANNELS.every(c => Math.abs(colour[c] - color[c]) <= EVEN)));
}

/** How far the light goes on falling past the edge, in bands of it. */
const FALLS_ON = 1.5;
/** How many pixels of the edge a place looks at to each side for every pixel it lies away from it. */
const SPREADS = 1.5;

/** An edge averaged over ever longer stretches of itself, 0, 1, 2, 4 … tracks to each side. A track is its color and how much of the light it gains per pixel outward. */
function averagedEdge({ tracks }: Edge): readonly Float64Array[] {
  const own = new Float64Array(tracks.length * 4);
  tracks.forEach(({ colour, slope }, index) => {
    own.set(colour, index * 4);
    own[index * 4 + 3] = (slope[0] + slope[1] + slope[2]) / Math.max(1, colour[0] + colour[1] + colour[2]);
  });
  const levels = [own];
  for (let radius = 1; radius < tracks.length; radius *= 2) {
    const level = new Float64Array(own.length);
    for (let index = 0; index < tracks.length; index++) {
      let weights = 0;
      for (let i = Math.max(0, index - radius); i <= Math.min(tracks.length - 1, index + radius); i++) {
        const weight = radius + 1 - Math.abs(index - i);
        for (let c = 0; c < 4; c++) level[index * 4 + c] = level[index * 4 + c]! + weight * own[i * 4 + c]!;
        weights += weight;
      }
      for (let c = 0; c < 4; c++) level[index * 4 + c] = level[index * 4 + c]! / weights;
    }
    levels.push(level);
  }
  return levels;
}

/**
 * The background in room as wide as the photo. `createBackdropSampler` carries every few pixels of an edge straight on,
 * which is right for a rim and draws stripes across more; here what lies along an edge, such as a shadow, spreads and
 * fades the farther it is from it.
 */
export function createWideBackdropSampler(source: Size, edges: BackdropEdges, fallback: Rgb): BackdropSampler {
  const averaged = new Map([edges.left, edges.right, edges.top, edges.bottom].flatMap(edge => (edge ? [[edge, averagedEdge(edge)] as const] : [])));
  const side = new Float64Array(4), end = new Float64Array(4);
  const read = (edge: Edge | null, along: number, distance: number, out: Float64Array) => {
    if (!edge) { out.set(fallback); out[3] = 0; return; }
    const levels = averaged.get(edge)!, level = Math.min(levels.length - 1, Math.log2(1 + SPREADS * distance / edge.step));
    const near = levels[Math.floor(level)]!, far = levels[Math.ceil(level)]!, wide = level % 1;
    const at = Math.max(0, Math.min(edge.tracks.length - 1, (along - 0.5) / edge.step)), before = Math.floor(at) * 4, after = Math.ceil(at) * 4, mix = at % 1;
    for (let c = 0; c < 4; c++) out[c] = (near[before + c]! * (1 - mix) + near[after + c]! * mix) * (1 - wide) + (far[before + c]! * (1 - mix) + far[after + c]! * mix) * wide;
  };
  return (x, y, rgb) => {
    const vertical = x < 0 ? edges.left : x >= source.width ? edges.right : null, horizontal = y < 0 ? edges.top : y >= source.height ? edges.bottom : null;
    const dx = vertical ? x < 0 ? 0.5 - x : x - source.width + 0.5 : 0, dy = horizontal ? y < 0 ? 0.5 - y : y - source.height + 0.5 : 0;
    const distance = Math.hypot(dx, dy), share = dx + dy > 0 ? dx / (dx + dy) : 0;
    read(vertical, y, distance, side);
    read(horizontal, x, distance, end);
    const light = 1 + side[3]! * extrapolationDepth(dx, (vertical?.reach ?? 0) * FALLS_ON / 4) + end[3]! * extrapolationDepth(dy, (horizontal?.reach ?? 0) * FALLS_ON / 4);
    const { noise } = (dx >= dy ? vertical : horizontal) ?? { noise: [] }, hash = noise.length ? coordinateHash(x, y) : 0;
    const grain = noise.length ? noise[(hash >>> 1) % noise.length]! : ZERO, sign = (hash & 1) ? 1 : -1;
    for (const c of CHANNELS) rgb[c] = Math.max(0, Math.min(255, Math.round((side[c]! * share + end[c]! * (1 - share)) * light + grain[c] * sign)));
  };
}

/** Extend the local edge gradient and stationary grain entirely outside the captured image. */
export function createBackdropSampler(source: Size, { left, right, top, bottom }: BackdropEdges, fallback: Rgb): BackdropSampler {
  return (x, y, rgb) => {
    const vertical = x < 0 ? left : x >= source.width ? right : null;
    const horizontal = y < 0 ? top : y >= source.height ? bottom : null;
    const dx = vertical ? x < 0 ? 0.5 - x : x - source.width + 0.5 : 0;
    const dy = horizontal ? y < 0 ? 0.5 - y : y - source.height + 0.5 : 0;
    const vx = vertical ? Math.max(0, Math.min(vertical.tracks.length - 1, (y - 0.5) / vertical.step)) : 0;
    const hx = horizontal ? Math.max(0, Math.min(horizontal.tracks.length - 1, (x - 0.5) / horizontal.step)) : 0;
    const v0 = vertical?.tracks[Math.floor(vx)];
    const v1 = vertical?.tracks[Math.ceil(vx)];
    const h0 = horizontal?.tracks[Math.floor(hx)];
    const h1 = horizontal?.tracks[Math.ceil(hx)];
    const vMix = vx % 1, hMix = hx % 1;
    const vWeight = dx + dy > 0 ? dx / (dx + dy) : 0;
    const vDepth = extrapolationDepth(dx, vertical?.reach ?? 0);
    const hDepth = extrapolationDepth(dy, horizontal?.reach ?? 0);
    const noise = (dx >= dy ? vertical : horizontal)?.noise;
    const hash = noise?.length ? coordinateHash(x, y) : 0;
    const grain = noise?.length ? noise[(hash >>> 1) % noise.length]! : ZERO;
    const sign = (hash & 1) ? 1 : -1;
    for (const c of CHANNELS) {
      const vColour = v0 && v1 ? v0.colour[c] * (1 - vMix) + v1.colour[c] * vMix : fallback[c];
      const hColour = h0 && h1 ? h0.colour[c] * (1 - hMix) + h1.colour[c] * hMix : fallback[c];
      const vSlope = v0 && v1 ? v0.slope[c] * (1 - vMix) + v1.slope[c] * vMix : 0;
      const hSlope = h0 && h1 ? h0.slope[c] * (1 - hMix) + h1.slope[c] * hMix : 0;
      rgb[c] = Math.max(0, Math.min(255, Math.round(vColour * vWeight + hColour * (1 - vWeight)
        + vSlope * vDepth + hSlope * hDepth + grain[c] * sign)));
    }
  };
}
