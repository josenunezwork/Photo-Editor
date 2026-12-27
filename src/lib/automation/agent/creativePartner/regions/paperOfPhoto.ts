import { linearToSrgbChannel } from '@/lib/color/color';
import { fitBackdrop, LINEAR, type BackdropSurface } from './replacementBackdropSurface';

// The paper a product stands on, read as one lit surface, and what in the photo is not that paper. The set match measures
// products with it and brings one paper to another's color by changing the light on it: nothing is cut out, so a pixel
// taken for the wrong side is a shade off and never a white shred.

type Rgb = readonly [number, number, number];
interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8Array }
export interface PhotoPaper {
  readonly width: number;
  readonly height: number;
  readonly surface: BackdropSurface;
  /** 1 where the photo shows something other than paper or a shadow on it. */
  readonly product: Uint8Array;
  /** `product`, and the sharp edges that belong to it where it is as pale as the paper: a white sole, a white cup. */
  readonly outline: Uint8Array;
}

/** A shadow is the paper with less light: relative to the paper its color stays gray. Past these it is something else. */
const OTHER_TINT = 0.09, OTHER_LIGHTER = 1.1, OTHER_DARKER = 0.4;

/** How far a pixel is from paper, in the light and the color it has relative to the paper there. */
function against(data: Uint8Array, p: number, r: number, g: number, b: number): { level: number; tint: number } {
  const qr = LINEAR[data[p]!]! / r, qg = LINEAR[data[p + 1]!]! / g, qb = LINEAR[data[p + 2]!]! / b, level = (qr + qg + qb) / 3;
  return { level, tint: level > 0.004 ? Math.hypot(qr / level - 1, qg / level - 1, qb / level - 1) : 0 };
}

/** Drops specks and closes small holes; a mug's handle keeps its opening. */
function wholePieces(mask: Uint8Array, width: number, height: number): void {
  const ids = new Int32Array(mask.length), stack = new Int32Array(mask.length);
  for (const wanted of [1, 0]) {
    ids.fill(0);
    const pieces: { size: number; edge: boolean }[] = [{ size: 0, edge: false }];
    for (let start = 0; start < mask.length; start += 1) {
      if (mask[start] !== wanted || ids[start]) continue;
      const piece = { size: 0, edge: false }, id = pieces.push(piece) - 1;
      let top = 0;
      stack[top++] = start; ids[start] = id;
      while (top) {
        const at = stack[--top]!, x = at % width, y = (at - x) / width;
        piece.size += 1;
        if (!x || !y || x === width - 1 || y === height - 1) piece.edge = true;
        if (x && mask[at - 1] === wanted && !ids[at - 1]) { ids[at - 1] = id; stack[top++] = at - 1; }
        if (x < width - 1 && mask[at + 1] === wanted && !ids[at + 1]) { ids[at + 1] = id; stack[top++] = at + 1; }
        if (y && mask[at - width] === wanted && !ids[at - width]) { ids[at - width] = id; stack[top++] = at - width; }
        if (y < height - 1 && mask[at + width] === wanted && !ids[at + width]) { ids[at + width] = id; stack[top++] = at + width; }
      }
    }
    const largest = Math.max(...pieces.map(piece => piece.size));
    for (let i = 0; i < mask.length; i += 1) {
      const piece = pieces[ids[i]!]!;
      if (ids[i] && (wanted ? piece.size < largest * 0.05 : !piece.edge && piece.size < mask.length * 0.004)) mask[i] = wanted ? 0 : 1;
    }
  }
}

/** The light change from pixel to pixel, as a share of the paper's light, that a soft shadow does not reach. */
const SHARP = 0.05;
/** Darker edges than this are a contact shadow's; the product's own dark parts are found by their color. */
const PALE = Math.sqrt(0.7);

/** The product with every sharp edge that hangs together with it; edges are followed over gaps of a pixel. */
function withSharpEdges(data: Uint8Array, product: Uint8Array, surface: BackdropSurface, width: number, height: number): Uint8Array {
  const level = new Float32Array(product.length), out = Uint8Array.from(product), stack: number[] = [], sharp = new Uint8Array(product.length);
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) level[i] = Math.sqrt(Math.max(0, against(data, i * 4, surface.at(x, y, 0), surface.at(x, y, 1), surface.at(x, y, 2)).level));
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) { const i = y * width + x; if (Math.hypot(level[i + 1]! - level[i - 1]!, level[i + width]! - level[i - width]!) > SHARP && level[i]! > PALE) sharp[i] = 1; }
  for (let i = 0; i < product.length; i += 1) if (product[i]) stack.push(i);
  while (stack.length) {
    const at = stack.pop()!, x = at % width, y = (at - x) / width;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
      const nx = x + dx, ny = y + dy, next = ny * width + nx;
      if (nx >= 0 && ny >= 0 && nx < width && ny < height && sharp[next] && !out[next]) { out[next] = 1; stack.push(next); }
    }
  }
  return out;
}

/** The paper of a photo already reduced to a few hundred pixels, or null where there is no one smooth, light paper. */
export function paperOfPhoto({ width, height, data }: Pixels, edge: Rgb): PhotoPaper | null {
  const product = new Uint8Array(width * height), [r, g, b] = [LINEAR[Math.round(edge[0])]!, LINEAR[Math.round(edge[1])]!, LINEAR[Math.round(edge[2])]!];
  // First against the edge's one color, loosely, as light may fall off over the paper; then against the fitted surface.
  for (let i = 0; i < product.length; i += 1) { const { level, tint } = against(data, i * 4, r, g, b); product[i] = tint > 0.16 || level > 1.9 || level < 0.35 ? 1 : 0; }
  // Paper too bright for the camera in one channel throws a shadow of another color than its own.
  const otherTint = Math.max(...edge) >= 250 && Math.min(...edge) < 243 ? 0.18 : OTHER_TINT;
  let surface = fitBackdrop(width, height, data, product);
  if (!surface) return null;
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
      const { level, tint } = against(data, i * 4, surface.at(x, y, 0), surface.at(x, y, 1), surface.at(x, y, 2));
      product[i] = tint > otherTint || level > OTHER_LIGHTER || level < OTHER_DARKER ? 1 : 0;
    }
    wholePieces(product, width, height);
    if (!pass) { const again = fitBackdrop(width, height, data, product); if (!again) return null; surface = again; }
  }
  return { width, height, surface, product, outline: withSharpEdges(data, product, surface, width, height) };
}

/** `product` widened (+) or narrowed (-) by whole pixels, as shares of 0 to 1 that run over one pixel. */
function grown({ product, width, height }: PhotoPaper, by: number): Float32Array {
  const across = new Float32Array(product.length), out = new Float32Array(product.length), reach = Math.abs(by), pick = by > 0 ? Math.max : Math.min;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let value = product[y * width + x]!;
    for (let k = -reach; k <= reach; k += 1) value = pick(value, product[y * width + Math.max(0, Math.min(width - 1, x + k))]!);
    across[y * width + x] = value;
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let value = across[y * width + x]!;
    for (let k = -reach; k <= reach; k += 1) value = pick(value, across[Math.max(0, Math.min(height - 1, y + k)) * width + x]!);
    out[y * width + x] = value;
  }
  return out;
}

const BYTE = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(linearToSrgbChannel(i / 4096) * 255));
const ramp = (value: number, from: number, to: number) => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t); };

/**
 * Lights the photo so that its paper has the one color `to` everywhere, shadows and all. `whole`: the light fell on the
 * product too, so the product gets it as well; otherwise only the paper changes, and the rim of the product follows by how
 * much paper each of its pixels shows. `small` is the photo's paper at a few hundred pixels.
 */
export function relightPaper(rgba: Uint8Array, { width, height }: { readonly width: number; readonly height: number }, small: PhotoPaper, to: Rgb, whole: boolean): Uint8Array {
  const out = new Uint8Array(rgba.length), target = to.map(channel => LINEAR[Math.round(channel)]!) as [number, number, number], { surface } = small;
  const outer = whole ? null : grown(small, 2), inner = whole ? null : grown(small, -1), kx = small.width / width, ky = small.height / height;
  const paper = new Float64Array(small.width * 3), across = new Float64Array(width * 3), edges = new Float32Array(width * 2);
  for (let y = 0, p = 0; y < height; y += 1) {
    const v = Math.max(0, Math.min(small.height - 1, (y + 0.5) * ky - 0.5)), y0 = Math.floor(v), y1 = Math.min(small.height - 1, y0 + 1), fy = v - y0;
    for (let x = 0; x < small.width; x += 1) for (let c = 0; c < 3; c += 1) paper[x * 3 + c] = surface.at(x, v, c);
    for (let x = 0; x < width; x += 1) {
      const u = Math.max(0, Math.min(small.width - 1, (x + 0.5) * kx - 0.5)), x0 = Math.floor(u), x1 = Math.min(small.width - 1, x0 + 1), fx = u - x0;
      for (let c = 0; c < 3; c += 1) across[x * 3 + c] = paper[x0 * 3 + c]! * (1 - fx) + paper[x1 * 3 + c]! * fx;
      if (outer && inner) for (const [n, grid] of [outer, inner].entries()) {
        edges[x * 2 + n] = (grid[y0 * small.width + x0]! * (1 - fx) + grid[y0 * small.width + x1]! * fx) * (1 - fy) + (grid[y1 * small.width + x0]! * (1 - fx) + grid[y1 * small.width + x1]! * fx) * fy;
      }
    }
    for (let x = 0; x < width; x += 1, p += 4) {
      const r = across[x * 3]!, g = across[x * 3 + 1]!, b = across[x * 3 + 2]!;
      let share = 1;
      if (outer && edges[x * 2]! > 0) {
        const { level, tint } = against(rgba, p, r, g, b);
        const asPaper = (1 - ramp(tint, 0.035, 0.2)) * ramp(level, 0.2, 0.5) * (1 - ramp(level, 1.08, 1.3));
        const rim = Math.min(1, edges[x * 2]!) * (1 - edges[x * 2 + 1]!);
        share = edges[x * 2 + 1]! >= 1 ? 0 : (1 - edges[x * 2]!) + rim * asPaper;
      }
      // Half a step of scatter: a smooth change of light over an even paper would show as bands.
      const scatter = (((Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0) % 256 / 256 - 0.5) / 4096;
      out[p] = BYTE[Math.max(0, Math.min(4096, Math.round((LINEAR[rgba[p]!]! * (1 + share * (target[0] / r - 1)) + scatter) * 4096)))]!;
      out[p + 1] = BYTE[Math.max(0, Math.min(4096, Math.round((LINEAR[rgba[p + 1]!]! * (1 + share * (target[1] / g - 1)) + scatter) * 4096)))]!;
      out[p + 2] = BYTE[Math.max(0, Math.min(4096, Math.round((LINEAR[rgba[p + 2]!]! * (1 + share * (target[2] / b - 1)) + scatter) * 4096)))]!;
      out[p + 3] = rgba[p + 3]!;
    }
  }
  return out;
}
