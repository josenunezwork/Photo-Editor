import { convolveKernel, convolveRegion, convolveSourceRect } from '@/tools/paint/convolve';
import { beginSmudgeStroke, extendSmudgeStroke, smudgeStrokeDirtyRect } from '@/tools/paint/smudge';
import type { HandPlan, HandStroke } from './contract';
import { applyLight, matchLight } from './matchLight';
import { coverAlong, coverInside, curveThrough, fadeOver, rectAround, thinEnds, type HandCover, type HandRect } from './shape';
import { snapToEdge, snapToLine, snapToSpot, type HandPhoto, type HandPoint } from './snapPath';

/**
 * Plays a plan on a photo, stroke after stroke: each one sees what the strokes before it left. Nothing here touches the
 * document. What comes back are patches of pixels to lay over the photo, one per stroke, so that each can be shown,
 * weakened, left out or kept on its own, and a few measured words about each for whoever planned it.
 */
export interface HandPatch {
  readonly rect: HandRect;
  /** Straight-alpha sRGB bytes; see-through where the stroke changed nothing. */
  readonly data: Uint8ClampedArray;
}

export interface HandReport {
  readonly tool: HandStroke['tool'];
  readonly done: boolean;
  /** What happened, for the program that planned the stroke. */
  readonly say: string;
  /** Where the stroke really ran, after feeling for the edge or line. */
  readonly path: readonly HandPoint[];
  readonly numbers: Readonly<Record<string, number>>;
}

export interface HandWork { readonly patch: HandPatch | null; readonly report: HandReport }

/** What the hand borrows from the healing brush and the fill; both may work elsewhere, in a worker. */
export interface HandPorts {
  /** Heals the scratch, cable, stain or fold under a rough line and nothing beside it. */
  readonly healAlong: (photo: HandPhoto, way: readonly HandPoint[], radius: number, signal: AbortSignal) => Promise<HandPatch | null>;
  /** Fills the pixels marked 1 in `state` from the others. */
  readonly fill: (pixels: Uint8ClampedArray, state: Uint8Array, width: number, height: number, signal: AbortSignal) => Promise<Uint8ClampedArray | null>;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const toByte = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255));
const round = (v: number, digits = 2) => Number(v.toFixed(digits));

/** Lays a patch over the photo, in place. */
export function layPatch(photo: HandPhoto, { rect, data }: HandPatch, amount = 1): void {
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const from = (y * rect.w + x) * 4, a = data[from + 3]! / 255 * amount;
    if (!(a > 0)) continue;
    const to = ((y + rect.y) * photo.width + x + rect.x) * 4;
    for (let c = 0; c < 3; c += 1) photo.data[to + c] = Math.round(photo.data[to + c]! + (data[from + c]! - photo.data[to + c]!) * a);
  }
}

/** The part of the photo in `rect`, packed. */
export function cutOut(photo: HandPhoto, rect: HandRect): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rect.w * rect.h * 4);
  for (let y = 0; y < rect.h; y += 1) { const at = ((y + rect.y) * photo.width + rect.x) * 4; out.set(photo.data.subarray(at, at + rect.w * 4), y * rect.w * 4); }
  return out;
}

/** `rect` with only the pixels that differ from the photo. */
function changedPatch(photo: HandPhoto, rect: HandRect, pixels: ArrayLike<number>): HandPatch | null {
  const data = new Uint8ClampedArray(rect.w * rect.h * 4);
  let any = false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = (y * rect.w + x) * 4, p = ((y + rect.y) * photo.width + x + rect.x) * 4;
    if (pixels[i] === photo.data[p] && pixels[i + 1] === photo.data[p + 1] && pixels[i + 2] === photo.data[p + 2]) continue;
    for (let c = 0; c < 3; c += 1) data[i + c] = pixels[i + c]!;
    data[i + 3] = 255; any = true;
  }
  return any ? { rect, data } : null;
}

/** A smaller copy of the photo around some points: the size the program saw when it placed them. */
function shrunk(photo: HandPhoto, rect: HandRect, k: number): HandPhoto {
  const w = Math.max(1, Math.round(rect.w / k)), h = Math.max(1, Math.round(rect.h / k)), data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = rect.x + Math.floor(x * rect.w / w), x1 = Math.max(x0 + 1, rect.x + Math.floor((x + 1) * rect.w / w)), y0 = rect.y + Math.floor(y * rect.h / h), y1 = Math.max(y0 + 1, rect.y + Math.floor((y + 1) * rect.h / h));
    let r = 0, g = 0, b = 0, n = 0;
    for (let v = y0; v < y1; v += 1) for (let u = x0; u < x1; u += 1) { const p = (v * photo.width + u) * 4; r += photo.data[p]!; g += photo.data[p + 1]!; b += photo.data[p + 2]!; n += 1; }
    data.set([r / n, g / n, b / n, 255], (y * w + x) * 4);
  }
  return { width: w, height: h, data };
}

/** Below this the photo does not show the place clearly, and the rough line is the better guess. */
const LEAST_SURE = 0.35;
const REACH = 10;

interface Felt { readonly line: readonly (HandPoint & { readonly press: number })[]; readonly moved: number; readonly sure: number; readonly wide: number }

/** The exact place near the rough path, first at the size the program saw, then once more at full size. */
function feel(photo: HandPhoto, { hold, area, path, corners }: HandStroke, scale: number): Felt {
  const rough = corners || path.length < 3 ? [...path] : curveThrough(path, area, Math.max(2, 2 * scale));
  if (hold === 'none' || rough.length < 2) return { line: rough, moved: 0, sure: 1, wide: 0 };
  const snap = (from: HandPhoto, line: readonly HandPoint[], reach: number, widest: number) => (hold === 'edge'
    ? { ...snapToEdge(from, line, { closed: area, reach }), widths: [0] } : snapToLine(from, line, { closed: area, reach, widest }));
  let line: readonly HandPoint[] = rough, sure = 1, widths: readonly number[] = [];
  if (scale > 1.6) {
    const rect = rectAround(rough, REACH * scale * 5, photo)!, small = shrunk(photo, rect, scale), kx = rect.w / small.width, ky = rect.h / small.height;
    const first = snap(small, line.map((p) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky })), REACH, 24);
    if (first.sure < LEAST_SURE) return { line: rough, moved: 0, sure: first.sure, wide: 0 };
    line = first.points.map((p) => ({ x: rect.x + p.x * kx, y: rect.y + p.y * ky }));
  }
  const last = snap(photo, line, scale > 1.6 ? Math.ceil(scale * 1.5) + 2 : REACH, Math.ceil(24 * scale));
  ({ sure, widths } = last);
  if (sure < LEAST_SURE) return { line: scale > 1.6 ? line.map((p) => ({ ...p, press: 1 })) : rough, moved: 0, sure, wide: 0 };
  const near = (p: HandPoint) => Math.sqrt(rough.reduce((best, q) => Math.min(best, (p.x - q.x) ** 2 + (p.y - q.y) ** 2), Infinity));
  const some = last.points.filter((_, i) => i % 8 === 0);
  return {
    line: last.points.map((p) => ({ ...p, press: 1 })), sure, moved: some.reduce((sum, p) => sum + near(p), 0) / Math.max(1, some.length),
    wide: [...widths].sort((a, b) => a - b)[widths.length >> 1] ?? 0,
  };
}

/** Stops by which the place under `cover` is lighter than what lies just around it. */
function lighterThanAround(photo: HandPhoto, { rect, data }: HandCover): number {
  const inside: number[] = [], around: number[] = [], step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 40_000))), ring = fadeOver(data, rect.w, rect.h, Math.max(24, Math.min(rect.w, rect.h) * 0.3));
  for (let y = 0; y < rect.h; y += step) for (let x = 0; x < rect.w; x += step) {
    const i = y * rect.w + x, p = ((y + rect.y) * photo.width + x + rect.x) * 4;
    const list = data[i]! > 0.75 ? inside : data[i]! < 0.02 && ring[i]! > 0.03 ? around : null;
    list?.push(Math.log2(Math.max(0.003, LINEAR[photo.data[p]!]! * 0.2126 + LINEAR[photo.data[p + 1]!]! * 0.7152 + LINEAR[photo.data[p + 2]!]! * 0.0722)));
  }
  const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;
  return inside.length && around.length ? middle(inside) - middle(around) : 0;
}

/** Keeps light and dark of the photo and gives it another color. */
function tinted(r: number, g: number, b: number, color: readonly [number, number, number]): [number, number, number] {
  const light = r * 0.2126 + g * 0.7152 + b * 0.0722, own = color[0] * 0.2126 + color[1] * 0.7152 + color[2] * 0.0722 || 1e-3, k = light / own;
  // What the color cannot reach at this light goes to white, as paint in the sun does.
  const top = Math.max(color[0], color[1], color[2]) * k, over = top > 1 ? (1 - light) / Math.max(1e-6, top - light) : 1;
  return [light + (color[0] * k - light) * over, light + (color[1] * k - light) * over, light + (color[2] * k - light) * over];
}

const SURROUND = 60;

async function fillUnder(photo: HandPhoto, cover: HandCover, ports: HandPorts, signal: AbortSignal): Promise<HandPatch | null> {
  const margin = Math.max(SURROUND, Math.round(Math.min(cover.rect.w, cover.rect.h) * 0.75)), { rect } = cover;
  const around = rectAround([{ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }], margin, photo)!, pixels = cutOut(photo, around), state = new Uint8Array(around.w * around.h);
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) if (cover.data[y * rect.w + x]! > 0) state[(y + rect.y - around.y) * around.w + x + rect.x - around.x] = 1;
  const filled = await ports.fill(pixels, state, around.w, around.h, signal);
  if (!filled) return null;
  const data = new Uint8ClampedArray(rect.w * rect.h * 4);
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = y * rect.w + x, from = ((y + rect.y - around.y) * around.w + x + rect.x - around.x) * 4;
    for (let c = 0; c < 3; c += 1) data[i * 4 + c] = filled[from + c]!;
    data[i * 4 + 3] = Math.round(Math.min(1, cover.data[i]! * 2) * 255);
  }
  return { rect, data };
}

async function playStroke(photo: HandPhoto, stroke: HandStroke, scale: number, ports: HandPorts, signal: AbortSignal): Promise<HandWork> {
  const { tool, area, soft, amount } = stroke, numbers: Record<string, number> = {};
  const tell = (say: string, patch: HandPatch | null, path: readonly HandPoint[]): HandWork => ({ patch, report: { tool, done: patch !== null, say, path, numbers } });

  if (tool === 'heal' && !area) {
    if (stroke.path.length === 1) {
      const at = stroke.path[0]!, found = snapToSpot(photo, at, { reach: Math.round(REACH * Math.max(1, scale)), largest: Math.max(6, Math.round(Math.max(stroke.size * 0.7, 14 * scale))) });
      if (!found && !(stroke.size > 0)) return tell('There is no small spot near that point. Give "size" to heal the place anyway.', null, stroke.path);
      const center = found ?? at, radius = found ? found.radius * 1.35 + 1 : stroke.size / 2;
      numbers.moved = round(Math.hypot(center.x - at.x, center.y - at.y) / scale, 1); numbers.width = round(radius * 2 / scale, 1);
      const cover = coverAlong([center], radius * 2, 2, photo), patch = cover && await fillUnder(photo, cover, ports, signal);
      return tell(patch ? 'Healed the spot.' : 'Nothing near it could be used to heal it.', patch, [center]);
    }
    const way = stroke.corners ? stroke.path : curveThrough(stroke.path, false, 4), radius = Math.max(4, stroke.size > 0 ? stroke.size / 2 : 11 * scale);
    const patch = await ports.healAlong(photo, way, radius, signal);
    if (patch) {
      const left = stroke.hold === 'line' ? snapToLine(photo, way, { reach: Math.round(REACH * scale) }) : null;
      if (left) numbers.width = round(([...left.widths].sort((a, b) => a - b)[left.widths.length >> 1] ?? 0) / scale, 1);
      return tell('Healed the line under the path and left what lies beside it.', patch, left?.points ?? way);
    }
    if (!(stroke.size > 0)) return tell('No thin line lies along that path. Move the points onto it, or give "size" to heal the whole strip.', null, way);
    const cover = coverAlong(way, stroke.size, 3, photo), strip = cover && await fillUnder(photo, cover, ports, signal);
    return tell(strip ? 'No thin line was found, so the whole strip was filled from its surroundings.' : 'Nothing near it could be used to heal it.', strip, way);
  }

  const felt = feel(photo, stroke, scale), line = area ? felt.line : thinEnds(felt.line, stroke.taper);
  if (stroke.hold !== 'none') { numbers.moved = round(felt.moved / scale, 1); numbers.sure = round(felt.sure); }
  const unsure = stroke.hold !== 'none' && felt.sure < LEAST_SURE ? ` No clear ${stroke.hold} lies there, so the path was used as given.` : '';
  const cover = area ? coverInside(line, soft, photo) : coverAlong(line, stroke.size, soft, photo);
  if (!cover?.data.some((v) => v > 0)) return tell('The path lies outside the photo.', null, line);
  const { rect } = cover;

  if (tool === 'lighten' || tool === 'darken') {
    numbers.lighterBefore = round(lighterThanAround(photo, cover));
    if (stroke.even) {
      const found = matchLight(photo, [{ points: line, width: area ? Math.max(8, soft) : stroke.size, area }], { like: stroke.like, bright: tool === 'darken' });
      if (!found) return tell(`Nothing ${tool === 'lighten' ? 'darker' : 'lighter'} than its surroundings was found under the stroke. Give "amount" instead of "even".`, null, line);
      const copy = { width: found.rect.w, height: found.rect.h, data: cutOut(photo, found.rect) };
      applyLight(copy, { ...found, rect: { x: 0, y: 0, w: found.rect.w, h: found.rect.h } }, Math.min(1, amount));
      numbers.stops = round(found.step[0] * 0.2126 + found.step[1] * 0.7152 + found.step[2] * 0.0722); numbers.apartBefore = round(found.before); numbers.apartAfter = round(found.after);
      const patch = changedPatch(photo, found.rect, copy.data);
      if (patch) { const now = { ...photo, data: photo.data.slice() }; layPatch(now, patch); numbers.lighterAfter = round(lighterThanAround(now, cover)); }
      return tell(`Evened out the light.${unsure}`, patch, line);
    }
    const data = new Uint8ClampedArray(rect.w * rect.h * 4), most = tool === 'lighten' ? amount : -amount;
    for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
      const i = y * rect.w + x, v = cover.data[i]!;
      if (!(v > 0.002)) continue;
      const p = ((y + rect.y) * photo.width + x + rect.x) * 4, k = 2 ** (most * v);
      for (let c = 0; c < 3; c += 1) data[i * 4 + c] = toByte(LINEAR[photo.data[p + c]!]! * k);
      data[i * 4 + 3] = 255;
    }
    numbers.lighterAfter = round(numbers.lighterBefore + most);
    return tell(`${tool === 'lighten' ? 'Lightened' : 'Darkened'} by ${round(amount)} stops.${unsure}`, { rect, data }, line);
  }

  if (tool === 'heal') {
    const patch = await fillUnder(photo, cover, ports, signal);
    return tell(patch ? `Filled the area from its surroundings.${unsure}` : 'Nothing near it could be used to fill it.', patch, line);
  }

  if (tool === 'blur' || tool === 'sharpen') {
    const kernel = convolveKernel(tool, amount * 100, photo.width, photo.height), needed = convolveSourceRect(rect, photo.width, photo.height, kernel.radius), window = cutOut(photo, needed);
    const source = { x: needed.x, y: needed.y, width: needed.w, height: needed.h, data: new Uint8Array(window.buffer) };
    return tell(`${tool === 'blur' ? 'Blurred' : 'Sharpened'} it.${unsure}`, changedPatch(photo, rect, convolveRegion(source, photo.width, photo.height, cover.data, rect, kernel)), line);
  }

  if (tool === 'smudge') {
    const own = rectAround(line, stroke.size, photo)!, size = { w: own.w, h: own.h }, moved = line.map((p) => ({ x: p.x - own.x, y: p.y - own.y, pressure: p.press }));
    const options = { size: stroke.size, hardness: Math.max(0, 100 * (1 - soft / stroke.size)), spacing: 8, rate: amount * 100 };
    const smear = beginSmudgeStroke(new Uint8Array(cutOut(photo, own).buffer), own.w, own.h, { offset: { x: 0, y: 0 }, rotation: 0, size, sourceSize: size }, moved[0]!, options, null);
    for (const p of moved.slice(1)) extendSmudgeStroke(smear, p, options);
    return tell(`Smeared along the path.${unsure}`, smudgeStrokeDirtyRect(smear) ? changedPatch(photo, own, smear.pixels) : null, line);
  }

  const data = new Uint8ClampedArray(rect.w * rect.h * 4), color = stroke.color.map((v) => LINEAR[v]!) as [number, number, number];
  const shift = tool === 'clone' ? { x: Math.round(stroke.from!.x - line[0]!.x), y: Math.round(stroke.from!.y - line[0]!.y) } : null;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = y * rect.w + x, v = cover.data[i]! * amount;
    if (!(v > 0.002)) continue;
    const px = x + rect.x + (shift?.x ?? 0), py = y + rect.y + (shift?.y ?? 0);
    if (px < 0 || py < 0 || px >= photo.width || py >= photo.height) continue;
    const p = (py * photo.width + px) * 4;
    if (shift) for (let c = 0; c < 3; c += 1) data[i * 4 + c] = photo.data[p + c]!;
    else if (tool === 'tint') tinted(LINEAR[photo.data[p]!]!, LINEAR[photo.data[p + 1]!]!, LINEAR[photo.data[p + 2]!]!, color).forEach((value, c) => { data[i * 4 + c] = toByte(value); });
    else for (let c = 0; c < 3; c += 1) data[i * 4 + c] = stroke.color[c]!;
    data[i * 4 + 3] = Math.round(v * 255);
  }
  return tell(`${{ clone: 'Copied it there.', tint: 'Gave it the color and kept its light.', paint: 'Painted it.' }[tool]}${unsure}`, { rect, data }, line);
}

/** Plays every stroke of `plan`. `photo` stays as it is; `onStroke` hears of each stroke as it is done. */
export async function playHand(photo: HandPhoto, plan: HandPlan, ports: HandPorts, { signal = new AbortController().signal, onStroke }: {
  readonly signal?: AbortSignal; readonly onStroke?: (work: HandWork, index: number) => void;
} = {}): Promise<{ readonly works: readonly HandWork[]; readonly photo: HandPhoto }> {
  const now = { width: photo.width, height: photo.height, data: photo.data.slice() }, works: HandWork[] = [];
  for (const [index, stroke] of plan.strokes.entries()) {
    signal.throwIfAborted();
    const work = await playStroke(now, stroke, plan.scale, ports, signal);
    if (work.patch) layPatch(now, work.patch);
    works.push(work); onStroke?.(work, index);
  }
  return { works, photo: now };
}
