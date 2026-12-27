/**
 * The fill of a hole by the large model (bigLamaNet.ts). Unlike with the small one (startFromIdea.ts), its picture itself
 * goes into the photo. The model sees 512 pixels each way: a hole that is larger is drawn small, enlarged, and given the
 * photo's own grain back (photoGrain.ts). A long thin one is walked along, in views that are not enlarged as much.
 */
import { holesOf } from './contentAwareFill';
import { smallCopy, type Box } from './edgeRays';
import { VIEW_SIZE, pictureOf, viewOf, type HoleView } from './holeView';
import { drawWithoutLeftOver } from './leftOver';
import { addPhotoGrain } from './photoGrain';
import { FILL_HOLE, FILL_KNOWN, holeDepth, largest, type TextureFillImage } from './textureFill';

/** A view on the way along a hole is so many times as wide as the hole is thick. */
const WALK = 5;
/** A hole hardly longer than that is seen whole. */
const HARDLY = 1.3;
/** A longer one is still looked at as a whole once, up to so many times that. */
const LOOKS = 3;
/** More views than any hole needs. */
const MOST_VIEWS = 200;

/** The four pixels around a place and what each counts (cubic, as sharp as pictures are commonly enlarged). */
function around(at: number): readonly [number, readonly [number, number, number, number]] {
  const from = Math.floor(at), t = at - from, a = -0.75;
  const nearer = (d: number): number => ((a + 2) * d - (a + 3)) * d * d + 1, farther = (d: number): number => ((a * d - 5 * a) * d + 8 * a) * d - 4 * a;
  return [from - 1, [farther(1 + t), nearer(t), nearer(1 - t), farther(2 - t)]];
}

/** Lays the model's picture into the pixels of `view` that `takes`, enlarged as the view was shrunk. */
function layPicture({ width, data }: TextureFillImage, view: HoleView, picture: Uint8ClampedArray, takes: (x: number, y: number) => boolean): void {
  const isSame = view.w === VIEW_SIZE && view.h === VIEW_SIZE, clamp = (n: number): number => Math.min(VIEW_SIZE - 1, Math.max(0, n));
  const columns = Array.from({ length: view.w }, (_, x) => around(((x + 0.5) * VIEW_SIZE) / view.w - 0.5));
  for (let y = 0; y < view.h; y += 1) {
    const [top, down] = around(((y + 0.5) * VIEW_SIZE) / view.h - 0.5);
    for (let x = 0; x < view.w; x += 1) {
      if (!takes(view.x + x, view.y + y)) continue;
      const to = ((view.y + y) * width + view.x + x) * 4;
      if (isSame) { for (let c = 0; c < 3; c += 1) data[to + c] = picture[(y * VIEW_SIZE + x) * 4 + c]!; continue; }
      const [left, across] = columns[x]!;
      let r = 0, g = 0, b = 0;
      for (let v = 0; v < 4; v += 1) for (let u = 0; u < 4; u += 1) {
        const k = (clamp(top + v) * VIEW_SIZE + clamp(left + u)) * 4, part = down[v]! * across[u]!;
        r += part * picture[k]!; g += part * picture[k + 1]!; b += part * picture[k + 2]!;
      }
      data[to] = r; data[to + 1] = g; data[to + 2] = b;
    }
  }
}

/** The next view of a hole that is walked along: at the end of what is left of it, a quarter of the view into it. */
function nextView({ width, height }: TextureFillImage, state: Uint8Array, box: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }, side: number): HoleView {
  const isTall = box.y1 - box.y0 >= box.x1 - box.x0, quarter = side >> 2;
  const x1 = isTall ? box.x1 : Math.min(box.x1, box.x0 + quarter), y1 = isTall ? Math.min(box.y1, box.y0 + quarter) : box.y1, met = new Uint8Array(isTall ? width : height);
  for (let y = box.y0; y < y1; y += 1) for (let x = box.x0; x < x1; x += 1) if (state[y * width + x] === FILL_HOLE) met[isTall ? x : y] = 1;
  let sum = 0, n = 0;
  met.forEach((is, k) => { if (is) { sum += k; n += 1; } });
  const across = Math.floor(sum / Math.max(1, n)), cx = isTall ? across : box.x0 + quarter, cy = isTall ? box.y0 + quarter : across;
  const w = Math.min(width, side), h = Math.min(height, side);
  return { x: Math.min(width - w, Math.max(0, cx - (w >> 1))), y: Math.min(height - h, Math.max(0, cy - (h >> 1))), w, h };
}

/**
 * The picture with the pixels filled that `roles` marks as the hole. `draw` gives the model's picture of a view, or null
 * when there is none to be had: then this is null too, and nothing was changed.
 */
export async function fillLarge(image: TextureFillImage, roles: Uint8Array, draw: (view: Uint8ClampedArray<ArrayBuffer>) => Promise<Uint8ClampedArray | null>, onProgress?: (fraction: number) => void): Promise<Uint8ClampedArray | null> {
  const { width, height } = image, whole = holesOf(roles, null, width).get(0);
  if (!whole) return null;
  const work = { width, height, data: new Uint8ClampedArray(image.data) }, small = smallCopy(image, roles, whole), long = Math.max(whole.x1 - whole.x0, whole.y1 - whole.y0);
  const walk = Math.max(VIEW_SIZE, WALK * 2 * small.f * largest(holeDepth(small.role, small.w, small.h)));
  const isSeenWhole = (box: Box): boolean => Math.max(VIEW_SIZE, 2 * Math.max(box.x1 - box.x0, box.y1 - box.y0)) <= HARDLY * walk;
  const state = roles.slice();
  let scale = 1, views = 0;
  if (!isSeenWhole(whole) && 2 * long <= LOOKS * walk) {
    // Walked in several views, but still small enough to be looked at once for what a careless mark left beside it.
    const view = viewOf(width, height, whole), shown = pictureOf(work, state, view), first = await draw(shown.slice());
    if (!first) return null;
    state.set((await drawWithoutLeftOver(work, state, view, shown, first, long, draw))?.state ?? state);
  }
  for (let box = whole; ; views += 1) {
    if (views === MOST_VIEWS) return null;
    const isWhole = isSeenWhole(box), view = isWhole ? viewOf(width, height, box) : nextView(image, state, box, walk);
    const shown = pictureOf(work, state, view), first = await draw(shown.slice());
    if (!first) return null;
    const { shown: known, drawn } = (isWhole && views === 0 ? await drawWithoutLeftOver(work, state, view, shown, first, long, draw) : null) ?? { shown, drawn: first };
    // The ground beside the hole keeps its own colors, so that enlarging bends the picture to the rim.
    for (let k = 0; k < known.length; k += 4) if (known[k + 3] === 255) for (let c = 0; c < 3; c += 1) drawn[k + c] = known[k + c]!;
    const isLeft = (x: number, y: number): boolean => state[y * width + x] === FILL_HOLE;
    // Near a view's own border the model knows the least; the next view comes past there.
    const mx = view.w >> 3, my = view.h >> 3;
    const inside = (x: number, y: number): boolean => isLeft(x, y) && (view.x === 0 || x >= view.x + mx) && (view.y === 0 || y >= view.y + my)
      && (view.x + view.w === width || x < view.x + view.w - mx) && (view.y + view.h === height || y < view.y + view.h - my);
    const meets = (takes: (x: number, y: number) => boolean): boolean => { for (let y = view.y; y < view.y + view.h; y += 1) for (let x = view.x; x < view.x + view.w; x += 1) if (takes(x, y)) return true; return false; };
    const takes = !isWhole && meets(inside) ? inside : isLeft;
    layPicture(work, view, drawn, takes);
    for (let y = view.y; y < view.y + view.h; y += 1) for (let x = view.x; x < view.x + view.w; x += 1) if (takes(x, y)) state[y * width + x] = FILL_KNOWN;
    scale = Math.max(scale, view.w / VIEW_SIZE, view.h / VIEW_SIZE);
    const left = holesOf(state, null, width).get(0);
    onProgress?.(left ? 0.9 * (1 - left.pixels / whole.pixels) : 0.9);
    if (!left) break;
    box = left;
  }
  addPhotoGrain(work, (p) => roles[p] === FILL_HOLE, whole, scale);
  return work.data;
}
