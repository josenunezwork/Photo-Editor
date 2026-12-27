import { srgbToLinear } from '@/lib/color/color';
import { oklabOf } from '@/lib/color/oklab';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { boxBlurSeparable } from '@/lib/pixelOps/scalarFieldFilter';
import type { VectorContent, VectorSubpath } from '@/model/VectorContent';

import { fitCalmCurve, polylineLength, resamplePolyline, type CurvePt } from './coloringPageCurves';
import { TURNS, closedFields, lineEvidence, traceBorders, type Border, type LabPlanes, type LineEvidence } from './coloringPageFields';
import { ColoringPageCancelledError, type ColoringPageOptions, type ColoringPageResult, type ColoringPageSubjectGuide } from './coloringPageTypes';

const LONG_EDGE = 1400;
/** A tint counts this much more than lightness: red on green of the same light is an edge to anybody. */
const TINT = 2.4;
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));
const r2 = (v: number): number => Math.round(v * 100) / 100 || 0;

interface Hooks { readonly signal?: AbortSignal; readonly onProgress?: (p: number) => void }

/** What a photo holds, whatever the slider says: kept by the worker, so that only the first drawing takes its time. */
export interface PhotoLines {
  readonly w: number; readonly h: number;
  readonly lab: LabPlanes;
  /** Sides that differ, from three distances. */
  readonly evidence: LineEvidence;
  /** The same from the wide distances only, which a weave does not reach; a soft shadow has none, seen from near. */
  readonly wide: Float32Array;
  /** How dense lines stand around each pixel. */
  readonly crowd: Float32Array;
  /** 1 for a photo of clear edges, less for white on white: what counts as a line there is fainter. */
  readonly contrast: number;
  /** Dark strokes: a lash, the gap between two lips, a fold. */
  readonly strokes: LineEvidence;
  /** The found subject where its outline holds up, 0 or 1. */
  readonly subject: Uint8Array | null;
  /** Whether that outline is fine enough to be drawn: a person's, or one that somebody picked. */
  readonly exact: boolean;
  readonly face: Uint8Array | null;
  readonly light: number; readonly spread: number;
}

/** Dark thin lines: the middle darker than both sides, along the line. */
function darkStrokes(light: Float32Array, w: number, h: number, reach: number): LineEvidence {
  const blur = Math.max(1, Math.round(reach * 0.35)); const soft = boxBlurSeparable(light, w, h, blur);
  const strength = new Float32Array(w * h); const turn = new Uint8Array(w * h); const rim = Math.ceil(reach * 2.6);
  const offs = Array.from({ length: TURNS }, (_, k) => {
    const angle = (k * Math.PI) / TURNS; const tx = Math.cos(angle); const ty = Math.sin(angle);
    return [-1, 0, 1].map((along) => { const cx = tx * along * reach * 1.4; const cy = ty * along * reach * 1.4; const at = (side: number) => Math.round(cy + tx * reach * side) * w + Math.round(cx - ty * reach * side); return [at(0), at(1.3), at(-1.3)] as const; });
  });
  for (let y = rim; y < h - rim; y += 1) for (let x = rim; x < w - rim; x += 1) {
    const i = y * w + x; let best = 0; let bestTurn = 0;
    for (let k = 0; k < TURNS; k += 1) {
      let mid = 0; let one = 0; let two = 0;
      for (const [c, p, q] of offs[k]!) { mid += soft[i + c]!; one += soft[i + p]!; two += soft[i + q]!; }
      const v = (Math.min(one, two) - mid) / 3; if (v > best) { best = v; bestTurn = k; }
    }
    strength[i] = best; turn[i] = bestTurn;
  }
  return { strength, turn };
}

/** The same question asked at half the size, for the wide distances. */
function evidenceAtHalf(lab: LabPlanes, w: number, h: number, reach: number): (x: number, y: number) => number {
  const hw = w >> 1; const hh = h >> 1;
  const half = lab.map((plane) => { const out = new Float32Array(hw * hh); for (let y = 0; y < hh; y += 1) for (let x = 0; x < hw; x += 1) { const i = 2 * (y * w + x); out[y * hw + x] = (plane[i]! + plane[i + 1]! + plane[i + w]! + plane[i + w + 1]!) / 4; } return out; }) as unknown as LabPlanes;
  const { strength } = lineEvidence(half, hw, hh, reach / 2);
  return (x, y) => {
    const fx = Math.max(0, Math.min(hw - 1.001, x / 2 - 0.25)); const fy = Math.max(0, Math.min(hh - 1.001, y / 2 - 0.25)); const ix = fx | 0; const iy = fy | 0; const u = fx - ix; const v = fy - iy; const i = iy * hw + ix;
    return (strength[i]! * (1 - u) + strength[i + 1]! * u) * (1 - v) + (strength[i + hw]! * (1 - u) + strength[i + hw + 1]! * u) * v;
  };
}

const isRim = (mask: Uint8Array, w: number, h: number, i: number, reach: number) => { const x = i % w; const v = mask[i]; return (x >= reach && mask[i - reach] !== v) || (x < w - reach && mask[i + reach] !== v) || (i >= reach * w && mask[i - reach * w] !== v) || (i < (h - reach) * w && mask[i + reach * w] !== v); };

/** The found subject at this size, unless its outline runs where the photo shows no edge. */
function trustedSubject(guide: ColoringPageSubjectGuide | null, evidence: Float32Array, contrast: number, w: number, h: number): Uint8Array | null {
  if (!guide?.subjectAlpha || guide.subjectAlpha.length !== guide.width * guide.height) return null;
  const mask = new Uint8Array(w * h); let area = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const inside = guide.subjectAlpha[Math.floor((y * guide.height) / h) * guide.width + Math.floor((x * guide.width) / w)]! >= 128 ? 1 : 0; mask[y * w + x] = inside; area += inside; }
  if (area < 0.01 * w * h || area > 0.92 * w * h) return null;
  if (guide.userPicked) return mask;
  let rim = 0; let held = 0;
  for (let i = 0; i < w * h; i += 1) if (isRim(mask, w, h, i, 1)) { rim += 1; if (evidence[i]! > 0.05 * contrast) held += 1; }
  return held >= (guide.faceBoxes?.length ? 0.4 : 0.75) * rim ? mask : null;
}

export function readPhotoLines(rgba: Uint8Array | Uint8ClampedArray, srcW: number, srcH: number, guide: ColoringPageSubjectGuide | null, { signal, onProgress }: Hooks = {}): PhotoLines {
  const step = (done: number) => { if (signal?.aborted) throw new ColoringPageCancelledError(); onProgress?.(done); };
  step(0.05);
  const { width: w, height: h, data } = downsamplePixelBuffer({ width: srcW, height: srcH, data: rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength) }, LONG_EDGE);
  const n = w * h; const scale = Math.max(w, h) / LONG_EDGE;
  const lab: LabPlanes = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  let sum = 0; let squares = 0;
  for (let i = 0; i < n; i += 1) {
    const o = i * 4; const on = data[o + 3]! / 255; const c = (k: number) => LINEAR[Math.round(data[o + k]! * on + 255 * (1 - on))]!;
    const [l, a, b] = oklabOf(c(0), c(1), c(2)); lab[0][i] = l; lab[1][i] = a * TINT; lab[2][i] = b * TINT; sum += l; squares += l * l;
  }
  const near = lineEvidence(lab, w, h, Math.max(2, 5 * scale)); step(0.4);
  // Where lines stand dense, in wicker or grass, each of them says little.
  const crowd = boxBlurSeparable(near.strength, w, h, Math.round(20 * scale));
  const mid = evidenceAtHalf(lab, w, h, Math.max(4, 12 * scale)); step(0.55);
  const far = evidenceAtHalf(lab, w, h, Math.max(6, 24 * scale)); step(0.7);
  const wide = new Float32Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const i = y * w + x; const m = mid(x, y); const f = far(x, y); wide[i] = Math.min(m * 0.5 + f * 0.25, near.strength[i]! * 1.2); near.strength[i] = Math.max(near.strength[i]! * 0.42 + m * 0.38 + f * 0.2, near.strength[i]! * 0.75); }
  const ranked = near.strength.filter((_, i) => i % 23 === 0).sort(); const contrast = Math.max(0.45, Math.min(1, ranked[Math.floor(ranked.length * 0.97)]! / 0.13));
  const subject = trustedSubject(guide, near.strength, contrast, w, h);
  // The subject's outline is one line: what runs close beside it, a welt or a rim of light, steps back.
  const exact = subject !== null && Boolean(guide?.userPicked || guide?.faceBoxes?.length);
  if (subject && exact) for (let i = 0; i < n; i += 1) near.strength[i] = isRim(subject, w, h, i, 2) ? near.strength[i]! * 1.5 + 0.03 : isRim(subject, w, h, i, Math.round(13 * scale)) ? near.strength[i]! * 0.35 : near.strength[i]!;
  // A coarse outline only speaks up for edges that the photo has anyway.
  if (subject && !exact) for (let i = 0; i < n; i += 1) if (isRim(subject, w, h, i, 4)) { near.strength[i]! *= 1.6; wide[i]! *= 1.6; }
  let face: Uint8Array | null = null;
  for (const box of guide?.faceBoxes ?? []) {
    face ??= new Uint8Array(n);
    // The inner face: its rim, against hair and collar, stays a border like any other.
    const cx = (box.x + box.width / 2) * w; const cy = (box.y + box.height / 2) * h; const rx = box.width * w * 0.42; const ry = box.height * h * 0.44;
    for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(h, cy + ry); y += 1) for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(w, cx + rx); x += 1) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1) face[y * w + x] = 1;
  }
  const strokes = darkStrokes(lab[0], w, h, Math.max(2, 3.2 * scale)); step(0.8);
  return { w, h, lab, evidence: near, wide, crowd, contrast, strokes, subject, exact, face, light: sum / n, spread: Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)) };
}

interface Line { points: CurvePt[]; closed: boolean; strong: boolean }

/** At a crossing the two lines that go straight on become one. */
export function joinThrough<T extends Line>(lines: readonly T[]): T[] {
  const LOOK = 9; const done: T[] = lines.filter((line) => line.closed); const open = lines.filter((line) => !line.closed).map((line) => ({ ...line }));
  const ends = new Map<string, { line: number; tail: boolean; dx: number; dy: number }[]>();
  open.forEach(({ points }, line) => { for (const tail of [false, true]) {
    const p = tail ? points.at(-1)! : points[0]!; const q = tail ? points[Math.max(0, points.length - 1 - LOOK)]! : points[Math.min(points.length - 1, LOOK)]!; const size = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const key = `${p.x.toString()},${p.y.toString()}`; const list = ends.get(key) ?? []; list.push({ line, tail, dx: (q.x - p.x) / size, dy: (q.y - p.y) / size }); ends.set(key, list);
  } });
  const mate = new Map<string, readonly [number, boolean]>(); const name = (line: number, tail: boolean) => `${line.toString()}${tail ? 't' : 'h'}`;
  ends.forEach((list) => {
    const pairs = list.flatMap((a, i) => list.slice(i + 1).map((b) => ({ a, b, bend: a.dx * b.dx + a.dy * b.dy }))).filter(({ a, b, bend }) => open[a.line]!.strong === open[b.line]!.strong && (bend < -0.55 || list.length === 2)).sort((p, q) => p.bend - q.bend);
    for (const { a, b } of pairs) { const x = name(a.line, a.tail); const y = name(b.line, b.tail); if (x === y || mate.has(x) || mate.has(y)) continue; mate.set(x, [b.line, b.tail]); mate.set(y, [a.line, a.tail]); }
  });
  const used = new Uint8Array(open.length);
  const walk = (line: number, fromTail: boolean) => {
    const points: CurvePt[] = []; let at = line; let tail = fromTail; let closed = false;
    for (;;) {
      used[at] = 1; const part = tail ? [...open[at]!.points].reverse() : open[at]!.points; for (const p of points.length ? part.slice(1) : part) points.push(p);
      const next = mate.get(name(at, !tail)); if (!next) break; if (used[next[0]]) { closed = next[0] === line; break; } [at, tail] = next;
    }
    if (closed) points.pop();
    done.push({ ...open[line]!, points, closed });
  };
  open.forEach((_, line) => { if (used[line]) return; if (!mate.has(name(line, false))) walk(line, false); else if (!mate.has(name(line, true))) walk(line, true); });
  open.forEach((_, line) => { if (!used[line]) walk(line, false); });
  return done;
}

/**
 * Where a border crosses ground without any edge it wanders. A short stretch becomes a straight bridge, so that the
 * crayon stays in; a long one goes: nobody draws a line where there is none.
 */
function withoutGuesses({ points, closed, strong }: Line, evidence: Float32Array, w: number, h: number, floor: number): Line[] {
  const n = points.length; const long = Math.max(w, h); const weak = points.map(({ x, y }) => {
    let best = 0; for (let dy = -2; dy <= 1; dy += 1) for (let dx = -2; dx <= 1; dx += 1) best = Math.max(best, evidence[Math.max(0, Math.min(h - 1, y + dy)) * w + Math.max(0, Math.min(w - 1, x + dx))]!);
    return best < floor;
  });
  const first = closed ? weak.indexOf(false) : 0; if (first < 0) return [];
  const at = (i: number) => (i + first) % n; const end = closed ? n + 1 : n; const parts: CurvePt[][] = [[]]; let whole = true;
  for (let i = 0; i < end; i += 1) {
    if (!weak[at(i)]) { parts.at(-1)!.push(points[at(i)]!); continue; }
    let to = i; while (to < end && weak[at(to)]) to += 1;
    if (to - i > long * 0.05) { whole = false; parts.push([]); }
    i = to - 1;
  }
  if (whole) { const only = parts[0]!; if (closed) only.pop(); return [{ points: only, closed, strong }]; }
  return parts.filter((part) => polylineLength(part, false) > long * 0.025).map((part) => ({ points: part, closed: false, strong }));
}

/** A pixel border steps like a stair; this is the line somebody would draw along it. Ends stay where they are. */
function calmed(points: readonly CurvePt[], closed: boolean, reach: number): CurvePt[] {
  let line = resamplePolyline(points, closed, 2); const m = line.length; const r = Math.max(1, Math.round(reach / 2));
  for (let pass = 0; pass < 3; pass += 1) line = line.map((p, i) => {
    const k = closed ? r : Math.min(r, i, m - 1 - i); let x = 0; let y = 0;
    for (let d = -k; d <= k; d += 1) { const q = line[(i + d + m) % m]!; x += q.x; y += q.y; }
    return k ? { x: x / (2 * k + 1), y: y / (2 * k + 1) } : p;
  });
  return line;
}

/** Follows the dark strokes from the strongest on; none runs beside a line already drawn. */
function followStrokes({ strokes: { strength, turn }, w, h, face }: PhotoLines, borders: readonly Border[], inside: (i: number) => boolean, width: number, detail: number, contrast: number): Line[] {
  const n = w * h; const long = Math.max(w, h); const taken = new Uint8Array(n); const crowd = boxBlurSeparable(strength, w, h, Math.round(long * 0.014));
  const mark = (p: CurvePt, reach: number) => { for (let y = Math.max(0, Math.round(p.y - reach)); y <= Math.min(h - 1, p.y + reach); y += 1) for (let x = Math.max(0, Math.round(p.x - reach)); x <= Math.min(w - 1, p.x + reach); x += 1) if ((x - p.x) ** 2 + (y - p.y) ** 2 <= reach * reach) taken[y * w + x] = 1; };
  for (const { points } of borders) points.forEach((p, i) => { if (i % 3 === 0) mark(p, width * 2); });
  const value = (i: number) => (face?.[i] ? strength[i]! * 1.6 : strength[i]! - crowd[i]! * 1.6);
  const start = (0.066 - detail * 0.04) * contrast; const seeds: number[] = [];
  for (let i = 0; i < n; i += 1) if (inside(i) && value(i) > start) seeds.push(i);
  seeds.sort((a, b) => value(b) - value(a));
  const faces: Line[] = []; const rest: { line: Line; worth: number }[] = [];
  for (const seed of seeds) if (!taken[seed]) {
    const sides = [1, -1].map((sign) => {
      const points: CurvePt[] = []; let x = seed % w; let y = (seed - (seed % w)) / w; let angle = (turn[seed]! * Math.PI) / TURNS + (sign < 0 ? Math.PI : 0);
      while (points.length < long) {
        const nx = -Math.sin(angle); const ny = Math.cos(angle); let best = -1; let bx = 0; let by = 0;
        for (let off = -1.5; off <= 1.5; off += 0.5) { const qx = x + Math.cos(angle) * 2 + nx * off; const qy = y + Math.sin(angle) * 2 + ny * off; const i = Math.round(qy) * w + Math.round(qx); if (qx < 1 || qy < 1 || qx > w - 2 || qy > h - 2 || taken[i] || !inside(i)) continue; const v = strength[i]! - Math.abs(off) * 0.002; if (v > best) { best = v; bx = qx; by = qy; } }
        if (best < 0 || value(Math.round(by) * w + Math.round(bx)) < start * 0.4) break;
        let own = (turn[Math.round(by) * w + Math.round(bx)]! * Math.PI) / TURNS; while (own - angle > Math.PI / 2) own -= Math.PI; while (angle - own > Math.PI / 2) own += Math.PI;
        if (Math.abs(own - angle) > 1) break;
        angle += (own - angle) * 0.4; x = bx; y = by; points.push({ x, y });
      }
      return points;
    });
    const points = [...sides[1]!.reverse(), { x: seed % w, y: (seed - (seed % w)) / w }, ...sides[0]!];
    const length = polylineLength(points, false); const inFace = face?.[seed] === 1;
    if (length < long * (inFace ? 0.011 : 0.045 - detail * 0.02)) { mark({ x: seed % w, y: (seed - (seed % w)) / w }, 2); continue; }
    points.forEach((p) => mark(p, inFace ? width * 1.7 : width * (6 - detail * 2.5)));
    const line: Line = { points, closed: false, strong: false };
    if (inFace) faces.push(line); else rest.push({ line, worth: Math.sqrt(length) * points.reduce((sum, p) => sum + value(Math.round(p.y) * w + Math.round(p.x)), 0) / points.length });
  }
  return [...faces, ...rest.sort((a, b) => b.worth - a.worth).slice(0, 10 + Math.round(90 * detail ** 1.6)).map(({ line }) => line)];
}

/** Clean lines on white: closed fields first, then the few strokes that say what a thing is. */
export function drawPhotoLines(photo: PhotoLines, options: ColoringPageOptions, { signal, onProgress }: Hooks = {}): ColoringPageResult {
  const { w, h, evidence, wide, crowd, contrast, subject, exact, face } = photo; const long = Math.max(w, h);
  const detail = Math.max(0, Math.min(100, Number.isFinite(options.detail) ? options.detail : 50)) / 100;
  const subjectOnly = options.scope === 'subject' && subject !== null; const size = (long / LONG_EDGE) ** 2;
  const outerW = r2(long * (0.0046 - detail * 0.0022)); const innerW = r2(outerW * 0.55);
  const strength = Float32Array.from(evidence.strength, (v, i) => (face?.[i] ? v * 0.25 : Math.max(wide[i]!, v - crowd[i]! * (0.85 - detail * 0.35)) / contrast));
  const fields = closedFields({ strength, turn: evidence.turn }, photo.lab, w, h, { keep: 0.062 - detail * 0.036, calmArea: size * 5500 * (1 - detail) ** 1.5 + size * 700, calmWidth: outerW * 3.4 });
  if (signal?.aborted) throw new ColoringPageCancelledError();
  onProgress?.(0.9);
  if (subjectOnly) {
    // Whole fields: the photo's own edges draw the outline better than the finder's.
    const seen = new Map<number, [number, number]>();
    fields.forEach((f, i) => { const share = seen.get(f) ?? [0, 0]; share[subject[i]!]! += 1; seen.set(f, share); });
    for (let i = 0; i < fields.length; i += 1) { const [out, within] = seen.get(fields[i]!)!; if (exact ? !subject[i] : within < out) fields[i] = -1; }
  }
  const borders = traceBorders(fields, strength, w, h).filter((border) => !border.isFrame);
  const hugs = ({ points }: Border) => exact && subject !== null && points.filter((p) => isRim(subject, w, h, Math.min(h - 1, p.y) * w + Math.min(w - 1, p.x), 3)).length > points.length * 0.6;
  const lines: Line[] = joinThrough(borders.map((border) => ({ points: border.points, closed: border.closed, strong: subjectOnly && (border.left < 0 || border.right < 0) || hugs(border) || border.strength > (exact ? 0.2 : 0.14) })));
  const strokes = followStrokes(photo, borders, (i) => fields[i]! >= 0, innerW, detail, contrast);
  const outer: VectorSubpath[] = []; const inner: VectorSubpath[] = []; const bounds = { width: w, height: h };
  for (const { points, closed, strong } of [...lines.flatMap((line) => withoutGuesses(line, strength, w, h, 0.016 - detail * 0.006)), ...strokes]) {
    const width = strong ? outerW : innerW;
    const curve = fitCalmCurve(calmed(points, closed, outerW * 1.1), closed, { minBendPx: Math.max(width, outerW * 0.7) * 3, fitTolPx: Math.max(0.9, outerW * 0.3), cornerAngleRad: (62 * Math.PI) / 180, bounds });
    if (curve) (strong ? outer : inner).push(curve);
  }
  if (!subjectOnly) { const p = r2(outerW / 2); outer.push({ closed: true, anchors: [{ x: p, y: p }, { x: r2(w - p), y: p }, { x: r2(w - p), y: r2(h - p) }, { x: p, y: r2(h - p) }] }); }
  const regionCount = new Set(fields).size - (subjectOnly ? 1 : 0);
  const message = photo.light < 0.16 && photo.spread < 0.11 ? 'Too dark for clean outlines. Brighten the photo or use the subject alone.'
    : photo.spread < 0.055 ? 'Very low contrast. Add contrast or draw the subject alone.'
      : regionCount < 2 && strokes.length < 3 ? 'Few outlines stood out. Try raising Detail or drawing the subject alone.' : null;
  const content = (subs: readonly VectorSubpath[], prefix: string, width: number): VectorContent => ({ shapes: subs.map((sub, i) => ({
    id: `${prefix}-${(i + 1).toString()}`, path: { subpaths: [sub] }, fill: { color: '#000000', alpha: 0, enabled: false }, stroke: { color: '#000000', alpha: 1, width, enabled: true, cap: 'round', join: 'round' },
  })) });
  onProgress?.(1);
  return {
    kind: 'coloring', scope: subjectOnly ? 'subject' : 'whole', width: w, height: h, hasSubject: subject !== null,
    outerLines: content(outer, 'coloring-out', outerW), innerLines: content(inner, 'coloring-in', innerW), numberLines: { shapes: [] },
    palette: [], numbers: [], referenceImage: null, quality: { good: !message, message, offerSubjectAlone: message !== null && subject !== null && !subjectOnly, regionCount },
    outerStrokeWidth: outerW, innerStrokeWidth: innerW,
  };
}

/** The last photo read: moving the slider draws anew, but the photo is only looked at once. */
let last: { key: string; photo: PhotoLines } | null = null;

/** `photoKey` names the photo and its guide; without one nothing is kept. */
export function drawColoringPage(rgba: Uint8Array | Uint8ClampedArray, srcW: number, srcH: number, options: ColoringPageOptions, guide: ColoringPageSubjectGuide | null, hooks: Hooks = {}, photoKey = ''): ColoringPageResult {
  const photo = photoKey && last?.key === photoKey ? last.photo : readPhotoLines(rgba, srcW, srcH, guide, hooks);
  last = photoKey ? { key: photoKey, photo } : null;
  return drawPhotoLines(photo, options, hooks);
}
