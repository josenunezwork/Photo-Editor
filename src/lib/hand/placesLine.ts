import type { HandPhoto, HandPoint } from './snapPath';
import { findScratches } from './placesScratch';
import type { OfferedPlace } from './placesStain';

/**
 * Thin lines anywhere in the photo: a place that differs the same way from both sides, while its two sides are alike. Such
 * places hang together as long thin pieces; pieces that go on in each other's direction are one line that something hides.
 */
interface Piece { readonly path: readonly HandPoint[]; readonly long: number; /** How it differs from what lies beside it, and its own color. */ readonly step: readonly number[]; readonly color: readonly number[]; readonly strong: number }

/** Directions looked along, and how far off the two sides lie, in pixels of a picture 1000 long. */
const WAYS = [[1, 0], [1, 1], [0, 1], [-1, 1]] as const, SIDES = [2, 4, 8] as const;

function thinPieces(photo: HandPhoto): Piece[] {
  const { width: w, height: h, data } = photo, n = w * h, eye = new Float32Array(n * 3), show = new Float32Array(n);
  for (let i = 0; i < n; i += 1) for (let c = 0; c < 3; c += 1) eye[i * 3 + c] = data[i * 4 + c]! / 255;
  for (const side of SIDES) for (const [dx, dy] of WAYS) {
    const k = dx && dy ? Math.max(1, Math.round(side * 0.75)) : side, off = (dy * k * -1) * 1 + (dx * k) * w, margin = side + 2, along = dy * w + dx;
    for (let y = margin; y < h - margin; y += 1) for (let x = margin; x < w - margin; x += 1) {
      const i = y * w + x;
      let ca = 0, cb = 0, ab = 0, same = 0;
      for (let c = 0; c < 3; c += 1) {
        const m = (eye[(i - along) * 3 + c]! + 2 * eye[i * 3 + c]! + eye[(i + along) * 3 + c]!) / 4, a = (eye[(i + off - along) * 3 + c]! + 2 * eye[(i + off) * 3 + c]! + eye[(i + off + along) * 3 + c]!) / 4, b = (eye[(i - off - along) * 3 + c]! + 2 * eye[(i - off) * 3 + c]! + eye[(i - off + along) * 3 + c]!) / 4, u = m - a, v = m - b;
        ca += u * u; cb += v * v; ab += (a - b) ** 2; same += u * v;
      }
      if (same <= 0) continue;
      const v = Math.sqrt(Math.min(ca, cb)) - 0.8 * Math.sqrt(ab);
      if (v > show[i]!) show[i] = v;
    }
  }
  // How much it takes to stand out here: grain and foliage make thin places too.
  const some = Float32Array.from({ length: 4000 }, (_, i) => show[Math.floor(i * n / 4000)]!).sort(), high = Math.max(0.05, 3 * some[Math.floor(4000 * 0.8)]!), low = high * 0.5;
  const mark = new Int32Array(n), pieces: Piece[] = [];
  let name = 0;
  for (let at = 0; at < n; at += 1) {
    if (mark[at] || show[at]! < high) continue;
    name += 1;
    const cells = [at];
    mark[at] = name;
    for (let q = 0; q < cells.length; q += 1) { const i = cells[q]!, x = i % w; for (let j = -1; j <= 1; j += 1) for (let k = -1; k <= 1; k += 1) { const t = i + j * w + k; if (x + k >= 0 && x + k < w && t >= 0 && t < n && !mark[t] && show[t]! > low) { mark[t] = name; cells.push(t); } } }
    if (cells.length < 12) continue;
    // The longest way through the piece: from anywhere to the farthest cell, and from there to the farthest again.
    const far = (from: number, back?: Map<number, number>): number => { const seen = new Set([from]), list = [from]; for (let q = 0; q < list.length; q += 1) { const i = list[q]!; for (const t of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) if (mark[t] === name && !seen.has(t)) { seen.add(t); back?.set(t, i); list.push(t); } } return list.at(-1)!; };
    const a = far(at), back = new Map<number, number>(), whole: number[] = [];
    for (let i: number | undefined = far(a, back); i !== undefined; i = back.get(i)) whole.push(i);
    if (whole.length < 12 || cells.length > whole.length * 14) continue;
    for (const way of cutAtCorners(whole, w)) if (way.length >= 12) pieces.push(pieceOf(way, name));
  }
  return pieces;

  function pieceOf(way: readonly number[], name: number): Piece {
    const every = Math.max(4, Math.round(way.length / 40)), path: HandPoint[] = [];
    for (let i = 0; i < way.length; i += every) { let sx = 0, sy = 0, m = 0; for (let k = Math.max(0, i - 3); k <= Math.min(way.length - 1, i + 3); k += 1) { sx += way[k]! % w; sy += Math.floor(way[k]! / w); m += 1; } path.push({ x: sx / m + 0.5, y: sy / m + 0.5 }); }
    const end = way.at(-1)!; path.push({ x: end % w + 0.5, y: Math.floor(end / w) + 0.5 });
    const color = [0, 0, 0], strong = way.reduce((s, i) => s + show[i]!, 0) / way.length;
    for (const i of way) for (let c = 0; c < 3; c += 1) color[c]! += eye[i * 3 + c]! / way.length;
    const around = [0, 0, 0]; let m = 0;
    for (const p of path) for (const [dx, dy] of [[12, 0], [-12, 0], [0, 12], [0, -12]] as const) { const x = Math.floor(p.x + dx), y = Math.floor(p.y + dy); if (x < 0 || y < 0 || x >= w || y >= h || mark[y * w + x] === name) continue; m += 1; for (let c = 0; c < 3; c += 1) around[c]! += eye[(y * w + x) * 3 + c]!; }
    return { path, long: way.length, step: color.map((v, c) => v - around[c]! / (m || 1)), color, strong };
  }
}

/** Where a way turns by more than a cable does in so short a run, in pixels of a picture 1000 long, one line ends and another begins. */
const ARM = 14, CORNER = Math.cos(40 * Math.PI / 180);
/** A way cut at its corners: a cable and the dark line under the thing it comes out of touch, and are two. */
function cutAtCorners(way: readonly number[], w: number): number[][] {
  const parts: number[][] = [];
  let from = 0, sharp = CORNER, at = -1;
  for (let i = ARM; i <= way.length; i += 1) {
    const [a, b, c] = [way[i - ARM]!, way[i]!, way[i + ARM]!].map((v) => ({ x: v % w, y: Math.floor(v / w) }));
    const [ux, uy, vx, vy] = i + ARM < way.length ? [b!.x - a!.x, b!.y - a!.y, c!.x - b!.x, c!.y - b!.y] : [1, 0, 1, 0], turn = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
    if (turn < sharp) { sharp = turn; at = i; } else if (at >= 0 && (turn > CORNER || i - at > ARM)) { parts.push(way.slice(from, at)); from = at; sharp = CORNER; at = -1; }
  }
  return [...parts, way.slice(from)];
}

const flip = (p: Piece): Piece => ({ ...p, path: [...p.path].reverse() });
/** Direction in which a piece leaves its last point. */
function leaving(path: readonly HandPoint[]): HandPoint { const b = path.at(-1)!; let a = path[0]!; for (let i = path.length - 2; i >= 0; i -= 1) if (Math.hypot(path[i]!.x - b.x, path[i]!.y - b.y) > 14) { a = path[i]!; break; } const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; }
/** How well `b` goes on where `a` ends: 1 when it lies right on its way and looks the same, 0 when not at all. */
function goesOn(a: Piece, b: Piece, most: number): number {
  const p = a.path.at(-1)!, q = b.path[0]!, dx = q.x - p.x, dy = q.y - p.y, gap = Math.hypot(dx, dy);
  if (gap > most) return 0;
  const out = leaving(a.path), into = leaving([...b.path].reverse()), l = gap || 1, t1 = gap < 5 ? 1 : (out.x * dx + out.y * dy) / l, t2 = gap < 5 ? 1 : -(into.x * dx + into.y * dy) / l, turn = -(out.x * into.x + out.y * into.y), alike = Math.hypot(...a.color.map((v, c) => v - b.color[c]!)), stepped = a.step.reduce((s, v, c) => s + v * b.step[c]!, 0) / (Math.hypot(...a.step) * Math.hypot(...b.step) || 1);
  if (t1 < 0.75 || t2 < 0.75 || turn < (gap < 5 ? CORNER : 0.45) || stepped < 0.5) return 0;
  return t1 * t2 * Math.exp(-((alike / 0.22) ** 2)) * Math.exp(-gap / most / 1.5);
}

/** Pieces that go on in each other's direction within `most`, joined into lines; `own` is how much of a line was seen. */
function joined(pieces: readonly Piece[], reach: (own: number) => number, count: number): (Piece & { readonly own: number })[] {
  const left = [...pieces].sort((a, b) => b.long * b.strong - a.long * a.strong), lines: (Piece & { readonly own: number })[] = [];
  while (left.length && lines.length < count) {
    let line = left.shift()!, own = line.long;
    for (let round = 0; round < 60; round += 1) {
      let best = 0, pick = -1, turned: Piece | null = null, front = false;
      left.forEach((one, i) => { for (const side of [false, true]) { const from = side ? flip(line) : line; for (const to of [one, flip(one)]) { const v = goesOn(from, to, reach(own)); if (v > best) { best = v; pick = i; turned = to; front = side; } } } });
      if (pick < 0 || best < 0.3) break;
      const next = turned as unknown as Piece, from = front ? flip(line) : line, all = from.long + next.long;
      left.splice(pick, 1); own += next.long;
      line = { path: [...from.path, ...next.path], long: all, strong: (from.strong * from.long + next.strong * next.long) / all, color: from.color.map((v, c) => (v * from.long + next.color[c]! * next.long) / all), step: from.step.map((v, c) => (v * from.long + next.step[c]! * next.long) / all) };
    }
    lines.push({ ...line, own });
  }
  return lines;
}

/** Two lines closer than this, in pixels of a picture 1000 long, are one. */
const BESIDE = 9;
/** Threads of a cloth and boards of a table lie in rows, a scratch lies alone: with two more within this distance a line counts for less. */
const ROW = 45, IN_ROWS = 0.4;
/** A line that stops just before the border of the photo runs out of it: nothing can be measured so close to it. */
const BORDER = 0.03;
function outOf({ width: w, height: h }: HandPhoto, line: readonly HandPoint[]): readonly HandPoint[] {
  const near = BORDER * Math.max(w, h), end = line.at(-1)!, { x, y } = leaving(line), far = Math.min(x > 0 ? (w - end.x) / x : x < 0 ? -end.x / x : Infinity, y > 0 ? (h - end.y) / y : y < 0 ? -end.y / y : Infinity);
  return far < near ? [...line, { x: end.x + x * (far + 0.01 * near), y: end.y + y * (far + 0.01 * near) }] : line;
}

/** Long thin lines that do not belong: scratches, cables, hairs, ropes. The longest and clearest first. */
export function findThinLines(photo: HandPhoto): OfferedPlace[] {
  const long = Math.max(photo.width, photo.height), pieced = joined(thinPieces(photo), (own) => Math.min(0.14 * long, 12 + 0.6 * own), 30).filter((line) => line.own > 0.08 * long).map((line) => ({ outline: line.path, soft: 0, score: line.own / long * Math.min(1, line.strong / 0.12) }));
  // Bends come from the pieces, faint ones from the scratches. A cable is seen along both its sides, too: of lines that lie beside each other the best one stays.
  const kept: OfferedPlace[] = [];
  const near = (p: HandPoint, line: readonly HandPoint[]) => Math.sqrt(line.reduce((least, q) => Math.min(least, (p.x - q.x) ** 2 + (p.y - q.y) ** 2), Infinity));
  const all = [...pieced, ...findScratches(photo)], rows = all.map((one) => {
    const some = one.outline.filter((_, i) => i % 4 === 0), alike = all.filter((other) => other !== one && some.filter((p) => { const d = near(p, other.outline); return d > BESIDE && d < ROW; }).length > 0.5 * some.length);
    return alike.length < 2 ? one : { ...one, score: one.score * IN_ROWS };
  });
  for (const one of rows.sort((a, b) => b.score - a.score)) if (kept.every((other) => one.outline.filter((p) => other.outline.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < BESIDE)).length < 0.5 * one.outline.length)) kept.push(one);
  return kept.map((line) => ({ ...line, outline: outOf(photo, [...outOf(photo, line.outline)].reverse()) }));
}

/** How far off, and how unlike in its bends, a line may be and still be the one that was meant, as shares of the photo's longer side. */
const ASIDE = 0.09, BENT = 0.014, SAMPLES = 24;

/**
 * The thin line that a rough path was meant for though it lies beside it. Programs often read a whole line off by the same
 * step to one side, and then its bends still tell which line it is.
 */
export function lineBeside(photo: HandPhoto, path: readonly HandPoint[], long: number): readonly HandPoint[] | null {
  const at = (line: readonly HandPoint[], share: number): HandPoint => { const i = share * (line.length - 1), k = Math.min(line.length - 2, Math.floor(i)), a = line[k]!, b = line[k + 1]!; return { x: a.x + (b.x - a.x) * (i - k), y: a.y + (b.y - a.y) * (i - k) }; };
  const asked = Array.from({ length: SAMPLES }, (_, i) => at(path, i / (SAMPLES - 1)));
  let best: readonly HandPoint[] | null = null, least = Infinity;
  for (const { outline } of findThinLines(photo)) {
    const all = Array.from({ length: outline.length * 4 }, (_, i) => at(outline, i / (outline.length * 4 - 1)));
    let dx = 0, dy = 0, off = Infinity;
    for (let round = 0; round < 12; round += 1) {
      const near = asked.map((p) => all.reduce((n, q) => (Math.hypot(q.x - p.x - dx, q.y - p.y - dy) < Math.hypot(n.x - p.x - dx, n.y - p.y - dy) ? q : n)));
      off = near.reduce((sum, q, i) => sum + Math.hypot(q.x - asked[i]!.x - dx, q.y - asked[i]!.y - dy), 0) / SAMPLES;
      dx = near.reduce((sum, q, i) => sum + q.x - asked[i]!.x, 0) / SAMPLES; dy = near.reduce((sum, q, i) => sum + q.y - asked[i]!.y, 0) / SAMPLES;
    }
    // A short straight piece fits a part of any path: the line has to go along most of it.
    const [a, b] = [outline[0]!, outline.at(-1)!], [p, q] = [asked[0]!, asked.at(-1)!], long2 = Math.hypot(b.x - a.x, b.y - a.y), rate = off + 0.15 * Math.hypot(dx, dy);
    if (Math.hypot(dx, dy) < ASIDE * long && off < BENT * long && long2 > 0.7 * Math.hypot(q.x - p.x, q.y - p.y) && rate < least) { least = rate; best = outline; }
  }
  return best;
}
