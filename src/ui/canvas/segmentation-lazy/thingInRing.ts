/**
 * The thing a ring was drawn round. The people model behind the other candidates knows a person from what is not one, so a
 * lamp or a backpack is "background" to it, and the ring came back as it was drawn. Here the photo round the ring is looked
 * at by the finders behind Select Subject, and what lies whole inside the ring is the thing. All of it on this device.
 */
import type { ObjectOutline } from '@/lib/selection/objectMark';
import type { SubjectFinishPorts } from '@/lib/selection/subjectFinish';

import { finishSubject, runSubjectCutoutWorker, runThingUnderClickWorker } from './subjectCutoutWorkerClient';
import { closerByFinder, outlineByFinder } from './thingByFinder';

/** Longest side of what is looked at. */
const LOOK_EDGE = 1500;
/** Room round the ring in the wide look, as a share of its size: a shadow that ends in there is not taken for the thing. */
const ROOM = 0.5;
/** Smallest and largest share of the ring that can be the thing: less is a speck, more is the ring itself. */
const LEAST = 0.02, MOST = 0.97;
/** Least of a found thing that lies in the ring: otherwise it is another one, or the ring marks a part of it. */
const INSIDE = 0.95;
/** A ring is drawn by hand and cuts a corner or a handle here and there: what the thing puts over it comes back where it ends within this share of the ring's longer side. A lamp's cord runs on, and stays cut. */
const OVER = 0.12;
/** A ring is drawn close round its thing: one that reaches over less of it than this, either way, may be a part, and is held against what the ring itself tells. */
const FILLS = 0.8;
/** A step in color across an outline that counts as a whole edge, and the least share of such an edge that is trusted. */
const WHOLE_EDGE = 40, CLEAR = 0.75;
/** Where in the ring the object finder is asked, in shares of its width and height, the likeliest first. */
const ASKED_AT = [[0.5, 0.5], [0.5, 0.25], [0.5, 0.75], [0.25, 0.5], [0.75, 0.5]] as const;
/** Before those it is asked where what color and edge tell is widest, and once more this far from there, as a share of the look's longer side. */
const APART = 0.15;

export interface PhotoInRing { readonly rgba: Uint8Array; readonly width: number; readonly height: number; readonly documentId: string }
interface Part { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** A part of the photo, made smaller where it is longer than `LOOK_EDGE`: each pixel the mean of those it stands for. */
function readPart({ rgba, width }: Pick<PhotoInRing, 'rgba' | 'width'>, { height, left, top, width: across }: Part, longest = LOOK_EDGE) {
  const scale = Math.min(1, longest / Math.max(across, height)), w = Math.max(1, Math.round(across * scale)), h = Math.max(1, Math.round(height * scale)), data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = left + Math.floor(x * across / w), x1 = Math.max(x0 + 1, left + Math.floor((x + 1) * across / w));
    const y0 = top + Math.floor(y * height / h), y1 = Math.max(y0 + 1, top + Math.floor((y + 1) * height / h)), many = (x1 - x0) * (y1 - y0);
    for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      for (let v = y0; v < y1; v += 1) for (let u = x0; u < x1; u += 1) sum += rgba[(v * width + u) * 4 + c]!;
      data[(y * w + x) * 4 + c] = Math.round(sum / many);
    }
  }
  return { width: w, height: h, data };
}

/** The two places that lie deepest inside a mask, some way apart: the shade of a lamp and its foot. */
function deepestIn(mask: Uint8Array, w: number, h: number): { readonly x: number; readonly y: number }[] {
  const depth = new Uint16Array(w * h), found: { x: number; y: number }[] = [];
  // Steps to the nearest place outside: counted from the top left, then from the foot on the right.
  for (let i = 0; i < w * h; i += 1) depth[i] = !mask[i] || i < w || i % w === 0 ? 0 : 1 + Math.min(depth[i - 1]!, depth[i - w]!);
  for (let i = w * h - 1; i >= 0; i -= 1) if (depth[i]) depth[i] = i >= w * (h - 1) || i % w === w - 1 ? 0 : Math.min(depth[i]!, 1 + depth[i + 1]!, 1 + depth[i + w]!);
  for (let k = 0; k < 2; k += 1) {
    let at = -1, most = 0;
    for (let i = 0; i < w * h; i += 1) if (depth[i]! > most && !found.some(({ x, y }) => Math.hypot(i % w - x, Math.floor(i / w) - y) < Math.max(w, h) * APART)) { at = i; most = depth[i]!; }
    if (at >= 0) found.push({ x: at % w + 0.5, y: Math.floor(at / w) + 0.5 });
  }
  return found;
}

let rings = 0;
/** 255 where the thing in the ring is, 0 elsewhere, at the photo's size; null where none was told from its ground. */
export async function thingInRing(photo: PhotoInRing, ring: Uint8Array, signal: AbortSignal): Promise<Uint8Array | null> {
  if (typeof Worker === 'undefined') return null;
  const { documentId, height, width } = photo;
  let left = width, top = height, right = -1, bottom = -1, inRing = 0;
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) if (ring[i] === 255) {
    inRing += 1; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = y;
  }
  const tight: Part = { left, top, width: right - left + 1, height: bottom - top + 1 };
  if (tight.width < 16 || tight.height < 16) return null;
  const roomX = Math.round(tight.width * ROOM), roomY = Math.round(tight.height * ROOM), wideLeft = Math.max(0, left - roomX), wideTop = Math.max(0, top - roomY);
  const wide: Part = { left: wideLeft, top: wideTop, width: Math.min(width, right + 1 + roomX) - wideLeft, height: Math.min(height, bottom + 1 + roomY) - wideTop };

  /** Where a found thing (hard, on the grid of its part) reaches over the ring and ends close by. */
  const overRing = (on: Uint8Array, w: number, h: number, part: Part): Uint8Array => {
    const inside = Uint8Array.from({ length: w * h }, (_, i) => Number(ring[(Math.floor((Math.floor(i / w) + 0.5) * part.height / h) + part.top) * width + Math.floor((i % w + 0.5) * part.width / w) + part.left] === 255));
    const far = Math.max(tight.width, tight.height) * OVER * w / part.width, steps = new Uint16Array(w * h), kept = new Uint8Array(w * h), done = new Uint8Array(w * h), front: number[] = [];
    const beside = (i: number): number[] => [i % w ? i - 1 : -1, (i + 1) % w ? i + 1 : -1, i - w, i + w].filter(j => j >= 0 && j < w * h && on[j]), next = (i: number): number[] => beside(i).filter(j => !inside[j]);
    on.forEach((is, i) => { if (is && !inside[i] && beside(i).some(j => inside[j])) { steps[i] = 1; front.push(i); } });
    for (const i of front) for (const j of next(i)) if (!steps[j]) { steps[j] = steps[i]! + 1; front.push(j); }
    for (const start of front) if (!done[start]) {
      const piece = [start];
      done[start] = 1;
      for (const i of piece) for (const j of next(i)) if (!done[j]) { done[j] = 1; piece.push(j); }
      if (piece.every(i => steps[i]! <= far)) for (const i of piece) kept[i] = 1;
    }
    return kept;
  };
  /** What was found in a part, at its place in the photo, where nearly all of it lies in the ring; `whole` with what ends just over it. Color and edge alone would bring the shadow in. */
  const inTheRing = (alpha: Uint8Array | null | undefined, w: number, h: number, part: Part, whole = false): Uint8Array | null => {
    if (alpha?.length !== w * h) return null;
    const out = new Uint8Array(width * height), at = (x: number, y: number) => alpha[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!;
    const over = whole && overRing(alpha.map(v => Number(v >= 128)), w, h, part);
    let inside = 0, all = 0;
    for (let y = 0; y < part.height; y += 1) for (let x = 0; x < part.width; x += 1) {
      const u = (x + 0.5) * w / part.width - 0.5, v = (y + 0.5) * h / part.height - 0.5, u0 = Math.floor(u), v0 = Math.floor(v), a = u - u0, b = v - v0;
      if ((at(u0, v0) * (1 - a) + at(u0 + 1, v0) * a) * (1 - b) + (at(u0, v0 + 1) * (1 - a) + at(u0 + 1, v0 + 1) * a) * b < 127.5) continue;
      const i = (y + part.top) * width + x + part.left;
      all += 1;
      if (ring[i] === 255) { out[i] = 255; inside += 1; } else if (over && over[Math.min(h - 1, Math.max(0, Math.round(v))) * w + Math.min(w - 1, Math.max(0, Math.round(u)))]) out[i] = 255;
    }
    return inside >= inRing * LEAST && inside <= inRing * MOST && (part === tight || inside >= all * INSIDE) ? out : null;
  };
  const portsOf = (part: ReturnType<typeof readPart>): SubjectFinishPorts => {
    const look = () => Promise.resolve({ ...part, data: part.data.slice() });
    return { preview: look, full: look, refine: () => Promise.resolve(null) };
  };
  const subjectOf = async (part: Part): Promise<Uint8Array | null> => {
    const look = readPart(photo, part), { height: h, width: w } = look;
    const found = await runSubjectCutoutWorker({ width: w, height: h, rgba: look.data.slice(), documentId }, signal).catch(() => null);
    signal.throwIfAborted();
    const thing = await finishSubject(found && { alpha: found.alpha, unsure: false, person: Boolean(found.faceGrid), hair: found.faceGrid?.hair ?? null, byContrast: found.method === 'contrast' }, w, h, portsOf(look), signal);
    signal.throwIfAborted();
    return inTheRing(thing?.alpha, w, h, part);
  };
  const fills = (thing: Uint8Array): boolean => {
    let l = width, r = -1, t = height, b = -1;
    for (let y = tight.top; y < tight.top + tight.height; y += 1) for (let x = left; x < left + tight.width; x += 1) if (thing[y * width + x]) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = y; }
    return r - l >= tight.width * FILLS && b - t >= tight.height * FILLS;
  };
  const look = readPart(photo, wide), { height: h, width: w } = look, ports = portsOf(look), x = (left + tight.width / 2 - wide.left) / wide.width, y = (top + tight.height / 2 - wide.top) / wide.height;
  const at = (u: number, v: number) => (Math.floor((v + 0.5) * wide.height / h) + wide.top) * width + Math.floor((u + 0.5) * wide.width / w) + wide.left;
  const byColorAndEdge = async (): Promise<Uint8Array | null> => {
    const found = await subjectOf(wide) ?? await subjectOf(tight);
    if (found && fills(found)) return found;
    // One thing among others: the one that stands in the middle of the ring.
    const middle = await runThingUnderClickWorker(x, y, false, w, h, ports, signal).catch(() => null);
    signal.throwIfAborted();
    const stands = inTheRing(middle?.thing, w, h, wide);
    if (stands && fills(stands)) return stands;
    // Neither reaches the ring: what differs from the ground outside it, where that has an edge as clear as theirs.
    const rest = await runThingUnderClickWorker(x, y, false, w, h, ports, signal, { ring: Uint8Array.from({ length: w * h }, (_, i) => Number(ring[at(i % w, Math.floor(i / w))] === 255)) }).catch(() => null);
    signal.throwIfAborted();
    /** How clear the edge along a thing's outline is, 0 to 1. */
    const clearness = (thing: Uint8Array): number => {
      let line = 0, clear = 0;
      for (let v = 3; v < h - 3; v += 1) for (let u = 3; u < w - 3; u += 1) if (thing[at(u, v)]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) if (!thing[at(u + dx, v + dy)]) {
        const a = ((v - dy * 2) * w + u - dx * 2) * 4, b = ((v + dy * 3) * w + u + dx * 3) * 4;
        line += 1; clear += Math.min(1, Math.hypot(look.data[a]! - look.data[b]!, look.data[a + 1]! - look.data[b + 1]!, look.data[a + 2]! - look.data[b + 2]!) / WHOLE_EDGE);
        break;
      }
      return line ? clear / line : 0;
    };
    const whole = inTheRing(rest?.thing, w, h, wide), other = found ?? stands;
    return whole && fills(whole) && clearness(whole) >= Math.max(CLEAR, other ? clearness(other) : 0) ? whole : other;
  };
  const own = await byColorAndEdge();
  // The object finder behind Ask's Point, where it is on this device. The middle of a ring may be bare wall under the arm of a lamp, so it is asked at more places until its answer reaches across the ring.
  const seen = Uint8Array.from({ length: w * h }, (_, i) => Number(ring[at(i % w, Math.floor(i / w))] === 255)), ownHere = own && Uint8Array.from({ length: w * h }, (_, i) => own[at(i % w, Math.floor(i / w))]!);
  const places = [...(ownHere ? deepestIn(ownHere, w, h) : []), ...ASKED_AT.map(([across, down]) => ({ x: (left + tight.width * across - wide.left) * w / wide.width, y: (top + tight.height * down - wide.top) * h / wide.height }))].filter(place => seen[Math.floor(place.y) * w + Math.floor(place.x)]);
  const all: Part = { left: 0, top: 0, width: w, height: h }, name = `ring-${(rings += 1).toString()}`;
  const photoHere = { name, width: w, height: h, readAt: (edge: number) => Promise.resolve(readPart({ rgba: look.data, width: w }, all, edge)) };
  const least = LEAST * tight.width * tight.height / (wide.width * wide.height), parts: { readonly outline: ObjectOutline; readonly place: { readonly x: number; readonly y: number }; readonly area: number }[] = [];
  const partHas = ({ alpha, height: rows, width: columns }: ObjectOutline, u: number, v: number): boolean => alpha[Math.floor(v * rows / h) * columns + Math.floor(u * columns / w)]! > 0;
  /** How far an answer reaches across the ring, how much of the look it takes, and how much of it lies in the ring. */
  const measure = ({ alpha, height: rows, width: columns }: ObjectOutline) => {
    let area = 0, inside = 0, l = columns, r = -1, t = rows, b = -1;
    alpha.forEach((v, i) => {
      if (!v) return;
      const u = i % columns, d = Math.floor(i / columns);
      area += 1; inside += seen[Math.floor((d + 0.5) * h / rows) * w + Math.floor((u + 0.5) * w / columns)]!;
      l = Math.min(l, u); r = Math.max(r, u); t = Math.min(t, d); b = d;
    });
    return { area, inside, fills: (r - l) * wide.width >= tight.width * FILLS * columns && (b - t) * wide.height >= tight.height * FILLS * rows };
  };
  /** With what color and edge have in its holes: the pancakes on the plate. */
  const withWhatLiesIn = (outer: ObjectOutline): ObjectOutline => {
    const { alpha, height: rows, width: columns } = outer, n = rows * columns, outside = new Uint8Array(n), from: number[] = [];
    alpha.forEach((v, i) => { if (!v && (i < columns || i >= n - columns || i % columns === 0 || i % columns === columns - 1)) { outside[i] = 1; from.push(i); } });
    for (const i of from) for (const j of [i % columns ? i - 1 : i, (i + 1) % columns ? i + 1 : i, i - columns, i + columns]) if (j >= 0 && j < n && !alpha[j] && !outside[j]) { outside[j] = 1; from.push(j); }
    return { ...outer, alpha: alpha.map((v, i) => v || (!outside[i] && ownHere![Math.floor((Math.floor(i / columns) + 0.5) * h / rows) * w + Math.floor((i % columns + 0.5) * w / columns)]) ? 255 : 0) };
  };
  const together = (all: readonly ObjectOutline[]): ObjectOutline => ({ ...all[0]!, alpha: all[0]!.alpha.map((v, i) => all.reduce((most, { alpha }) => Math.max(most, alpha[i]!), v)) });
  let outline: ObjectOutline | null = null;
  const isKnown = (place: { readonly x: number; readonly y: number }): boolean => parts.some(({ outline: part }) => partHas(part, place.x, place.y));
  /** Asks at a place; true when the answer reaches across the ring, and then it is the only one. `onlyWhole`: any other answer is left out. */
  const ask = async (place: { readonly x: number; readonly y: number }, all = (told: ObjectOutline): ObjectOutline => told, onlyWhole = false): Promise<boolean> => {
    const told = await outlineByFinder(photoHere, place, signal).catch(() => null);
    signal.throwIfAborted();
    if (!told) return false;
    const { area, fills: reaches, inside } = measure(told);
    if (area <= least * told.alpha.length || inside < area * INSIDE || (onlyWhole && !reaches)) return false;
    if (reaches) parts.length = 0;
    parts.push({ outline: reaches ? all(told) : told, place, area });
    return reaches;
  };
  let isWhole = false;
  const again: typeof places = [];
  for (const place of places) if (!isWhole) { if (isKnown(place)) again.push(place); else isWhole = await ask(place); }
  // Another place in a part that is known mostly brings the same answer. Where all parts together do not reach across the ring it is asked as well: on a stack of pancakes one place means the stack, the next one the plate.
  if (!isWhole && parts.length && !measure(together(parts.map(part => part.outline))).fills) for (const place of again) if (!isWhole) isWhole = await ask(place, undefined, true);
  // Last, where nothing told so far has what color and edge have of a thing that reaches across the ring: the plate under a stack of pancakes.
  const last = !isWhole && ownHere && fills(own) ? deepestIn(ownHere.map((on, i) => on && !parts.some(({ outline: part }) => partHas(part, i % w + 0.5, Math.floor(i / w) + 0.5)) ? on : 0), w, h)[0] : null;
  if (last && !isKnown(last)) await ask(last, withWhatLiesIn);
  parts.sort((a, b) => b.area - a.area);
  // The shade of a lamp and its foot, each a thing by itself to the finder: all of what lies in the ring, where only that reaches across it.
  if (parts.length > 1) { outline = together(parts.map(part => part.outline)); if (!measure(outline).fills) parts.length = 1; }
  if (parts.length === 1) outline = parts[0]!.outline;
  if (!outline) return own;
  const drawn = await runThingUnderClickWorker(x, y, false, w, h, ports, signal, { outline }).catch(() => null), marked = inTheRing(drawn?.thing, w, h, wide, true);
  signal.throwIfAborted();
  if (!drawn?.drawn || !marked || (own && fills(own) && !fills(marked))) return own;
  // What color and edge tell from where the finder knows the thing may fit it far better than what they told from the ring: the loop at a shoe's heel, open.
  const { x: u, y: v } = parts[0]!.place, there = await runThingUnderClickWorker(u / w, v / h, false, w, h, ports, signal).catch(() => null);
  signal.throwIfAborted();
  /** How much of the thing a look has, and how much beside it: the shadow it throws. */
  const held = (alpha: Uint8Array | null | undefined): readonly [number, number] => {
    let both = 0, beside = 0;
    if (alpha?.length === w * h) drawn.drawn!.alpha.forEach((on, i) => { if (alpha[i]! >= 128) { if (on >= 128) both += 1; else beside += 1; } });
    return [both, beside];
  };
  const [now, besideNow] = held(ownHere), [then, besideThen] = held(there?.thing), byColor = then - besideThen > now - besideNow && besideThen * 2 < besideNow ? there!.thing : ownHere;
  const nearer: ObjectOutline[] = [];
  for (const { outline: part, place } of parts) {
    const near = await closerByFinder(photoHere, part, place, signal).catch(() => null);
    signal.throwIfAborted();
    if (near) nearer.push(near);
  }
  const close = nearer.length === parts.length ? together(nearer) : null;
  if (!byColor && !close) return marked;
  const joined = await runThingUnderClickWorker(x, y, false, w, h, ports, signal, { marked: drawn.drawn, own: byColor && { alpha: byColor, width: w, height: h }, close: close || drawn.drawn }).catch(() => null);
  signal.throwIfAborted();
  return inTheRing(joined?.thing, w, h, wide, true) ?? marked;
}
