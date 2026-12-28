import { readFootShadow } from './existingShadow';
import { eyeColor, type HandPhoto, type HandPoint } from './snapPath';
import { shrunk } from './patch';
import type { OfferedPlace } from './placesStain';

/** The line a thing stands on, and how sure it is. What stands on the ground is what is left where the ground, going on in nearly the same color from the border of the photo, does not reach. */
const LONG = 420;
/** How much the ground may change from one place to the next, tried from a rough carpet to a smooth wall, and how far it may get from its color at the border. */
const NEXT = [0.045, 0.03, 0.02, 0.014, 0.01, 0.007, 0.005], AWAY = 0.2;
/** So much of the foot must have plain ground under it. */
const CLEAR = 0.8;
/** How high the ends of a foot may lie above its lowest place, as a share of its width. */
const ROUND = 0.16;

export function findFeet(photo: HandPhoto): OfferedPlace[] {
  const k = Math.max(1, Math.max(photo.width, photo.height) / LONG), small = shrunk(photo, { x: 0, y: 0, w: photo.width, h: photo.height }, k), { width: w, height: h } = small, eye = new Float32Array(w * h * 3);
  interface FootCandidate { readonly place: OfferedPlace; readonly gridLine: readonly HandPoint[] }
  const found: FootCandidate[] = [];
  /** Valid whole-object component masks across flood levels (`size < 0.65` of frame) to catch upper rims/handles split at looser levels. */
  const bodies: Uint8Array[] = [];
  for (let i = 0; i < w * h; i += 1) eyeColor(small, i % w + 0.5, (i / w | 0) + 0.5, eye, i * 3);
  const apart = (a: number, b: number) => Math.hypot(eye[a * 3]! - eye[b * 3]!, eye[a * 3 + 1]! - eye[b * 3 + 1]!, eye[a * 3 + 2]! - eye[b * 3 + 2]!);
  const round = (i: number): number[] => { const x = i % w; return [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w].filter((q) => q >= 0 && q < w * h); };
  NEXT.forEach((most, level) => {
    const ground = new Uint8Array(w * h), from = new Int32Array(w * h), list: number[] = [];
    for (let y = Math.floor(h * 0.4); y < h; y += 1) for (const x of [0, w - 1]) list.push(y * w + x);
    for (let x = 0; x < w; x += 1) list.push((h - 1) * w + x);
    for (const i of list) { ground[i] = 1; from[i] = i; }
    for (let i = list.pop(); i !== undefined; i = list.pop()) for (const next of round(i)) if (!ground[next] && apart(next, i) < most && apart(next, from[i]!) < AWAY) { ground[next] = 1; from[next] = from[i]!; list.push(next); }
    // Each thing: what hangs together and is no ground.
    const done = ground.slice();
    for (let at = 0; at < w * h; at += 1) {
      if (done[at]) continue;
      const thing = new Uint8Array(w * h), grow = [at];
      let size = 0, minY = h, maxY = 0;
      thing[at] = 1; done[at] = 1;
      for (let i = grow.pop(); i !== undefined; i = grow.pop()) {
        size += 1;
        const y = (i / w) | 0;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        for (const next of round(i)) if (!done[next]) { done[next] = 1; thing[next] = 1; grow.push(next); }
      }
      if (size < 0.006 * w * h) continue;
      if (size < 0.65 * w * h) bodies.push(thing);
      const foot = footOf(thing, ground);
      // A standing thing rises above its foot; a flat floor knot or plank strip is too shallow to be a separate object.
      if (foot && foot.clear >= CLEAR && maxY - minY >= Math.max(8, foot.wide * 0.25)) {
        found.push({ place: { outline: foot.line, soft: 0, score: foot.clear * Math.sqrt(foot.wide / w) * (1 - level * 0.04) }, gridLine: foot.gridLine });
      }
    }
  });
  const kept: FootCandidate[] = [], ends = (p: OfferedPlace) => [p.outline[0]!, p.outline.at(-1)!] as const;
  const lineShareIn = (gridLine: readonly HandPoint[], body: Uint8Array): number => {
    let hits = 0;
    for (const p of gridLine) {
      const gx = Math.min(w - 1, Math.max(0, Math.round(p.x)));
      const gy = Math.min(h - 1, Math.max(0, Math.round(p.y)));
      if (body[gy * w + gx] || body[Math.max(0, gy - 2) * w + gx] || body[Math.max(0, gy - 4) * w + gx]) hits += 1;
    }
    return hits / Math.max(1, gridLine.length);
  };
  const sameBodyAs = (candidate: FootCandidate, owner: FootCandidate): boolean => {
    const candY = candidate.gridLine.reduce((s, p) => s + p.y, 0) / candidate.gridLine.length;
    const ownerY = owner.gridLine.reduce((s, p) => s + p.y, 0) / owner.gridLine.length;
    if (candY >= ownerY) return false;
    return bodies.some((body) => lineShareIn(owner.gridLine, body) >= 0.5 && lineShareIn(candidate.gridLine, body) >= 0.4);
  };
  // The same foot told on rougher and smoother ground counts once; a floating rim or handle inside an already-kept thing's intact silhouette is not a second thing.
  for (const one of found.sort((a, b) => b.place.score - a.place.score)) {
    const [a, b] = ends(one.place);
    const sameAsKept = kept.some((o) => {
      const [c, d] = ends(o.place), wide = Math.max(b.x - a.x, d.x - c.x), narrow = Math.max(1, Math.min(b.x - a.x, d.x - c.x));
      const overlapX = Math.max(0, Math.min(b.x, d.x) - Math.max(a.x, c.x));
      const nearY = Math.abs(a.y + b.y - c.y - d.y) / 2 <= 0.3 * wide;
      const sameSpan = Math.abs((a.x + b.x - c.x - d.x) / 2) <= 0.35 * wide || overlapX >= 0.5 * narrow;
      return (nearY && sameSpan) || sameBodyAs(one, o);
    });
    if (!sameAsKept) kept.push(one);
  }
  return kept.map(({ place }) => {
    const shadow = readFootShadow(photo, place.outline);
    return { ...place, ...(shadow.hasShadow ? { hasShadow: true } : {}), ...(shadow.lightFrom ? { lightFrom: shadow.lightFrom } : {}) };
  });

  function footOf(thing: Uint8Array, ground: Uint8Array): { readonly line: HandPoint[]; readonly gridLine: HandPoint[]; readonly clear: number; readonly wide: number } | null {
    const low = new Int32Array(w).fill(-1);
    // Grains of the ground hang on to nothing: the lowest place counts where the thing goes on above it.
    for (let x = 0; x < w; x += 1) for (let y = h - 2; y > 2; y -= 1) if (thing[y * w + x] && thing[(y - 1) * w + x] && thing[(y - 2) * w + x]) { low[x] = y; break; }
    let deepest = -1;
    for (let x = 0; x < w; x += 1) if (low[x]! > (deepest < 0 ? -1 : low[deepest]!)) deepest = x;
    if (deepest < 0 || low[deepest]! >= h - 3) return null;
    // Outwards from the lowest place, while the line climbs no faster than a round foot does.
    const ends = [deepest, deepest];
    for (const [n, step] of [[0, -1], [1, 1]] as const) for (let x = deepest + step; x >= 0 && x < w; x += step) {
      const wide = Math.max(12, ends[1]! - ends[0]!, 2 * Math.abs(x - deepest));
      if (low[x]! < 0 || low[deepest]! - low[x]! > Math.max(3, ROUND * wide) || Math.abs(low[x]! - low[x - step]!) > Math.max(3, wide * 0.05)) break;
      ends[n] = x;
    }
    const [a, b] = ends as [number, number], count = 14;
    if (b - a < w * 0.04) return null;
    let clear = 0;
    for (let x = a; x <= b; x += 1) if (ground[Math.min(h - 1, low[x]! + 3) * w + x]) clear += 1;
    const gridLine = Array.from({ length: count }, (_, i) => { const x = Math.round(a + (b - a) * i / (count - 1)), beside = [-1, 0, 1].map((d) => low[Math.min(b, Math.max(a, x + d))]!).sort((p, q) => p - q)[1]!; return { x: x + 0.5, y: beside + 1 }; });
    const line = gridLine.map((p) => ({ x: p.x / w * photo.width, y: p.y / h * photo.height }));
    return { line, gridLine, clear: clear / (b - a + 1), wide: b - a };
  }
}
