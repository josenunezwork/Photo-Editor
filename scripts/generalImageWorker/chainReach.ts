/**
 * A hole is drawn in a small picture and is often too small: the image model takes the whole hand away, and a finger
 * comes back because the hole ended before it. What the model changed on from the hole belongs to the hole: another
 * color, or sharp wood where the photo is soft; else a hard line shows where the hole ended.
 */
import { stepsTo } from '@/lib/automation/askChain/maskReport';

/** Of 255, meant over a small window: past this it is another thing and not another grain. */
const LEAST = 16, MOST_LEAST = 28;
/** How much finer or coarser the grain has to be, and by how much at least, to be another surface. */
const FINER = 2.2, FINER_BY = 2.5;
/** From the hole to where the change goes on. */
const GAP = 4;
/** More than this many holes, or this share of the part: it drew another picture, and nothing says where to stop. */
const MOST_HOLES = 2.5, MOST_SHARE = 0.7;

/** Of a picture that was sent whole: more than this changed, and it is another picture. */
const MOST_CHANGED = 0.75;
/** Past the weakest change that counts, something in it must be this much stronger, over so many pixels. */
const STRONGER = 1.5, LEAST_STRONG = 12, LEAST_PLACE = 40;

/** What the model really changed of a picture it was given whole, 1 where it did; null when that is nearly all. */
export function changesOf(now: Uint8Array, was: Uint8Array, width: number, height: number): Uint8Array | null {
  const by = Math.max(2, Math.round(Math.max(width, height) / 350)), change = changeOf(now, was, width, height, by), some: number[] = [];
  for (let p = 0; p < change.length; p += 7) some.push(change[p]!);
  some.sort((one, other) => one - other);
  const least = Math.min(MOST_LEAST, Math.max(LEAST, (some[some.length >> 1] ?? 0) * 2)), all = new Uint8Array(change.length), seen = new Uint8Array(change.length);
  for (let start = 0; start < change.length; start += 1) {
    if (seen[start] || change[start]! <= least) continue;
    const place = [start];
    let strong = 0;
    seen[start] = 1;
    for (let n = 0; n < place.length; n += 1) { const p = place[n]!, x = p % width; if (change[p]! > least * STRONGER) strong += 1; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < change.length && !seen[q] && change[q]! > least) { seen[q] = 1; place.push(q); } }
    if (strong >= LEAST_STRONG && place.length >= LEAST_PLACE) for (const p of place) all[p] = 1;
  }
  const edge = stepsTo((p) => all[p] === 1, width, height, by + 3), out = all.map((_, p) => (edge[p]! <= by + 2 ? 1 : 0));
  enclosed(out, width, out.length * 0.01, () => false);
  return out.reduce((sum, is) => sum + is, 0) > out.length * MOST_CHANGED ? null : out;
}

export interface Reached { readonly hole: Uint8Array; /** Pixels beyond the hole that was asked for. */ readonly more: number }

/** The mean of `of` in a window of `by` pixels to every side. */
function meant(of: (p: number) => number, width: number, height: number, by: number): Float32Array {
  const out = new Float32Array(width * height), sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) { let row = 0; for (let x = 0; x < width; x += 1) { row += of(y * width + x); sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1]! + row; } }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const l = Math.max(0, x - by), r = Math.min(width, x + by + 1), top = Math.max(0, y - by), bottom = Math.min(height, y + by + 1);
    out[y * width + x] = (sums[bottom * (width + 1) + r]! - sums[bottom * (width + 1) + l]! - sums[top * (width + 1) + r]! + sums[top * (width + 1) + l]!) / ((r - l) * (bottom - top));
  }
  return out;
}
const light = (of: Uint8Array, p: number): number => of[p * 4]! * 0.3 + of[p * 4 + 1]! * 0.59 + of[p * 4 + 2]! * 0.11;
function grain(of: Uint8Array, width: number, height: number, by: number): Float32Array {
  return meant((p) => { const x = p % width; return x === 0 || x === width - 1 || p < width || p >= width * (height - 1) ? 0 : Math.abs(4 * light(of, p) - light(of, p - 1) - light(of, p + 1) - light(of, p - width) - light(of, p + width)); }, width, height, by);
}

/** How much each place changed, in the channel that changed most. Signed first: grain, and an edge half a pixel off, cancel out. */
function changeOf(now: Uint8Array, was: Uint8Array, width: number, height: number, by: number): Float32Array {
  const change = new Float32Array(width * height);
  for (let c = 0; c < 3; c += 1) meant((p) => now[p * 4 + c]! - was[p * 4 + c]!, width, height, by).forEach((mean, p) => { change[p] = Math.max(change[p]!, Math.abs(mean)); });
  return change;
}

/** Of a change, where it begins to count at all, and how fine a surface may be on which one sees where it ends. */
const FAINTEST = 5, SMOOTH = 2.4;
/** Light falls off slowly: on a smooth wall a change has no edge, and one that ends where it is half as strong shows as a line. 0 to 1: how much of the new is laid on beside the hole. */
export function fadeOf(now: Uint8Array, was: Uint8Array, hole: Uint8Array, width: number, height: number): Float32Array {
  const by = Math.max(4, Math.round(Math.max(width, height) / 100)), change = changeOf(now, was, width, height, by), fine = grain(was, width, height, by), fade = new Float32Array(hole.length), isSmooth = (p: number): boolean => fine[p]! < SMOOTH && change[p]! > FAINTEST;
  // How strong the change is where the hole ends there tells what counts as all of it.
  const front: number[] = [], full = new Float32Array(hole.length);
  for (let p = 0; p < hole.length; p += 1) if (!hole[p]) { const x = p % width; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < hole.length && hole[q] && isSmooth(p)) { full[p] = Math.max(FAINTEST + 1, change[p]!); front.push(p); break; } }
  for (let n = 0; n < front.length; n += 1) { const p = front[n]!, x = p % width; fade[p] = Math.min(1, (change[p]! - FAINTEST) / (full[p]! - FAINTEST)); for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < hole.length && !hole[q] && full[q] === 0 && isSmooth(q)) { full[q] = full[p]!; front.push(q); } }
  // Where the light around the hole is as it was, it has nowhere to go on to.
  if (!front.length) return fade;
  // On a smooth surface it is full up to the last pixel of the hole; elsewhere the hole has an edge of its own.
  return meant((p) => (hole[p] ? (fine[p]! < SMOOTH ? 1 : 0) : fade[p]!), width, height, by);
}

/** So much darker or lighter a few pixels on, and another thing begins. */
const EDGE_OF = 26;
/** How far each pixel is from the hole on one and the same surface: no way leads over the edge of a thing. */
function stepsWithin(now: Uint8Array, hole: Uint8Array, width: number, height: number, most: number): Uint16Array {
  const soft = meant((p) => light(now, p), width, height, 1), steps = new Uint16Array(hole.length).fill(most), front: number[] = [], isEdge = (p: number): boolean => { const x = p % width, y = (p - x) / width; return Math.abs(soft[y * width + Math.min(width - 1, x + 2)]! - soft[y * width + Math.max(0, x - 2)]!) > EDGE_OF || Math.abs(soft[Math.min(height - 1, y + 2) * width + x]! - soft[Math.max(0, y - 2) * width + x]!) > EDGE_OF; };
  hole.forEach((is, p) => { if (is) { steps[p] = 0; front.push(p); } });
  for (let n = 0; n < front.length; n += 1) { const p = front[n]!, x = p % width, next = steps[p]! + 1; if (next >= most || (next > 1 && isEdge(p))) continue; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < hole.length && steps[q]! > next) { steps[q] = next; front.push(q); } }
  return steps;
}

/** From here on a step in light is seen; so much another thing is no light any more; and over how much of the long edge a step is spread. */
const STEP = 2, OTHER = 22, SPREAD = 28;
/** Where the light around the hole is another one than before, the hole would end in a step, also on a ground with a grain and close to an edge that went. The new light is carried on past it and falls off slowly; where nothing changed around the hole, nothing is laid on. Nor on another thing: light ends at its edge. */
export function easedOf(now: Uint8Array, was: Uint8Array, hole: Uint8Array, width: number, height: number): Float32Array {
  const far = Math.max(12, Math.round(Math.max(width, height) / SPREAD)), by = Math.max(4, Math.round(far / 4)), steps = stepsWithin(now, hole, width, height, far + 1), out = new Float32Array(hole.length), near = changeOf(now, was, width, height, 1), there = meant((p) => (hole[p] || near[p]! > OTHER ? 0 : 1), width, height, by);
  const change = new Float32Array(hole.length);
  for (let c = 0; c < 3; c += 1) meant((p) => (hole[p] || near[p]! > OTHER ? 0 : now[p * 4 + c]! - was[p * 4 + c]!), width, height, by).forEach((sum, p) => { if (there[p]!) change[p] = Math.max(change[p]!, Math.abs(sum / there[p]!)); });
  for (let p = 0; p < out.length; p += 1) if (hole[p] ? there[p]! > 0 : steps[p]! <= far && near[p]! <= OTHER) out[p] = Math.min(1, Math.max(0, (change[p]! - STEP / 2) / STEP)) * (0.5 + 0.5 * Math.cos(Math.PI * steps[p]! / (far + 1)));
  return meant((p) => out[p]!, width, height, 2);
}

/** The hole with what was changed on from it, never into `keep`. The hole as it was when the change has no end. */
export function reachOf(now: Uint8Array, was: Uint8Array, hole: Uint8Array, keep: Uint8Array | undefined, width: number, height: number, isWhole = false): Reached {
  const by = Math.max(2, Math.round(Math.max(width, height) / 350)), all = Uint8Array.from(hole, (is) => (is ? 1 : 0)), asked = all.reduce((sum, is) => sum + is, 0), isKept = (p: number): boolean => keep?.[p] === 1;
  const change = changeOf(now, was, width, height, by), fineNow = grain(now, width, height, by * 3), fineWas = grain(was, width, height, by * 3), isOther = (p: number): boolean => { const a = fineNow[p]!, b = fineWas[p]!; return Math.abs(a - b) > FINER_BY && (a > b * FINER || b > a * FINER); };
  // How much it changed what it was not asked for: a reply that is a little lighter all over has no edge to stop at.
  const far = stepsTo((p) => hole[p] === 1, width, height, 41), rest: number[] = [];
  for (let p = 0; p < hole.length; p += 7) if (!hole[p] && far[p]! > 40 && !isKept(p)) rest.push(change[p]!);
  rest.sort((one, other) => one - other);
  const least = Math.min(MOST_LEAST, Math.max(LEAST, (rest[rest.length >> 1] ?? 0) * 2)), isNew = (p: number): boolean => !isKept(p) && (change[p]! > least || isOther(p));
  const spread = (front: number[]): void => { while (front.length) { const p = front.pop()!, x = p % width; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < all.length && !all[q] && isNew(q)) { all[q] = 1; front.push(q); } } };
  const first: number[] = [];
  for (let p = 0; p < hole.length; p += 1) if (!hole[p] && far[p]! <= GAP && isNew(p)) { all[p] = 1; first.push(p); }
  spread(first);
  // The soft edge of what went is a little further out.
  const edge = stepsTo((p) => all[p] === 1 && !hole[p], width, height, by + 3), out = all.map((is, p) => (is || (edge[p]! <= by + 2 && !isKept(p)) ? 1 : 0));
  enclosed(out, width, asked * 0.05, isKept);
  const near = isWhole ? changeOf(now, was, width, height, 2) : change;
  forgotten(out, hole, now, was, width, height, by, asked * 0.05, (p) => (isWhole ? !isKept(p) && near[p]! > least * 1.4 : isNew(p) && change[p]! > least * 1.4));
  if (keep) keep.forEach((is, p) => { if (is && !hole[p]) out[p] = 0; });
  const more = out.reduce((sum, is) => sum + is, 0) - asked;
  return more > asked * MOST_HOLES || more + asked > Math.max(asked, hole.length * MOST_SHARE) || more < 40 ? { hole: Uint8Array.from(hole, (is) => (is ? 1 : 0)), more: 0 } : { hole: out, more };
}

/** What lies just outside of a place's box. */
function stepsAround(place: readonly number[], width: number, height: number, by: number): number[] {
  let left = width, right = 0, top = height, bottom = 0;
  for (const p of place) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  const out: number[] = [];
  for (let y = Math.max(0, top - by); y <= Math.min(height - 1, bottom + by); y += 1) for (let x = Math.max(0, left - by); x <= Math.min(width - 1, right + by); x += 1) if (x < left || x > right || y < top || y > bottom) out.push(y * width + x);
  return out;
}

/** Of 255: less than this against its ground, and it is a vein of the wood. */
const LEAST_OUT = 12;
/** A crumb beside the outline: small, near, and it stood out before and does not now. What the model put there anew stands out more, and is not taken. */
function forgotten(all: Uint8Array, hole: Uint8Array, now: Uint8Array, was: Uint8Array, width: number, height: number, by: number, most: number, isNew: (p: number) => boolean): void {
  let left = width, right = 0, top = height, bottom = 0;
  hole.forEach((is, p) => { if (is) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); } });
  const aside = Math.max(24, Math.round((right - left) * 0.12)), above = Math.max(24, Math.round((bottom - top) * 0.12)), seen = new Uint8Array(all.length);
  for (let y = Math.max(0, top - above); y < Math.min(height, bottom + above); y += 1) for (let x = Math.max(0, left - aside); x < Math.min(width, right + aside); x += 1) {
    const start = y * width + x;
    if (all[start] || seen[start] || !isNew(start)) continue;
    const place = [start];
    seen[start] = 1;
    for (let n = 0; n < place.length; n += 1) { const p = place[n]!, i = p % width; for (const q of [i > 0 ? p - 1 : -1, i < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < all.length && !all[q] && !seen[q] && isNew(q)) { seen[q] = 1; place.push(q); } }
    if (place.length < 20 || place.length > most) continue;
    // Against the ground around it: a crumb is as even in itself as the wood.
    const ring = stepsAround(place, width, height, by * 3), mean = (of: Uint8Array, list: readonly number[]): number => list.reduce((sum, p) => sum + light(of, p), 0) / Math.max(1, list.length), apart = (of: Uint8Array): number => Math.abs(mean(of, place) - mean(of, ring));
    if (apart(was) > Math.max(LEAST_OUT, apart(now) * 1.6)) for (const p of place) for (let j = -by - 1; j <= by + 1; j += 1) for (let i = -by - 1; i <= by + 1; i += 1) { const q = p + j * width + i; if (q >= 0 && q < all.length && Math.abs(q % width - p % width) <= by + 1) all[q] = 1; }
  }
}

/** Small places left standing in the middle of what goes, where the old and the new happen to be alike, go too. */
function enclosed(all: Uint8Array, width: number, most: number, isKept: (p: number) => boolean): void {
  const seen = new Uint8Array(all.length);
  for (let start = 0; start < all.length; start += 1) {
    if (all[start] || seen[start] || isKept(start)) continue;
    const place = [start];
    let isOpen = false;
    seen[start] = 1;
    for (let n = 0; n < place.length; n += 1) {
      const p = place[n]!, x = p % width;
      if (x === 0 || x === width - 1 || p < width || p >= all.length - width) isOpen = true;
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < all.length && !all[q] && !seen[q] && !isKept(q)) { seen[q] = 1; place.push(q); }
    }
    if (!isOpen && place.length <= most) for (const p of place) all[p] = 1;
  }
}
