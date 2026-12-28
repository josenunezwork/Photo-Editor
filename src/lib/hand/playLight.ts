import { applyLight } from './applyLight';
import { castShadow } from './castShadow';
import { strengthenShadow } from './strengthenShadow';
import { feelFor, LEAST_SURE } from './feel';
import { changedPatch, cutOut, LINEAR, toByte, toByteFast, type HandPatch } from './patch';
import { APP_INSTEAD } from './neverWorse';
import { rounded, type HandAnswer, type HandTask } from './play';
import { healBurnt } from './playHeal';
import { findGlare } from './settleGlare';
import { coverAlong, coverInside, fadeOver, thinEnds, type HandCover } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';
import { OUTSIDE, strokeCover } from './strokeCover';

/** Stops by which the place under `cover` is lighter than what lies just around it, plus optional burnt share. `coverScale` > 1 means `cover` is already downsampled. */
function measureCover(photo: HandPhoto, { rect, data }: HandCover, patch?: HandPatch | null, coverScale = 1, wantBurnt = false): { readonly lighter: number; readonly burnt: number } {
  const step = coverScale > 1 ? 1 : Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 40_000)));
  const gw = Math.ceil(rect.w / step), gh = Math.ceil(rect.h / step), stride = step * coverScale;
  const small = step === 1 ? data : Float32Array.from({ length: gw * gh }, (_, i) => data[(((i / gw) | 0) * step) * rect.w + (i % gw) * step]!);
  const ring = fadeOver(small, gw, gh, Math.max(24 / stride, Math.min(gw, gh) * 0.3));
  const pr = patch?.rect, src = photo.data, pw = photo.width, ph = photo.height;
  const inside: number[] = [], around: number[] = [];
  let all = 0, burnt = 0;
  for (let gy = 0; gy < gh; gy += 1) {
    const py = Math.min(ph - 1, (gy * step + rect.y) * coverScale);
    for (let gx = 0; gx < gw; gx += 1) {
      const px = Math.min(pw - 1, (gx * step + rect.x) * coverScale), i = gy * gw + gx, p = (py * pw + px) * 4;
      if (src[p + 3]! === 0) continue;
      const v = small[i]!;
      let r = src[p]!, g = src[p + 1]!, b = src[p + 2]!;
      if (wantBurnt && v > 0.5) { all += 1; if (Math.min(r, g, b) >= BURNT) burnt += 1; }
      const list = v > 0.75 ? inside : v < 0.02 && ring[i]! > 0.03 ? around : null;
      if (!list) continue;
      if (patch && pr && px >= pr.x && py >= pr.y && px < pr.x + pr.w && py < pr.y + pr.h) {
        const q = ((py - pr.y) * pr.w + px - pr.x) * 4, a = patch.data[q + 3]! / 255;
        if (a > 0) {
          const da = src[p + 3]! / 255, outA = a + da * (1 - a), k = da * (1 - a);
          r = Math.round((patch.data[q]! * a + r * k) / outA);
          g = Math.round((patch.data[q + 1]! * a + g * k) / outA);
          b = Math.round((patch.data[q + 2]! * a + b * k) / outA);
        }
      }
      list.push(Math.log2(Math.max(0.003, LINEAR[r]! * 0.2126 + LINEAR[g]! * 0.7152 + LINEAR[b]! * 0.0722)));
    }
  }
  const mid = (l: number[]) => l.sort((a, b) => a - b)[l.length >> 1] ?? 0;
  return { lighter: inside.length && around.length ? mid(inside) - mid(around) : 0, burnt: all && burnt / all };
}

/** Stops by which the place under `cover` is lighter than what lies just around it. */
export const lighterThanAround = (photo: HandPhoto, cover: HandCover, patch?: HandPatch | null): number => measureCover(photo, cover, patch).lighter;

/** From this value on in all three colors the light has burnt out: the photo holds nothing there that could come back. */
const BURNT = 250;
/** Where so much of a place is burnt out, darkening it leaves a flat patch; where it cannot be filled, from the second share on, the place is left alone; less than that is only said, down to the third. */
const LOST = 0.25, MOST_GRAY = 0.08, WORTH_SAYING = 0.02;

/** From this share of pure white on, a darkened place looks like gray paint; where nearly all is white, that is what was asked for. */
const MUCH_GRAY = 0.1, ALL_WHITE = 0.7;
/** Up to here lightened values rise as asked; above it they lean towards white and never reach it. */
const KNEE = 0.75;
/** `v` (linear) lightened `k` times, its brightest parts rolled off: wool, wax and skin in the light keep their threads and pores. */
function lifted(v: number, k: number): number {
  if (k <= 1 || v * k <= KNEE || v >= 1) return Math.min(1, v * k);
  const head = 1 - KNEE, over = v < KNEE ? (v * k - KNEE) / head : (v - KNEE) / (1 - v) + v * (k - 1) / head;
  return KNEE + head * over / (1 + over);
}

function isWashedOut(photo: HandPhoto, outline: readonly HandPoint[]): boolean {
  const step = Math.max(1, Math.floor(Math.max(photo.width, photo.height) / 500)), cover = coverInside(outline.map((p) => ({ x: p.x / step, y: p.y / step, press: 1 })), 0, { width: Math.ceil(photo.width / step), height: Math.ceil(photo.height / step) });
  let inside = 0, white = 0;
  cover?.data.forEach((v, i) => {
    if (v < 0.5) return;
    const p = (Math.min(photo.height - 1, (cover.rect.y + Math.floor(i / cover.rect.w)) * step) * photo.width + Math.min(photo.width - 1, (cover.rect.x + i % cover.rect.w) * step)) * 4;
    inside += 1;
    if (Math.min(photo.data[p]!, photo.data[p + 1]!, photo.data[p + 2]!) >= BURNT) white += 1;
  });
  return white > inside * MUCH_GRAY && white < inside * ALL_WHITE;
}

export async function playLight(task: HandTask): Promise<HandAnswer> {
  const { photo, stroke, scale } = task, { tool, area, soft } = stroke, up = tool === 'lighten';
  let { amount } = stroke;
  if (stroke.lightFrom) return stroke.keep === 'shadow' ? strengthenShadow(task) : castShadow(task);
  if (stroke.even) {
    let line: readonly (HandPoint & { readonly press: number })[], small: HandCover | null, step = 1, note: string, numbers: Record<string, number>;
    if (task.thing) {
      const own = await strokeCover(task);
      line = own.line; small = own.cover; note = own.note; numbers = own.numbers;
    } else {
      const felt = feelFor(photo, stroke, scale), held = stroke.hold !== 'none';
      line = area ? felt.line : thinEnds(felt.line, stroke.taper);
      step = Math.max(1, Math.floor(Math.max(photo.width, photo.height) / 1000));
      const sz = { width: Math.ceil(photo.width / step), height: Math.ceil(photo.height / step) };
      const pts = step === 1 ? line : line.map((p) => ({ x: p.x / step, y: p.y / step, press: p.press }));
      small = area ? coverInside(pts, soft / step, sz) : coverAlong(pts, stroke.size / step, soft / step, sz);
      note = held && felt.sure < LEAST_SURE ? ` No clear ${stroke.hold} lies there, so the path was used as given.` : '';
      numbers = held ? { moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } : {};
    }
    if (!small || !small.data.some((v) => v > 0)) return { say: OUTSIDE, patch: null, path: line };
    const stats = measureCover(photo, small, null, step, !up);
    numbers.lighterBefore = rounded(stats.lighter);
    const lost = !up ? stats.burnt : 0;
    if (lost > 0) numbers.burnt = rounded(lost);
    if (lost >= LOST) {
      const patch = await healBurnt(task, line);
      if (patch && patch !== 'too-large') return { say: 'The light has burnt out there and leaves nothing to darken, so the place was filled from its surroundings.', patch, path: line, numbers };
    }
    // What could not be filled holds nothing but white, and darker white is gray paint.
    if (lost >= MOST_GRAY) return { say: 'Part of that place has burned out to pure white: darkened, it would turn flat gray, so the photo is as it was. ' + APP_INSTEAD[2], patch: null, path: line, numbers };
    const found = await task.ports.match(photo, [{ points: line, width: area ? Math.max(8, soft) : stroke.size, area }], { bright: !up }, task.signal);
    if (!found) return { say: `Nothing ${up ? 'darker' : 'lighter'} than its surroundings was found under the stroke. Give "amount" instead of "even". For blotches without one clear shadow use "level".`, patch: null, path: line, numbers };
    const copy = { width: found.rect.w, height: found.rect.h, data: cutOut(photo, found.rect) };
    applyLight(copy, { ...found, rect: { x: 0, y: 0, w: found.rect.w, h: found.rect.h }, from: { x: found.from.x - found.rect.x, y: found.from.y - found.rect.y } }, amount);
    numbers.stops = rounded((found.step[0] * 0.2126 + found.step[1] * 0.7152 + found.step[2] * 0.0722) * amount);
    const patch = changedPatch(photo, found.rect, copy.data, true);
    if (patch) numbers.lighterAfter = rounded(measureCover(photo, small, patch, step).lighter);
    return { say: `Evened out the light.${lost > WORTH_SAYING ? ' Part of it has burnt out and stays flat: heal that part.' : ''}${note}`, patch, path: line, numbers };
  }

  // Burned-in light ends where it ends, not at the edge of a thing nor where a rough outline says.
  // Where much of it is pure white, darkening all alike would lay gray paint over a window.
  const white = stroke.keep === 'white' || (!up && area && !stroke.drawn && !task.thing && isWashedOut(photo, stroke.path)), glare = white && area ? findGlare(photo, stroke.path, stroke.longSide / 16) : null;
  // Darkened where no light burned in, pale walls turn a dirty gray. Around the whole photo there is no rim to go by.
  if (stroke.keep === 'white' && area && !glare && stroke.path.some((p) => p.x > 0 && p.y > 0 && p.x < photo.width && p.y < photo.height)) return { say: 'No burned-in light ends near this outline, so nothing was darkened and the photo is as it was. Outline all that looks too pale once more, out over the border of the photo, or leave it to Ask with the paid card.', patch: null, path: stroke.path };
  if (glare) amount = glare.stops;
  const { line, cover, mix, hasRim, note, numbers } = await strokeCover(white && area ? { ...task, stroke: { ...stroke, hold: 'none', ...(glare ? { path: glare.path.map((p) => ({ ...p, press: 1 })), soft: glare.soft, corners: true } : {}) } } : task);
  if (!cover) return { say: OUTSIDE, patch: null, path: line };
  const { rect } = cover, rw = rect.w, rh = rect.h, rx = rect.x, ry = rect.y, cov = cover.data, src = photo.data, pw = photo.width;
  numbers.lighterBefore = rounded(lighterThanAround(photo, cover));
  const data = new Uint8ClampedArray(rw * rh * 4), most = up ? amount : -amount, all = 2 ** most;
  const fullLut = Uint8Array.from({ length: 256 }, (_, b) => toByte(LINEAR[b]! * all));
  const expLut = Float32Array.from({ length: 1025 }, (_, i) => 2 ** (most * (i / 1024)));
  // One factor for all three colors, from the brightest of them, so that no color shifts. What keeps white is weighed color by color: washing out took the color, too.
  const factor = (peak: number, k: number) => (up && peak > 0 ? lifted(peak, k) / peak : white ? k / (1 - peak * (1 - k)) : k);
  const fullBy = Float32Array.from(LINEAR, (v) => factor(v, all));
  const rimChange = hasRim ? (own: readonly [number, number, number]) => { const by = factor(Math.max(own[0], own[1], own[2]), all); return (white ? own.map((v) => v * factor(v, all)) : [own[0] * by, own[1] * by, own[2] * by]) as unknown as typeof own; } : null;
  let any = false;
  for (let y = 0; y < rh; y += 1) {
    let i = y * rw, o = i * 4, p = ((y + ry) * pw + rx) * 4;
    for (let x = 0; x < rw; x += 1, i += 1, o += 4, p += 4) {
      const v = cov[i]!, srcA = src[p + 3]!;
      if (!(v > 0.002) || srcA === 0) continue;
      const shared = srcA === 255 && hasRim?.(i) ? mix(i, rimChange!, 1) : null;
      if (shared) { data[o] = shared[0]; data[o + 1] = shared[1]; data[o + 2] = shared[2]; data[o + 3] = 255; any = true; continue; }
      const alpha = srcA === 255 ? 255 : (v * srcA + 0.5) | 0;
      if (alpha === 0) continue;
      const peak = Math.max(src[p]!, src[p + 1]!, src[p + 2]!);
      if (white) { const k = srcA < 255 ? all : expLut[(v * 1024 + 0.5) | 0]!; for (let c = 0; c < 3; c += 1) { const l = LINEAR[src[p + c]!]!; data[o + c] = toByteFast(l * factor(l, k)); } }
      else if ((srcA < 255 || v >= 0.999) && (!up || LINEAR[peak]! * all <= KNEE)) { data[o] = fullLut[src[p]!]!; data[o + 1] = fullLut[src[p + 1]!]!; data[o + 2] = fullLut[src[p + 2]!]!; }
      else { const k = srcA < 255 || v >= 0.999 ? fullBy[peak]! : factor(LINEAR[peak]!, expLut[(v * 1024 + 0.5) | 0]!); data[o] = toByteFast(LINEAR[src[p]!]! * k); data[o + 1] = toByteFast(LINEAR[src[p + 1]!]! * k); data[o + 2] = toByteFast(LINEAR[src[p + 2]!]! * k); }
      data[o + 3] = alpha; any = true;
    }
  }
  if (!any) return { say: 'Nothing opaque lay under the path.', patch: null, path: line, numbers };
  const patch = { rect, data };
  numbers.lighterAfter = rounded(up || white ? lighterThanAround(photo, cover, patch) : numbers.lighterBefore + most);
  return { say: `${up ? 'Lightened' : 'Darkened'} by ${rounded(amount)} stops.${white ? `${glare ? `${glare.isElsewhere ? ' No light ended near your outline, but burned-in light was found under and beside it and taken away there.' : ' The outline was moved to where the light ends.'} How much of it to take was measured.` : ''} What was pure white stays white, as it should: do not darken it again.` : ''}${note}`, patch, path: line, numbers };
}
