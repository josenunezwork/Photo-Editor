// What a background replacement may paint over on a plain, light backdrop: only what the backdrop reaches from the
// photo's border over smooth steps. The subject matte finds the product by colour, so it can leave out words beside the
// product, pale faces and thin pale parts; painted over, they are gone from the result. Those pixels get their own tone back.

import { LINEAR } from './replacementBackdropSurface';

/** The least light a backdrop has at the photo's border for this rule to hold. Below it the matte works by contrast. */
const LIGHT = 200;
/** Share of the border that must be one smooth light surface. */
const PLAIN_BORDER = 0.7;
/** The largest step between neighbours, in sRGB levels after a 3 x 3 blur, that still counts as smooth: least and most. */
const STEP_LEAST = 1.5, STEP_MOST = 3;
/** Share of a shaded area's ends that must be sharp for it to be a pale part and not shadow. */
const SHARP = 0.35;
/** Levels off the backdrop: the least a part shows, what a mark needs somewhere, and what is plainly not backdrop. */
const FACE_TONE = 3, MARK_TONE = 24, PLAIN_TONE = 16;
/** Broad areas that are neither backdrop nor a part, against the product's size: above this the photo is not separated. */
const UNSURE = 0.004;

/** The largest step of any channel across each pixel after a 3 x 3 blur, in quarter levels. Three lines are held at a time. */
function gradeSteps(rgba: Uint8Array, w: number, h: number): Uint8Array {
  const grade = new Uint8Array(w * h), s = w * 3, lines = [new Uint16Array(s), new Uint16Array(s), new Uint16Array(s)], blurred = [new Uint16Array(s), new Uint16Array(s), new Uint16Array(s)];
  const sumLine = (y: number): void => {
    const out = lines[y % 3]!, from = y * w * 4;
    for (let x = 0, k = 0; x < w; x += 1, k += 3) {
      const i = from + x * 4, l = x > 0 ? i - 4 : i, r = x + 1 < w ? i + 4 : i;
      out[k] = rgba[l]! + rgba[i]! + rgba[r]!; out[k + 1] = rgba[l + 1]! + rgba[i + 1]! + rgba[r + 1]!; out[k + 2] = rgba[l + 2]! + rgba[i + 2]! + rgba[r + 2]!;
    }
  };
  const blurLine = (y: number): void => {
    if (y + 1 < h) sumLine(y + 1);
    const out = blurred[y % 3]!, up = lines[Math.max(0, y - 1) % 3]!, at = lines[y % 3]!, down = lines[Math.min(h - 1, y + 1) % 3]!;
    for (let k = 0; k < s; k += 1) out[k] = up[k]! + at[k]! + down[k]!;
  };
  sumLine(0); blurLine(0);
  for (let y = 0, i = 0; y < h; y += 1) {
    if (y + 1 < h) blurLine(y + 1);
    const at = blurred[y % 3]!, up = blurred[Math.max(0, y - 1) % 3]!, down = blurred[Math.min(h - 1, y + 1) % 3]!;
    for (let k = 0; k < s; k += 3, i += 1) {
      const l = k > 0 ? k - 3 : k, r = k + 3 < s ? k + 3 : k;
      let most = 0;
      for (let c = 0; c < 3; c += 1) {
        const across = at[l + c]! - at[r + c]!, along = up[k + c]! - down[k + c]!;
        if (across > most) most = across; else if (-across > most) most = -across;
        if (along > most) most = along; else if (-along > most) most = -along;
      }
      // The sum covers nine pixels, two apart.
      grade[i] = Math.min(255, most * 4 / 18);
    }
  }
  return grade;
}

/** 1 where `mask` is set at most `reach` pixels away along both axes. */
function within(mask: Uint8Array, w: number, h: number, reach: number): Uint8Array {
  // Lines are widened to whole words and start `reach` lines down, so each word below looks only ahead.
  const line = (w + 3) & ~3, span = 2 * reach + 1, plane = new Uint8Array(line * (h + 2 * reach)), far = reach + 1;
  for (let y = 0; y < h; y += 1) {
    const from = y * w, to = from + w, shift = (y + reach) * line - from;
    // `done` is the first pixel of the line not yet written, so a run of set pixels costs one write each.
    for (let i = from, done = from; i < to; i += 1) if (mask[i]) {
      const end = i + far < to ? i + far : to;
      for (let k = done > i - reach ? done : i - reach; k < end; k += 1) plane[k + shift] = 1;
      done = end;
    }
  }
  const words = new Uint32Array(plane.buffer), step = line >> 2;
  for (let covered = 1; covered < span;) {
    const more = Math.min(covered, span - covered), ahead = more * step;
    for (let i = 0, end = words.length - ahead; i < end; i += 1) words[i]! |= words[i + ahead]!;
    covered += more;
  }
  if (line === w) return plane.subarray(0, w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) out.set(plane.subarray(y * line, y * line + w), y * w);
  return out;
}

/** The backdrop's colour everywhere, from the pixels the backdrop reached; carried on smoothly behind the rest. */
interface ReachedBackdrop { readonly cell: number; readonly gw: number; readonly gh: number; readonly rgb: Float32Array }

function fillBackdrop(rgba: Uint8Array, reached: Uint8Array, w: number, h: number): ReachedBackdrop {
  const cell = Math.max(6, Math.round(Math.min(w, h) / 80)), gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const rgb = new Float32Array(gw * gh * 3), n = new Uint32Array(gw * gh), total = [0, 0, 0];
  for (let y = 0; y < h; y += 1) for (let x = 0, g = Math.floor(y / cell) * gw; x < w; g += 1) {
    let count = 0, red = 0, green = 0, blue = 0;
    for (const end = Math.min(w, x + cell); x < end; x += 1) {
      const i = y * w + x;
      if (reached[i]) { count += 1; red += rgba[i * 4]!; green += rgba[i * 4 + 1]!; blue += rgba[i * 4 + 2]!; }
    }
    n[g]! += count; rgb[g * 3]! += red; rgb[g * 3 + 1]! += green; rgb[g * 3 + 2]! += blue;
  }
  let known = 0;
  for (let g = 0; g < n.length; g += 1) if (n[g]! >= cell) { known += 1; for (let c = 0; c < 3; c += 1) { rgb[g * 3 + c]! /= n[g]!; total[c]! += rgb[g * 3 + c]!; } } else n[g] = 0;
  for (let g = 0; g < n.length; g += 1) if (!n[g]) for (let c = 0; c < 3; c += 1) rgb[g * 3 + c] = total[c]! / Math.max(1, known);
  // Behind the product each cell settles at the mean of its neighbours, so no seam between two sides shows as a tone.
  for (let pass = 0; pass < 120; pass += 1) for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
    const g = y * gw + x;
    if (n[g]) continue;
    const l = x > 0 ? g - 1 : g + 1, r = x + 1 < gw ? g + 1 : g - 1, u = y > 0 ? g - gw : g + gw, d = y + 1 < gh ? g + gw : g - gw;
    for (let c = 0; c < 3; c += 1) {
      const v = rgb[g * 3 + c]!;
      rgb[g * 3 + c] = v + 1.7 * ((rgb[l * 3 + c]! + rgb[r * 3 + c]! + rgb[u * 3 + c]! + rgb[d * 3 + c]!) / 4 - v);
    }
  }
  return { cell, gw, gh, rgb };
}

/** The backdrop's colour at one pixel, straight between the middles of its cells. */
function backdropAt({ cell, gw, gh, rgb }: ReachedBackdrop, x: number, y: number, out: Float32Array): void {
  const u = Math.max(0, Math.min(gw - 1.001, (x + 0.5) / cell - 0.5)), v = Math.max(0, Math.min(gh - 1.001, (y + 0.5) / cell - 0.5));
  const gx = Math.floor(u), gy = Math.floor(v), fx = u - gx, fy = v - gy, o = (gy * gw + gx) * 3, down = gw * 3;
  for (let c = 0; c < 3; c += 1) out[c] = (rgb[o + c]! * (1 - fx) + rgb[o + 3 + c]! * fx) * (1 - fy) + (rgb[o + down + c]! * (1 - fx) + rgb[o + down + 3 + c]! * fx) * fy;
}

interface Reach { readonly reached: Uint8Array; readonly grade: Uint8Array; readonly tight: Uint8Array; readonly clearance: number; readonly limit: number }

/** What the backdrop reaches. Null where the border is not one smooth light surface. */
function reachBackdrop(w: number, h: number, rgba: Uint8Array): Reach | null {
  const n = w * h, grade = gradeSteps(rgba, w, h);
  const rim = Math.max(2, Math.round(Math.min(w, h) * 0.02)), histogram = new Uint32Array(256);
  let border = 0, light = 0;
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) {
    if (y >= rim && y < h - rim && x === rim) { x = w - rim; i = y * w + x; }
    border += 1;
    if (Math.min(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!) < LIGHT) continue;
    light += 1; histogram[grade[i]!]! += 1;
  }
  if (light < border * PLAIN_BORDER) return null;
  let at = 0;
  for (let seen = 0; at < 255; at += 1) { seen += histogram[at]!; if (seen >= light * 0.9) break; }
  const limit = Math.max(STEP_LEAST * 4, Math.min(STEP_MOST * 4, at * 1.6));
  let smooth = 0;
  for (let g = 0; g <= limit; g += 1) smooth += histogram[g]!;
  if (smooth < border * PLAIN_BORDER) return null;

  const edge = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (grade[i]! > limit) edge[i] = 1;
  // The backdrop passes no gap narrower than this, so a break in a thin outline lets nothing in.
  const clearance = Math.max(2, Math.round(Math.min(w, h) / 400)), tight = within(edge, w, h, clearance);
  const reached = new Uint8Array(n), stack: number[] = [];
  const seed = (i: number): void => { if (!tight[i] && Math.min(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!) >= LIGHT) stack.push(i); };
  for (let x = 0; x < w; x += 1) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y += 1) { seed(y * w); seed(y * w + w - 1); }
  // A whole run of the line at a time, leaving one seed for each run it opens above and below.
  for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
    if (reached[i]) continue;
    const from = i - i % w, to = from + w;
    let l = i, r = i + 1;
    while (l > from && !tight[l - 1] && !reached[l - 1]) l -= 1;
    while (r < to && !tight[r] && !reached[r]) r += 1;
    reached.fill(1, l, r);
    for (const next of [-w, w]) {
      if (from + next < 0 || from + next >= n) continue;
      let open = false;
      for (let j = l + next; j < r + next; j += 1) {
        const free = !tight[j] && !reached[j];
        if (free && !open) stack.push(j);
        open = free;
      }
    }
  }
  // Back up to the edges themselves.
  const near = within(reached, w, h, clearance);
  for (let i = 0; i < n; i += 1) if (!edge[i] && near[i]) reached[i] = 1;
  return { reached, grade, tight, clearance, limit };
}

/** Whether something else lies wholly inside the queued area, as lettering does on a label. Nothing floats in a gap. */
function hasPrint(queue: Int32Array, count: number, w: number, x0: number, x1: number, y0: number, y1: number): boolean {
  const bw = x1 - x0 + 3, bh = y1 - y0 + 3, plane = new Uint8Array(bw * bh), stack = new Int32Array(bw * bh);
  for (let k = 0; k < count; k += 1) { const i = queue[k]!, x = i % w; plane[((i - x) / w - y0 + 1) * bw + x - x0 + 1] = 1; }
  let head = 0, tail = 1;
  plane[0] = 1;
  while (head < tail) {
    const i = stack[head++]!, x = i % bw, y = (i - x) / bw;
    for (let ny = Math.max(0, y - 1); ny <= Math.min(bh - 1, y + 1); ny += 1) for (let nx = Math.max(0, x - 1); nx <= Math.min(bw - 1, x + 1); nx += 1) {
      const j = ny * bw + nx;
      if (!plane[j]) { plane[j] = 1; stack[tail++] = j; }
    }
  }
  return bw * bh - tail - count > count * 0.03;
}

/** Gives the outermost held pixels only the share of them that is the part, so no line of the old backdrop stays round it. */
function softenEdge(w: number, h: number, held: Uint8Array, hold: Uint8Array, off: Uint8Array): void {
  const full = hold.slice();
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = y * w + x;
    if (!full[i]) continue;
    let open = false, most = 0;
    for (const j of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) if (!full[j] && !held[j]) open = true; else if (off[j]! > most) most = off[j]!;
    if (!open || most <= off[i]!) continue;
    hold[i] = Math.round(255 * Math.min(1, off[i]! / most));
  }
}

/** Holds the thin strip between a held part and the product, where the matte's outline ran through the product itself. */
function closeSeams(w: number, h: number, held: Uint8Array, hold: Uint8Array, state: Uint8Array, reach: number): void {
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < solid.length; i += 1) if (held[i] || hold[i]) solid[i] = 1;
  const near = within(solid, w, h, reach), beyond = solid;
  for (let i = 0; i < beyond.length; i += 1) beyond[i] = near[i] ? 0 : 1;
  const open = within(beyond, w, h, reach), byHeld = within(held, w, h, 2 * reach), byHold = within(hold, w, h, 2 * reach);
  for (let i = 0; i < beyond.length; i += 1) if (!held[i] && !hold[i] && !state[i] && !open[i] && byHeld[i] && byHold[i]) hold[i] = 255;
}

/** The part of the photo that holds everything the backdrop does not reach, with a ring of reached backdrop round it. */
interface Region {
  readonly w: number; readonly h: number; readonly left: number; readonly top: number;
  readonly rgba: Uint8Array; readonly subject: Uint8Array; readonly reached: Uint8Array; readonly grade: Uint8Array; readonly tight: Uint8Array;
}

function cropToUnreached(w: number, h: number, rgba: Uint8Array, subject: Uint8Array, { reached, grade, tight, clearance }: Reach): Region | null {
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let l = 0, r = w - 1;
    while (l < w && reached[row + l] && subject[row + l]! < 128) l += 1;
    if (l === w) continue;
    while (reached[row + r] && subject[row + r]! < 128) r -= 1;
    if (l < x0) x0 = l; if (r > x1) x1 = r; if (y < y0) y0 = y; y1 = y;
  }
  if (x1 < 0) return null;
  // Wider than any walk below. The corner keeps to whole blocks of four.
  const ring = 4 * clearance + 16, left = Math.max(0, x0 - ring) & ~3, top = Math.max(0, y0 - ring) & ~3;
  const cw = Math.min(w, x1 + ring) - left, ch = Math.min(h, y1 + ring) - top;
  const cut = (plane: Uint8Array, size: number): Uint8Array => {
    const out = new Uint8Array(cw * ch * size);
    for (let y = 0; y < ch; y += 1) { const from = ((top + y) * w + left) * size; out.set(plane.subarray(from, from + cw * size), y * cw * size); }
    return out;
  };
  return { w: cw, h: ch, left, top, rgba: cut(rgba, 4), subject: cut(subject, 1), reached: cut(reached, 1), grade: cut(grade, 1), tight: cut(tight, 1) };
}

/**
 * The least of each pixel a background replacement must keep as product, given the product's share it would keep: the
 * parts it would paint over although the backdrop does not reach them, and the inside of what it keeps already, so a
 * finer matte made later cannot decide otherwise. Null where the photo's border is not one smooth light surface, and
 * `unsure` where too much of the photo is neither backdrop nor a part, so painting would erase product.
 */
export function leastProduct(w: number, h: number, rgba: Uint8Array, subject: Uint8Array): Uint8Array | 'unsure' | null {
  const n = w * h;
  if (w < 48 || h < 48 || rgba.length !== n * 4 || subject.length !== n) return null;
  const reach = reachBackdrop(w, h, rgba), region = reach && cropToUnreached(w, h, rgba, subject, reach);
  if (!region) return null;
  const hold = findPaintedParts(region, fillBackdrop(rgba, reach.reached, w, h), reach, Math.min(w, h), n);
  if (!hold) return 'unsure';
  const outside = new Uint8Array(hold.length), least = new Uint8Array(n);
  for (let i = 0; i < outside.length; i += 1) if (region.subject[i]! < 128 && !hold[i]) outside[i] = 1;
  // Beside a held part the matte's soft outline lies inside the product, where nothing may show through.
  const rim = within(outside, region.w, region.h, 2), beside = hold.includes(255) ? within(hold, region.w, region.h, 8) : null;
  for (let i = 0; i < outside.length; i += 1) if (!rim[i]) hold[i] = beside?.[i] ? 255 : Math.max(hold[i]!, region.subject[i]!);
  for (let y = 0; y < region.h; y += 1) least.set(hold.subarray(y * region.w, (y + 1) * region.w), (region.top + y) * w + region.left);
  return least;
}

/** The parts of the region that its `subject` leaves to the background although the backdrop does not reach them; null where unsure. */
function findPaintedParts({ w, h, left, top, rgba, subject, reached, grade, tight }: Region, backdrop: ReachedBackdrop, { clearance, limit }: Reach, side: number, area: number): Uint8Array | null {
  const n = w * h, at = new Float32Array(3), held = new Uint8Array(n), unheld = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (subject[i]! >= 128) held[i] = 1; else unheld[i] = 1;
  const FREE = 1, SHADE = 2, FACE = 3, OPEN = 4;
  const state = new Uint8Array(n), queue = new Int32Array(n);
  for (let i = 0; i < n; i += 1) if (reached[i]) state[i] = FREE;
  const around = (i: number, visit: (j: number) => void): void => { const x = i % w; if (x > 0) visit(i - 1); if (x + 1 < w) visit(i + 1); if (i >= w) visit(i - w); if (i + w < n) visit(i + w); };
  let head = 0, tail = 0;
  // How far each unreached pixel stands off the backdrop, and the most that anything near it does.
  const off = new Uint8Array(n), block = 4, bw = Math.ceil(w / block), bh = Math.ceil(h / block), peak = new Uint8Array(bw * bh);
  // Nothing below looks deeper into the product than this.
  const looked = within(unheld, w, h, 16);
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) if (!state[i] && looked[i]) {
    const b = (y >> 2) * bw + (x >> 2);
    backdropAt(backdrop, left + x, top + y, at);
    off[i] = Math.min(255, Math.round(Math.max(Math.abs(rgba[i * 4]! - at[0]!), Math.abs(rgba[i * 4 + 1]! - at[1]!), Math.abs(rgba[i * 4 + 2]! - at[2]!))));
    if (off[i]! > peak[b]!) peak[b] = off[i]!;
  }
  const contrast = (x: number, y: number): number => {
    const bx = x >> 2, by = y >> 2; let most = 0;
    for (let v = Math.max(0, by - 2); v <= Math.min(bh - 1, by + 2); v += 1) for (let u = Math.max(0, bx - 2); u <= Math.min(bw - 1, bx + 2); u += 1) if (peak[v * bw + u]! > most) most = peak[v * bw + u]!;
    return most;
  };
  /** Whether the first `count` queued pixels show the backdrop itself through the product: its colour, evenly, or a little more light. */
  const isOpening = (count: number): boolean => {
    const sum = [0, 0, 0], square = [0, 0, 0];
    for (let k = 0; k < count; k += 1) {
      const i = queue[k]!, x = i % w;
      backdropAt(backdrop, left + x, top + (i - x) / w, at);
      for (let c = 0; c < 3; c += 1) { const v = rgba[i * 4 + c]! - at[c]!; sum[c]! += v; square[c]! += v * v; }
    }
    const mean = sum.map(v => v / count), low = Math.min(...mean), high = Math.max(...mean);
    return low >= -3 && high <= 7.5 && high - low <= 3 && square.every((v, c) => v / count - mean[c]! ** 2 <= 3.6 ** 2);
  };
  const isSteep = (i: number, x: number, y: number): boolean => grade[i]! > Math.max(8, limit) + 0.4 * contrast(x, y);
  /** Whether a pixel can be the backdrop in shadow: every channel darker, nearly alike. Light off a warm backdrop turns warmer as it fades. */
  const isShaded = (i: number, x: number, y: number): boolean => {
    backdropAt(backdrop, left + x, top + y, at);
    let low = 9, high = 0;
    for (let c = 0; c < 3; c += 1) { const v = LINEAR[rgba[i * 4 + c]!]! / Math.max(0.05, LINEAR[Math.round(at[c]!)]!); if (v < low) low = v; if (v > high) high = v; }
    const lost = Math.max(0, 1 - high), warm = rgba[i * 4]! >= rgba[i * 4 + 1]! && rgba[i * 4 + 1]! >= rgba[i * 4 + 2]!;
    return low >= 0.12 && high <= 1.03 && (high - low) / high <= (warm ? Math.min(0.5, 0.08 + 1.3 * lost) : Math.min(0.26, 0.06 + 0.65 * lost));
  };
  // Shadow spreads from the backdrop over steps that are not steep for how dark it gets.
  const shade = (i: number): void => {
    if (state[i] || held[i] || grade[i]! > 40) return;
    const x = i % w, y = (i - x) / w;
    if (isSteep(i, x, y)) return;
    if (!isShaded(i, x, y)) return;
    state[i] = SHADE; queue[tail++] = i;
  };
  const wide = Math.max(60, area * 0.0002), tried = new Uint8Array(n);
  const gaps: { from: number; x0: number; x1: number; y0: number; y1: number }[] = [];
  const faces: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const drop = Math.max(6, limit), inside = new Uint8Array(n);
  /**
   * How the first `count` queued pixels end. Shadow meets the backdrop softly; an area with an outline of its own towards
   * the backdrop, or a thin dark line of the product, is a pale part. `inside` marks the area.
   */
  const isPart = (count: number, apart: boolean): boolean => {
    // A smooth area ends short of its own outline, so its walk is longer.
    const beyond = apart ? 2 * clearance + 8 : clearance + 5;
    let soft = 0, sharp = 0, lined = 0, contact = 0;
    for (let k = 0; k < count; k += 1) {
      const i = queue[k]!, x = i % w, y = (i - x) / w;
      for (let side = 0; side < 4; side += 1) {
        const dx = side === 0 ? -1 : side === 1 ? 1 : 0, dy = side === 2 ? -1 : side === 3 ? 1 : 0, d = dy * w + dx;
        const most = Math.min(beyond, side === 0 ? x : side === 1 ? w - 1 - x : side === 2 ? y : h - 1 - y);
        if (most < 1 || inside[i + d]) continue;
        if (held[i + d] || apart && state[i + d] === FACE) contact += 1;
        let through = false;
        for (let m = 1, q = i + d; m <= most; m += 1, q += d) {
          if (held[q]) { through = true; continue; }
          if (!state[q] || state[q] === FACE) continue;
          if (m === 1) { if (apart && isSteep(i, x, y)) sharp += 1; else soft += 1; break; }
          if (off[q]! * 2 <= off[i]! && off[q]! + drop <= off[i]!) { if (through) lined += 1; else sharp += 1; break; }
          if (apart && !through && !inside[q] && off[q]! * 1.5 > off[i]!) { soft += 1; break; }
        }
      }
    }
    if (apart) return sharp + lined >= soft || contact > 2 * soft;
    return contact >= 20 && sharp > SHARP * (soft + sharp) || sharp + lined > 60 && sharp + lined > 2 * soft;
  };
  /** {@link isPart} for an area that is not one already found to be shadow. */
  const standsOut = (count: number): boolean => {
    for (let k = 0; k < count; k += 1) inside[queue[k]!] = 1;
    const part = isPart(count, true);
    for (let k = 0; k < count; k += 1) inside[queue[k]!] = 0;
    return part;
  };
  /** Smooth areas with an edge all round: `gaps`, those that show the backdrop; otherwise all that are left, faces of the product. */
  const settle = (onlyGaps: boolean): void => {
    tried.fill(0);
    for (let s = 0; s < n; s += 1) {
      if (state[s] || held[s] || tried[s] || tight[s]) continue;
      head = 0; tail = 0; queue[tail++] = s; tried[s] = 1;
      let x0 = w, x1 = 0, y0 = h, y1 = 0;
      while (head < tail) {
        const i = queue[head++]!, x = i % w, y = (i - x) / w;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        around(i, j => { if (!state[j] && !held[j] && !tried[j] && !tight[j]) { tried[j] = 1; queue[tail++] = j; } });
      }
      if (tail < wide) continue;
      if (onlyGaps) {
        if (!isOpening(tail) || hasPrint(queue, tail, w, x0, x1, y0, y1)) continue;
        for (let k = 0; k < tail; k += 1) state[queue[k]!] = OPEN;
        gaps.push({ from: s, x0, x1, y0, y1 });
      } else {
        const shadow = !standsOut(tail);
        for (let k = 0; k < tail; k += 1) { state[queue[k]!] = shadow ? SHADE : FACE; }
        if (!shadow) faces.push({ x0, x1, y0, y1 });
      }
    }
  };
  settle(true);
  head = 0; tail = 0;
  for (let i = 0; i < n; i += 1) if (state[i] === FREE || state[i] === OPEN) around(i, shade);
  while (head < tail) around(queue[head++]!, shade);
  const seen = new Uint8Array(n);
  for (let s = 0; s < n; s += 1) if (state[s] === SHADE && !seen[s]) {
    head = 0; tail = 0; queue[tail++] = s; seen[s] = 1;
    while (head < tail) around(queue[head++]!, j => { if (state[j] === SHADE && !seen[j]) { seen[j] = 1; queue[tail++] = j; } });
    for (let k = 0; k < tail; k += 1) inside[queue[k]!] = 1;
    const part = isPart(tail, false);
    for (let k = 0; k < tail; k += 1) inside[queue[k]!] = 0;
    if (!part) continue;
    // The backdrop's own colour between two dark parts is a gap, whatever its edges look like.
    const open = isOpening(tail);
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (let k = 0; k < tail; k += 1) {
      const i = queue[k]!, x = i % w, y = (i - x) / w;
      state[i] = open ? OPEN : FACE;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (!open) faces.push({ x0, x1, y0, y1 });
  }

  settle(false);
  // The middle of a letter printed on a face is that face.
  for (const { from, ...gap } of gaps) if (faces.some(face => gap.x0 > face.x0 && gap.x1 < face.x1 && gap.y0 > face.y0 && gap.y1 < face.y1)) {
    head = 0; tail = 0; queue[tail++] = from; state[from] = FACE;
    while (head < tail) around(queue[head++]!, j => { if (state[j] === OPEN) { state[j] = FACE; queue[tail++] = j; } });
  }

  // Marks: what is left and stands off the backdrop, clear of the matte's own soft outline.
  const outline = Math.max(3, Math.round(side / 400)), core = new Uint8Array(n), hold = new Uint8Array(n);
  const byHeld = within(held, w, h, outline);
  const small = side / 50, specks: { x0: number; x1: number; y0: number; y1: number; marked: number }[] = [];
  tried.fill(0);
  for (let s = 0; s < n; s += 1) {
    if (state[s] === FACE) { core[s] = 1; continue; }
    if (state[s] || held[s] || tried[s] || off[s]! < FACE_TONE) continue;
    head = 0; tail = 0; queue[tail++] = s; tried[s] = 1;
    let clear = 0, strong = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    while (head < tail) {
      const i = queue[head++]!, x = i % w, y = (i - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (!byHeld[i]) { clear += 1; if (off[i]! >= MARK_TONE) strong += 1; }
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny += 1) for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx += 1) {
        const j = ny * w + nx;
        if (!state[j] && !held[j] && !tried[j] && off[j]! >= FACE_TONE) { tried[j] = 1; queue[tail++] = j; }
      }
    }
    // Mostly within the outline it is the outline, and the contact shadow in it.
    if (strong < 6 && clear < wide || tail < 12 || clear < tail * 0.3) continue;
    // Lettering and lines are nearly all edge. Anything softer must end like a part: glow, tinted shadow and loose hair do not.
    let steep = 0;
    for (let k = 0; k < tail; k += 1) { const i = queue[k]!, x = i % w; if (isSteep(i, x, (i - x) / w)) steep += 1; }
    if (steep < tail * 0.45 && (clear < wide || !standsOut(tail))) continue;
    let marked = 0;
    for (let k = 0; k < tail; k += 1) if (!byHeld[queue[k]!]) { core[queue[k]!] = 1; marked += 1; }
    if (Math.max(x1 - x0, y1 - y0) < small) specks.push({ x0, x1, y0, y1, marked });
  }
  // Lettering and lines come in company. A lone speck is dust on the backdrop.
  const alone = specks.filter(({ x0, x1, y0, y1, marked }) => {
    const reach = 3 * Math.max(x1 - x0, y1 - y0) + outline;
    let count = 0;
    for (let y = Math.max(0, y0 - reach); y <= Math.min(h - 1, y1 + reach); y += 1) for (let x = Math.max(0, x0 - reach); x <= Math.min(w - 1, x1 + reach); x += 1) if (held[y * w + x] || core[y * w + x]) count += 1;
    return count <= marked;
  });
  for (const { x0, x1, y0, y1 } of alone) for (let y = y0; y <= y1; y += 1) core.fill(0, y * w + x0, y * w + x1 + 1);
  const byCore = within(core, w, h, Math.max(outline, clearance) + 2);
  let any = false;
  for (let i = 0; i < n; i += 1) if (core[i] || !held[i] && !state[i] && byCore[i] && off[i]! >= FACE_TONE) { hold[i] = 255; any = true; }
  if (any) closeSeams(w, h, held, hold, state, outline + 2);
  if (any) softenEdge(w, h, held, hold, off);
  // What is left over and broad: hair, a glare or a pale part that runs into the backdrop.
  const settled = new Uint8Array(n);
  let product = 0, broad = 0;
  for (let i = 0; i < n; i += 1) { if (held[i] || hold[i]) product += 1; if (held[i] || hold[i] || state[i] || off[i]! < PLAIN_TONE) settled[i] = 1; }
  const shallow = within(settled, w, h, outline + 1);
  for (let i = 0; i < n; i += 1) if (!shallow[i]) broad += 1;
  return broad > product * UNSURE ? null : hold;
}
