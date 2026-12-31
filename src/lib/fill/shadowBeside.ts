/**
 * The shadow of a thing that its mark left out. Shadow is the ground with a share of its light missing: nearly the same
 * share of all three colors, most where it touches the thing, and less and less from there on until nothing is missing.
 * What ends at an edge instead is another thing, or its shadow; what goes on to the end of what is seen is the ground.
 *
 * `softFade` follows a fade over calm ground too, but takes every slow change of light for one: around a whole thing that
 * is half the wall. Here each stretch of the mark's rim is held against the ground right there.
 */

/** Light is held against light as logarithms, so that a share of it is the same step in a dark place and in a bright one. */
const LOG = Float32Array.from({ length: 256 }, (_, v) => Math.log((v / 255) ** 2.2 + 0.004));
/** A step across two cells that is an edge. */
const HARD = 0.3;
/** So much light is missing where a shadow begins, or so many times what the ground varies by itself. */
const DARK = 0.12, CLEARLY = 7;
/** It can no longer be seen where so much is missing, or that share of its most, or as much as the ground varies. */
const SEEN = 0.02, FAINT = 0.12, BARELY = 1.1;
/** On its way out it may come back by so much, by the grain of the ground. */
const GRAIN = 0.02;
/** The three colors miss the same share, to within so much of it. */
const ALIKE = 0.3;
/** So much of its outline may lie at an edge or where the ground is not known, and so much at something darker or of another color. */
const HELD = 0.4, DARKER = 0.2;
/** One larger than so much of the hole has to stand out more and end more softly: so many times as much, and with that share of such an outline. */
const LARGE = 0.15, MORE = 1.4, LESS = 0.6;
/** The ground is told from so far around, in shares of the hole's length; the shadow is no larger than that share of the hole. */
const AROUND = 0.42, MOST = 0.4, LEAST = 0.006;
/** A thing stands on its shadow: it begins beside the lower part of the mark, from this share of its height on. */
const FOOT = 0.8;
/** So many cells beside the mark still show some of the thing; and so many clean cells go with the shadow. */
const RIM = 1, MARGIN = 2;
/**
 * It touches the mark over so many cells. Inside of the mark it goes on to its thing: so deep in it is hardly brighter, if
 * it is there yet beside so much of the rim, and the thing begins no deeper than that. A mark with more shade in it than that holds its shadow already.
 */
const TOUCHES = 8, DEEP = 3, HARDLY_BRIGHTER = 0.75, THERE = 0.25, DEEPEST = 7;
/** Darker than that is a dark thing, not shade. */
const BLACK = 1.6;
/** The rim is looked at every so many cells, and the ground at no more than so many. */
const STRETCH = 5, LOOKED = 260;

/** An even slope of light through the cells of `list`; those that lie off it count less with each round, darker ones the least. */
function slopeOf(light: Float32Array, list: readonly number[], w: number, mx: number, my: number, s: number): { readonly at: (q: number) => number; readonly spread: number } {
  let a = 0, b = 0, c = 0, spread = Infinity;
  const at = (q: number): number => a + b * ((q % w) - mx) / s + c * (Math.floor(q / w) - my) / s, offs = new Float32Array(list.length);
  for (let round = 0; round < 8; round += 1) {
    let n = 1e-9, x1 = 0, y1 = 0, xx = 1e-6, xy = 0, yy = 1e-6, v1 = 0, vx = 0, vy = 0;
    for (const q of list) {
      const off = spread === Infinity ? 0 : (light[q]! - at(q)) / spread, k = 1 / (1 + (off < 0 ? 1.7 * off : off) ** 2) ** 2, x = ((q % w) - mx) / s, y = (Math.floor(q / w) - my) / s, v = light[q]!;
      n += k; x1 += k * x; y1 += k * y; xx += k * x * x; xy += k * x * y; yy += k * y * y; v1 += k * v; vx += k * v * x; vy += k * v * y;
    }
    const cxx = xx - x1 * x1 / n, cxy = xy - x1 * y1 / n, cyy = yy - y1 * y1 / n, cvx = vx - v1 * x1 / n, cvy = vy - v1 * y1 / n, det = cxx * cyy - cxy * cxy;
    if (det > 1e-9) { b = (cvx * cyy - cvy * cxy) / det; c = (cvy * cxx - cvx * cxy) / det; } else { b = 0; c = 0; }
    a = (v1 - b * x1 - c * y1) / n;
    list.forEach((q, k) => { offs[k] = Math.abs(light[q]! - at(q)); });
    offs.sort();
    spread = Math.max(0.008, 1.5 * offs[list.length >> 1]!);
  }
  return { at, spread };
}

/** The cells of the shadow beside `hole` in a small picture of the photo around it, or null when there is none to be told. Nothing is told of `closed` cells. `foot`: from which share of the mark's height on it may begin; 0 where a wall behind the thing may have it, too. `missing`: gets the light each of its cells lacks, three colors as steps of a logarithm. */
export function shadowBeside(rgba: ArrayLike<number>, w: number, h: number, hole: Uint8Array, closed?: Uint8Array, foot = FOOT, missing?: Float32Array): Uint8Array | null {
  const n = w * h, nears = new Array<readonly number[] | undefined>(n).fill(undefined), near = (q: number): readonly number[] => { const has = nears[q]; if (has) return has; const x = q % w, out: number[] = []; nears[q] = out; if (x > 0) out.push(q - 1); if (x < w - 1) out.push(q + 1); if (q >= w) out.push(q - w); if (q + w < n) out.push(q + w); return out; };
  // The light of every cell, evened out over its neighbors outside the hole.
  const light = [0, 1, 2].map((c) => {
    let from = Float32Array.from({ length: n }, (_, q) => LOG[Math.round(rgba[q * 4 + c]!)]!);
    for (let pass = 0; pass < 2; pass += 1) from = from.map((v, q) => { if (hole[q]) return v; let sum = v, count = 1; for (const p of near(q)) if (!hole[p]) { sum += from[p]!; count += 1; } return sum / count; });
    return from;
  });
  let x0 = w, x1 = 0, y0 = h, y1 = 0, size = 0;
  hole.forEach((is, q) => { if (is) { size += 1; const x = q % w, y = Math.floor(q / w); x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); } });
  if (size === 0) return null;
  const hard = new Uint8Array(n), far = new Float32Array(n).fill(Infinity), reach = Math.round(AROUND * Math.max(x1 - x0, y1 - y0));
  for (let q = 0; q < n; q += 1) {
    if (hole[q]) continue;
    if (closed?.[q]) { hard[q] = 1; continue; }
    const x = q % w, l = x > 0 ? q - 1 : q, r = x < w - 1 ? q + 1 : q, u = q >= w ? q - w : q, d = q + w < n ? q + w : q;
    if (light.some((plane) => (!hole[l] && !hole[r] && Math.abs(plane[l]! - plane[r]!) > HARD) || (!hole[u] && !hole[d] && Math.abs(plane[u]! - plane[d]!) > HARD))) hard[q] = 1;
  }
  let front: number[] = [];
  hole.forEach((is, q) => { if (is) { far[q] = 0; front.push(q); } });
  for (let d = 1; front.length && d <= reach; d += 1) { const next: number[] = []; for (const q of front) for (const p of near(q)) if (far[p] === Infinity) { far[p] = d; next.push(p); } front = next; }
  // How deep the cells lie in the hole, as far as that is asked.
  const deep = new Uint8Array(n);
  front = [];
  for (let q = 0; q < n; q += 1) if (hole[q] && near(q).some((p) => !hole[p])) { deep[q] = 1; front.push(q); }
  for (let d = 2; d <= DEEPEST + 1; d += 1) { const next: number[] = []; for (const q of front) for (const p of near(q)) if (hole[p] && !deep[p]) { deep[p] = d; next.push(p); } front = next; }
  /** The cell nearest to one beside the hole that lies `d` deep in it. */
  const inward = (q: number, d: number): number => {
    const x = q % w, y = Math.floor(q / w), side = d + RIM + 3;
    let at = -1, least = Infinity;
    for (let v = Math.max(0, y - side); v <= Math.min(h - 1, y + side); v += 1) for (let u = Math.max(0, x - side); u <= Math.min(w - 1, x + side); u += 1) { if (deep[v * w + u] !== d) continue; const apart = (u - x) ** 2 + (v - y) ** 2; if (apart < least) { least = apart; at = v * w + u; } }
    return at;
  };
  const all = new Uint8Array(n), asked = new Uint8Array(n);
  let isAny = false;
  for (let start = 0; start < n; start += 1) {
    if (far[start] !== RIM + 1 || hard[start] || asked[start] || Math.floor(start / w) < y0 + foot * (y1 - y0)) continue;
    const mx = start % w, my = Math.floor(start / w);
    for (let y = Math.max(0, my - STRETCH); y <= Math.min(h - 1, my + STRETCH); y += 1) for (let x = Math.max(0, mx - STRETCH); x <= Math.min(w - 1, mx + STRETCH); x += 1) if (far[y * w + x] === RIM + 1) asked[y * w + x] = 1;
    // The ground here: what can be reached over no edge.
    const own = new Uint8Array(n), piece = [start], isHere = (q: number): boolean => Math.max(Math.abs((q % w) - mx), Math.abs(Math.floor(q / w) - my)) <= reach;
    own[start] = 1;
    for (const q of piece) for (const p of near(q)) if (!own[p] && far[p]! > RIM && !hard[p] && isHere(p)) { own[p] = 1; piece.push(p); }
    if (piece.length < reach * reach * 0.3) continue;
    const some = Array.from({ length: Math.min(LOOKED, piece.length) }, (_, k) => piece[Math.floor((k * piece.length) / Math.min(LOOKED, piece.length))]!), slopes = light.map((plane) => slopeOf(plane, some, w, mx, my, reach));
    const varies = slopes.reduce((sum, { spread }) => sum + spread, 0) / 4.5, off = new Float32Array(n * 3), dark = new Float32Array(n);
    for (const q of piece) { for (let c = 0; c < 3; c += 1) off[q * 3 + c] = slopes[c]!.at(q) - light[c]![q]!; dark[q] = (off[q * 3]! + off[q * 3 + 1]! + off[q * 3 + 2]!) / 3; }
    const isShade = (q: number): boolean => { const d = dark[q]!, by = ALIKE * d + 0.02 + varies; return own[q] === 1 && Math.abs(off[q * 3]! - d) < by && Math.abs(off[q * 3 + 1]! - d) < by && Math.abs(off[q * 3 + 2]! - d) < by; };
    let seed = -1;
    for (const q of piece) if (far[q]! <= RIM + 2 && Math.floor(q / w) >= y0 + foot * (y1 - y0) && Math.max(Math.abs((q % w) - mx), Math.abs(Math.floor(q / w) - my)) <= 2 * STRETCH && isShade(q) && (seed < 0 || dark[q]! > dark[seed]!)) seed = q;
    if (seed < 0 || all[seed] || dark[seed]! < Math.max(DARK, CLEARLY * varies)) continue;
    const ends = Math.max(SEEN, BARELY * varies, FAINT * dark[seed]!), shade = [seed], taken = new Uint8Array(n);
    taken[seed] = 1;
    let outline = 1, held = 0, darker = 0;
    for (const q of shade) {
      for (const p of near(q)) {
        if (taken[p] || far[p]! <= RIM) continue;
        if (isShade(p) && dark[p]! > ends && (dark[p]! <= dark[q]! + GRAIN + varies || far[p]! <= RIM + 2)) { taken[p] = 1; shade.push(p); } else { outline += 1; if (!own[p]) held += 1; else if (dark[p]! > ends) darker += 1; }
      }
    }
    const isLarge = shade.length > LARGE * size, by = isLarge ? LESS : 1;
    if (shade.length < LEAST * size || shade.length > MOST * size || held > by * HELD * outline || darker > by * DARKER * outline || (isLarge && dark[seed]! < MORE * CLEARLY * varies)) continue;
    let inside = 0, beside = 0, there = 0;
    const depths: number[] = [];
    for (const q of shade) if (far[q]! <= RIM + 2) {
      let d = 0;
      // Step by step inwards while it is shade.
      for (let next = inward(q, 1); next >= 0; next = inward(q, d + 1)) {
        const missing = slopes.map((slope, c) => slope.at(next) - light[c]![next]!), m = (missing[0]! + missing[1]! + missing[2]!) / 3;
        if (m < 0 || m > BLACK || missing.some((one) => Math.abs(one - m) > ALIKE * m + 0.05 + varies)) break;
        d += 1;
        if (d === DEEP) { inside += m; beside += dark[q]!; there += 1; }
      }
      depths.push(d);
    }
    depths.sort((a, b) => a - b);
    if (depths.length < TOUCHES || (there >= THERE * depths.length && inside < HARDLY_BRIGHTER * beside) || depths[depths.length >> 1]! > DEEPEST) continue;
    for (const q of shade) { all[q] = 1; if (missing) for (let c = 0; c < 3; c += 1) missing[q * 3 + c] = Math.max(missing[q * 3 + c]!, off[q * 3 + c]!); }
    isAny = true;
  }
  if (!isAny) return null;
  // Up to the thing, and a little under it, the light lacks as much as beside there.
  if (missing) for (let round = 0; round < RIM + MARGIN; round += 1) {
    const has = (q: number): boolean => missing[q * 3]! > 0 || missing[q * 3 + 1]! > 0 || missing[q * 3 + 2]! > 0, more: (readonly [number, number[]])[] = [];
    for (let q = 0; q < n; q += 1) if (!has(q) && (hole[q] || far[q]! <= RIM)) { const beside = near(q).filter(has); if (beside.length) more.push([q, [0, 1, 2].map((c) => beside.reduce((sum, p) => sum + missing[p * 3 + c]!, 0) / beside.length)]); }
    for (const [q, mean] of more) mean.forEach((one, c) => { missing[q * 3 + c] = one; });
  }
  for (let round = 0; round < MARGIN; round += 1) { const rim: number[] = []; all.forEach((is, q) => { if (is) for (const p of near(q)) if (!hole[p] && !all[p] && !hard[p]) rim.push(p); }); for (const p of rim) all[p] = 1; }
  return all;
}
