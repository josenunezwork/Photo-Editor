import { largeMargin } from '@/lib/segmentation/largeFillChoice';
import { healLineAlong, type FoundFold } from '@/tools/paint/healAlong';
import { findStain } from '@/tools/paint/healStain';
import { coversOfCable } from './cableCover';
import { feelFor, LEAST_SURE, type FeltLine } from './feel';
import { fillCovers, leaveOut, type Filled } from './healCovers';
import { cleanest } from './healWider';
import { spotNear, withWhatIsLeft } from './leftBeside';
import { cutOut, shrunk, type HandPatch } from './patch';
import { lineBeside } from './placesLine';
import { rounded, type HandAnswer, type HandTask } from './play';
import { coverAlong, coverInside, curveThrough, rectAround, type HandCover } from './shape';
import { bandOf, type HandPhoto, type HandPoint } from './snapPath';
import { healSoftRest } from './softRestHeal';
import { OUTSIDE, strokeCover } from './strokeCover';
import { widened } from './thing';

/** The least of the surroundings the fill looks for its texture in. */
const SURROUND = 60;
/** Half the width of the ring that looks for a thin line, in pixels of the picture the program saw. */
const RING = 11;
/** The rim of a glare is taken to be at least so wide, in the same pixels. */
const LEAST_RIM = 8;
/** The most pixels a fill reads, and the most it fills: keeps a 1500×1500 fill on 24 MP under three seconds. */
const LARGEST_READ = 8_500_000, LARGEST_FILL = 8_000_000;
const HOLE = 1, IGNORED = 2;
/** From this width on, at the size the program saw, a thing is large. */
const LARGE = 100;
/** A second try at a line is wider by so much on either side, in pixels of the picture the program saw. */
const WIDER = 5;

/** Fills what `cover` marks from its surroundings, without a look at what `others` mark. */
async function fillUnder({ photo, ports, signal, stroke }: HandTask, cover: HandCover, others: readonly HandCover[] = [], wanted?: number): Promise<Filled> {
  const { rect } = cover;
  if (rect.w * rect.h > LARGEST_FILL) return 'too-large';
  const isThing = stroke.tool === 'heal' && stroke.area, seen = ports.isLarge && isThing ? largeMargin(rect.w, rect.h) : 0;
  const fit = Math.floor((Math.hypot(rect.w - rect.h, 2 * Math.sqrt(LARGEST_READ)) - rect.w - rect.h) / 4);
  const margin = Math.min(Math.max(seen, wanted ?? Math.max(SURROUND, Math.round(Math.min(rect.w, rect.h) * 0.75))), Math.max(0, fit));
  const around = rectAround([{ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }], margin, photo);
  if (!around) return null;
  const pixels = cutOut(photo, around), state = new Uint8Array(around.w * around.h), at = (x: number, y: number) => (y + rect.y - around.y) * around.w + x + rect.x - around.x;
  for (let p = 0; p < state.length; p += 1) if (pixels[p * 4 + 3]! !== 255) state[p] = IGNORED;
  leaveOut(state, around, others, IGNORED);
  let hasHole = false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) if (cover.data[y * rect.w + x]! > 0) {
    const p = at(x, y);
    if (pixels[p * 4 + 3]! > 0) { state[p] = HOLE; hasHole = true; }
  }
  if (!hasHole || !state.includes(0)) return null;
  const filled = await ports.fill(pixels, state, around.w, around.h, signal, isThing);
  if (!filled) return null;
  // `pixels` is gone by now: a fill in a worker takes it along.
  const data = new Uint8ClampedArray(rect.w * rect.h * 4);
  let any = false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const share = cover.data[y * rect.w + x]!;
    if (!(share > 0)) continue;
    const i = (y * rect.w + x) * 4, p = at(x, y) * 4, a = Math.round(Math.min(1, share * 2) * photo.data[((y + rect.y) * photo.width + x + rect.x) * 4 + 3]!);
    if (a === 0) continue;
    data[i] = filled[p]!; data[i + 1] = filled[p + 1]!; data[i + 2] = filled[p + 2]!; data[i + 3] = a; any = true;
  }
  return any ? { rect, data } : null;
}

/** A place where the light has burnt out, filled together with the soft rim around it. */
export async function healBurnt(task: HandTask, line: readonly HandPoint[]): Promise<Filled> {
  const { photo, stroke: { area, size, soft }, scale } = task, fine = Math.max(1, scale), rim = 2 * Math.max(soft, LEAST_RIM * scale);
  const cover = coverAlong(area ? [...line, line[0]!] : line, area ? rim : size + rim, 3 * fine, photo), inside = area && coverInside(line, 0, photo);
  if (cover && inside) for (let y = 0; y < inside.rect.h; y += 1) for (let x = 0; x < inside.rect.w; x += 1) {
    if (inside.data[y * inside.rect.w + x]! > 0.5) cover.data[(y + inside.rect.y - cover.rect.y) * cover.rect.w + x + inside.rect.x - cover.rect.x] = 1;
  }
  return cover && fillUnder(task, cover);
}

/** Whether the photo still shows through a line on a large photo, as through the ring of a cup. Seen at full size, where everything is soft, a cable passes for one too. */
function isStain(photo: HandPhoto, way: readonly HandPoint[], radius: number, scale: number, view?: FeltLine['view']): boolean {
  const need = rectAround(way, radius + 24 * scale, photo);
  const fits = view && need && need.x >= view.rect.x && need.y >= view.rect.y && need.x + need.w <= view.rect.x + view.rect.w && need.y + need.h <= view.rect.y + view.rect.h;
  const rect = fits ? view.rect : rectAround(way, radius + SURROUND * scale, photo);
  if (!rect) return false;
  const { width, height, data } = fits ? view.photo : shrunk(photo, rect, scale), [kx, ky] = [rect.w / width, rect.h / height];
  return !!findStain({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, way.map((p) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky })), radius / scale);
}

/** Whether a felt line hides what lies under it, as a leash does: its own light stays the same where the ground's changes. A stain or a scratch lets the ground through. */
function hidesGround(photo: HandPhoto, way: readonly HandPoint[], wide: number): boolean {
  const half = Math.ceil(wide * 1.5 + 8), { n, k, middle, colors } = bandOf(photo, way, false, half, Math.max(2, wide / 4));
  if (n < 8) return false;
  const core = Math.max(1, Math.floor(wide / 4)), off = Math.min(half - 1, Math.ceil(wide * 0.8 + 4)), at = (i: number, o: number, c: number) => colors[(i * k + middle + o) * 3 + c]!;
  const own = new Float32Array(n), ground = new Float32Array(n);
  let apart = 0;
  for (let i = 0; i < n; i += 1) {
    const diff = [0, 1, 2].map((c) => {
      let sum = 0;
      for (let o = -core; o <= core; o += 1) sum += at(i, o, c) / (2 * core + 1);
      const beside = (at(i, -off, c) + at(i, off, c)) / 2;
      if (c === 0) { own[i] = sum; ground[i] = beside; }
      return sum - beside;
    });
    apart += Math.hypot(diff[0]!, diff[1]!, diff[2]!) / n;
  }
  const mean = (list: Float32Array) => list.reduce((sum, v) => sum + v / n, 0), a = mean(own), b = mean(ground);
  let both = 0, ofOwn = 1e-9, ofGround = 1e-9;
  for (let i = 0; i < n; i += 1) { const u = own[i]! - a, v = ground[i]! - b; both += u * v; ofOwn += u * u; ofGround += v * v; }
  return apart > 0.1 && Math.sqrt(ofOwn / ofGround) < 0.55 && both / Math.sqrt(ofOwn * ofGround) < 0.45;
}

/** Pads a cover's bounding box inside the photo so outward dilation never clips at the rect border. */
function paddedCover({ rect, data }: HandCover, pad: number, photo: HandPhoto): HandCover {
  const x0 = Math.max(0, rect.x - pad), y0 = Math.max(0, rect.y - pad), x1 = Math.min(photo.width, rect.x + rect.w + pad), y1 = Math.min(photo.height, rect.y + rect.h + pad);
  const w = x1 - x0, h = y1 - y0;
  if (w === rect.w && h === rect.h) return { rect, data };
  const out = new Float32Array(w * h);
  for (let y = 0; y < rect.h; y += 1) out.set(data.subarray(y * rect.w, (y + 1) * rect.w), (y + rect.y - y0) * w + rect.x - x0);
  return { rect: { x: x0, y: y0, w, h }, data: out };
}

/** The scratch, cable, stain or fold under a rough line, healed by the healing brush; null when none lies there. `wide` is what the line was felt to be, 0 where it was not. */
async function healLine(task: HandTask, way: readonly HandPoint[], radius: number, wide: number, view?: FeltLine['view']): Promise<HandPatch | null> {
  const { photo, scale, ports, signal } = task, seen: { covers?: ReturnType<typeof coversOfCable>; fold?: FoundFold | null } = {};
  const solid = wide > 0 && (hidesGround(photo, way, wide) || (scale > 1.6 && !isStain(photo, way, radius, scale, view)));
  const pre = solid ? coversOfCable(photo, way, wide, scale) : null;
  const heal = async (wider?: HandCover, more = 0): Promise<HandPatch | null> => {
    let ox = 0, oy = 0;
    const preCover = pre ? (wider ?? pre()) : null;
    const result = await healLineAlong({ radius, kept: [], start: null }, way, {
      // A leash taken for a stain only loses its color and stays as a pale band.
      size: photo, strengthAt: () => 1, signal, solid, reach: preCover && pre?.reach ? Math.max(0, Math.ceil(pre.reach + more) - radius) : 0,
      fold: ports.fold ? async (p, w, r) => (seen.fold = seen.fold === undefined ? await ports.fold!(p, w, r, signal) : seen.fold) : undefined,
      read: (rect) => { ox = rect.x; oy = rect.y; return { width: rect.w, height: rect.h, data: new Uint8Array(cutOut(photo, rect).buffer) }; },
      cover: ({ width, height, data }, line) => {
        const found = preCover ? { rect: { ...preCover.rect, x: preCover.rect.x - ox, y: preCover.rect.y - oy }, data: preCover.data } : (wider ?? (wide > 0 ? (seen.covers ??= coversOfCable({ width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) }, line, wide, scale))?.() : null));
        return found ? { rect: found.rect, cover: found.data } : null;
      },
      fill: (rect, pixels, state) => ports.fill(pixels, state, rect.w, rect.h, signal),
    });
    if (!result) return null;
    const { rect, now, healed } = result, data = new Uint8ClampedArray(healed.length);
    const h32 = new Uint32Array(healed.buffer, healed.byteOffset, healed.byteLength >> 2);
    const n32 = new Uint32Array(now.buffer, now.byteOffset, now.byteLength >> 2);
    let any = false;
    for (let p = 0; p < h32.length; p += 1) {
      if (h32[p] === n32[p]) continue;
      const i = p << 2, a = now[i + 3]!;
      if (a === 0 || (healed[i] === now[i] && healed[i + 1] === now[i + 1] && healed[i + 2] === now[i + 2])) continue;
      data[i] = healed[i]!; data[i + 1] = healed[i + 1]!; data[i + 2] = healed[i + 2]!; data[i + 3] = a; any = true;
    }
    return any ? { rect, data } : null;
  };
  const patch = await heal(), covers = pre ?? seen.covers;
  // A stain gets its colors back: only what was filled can be filled wider.
  const best = patch && covers ? await cleanest(task, patch, async () => { const more = WIDER * Math.max(1, scale), wider = covers(more); return wider ? heal(wider, more) : null; }) : patch;
  if (signal.aborted) return null;
  const finalPatch = best && covers ? await healSoftRest(photo, best, way, wide, scale, (pixels, state, w, h) => ports.fill(pixels, state, w, h, signal), { signal }) : best;
  return signal.aborted ? null : finalPatch;
}

type Color = readonly [number, number, number];
const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
const middleColor = (colors: readonly Color[]): Color => [middle(colors.map((c) => c[0])), middle(colors.map((c) => c[1])), middle(colors.map((c) => c[2]))];
const apart = (a: Color, b: Color): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** So many directions are looked at around a spot. */
const WAYS = 12;

/**
 * A spot with its soft rim: outwards from its middle until the rings look like what lies around it. A fill that starts
 * inside the rim copies the rim, and a pale disk stays. The middle value of each ring lets a hair pass. Directions in
 * which another thing begins do not count, and the cover keeps a small gap to it: the fill would carry its color over.
 */
function coverOfSpot({ width, height, data }: HandPhoto, spot: HandPoint & { readonly radius: number }, fine: number): HandCover | null {
  const { radius } = spot, near = Math.floor(radius * 1.7), outer = Math.floor(radius * 3.0), k = Math.floor(fine);
  const read = (x: number, y: number): Color => { const at = (Math.min(height - 1, Math.max(0, Math.floor(y))) * width + Math.min(width - 1, Math.max(0, Math.floor(x)))) * 4; return [data[at]!, data[at + 1]!, data[at + 2]!]; };
  const rings = Array.from({ length: Math.ceil(radius * 3.6) + 1 }, (_, r) => Array.from({ length: WAYS }, (__, way) => {
    const count = Math.max(1, Math.round(r * 6 / WAYS));
    return Array.from({ length: count }, (___, i) => { const turn = (way + (i + 0.5) / count) / WAYS * 2 * Math.PI; return read(spot.x + Math.cos(turn) * r, spot.y + Math.sin(turn) * r); });
  }));
  // The direction most of the others are like tells what lies around; those unlike it lead to something else.
  const ways = Array.from({ length: WAYS }, (_, way) => middleColor(rings.slice(near).flatMap((ring) => ring[way]!)));
  const unlike = (color: Color) => middle(ways.map((other) => apart(color, other))), usual = ways.reduce((best, color) => (unlike(color) < unlike(best) ? color : best));
  const free = ways.map((color) => apart(color, usual) <= 2 * unlike(usual) + 8), around = middleColor(rings.slice(near).flatMap((ring) => ring.filter((_, way) => free[way]).flat()));
  const off = rings.map((ring) => apart(middleColor(ring.filter((_, way) => free[way]).flat()), around));
  const corePeak = Math.max(...off.slice(0, Math.ceil(radius))), noiseFloor = middle(off.slice(near));
  const least = Math.max(1.5, 1.5 * noiseFloor, 0.025 * corePeak);
  // Walk each direction outward independently so oval drops and crumbs with cast shadows do not leave crescent rims.
  const rawReaches = Array.from({ length: WAYS }, (_, way) => {
    const wayOff = rings.map((ring) => apart(middleColor(ring[way]!), around));
    const wayLeast = Math.max(least, free[way] ? 1.35 * middle(wayOff.slice(Math.min(rings.length - 1, Math.floor(radius * 2.2)))) : 0, 0.06 * corePeak);
    let r = Math.ceil(radius * 0.75);
    while (r < outer && !(wayOff[r]! <= wayLeast && wayOff[r + 1]! <= wayLeast)) r += 1;
    return r;
  });
  const freeReaches = rawReaches.filter((_, way) => free[way]), medFree = freeReaches.length ? middle(freeReaches) : Math.ceil(radius * 1.4);
  // Another thing may begin before the ground shows again: there a drop is taken to be as long as on its other side.
  const across = rawReaches.map((_, way) => { const other = (way + WAYS / 2) % WAYS; return free[other] ? rawReaches[other]! : medFree; });
  const meets = rawReaches.map((r, way) => !free[way] && r > Math.min(outer - 1, 1.5 * across[way]!)), capped = rawReaches.map((r, way) => (meets[way] ? Math.min(r, across[way]!) : r));
  const reachByWay = capped.map((r, way) => Math.max(r, 0.2 * capped[(way + WAYS - 1) % WAYS]! + 0.6 * r + 0.2 * capped[(way + 1) % WAYS]!));
  const maxReach = Math.max(...reachByWay), fade = 2 * fine, rect = rectAround([spot], maxReach + fade + 1, { width, height });
  if (!rect) return null;
  const coverData = new Float32Array(rect.w * rect.h);
  for (let y = rect.y; y < rect.y + rect.h; y += 1) for (let x = rect.x; x < rect.x + rect.w; x += 1) {
    const dx = x + 0.5 - spot.x, dy = y + 0.5 - spot.y, dist = Math.hypot(dx, dy);
    const a = (((Math.atan2(dy, dx) / (2 * Math.PI)) % 1) + 1) % 1 * WAYS, w0 = Math.floor(a) % WAYS, w1 = (w0 + 1) % WAYS, t = a - Math.floor(a);
    const rAt = reachByWay[w0]! * (1 - t) + reachByWay[w1]! * t;
    const u = Math.min(1, Math.max(0, (rAt + fine + fade / 2 - dist) / fade));
    coverData[(y - rect.y) * rect.w + x - rect.x] = u * u * (3 - 2 * u);
  }
  const cover: HandCover = { rect, data: coverData };
  if (!meets.includes(true)) return cover;
  // Only towards that other thing is anything taken back, so that a crumb is never cut out of its own cover.
  const gap = Math.ceil(2 * fine) + 1, other = 40, count = (2 * k + 1) ** 2;
  for (let y = rect.y - gap; y < rect.y + rect.h + gap; y += 1) for (let x = rect.x - gap; x < rect.x + rect.w + gap; x += 1) {
    const dx = x + 0.5 - spot.x, dy = y + 0.5 - spot.y, dist = Math.hypot(dx, dy);
    const way = Math.floor((((Math.atan2(dy, dx) / (2 * Math.PI)) % 1) + 1) % 1 * WAYS) % WAYS;
    if (!meets[way] || dist < reachByWay[way]!) continue;
    const sum: [number, number, number] = [0, 0, 0];
    for (let dy2 = -k; dy2 <= k; dy2 += 1) for (let dx2 = -k; dx2 <= k; dx2 += 1) { const color = read(x + dx2, y + dy2); for (let c = 0; c < 3; c += 1) sum[c]! += color[c]! / count; }
    if (apart(sum, around) <= other) continue;
    for (let v = Math.max(rect.y, y - gap); v <= Math.min(rect.y + rect.h - 1, y + gap); v += 1) for (let u = Math.max(rect.x, x - gap); u <= Math.min(rect.x + rect.w - 1, x + gap); u += 1) {
      if (Math.hypot(u - x, v - y) <= gap) cover.data[(v - rect.y) * rect.w + u - rect.x] = 0;
    }
  }
  return cover;
}

/** The longer side of the picture in which a line beside the path is looked for: finer, and grain makes lines of its own. */
const LOOKED = 1000;
function besideLine(photo: HandPhoto, asked: readonly HandPoint[], { longSide, unit }: HandTask['stroke']): readonly (HandPoint & { readonly press: number })[] | null {
  // Now and then a program counts one side in pixels of the photo and the other in those of the picture it saw.
  const paths = unit > 1.15 ? [asked, asked.map((p) => ({ x: p.x / unit, y: p.y })), asked.map((p) => ({ x: p.x, y: p.y / unit }))] : [asked];
  for (const path of paths) { const line = lineAt(photo, path, longSide); if (line) return line; }
  return null;
}
function lineAt(photo: HandPhoto, path: readonly HandPoint[], longSide: number): readonly (HandPoint & { readonly press: number })[] | null {
  const rect = rectAround(path, 0.1 * longSide, photo), k = Math.max(1, longSide / LOOKED), small = rect && shrunk(photo, rect, k);
  if (!rect || !small) return null;
  const kx = rect.w / small.width, ky = rect.h / small.height;
  return lineBeside(small, path.map((p) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky })), longSide / k)?.map((p) => ({ x: rect.x + p.x * kx, y: rect.y + p.y * ky, press: 1 })) ?? null;
}

/** How near a line has to lie to be the one a path was drawn on, in pixels of the picture it was drawn in, and how plainly it has to show there. */
const ON_IT = 4, PLAIN = 0.5;
const NOTHING = 'Nothing near it could be used to heal it.';
const TOO_LARGE = 'That area is too large to heal at once. Heal it in smaller pieces.';

export async function playHeal(task: HandTask): Promise<HandAnswer> {
  const { photo, stroke, scale } = task, { path, size } = stroke, fine = Math.max(1, scale);
  if (stroke.area) {
    const { line, cover: found, note, numbers } = await strokeCover(task);
    // An outline that found its edge is widened like a named thing, so that its soft fringe never stays as a sharp rim.
    const snapped = stroke.hold === 'edge' && (numbers.sure ?? 0) >= LEAST_SURE && found !== null;
    const large = snapped && Math.min(found.rect.w, found.rect.h) >= LARGE * fine;
    const base = snapped && !stroke.hair && stroke.soft > 3 * fine ? (coverInside(line, 0, photo) ?? found) : found;
    const cover = task.thing || snapped ? base && widened(paddedCover(base, Math.ceil(6 * fine), photo), scale) : coverInside(line, stroke.soft, photo);
    if (!cover) return { say: OUTSIDE, patch: null, path: line };
    const patch = await fillCovers(photo, withWhatIsLeft(photo, cover, fine, task.thing ? 'thing' : large ? 'large' : 'outline'), task.signal, (...one) => fillUnder(task, ...one));
    if (patch === 'too-large') return { say: TOO_LARGE, patch: null, path: line, numbers };
    return { say: patch ? `Filled the area from its surroundings.${note}` : NOTHING, patch, path: line, numbers };
  }
  if (path.length === 1) {
    const at = path[0]!, found = size > 0 ? null : spotNear(photo, at, scale);
    if (!found && !(size > 0)) return { say: 'There is no small spot near that point. Give "size" to heal the place anyway.', patch: null, path };
    const center = found ?? at, cover = found ? coverOfSpot(photo, found, fine) : coverAlong([center], size, 2 * fine, photo);
    const patch = cover && await fillCovers(photo, withWhatIsLeft(photo, cover, fine, 'spot'), task.signal, (...one) => fillUnder(task, ...one));
    if (patch === 'too-large') return { say: TOO_LARGE, patch: null, path: [center] };
    return { say: patch ? 'Healed the spot.' : NOTHING, patch, path: [center], spotFound: Boolean(found), numbers: { moved: rounded(Math.hypot(center.x - at.x, center.y - at.y) / scale, 1), width: rounded((patch?.rect.w ?? 0) / scale, 1) } };
  }
  // The points of a program lie beside the line as often as on it: the line itself is found first, then healed closely.
  // But where a path lies on a line already, as one the app has numbered does, nothing farther away is it: busy ground is full of others.
  const asked = { hold: 'line', area: false, path, corners: stroke.corners } as const, on = feelFor(photo, asked, scale, ON_IT);
  let felt = on.sure >= PLAIN && on.moved <= ON_IT / 2 * scale ? on : feelFor(photo, asked, scale), aside = false;
  if (felt.sure < LEAST_SURE) {
    const beside = besideLine(photo, stroke.corners ? path : curveThrough(path, false, 4), stroke), again = beside && feelFor(photo, { hold: 'line', area: false, path: beside, corners: false }, scale);
    if (again && again.sure >= LEAST_SURE) { felt = again; aside = true; }
  }
  const found = felt.sure >= LEAST_SURE;
  const way = found ? felt.line : stroke.corners ? path : curveThrough(path, false, 4);
  const patch = await healLine(task, way, found ? felt.wide / 2 + 4 * fine : Math.max(4, size > 0 ? size / 2 : RING * scale), found ? felt.wide : 0, felt.view);
  if (task.signal.aborted) return { say: NOTHING, patch: null, path: way };
  if (patch) return { say: aside ? 'The line lay beside your path: the app followed it there and healed it. Look whether it was the one you meant.' : found ? 'Healed the line under the path and left what lies beside it.' : 'No clear line lies there, so only the path as given was healed: look whether it is gone.', patch, path: way, lineFound: found, numbers: { width: rounded(felt.wide / scale, 1), moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } };
  if (!(size > 0)) return { say: 'No thin line lies along that path. Move the points onto it, or give "size" to heal the whole strip.', patch: null, path: way };
  const cover = coverAlong(way, size, 3, photo), strip = cover ? await fillUnder(task, cover) : null;
  if (strip === 'too-large') return { say: TOO_LARGE, patch: null, path: way };
  return { say: strip ? 'No thin line was found, so the whole strip was filled from its surroundings.' : NOTHING, patch: strip, path: way };
}
