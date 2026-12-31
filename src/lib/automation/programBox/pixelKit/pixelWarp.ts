/** A flat picture set into four corners, and a four-cornered part of a picture laid flat: perspective there and back, on corners that are taken as they are given. */
import { homographyFromRect, invertHomography, isRenderableQuad, quadSignedArea, type Homography, type QuadCorners } from '@/lib/homography';
import { cornersOf } from '@/lib/automation/programBox/kit/flat';
import { asCover } from '@/lib/automation/programBox/kit/grids';
import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import { blankPicture, checkedPicture, inRange, resize, type Picture } from '@/lib/automation/programBox/kit/pictures';
import type { Corner } from '@/lib/automation/programBox/kit/straight';

interface Cover { readonly width: number; readonly height: number; readonly data: Uint8Array }
interface Size { readonly width: number; readonly height: number }

const ORDER = 'clockwise from the top left: top left, top right, bottom right, bottom left';
const sizeText = ({ height, width }: Size): string => `${width.toString()} by ${height.toString()}`;

/** A wrong value in a few words, and never the numbers of a whole picture. */
function shown(value: unknown): string {
  if (typeof value === 'string') return `'${value.slice(0, 40)}'`;
  if (typeof value !== 'object' || value === null) return typeof value === 'function' ? 'a function' : String(value);
  if (value instanceof Mask) return 'a mask';
  if (ArrayBuffer.isView(value)) return 'a row of numbers';
  if ('data' in value) return 'a picture';
  if (Array.isArray(value)) return value.length <= 4 ? `[${value.map(shown).join(', ')}]` : `a list of ${value.length.toString()}`;
  return `{${Object.keys(value).slice(0, 6).join(', ')}}`;
}

function pictureIn(value: unknown, call: string): Picture {
  const picture = checkedPicture(value as Picture);
  if (!picture.width || !picture.height) throw new Error(`${call}: this picture is empty, 0 pixels, so there is nothing to work on. Look at the step that made it.`);
  return picture;
}

function quadIn(corners: unknown, call: string): QuadCorners {
  if (!Array.isArray(corners) || corners.length !== 4 || !corners.every((one) => Array.isArray(one) && one.length === 2 && one.every((part) => typeof part === 'number' && Math.abs(part) <= 30_000))) throw new Error(`${call}: corners are four points, [[x, y], [x, y], [x, y], [x, y]], ${ORDER}, in pixels from -30000 to 30000. Not ${shown(corners)}.`);
  const [a, b, c, d] = (corners as readonly Corner[]).map(([x, y]) => ({ x, y })), quad: QuadCorners = [a!, b!, c!, d!];
  if (!isRenderableQuad(quad)) throw new Error(`${call}: these corners cross each other, lie in one line or hold no pixel between them, so there is no face. Give them ${ORDER}.`);
  if (quadSignedArea(quad) < 0) throw new Error(`${call}: these corners go round against the clock, which shows a picture from behind. Give them ${ORDER}; flip(picture) mirrors one, where that is meant.`);
  return quad;
}

function faceSize([a, b, c, d]: QuadCorners): Size {
  const far = (one: typeof a, other: typeof a): number => Math.hypot(other.x - one.x, other.y - one.y);
  return { width: Math.max(1, Math.round(Math.max(far(a, b), far(d, c)))), height: Math.max(1, Math.round(Math.max(far(a, d), far(b, c)))) };
}

function sizeIn(size: unknown, call: string): (Size & { readonly left: number; readonly top: number }) | null {
  if (size === undefined || size === null) return null;
  if (typeof size !== 'object' || Array.isArray(size) || ArrayBuffer.isView(size)) throw new Error(`${call}: size is {width, height} in pixels, or a picture whose size is taken. Not ${shown(size)}.`);
  const given = size as Readonly<Record<string, unknown>>, isPicture = 'data' in given, odd = isPicture ? undefined : Object.keys(given).find((name) => name !== 'width' && name !== 'height'), hint = 'It is the size of the new picture in pixels.';
  if (odd !== undefined) throw new Error(`${call}: size takes {width, height}, not ${odd}. Or give a picture, whose size is taken.`);
  const side = (name: 'width' | 'height'): number => Math.round(inRange(given[name], 1, 30_000, `${call}: ${name} of size`, hint)), place = (value: unknown): number => (isPicture && typeof value === 'number' && Number.isFinite(value) ? value : 0);
  return { width: side('width'), height: side('height'), left: place(given.left), top: place(given.top) };
}

/** Each side of the face as three numbers that give, for a point x, y, its room to that side in pixels: across * x + down * y + rest, more than 0 on the inside. */
function edgesOf(quad: QuadCorners): Float64Array {
  const edges = new Float64Array(12);
  quad.forEach((from, n) => {
    const to = quad[(n + 1) % 4]!, long = Math.hypot(to.x - from.x, to.y - from.y), across = (from.y - to.y) / long, down = (to.x - from.x) / long;
    edges.set([across, down, -(across * from.x + down * from.y)], n * 3);
  });
  return edges;
}

/** A pixel of the new picture that spans more pixels of the old one than the first is read at two by two places, and past the second at three by three: the four pixels round one place would leave others out. Both are squared, as the span is reckoned. */
const TWICE = 1.25 ** 2, THRICE = 2.5 ** 2;

/**
 * Every pixel of `out` is read where the matrix carries its middle to in `from`: out of the four pixels round that place, each by its alpha.
 * With `edges`, a pixel at the rim of the face gets as much alpha as the face covers of it; without, what lies beside `from` stays clear.
 */
function drawThrough(from: Picture, out: Picture, [m0, m1, m2, m3, m4, m5, m6, m7, m8]: Homography, edges: Float64Array | null): void {
  const { data, height: high, width: wide } = from, to = out.data, { height, width } = out, lastX = wide - 1, lastY = high - 1, below = wide * 4;
  for (let y = 0; y < height; y += 1) {
    const middle = y + 0.5, rowU = m1 * middle + m2, rowV = m4 * middle + m5, rowW = m7 * middle + m8;
    let first = 0, last = width - 1;
    // Along a row the room to a side changes evenly, so the pixels that lie beside the face are known without looking at each.
    if (edges) for (let e = 0; e < 12; e += 3) {
      const across = edges[e]!, here = edges[e + 1]! * middle + edges[e + 2]! + 0.5;
      if (across > 0) first = Math.max(first, Math.floor(-here / across - 0.5));
      else if (across < 0) last = Math.min(last, Math.ceil(-here / across - 0.5));
      else if (here <= 0) last = -1;
    }
    for (let x = first, at = (y * width + first) * 4; x <= last; x += 1, at += 4) {
      const center = x + 0.5;
      let share = 1;
      if (edges) {
        for (let e = 0; e < 12; e += 3) { const room = edges[e]! * center + edges[e + 1]! * middle + edges[e + 2]! + 0.5; if (room < share) share = room; }
        if (share <= 0) continue;
      }
      const w = m6 * center + rowW;
      if (!(w > 1e-9)) continue;
      const u = (m0 * center + rowU) / w, v = (m3 * center + rowV) / w, ux = m0 - u * m6, vx = m3 - v * m6, uy = m1 - u * m7, vy = m4 - v * m7;
      const span = Math.max(ux * ux + vx * vx, uy * uy + vy * vy) / (w * w), many = span <= TWICE ? 1 : span <= THRICE ? 2 : 3;
      let red = 0, green = 0, blue = 0, alpha = 0;
      for (let j = 0; j < many; j += 1) for (let i = 0; i < many; i += 1) {
        let su = u, sv = v;
        if (many > 1) {
          const sx = center + (i + 0.5) / many - 0.5, sy = middle + (j + 0.5) / many - 0.5, sw = m6 * sx + m7 * sy + m8;
          if (!(sw > 1e-9)) continue;
          su = (m0 * sx + m1 * sy + m2) / sw; sv = (m3 * sx + m4 * sy + m5) / sw;
        }
        if (!edges && (su < 0 || sv < 0 || su > wide || sv > high)) continue;
        const px = Math.min(lastX, Math.max(0, su - 0.5)), py = Math.min(lastY, Math.max(0, sv - 0.5)), x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
        const p00 = (y0 * wide + x0) * 4, p01 = x0 < lastX ? p00 + 4 : p00, p10 = y0 < lastY ? p00 + below : p00, p11 = p10 + p01 - p00;
        const w00 = (1 - fx) * (1 - fy) * data[p00 + 3]!, w01 = fx * (1 - fy) * data[p01 + 3]!, w10 = (1 - fx) * fy * data[p10 + 3]!, w11 = fx * fy * data[p11 + 3]!;
        red += data[p00]! * w00 + data[p01]! * w01 + data[p10]! * w10 + data[p11]! * w11;
        green += data[p00 + 1]! * w00 + data[p01 + 1]! * w01 + data[p10 + 1]! * w10 + data[p11 + 1]! * w11;
        blue += data[p00 + 2]! * w00 + data[p01 + 2]! * w01 + data[p10 + 2]! * w10 + data[p11 + 2]! * w11;
        alpha += w00 + w01 + w10 + w11;
      }
      if (alpha <= 0) continue;
      to[at] = red / alpha; to[at + 1] = green / alpha; to[at + 2] = blue / alpha;
      to[at + 3] = alpha / (many * many) * share;
    }
  }
}

/** The flat picture set into four corners, [[x, y], [x, y], [x, y], [x, y]] clockwise from the top left, on a clear picture of `size`: {width, height}, or a picture whose size is taken, and left out just large enough to hold the corners; its edges are smooth. */
function warp(picture: Picture, corners: readonly Corner[], size?: Size | Picture): Picture {
  const call = 'warp(picture, corners, size)', given = pictureIn(picture, call), quad = quadIn(corners, call), xs = quad.map(({ x }) => x), ys = quad.map(({ y }) => y);
  const frame = sizeIn(size, call) ?? { width: Math.ceil(Math.max(...xs)), height: Math.ceil(Math.max(...ys)), left: 0, top: 0 };
  if (Math.max(...xs) <= 0 || Math.max(...ys) <= 0) throw new Error(`${call}: these corners all lie left of 0 or above it, where the new picture begins, so nothing would show. They count in pixels from its upper left corner.`);
  if (Math.min(...xs) >= frame.width || Math.min(...ys) >= frame.height) throw new Error(`${call}: these corners lie wholly beside a picture of ${sizeText(frame)}, so nothing would show. They count in pixels from its upper left corner.`);
  // A picture that comes to lie at less than half its size is made small first, by the average of all that a pixel covers: read in a few places, some of its pixels would be left out.
  const face = faceSize(quad), flat = given.width > face.width * 2 || given.height > face.height * 2 ? resize(given, { width: Math.min(given.width, face.width), height: Math.min(given.height, face.height), fit: 'stretch' }) : given;
  const there = homographyFromRect(flat.width, flat.height, quad), back = there && invertHomography(there);
  if (!back) throw new Error(`${call}: no picture can be set into these corners. Give them ${ORDER}.`);
  const out = blankPicture(frame.width, frame.height);
  drawThrough(flat, out, back, edgesOf(quad));
  return { ...out, left: frame.left, top: frame.top };
}

/** The four-cornered part of the picture between `corners`, clockwise from the top left, laid flat as it is seen from the front: in `size`, {width, height} or that of a picture, and left out in quadSize(corners). */
function unwarp(picture: Picture, corners: readonly Corner[], size?: Size | Picture): Picture {
  const call = 'unwarp(picture, corners, size)', given = pictureIn(picture, call), quad = quadIn(corners, call), xs = quad.map(({ x }) => x), ys = quad.map(({ y }) => y);
  if (Math.max(...xs) <= 0 || Math.max(...ys) <= 0 || Math.min(...xs) >= given.width || Math.min(...ys) >= given.height) throw new Error(`${call}: these corners lie wholly beside the picture, which goes from 0, 0 to ${given.width.toString()}, ${given.height.toString()}, so the flat part would be clear all over. They count in pixels from its upper left corner.`);
  // A face that is wanted at less than half its size is laid flat as large as it is and made small after, by the average: read in a few places, some of its pixels would be left out.
  const face = faceSize(quad), wanted = sizeIn(size, call) ?? face, width = wanted.width * 2 < face.width ? face.width : wanted.width, height = wanted.height * 2 < face.height ? face.height : wanted.height;
  const there = homographyFromRect(width, height, quad);
  if (!there) throw new Error(`${call}: nothing can be laid flat out of these corners. Give them ${ORDER}.`);
  const out = blankPicture(width, height);
  drawThrough(given, out, there, null);
  return width === wanted.width && height === wanted.height ? out : resize(out, { width: wanted.width, height: wanted.height, fit: 'stretch' });
}

/** The four corners that fit the shape of a mask best, or the shape of what is painted in a picture: [[x, y], [x, y], [x, y], [x, y]] clockwise from the top left; refused where the shape is far from four-cornered. */
function corners(shape: Mask | Cover | Picture): [number, number][] {
  const call = 'corners(maskOrPicture)';
  let cover: Cover | null = shape instanceof Mask ? shape : typeof shape === 'object' && shape !== null && 'data' in shape ? asCover(shape) : null;
  if (!cover) {
    const { data, height, width } = pictureIn(shape, call), own = new Uint8Array(width * height);
    let painted = 0;
    for (let p = 0; p < own.length; p += 1) { own[p] = data[p * 4 + 3]!; if (own[p]! >= 128) painted += 1; }
    if (painted === own.length) throw new Error(`${call}: this picture is painted all over, so it shows no shape but its own frame of ${sizeText({ width, height })}. Give the mask of the face, or the face cut out on clear ground.`);
    cover = { width, height, data: own };
  }
  const found = cornersOf(cover);
  if (!found) throw new Error(`${call}: this shape is empty or far from four-cornered: a face has four straight sides and fills what lies between them. Give its corners yourself, ${ORDER}.`);
  return found.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
}

/** {width, height} of the flat face between four corners: of each two sides that lie across from each other, the length of the longer one. */
function quadSize(corners: readonly Corner[]): { width: number; height: number } {
  return faceSize(quadIn(corners, 'quadSize(corners)'));
}

export const WARP = { warp, unwarp, corners, quadSize } as const;
export const WARP_ALSO = { perspective: 'warp', warpPerspective: 'warp', distort: 'warp', intoQuad: 'warp', rectify: 'unwarp', dewarp: 'unwarp', straighten: 'unwarp', flatten: 'unwarp', findQuad: 'corners', quad: 'corners', findCorners: 'corners' } as const satisfies Readonly<Record<string, keyof typeof WARP>>;
