import type { CableFind, CableImage, CablePoint } from './findCables';

/** Reach past an off-center wide cable (up to 24 px, line near one rim) while keeping thin wires on [16..25]. */
const MIN_OUT = 14;
/** Wider look when a thin find may be one shaded side of a wider pale round cable. */
const WIDE_OUT = 26;
/** Run of changed cross-sections that ends a find for good (a gap behind which the cable returns stays). */
const END_CHANGED_RUN = 10;

const medianOf = (list: number[]): number => { list.sort((a, b) => a - b); return list[list.length >> 1] ?? 0; };
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const crossAt = (v0: number, v1: number, bar: number): number => (v1 > v0 ? clamp((bar - v0) / (v1 - v0), 0, 1) : 0.5);

interface SampledRows {
  readonly rows: readonly (Float32Array | null)[];
  readonly signed: readonly (Float32Array | null)[];
}

export interface RefinedCableSides {
  readonly find: CableFind;
  readonly paired: boolean;
  readonly trimmed: boolean;
}

function sampleRows(image: CableImage, points: readonly CablePoint[], out: number): SampledRows {
  const { width, height, data } = image;
  const far = [out + 2, out + 5, out + 8, out + 11] as const;
  const rows: (Float32Array | null)[] = [];
  const signed: (Float32Array | null)[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!, a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1, tx = (b.x - a.x) / l, ty = (b.y - a.y) / l;
    const at = (d: number, c: number): number => {
      let sum = 0;
      for (let k = -2; k <= 2; k += 2) {
        const x = Math.round(p.x - ty * d + tx * k), y = Math.round(p.y + tx * d + ty * k);
        if (x < 0 || y < 0 || x >= width || y >= height) return NaN;
        sum += data[(y * width + x) * 4 + c]! / 3;
      }
      return sum;
    };
    const row = new Float32Array(2 * out + 1), sRow = new Float32Array(2 * out + 1);
    for (let c = 0; c < 3; c += 1) {
      const left = medianOf(far.map((d) => at(-d, c))), right = medianOf(far.map((d) => at(d, c)));
      for (let d = -out; d <= out; d += 1) {
        const t = clamp(0.5 + d / out, 0, 1), diff = at(d, c) - left * (1 - t) - right * t;
        row[d + out] = row[d + out]! + Math.abs(diff) / 3;
        sRow[d + out] = sRow[d + out]! + diff / 3;
      }
    }
    const ok = row.every(Number.isFinite);
    rows.push(ok ? row : null);
    signed.push(ok ? sRow : null);
  }
  return { rows, signed };
}

function medianProfile(list: readonly (Float32Array | null)[], indices: readonly number[], len: number): Float32Array {
  return Float32Array.from({ length: len }, (_, k) => medianOf(indices.map((i) => list[i]![k]!)));
}

/**
 * Where a found cable ends on both sides, and where the cable itself ends along its length.
 * A pale round cable on a pale wall shows as two thin shaded lines with a middle as light as the wall,
 * so the finder may follow one side or run beside the cable; and near an end it may continue along a rail.
 */
export function refineCableSides(image: CableImage, find: CableFind): RefinedCableSides {
  const { points } = find, { width, height } = image;
  const origAlong = cumDist(points);
  const inGap = find.gaps?.length
    ? (i: number) => find.gaps!.some(([a, b]) => origAlong[i]! >= a - 4 && origAlong[i]! <= b + 4)
    : () => false;
  let out = Math.max(MIN_OUT, Math.min(28, Math.ceil(find.width) + 4));
  let sampled = sampleRows(image, points, out);
  let seenIdx = points.map((_, i) => i).filter((i) => sampled.rows[i] !== null && !inGap(i));
  if (seenIdx.length < 6) return { find, paired: false, trimmed: false };
  // Together the points tell cable from wall: a mark on the wall is at one of them, the cable's side at most.
  let usual = medianProfile(sampled.rows, seenIdx, 2 * out + 1);
  let sUsual = medianProfile(sampled.signed, seenIdx, 2 * out + 1);
  let whole = sidesOf(usual, out);
  if (!whole) return { find, paired: false, trimmed: false };
  let wide = whole[1] - whole[0], paired = false;
  if (wide < 8) {
    const wideSampled = out === WIDE_OUT ? sampled : sampleRows(image, points, WIDE_OUT);
    const wideSeen = points.map((_, i) => i).filter((i) => wideSampled.rows[i] !== null && !inGap(i));
    if (wideSeen.length >= 6) {
      const wideUsual = medianProfile(wideSampled.rows, wideSeen, 2 * WIDE_OUT + 1);
      const wideSigned = medianProfile(wideSampled.signed, wideSeen, 2 * WIDE_OUT + 1);
      const pair = pairSides(wideUsual, wideSigned, WIDE_OUT) ?? splitRimPair(wideSampled, wideSeen, WIDE_OUT);
      if (pair) {
        out = WIDE_OUT; sampled = wideSampled; seenIdx = wideSeen;
        usual = wideUsual; sUsual = wideSigned; whole = pair; wide = pair[1] - pair[0]; paired = true;
      }
    }
  } else {
    // A pale cable transitioning from dark wall to pale wall may show a bright core with two darker outer rims.
    const flankWidths: number[] = [];
    for (const i of seenIdx) {
      const fl = flankingRimsOf(sampled.rows[i]!, sampled.signed[i]!, out, wide);
      if (fl) flankWidths.push(fl[1] - fl[0]);
    }
    if (flankWidths.length >= Math.max(4, Math.ceil(seenIdx.length * 0.08))) {
      const fw = medianOf(flankWidths);
      if (fw > wide + 1 && fw <= wide * 1.6) wide = fw;
    }
  }

  const middle = (whole[0] + whole[1]) / 2;
  const pairedWindows: readonly (readonly [number, number])[] = paired
    ? [whole, [-whole[1], -whole[0]], [-wide / 2, wide / 2], [-wide * 0.75, wide * 0.25], [-wide * 0.25, wide * 0.75]]
    : [];
  const heres = sampled.rows.map((row, i): readonly [number, number] | null => {
    if (!row) return null;
    const sRow = sampled.signed[i]!;
    if (paired) {
      for (const win of pairedWindows) {
        const bounds = pairedBoundsOf(row, out, win);
        if (bounds) return bounds;
      }
      return row[out]! < Math.max(5, 0.4 * Math.max(...row)) ? sidesOf(row, out) : null;
    }
    if (wide >= 8) {
      const fl = flankingRimsOf(row, sRow, out, wide);
      if (fl && Math.abs(fl[1] - fl[0] - wide) <= Math.max(2.5, 0.3 * wide)) return fl;
    }
    return sidesOf(row, out);
  });

  const [trimStart, trimEnd] = trimRange(sampled, heres, out, usual, sUsual, whole, wide, paired);
  const rawBeside: (number | null)[] = sampled.rows.map((row, i) => {
    const here = heres[i];
    if (inGap(i) || !row || !here) return null;
    const hw = here[1] - here[0];
    if (Math.abs(hw - wide) < Math.max(2, 0.25 * wide)) return (here[0] + here[1]) / 2;
    if (!paired && wide >= 8) {
      if (hw > wide && hw <= wide * 1.55 && row[out]! < Math.max(5, 0.4 * Math.max(...row))) return (here[0] + here[1]) / 2;
      if (hw < 8) {
        const p = pairSides(row, sampled.signed[i]!, out);
        if (p && p[1] - p[0] >= wide * 0.8 && p[1] - p[0] <= wide * 1.6) return (p[0] + p[1]) / 2;
      }
    }
    return null;
  });
  const beside = dampBesideJumps(rawBeside, wide);
  const movedAll = points.map((p, i): CablePoint => {
    const near = beside.slice(Math.max(0, i - 2), i + 3).filter((v) => v !== null);
    const by = near.length > 1 ? medianOf(near) : near.length === 1 ? near[0]! : (interpolateBeside(beside, i, 6) ?? middle);
    const a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!, l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: clamp(p.x - ((b.y - a.y) / l) * by, 0, width - 1), y: clamp(p.y + ((b.x - a.x) / l) * by, 0, height - 1) };
  });
  const trimmed = trimStart > 0 || trimEnd < points.length - 1;
  const moved = trimmed ? movedAll.slice(trimStart, trimEnd + 1) : movedAll;
  const rounded = Math.round(Math.max(find.width, wide) * 10) / 10;
  if (!trimmed) {
    return { find: { ...find, points: moved, width: rounded, widths: moved.map(() => rounded) }, paired, trimmed: false };
  }

  const startDist = origAlong[trimStart]!, endDist = origAlong[trimEnd]!, newLen = cumDist(moved).at(-1) ?? 0;
  const scale = endDist > startDist ? newLen / (endDist - startDist) : 1;
  // Remap gaps from original arc length and keep any portion (>= 4 px) still overlapping the kept stretch.
  const gaps = find.gaps
    ?.map(([a, b]): readonly [number, number] => [Math.max(0, (a - startDist) * scale), Math.min(newLen, (b - startDist) * scale)])
    .filter(([a, b]) => b - a >= 4);
  const base = { ...find, points: moved, width: rounded, widths: moved.map(() => rounded), length: Math.round(newLen) };
  if (!gaps?.length) {
    const { gaps: _dropped, ...rest } = base;
    return { find: rest, paired, trimmed: true };
  }
  return { find: { ...base, gaps }, paired, trimmed: true };
}

export const withWholeSides = (image: CableImage, find: CableFind): CableFind => refineCableSides(image, find).find;

/** Recover pairing when a line crosses from one shaded rim to the opposite rim (cancelling out in the whole-line median). */
function splitRimPair(sampled: SampledRows, seen: readonly number[], out: number): readonly [number, number] | null {
  const leftIdx: number[] = [], rightIdx: number[] = [], widths: number[] = [];
  for (const i of seen) {
    const p = pairSides(sampled.rows[i]!, sampled.signed[i]!, out);
    if (!p) continue;
    widths.push(p[1] - p[0]);
    ((p[0] + p[1]) / 2 < 0 ? leftIdx : rightIdx).push(i);
  }
  if (widths.length < Math.max(6, Math.ceil(seen.length * 0.55))) return null;
  const medW = medianOf([...widths]);
  if (medianOf(widths.map((w) => Math.abs(w - medW))) > Math.max(2, 0.2 * medW)) return null;
  const sideIdx = leftIdx.length >= rightIdx.length ? leftIdx : rightIdx;
  return sideIdx.length < 4 ? null : pairSides(medianProfile(sampled.rows, sideIdx, 2 * out + 1), medianProfile(sampled.signed, sideIdx, 2 * out + 1), out);
}

/** Suppress isolated cross-rim jumps in `beside` (e.g. a bright core briefly snapping to one shaded rim). */
function dampBesideJumps(beside: readonly (number | null)[], wide: number): (number | null)[] {
  const out = [...beside], limit = Math.max(3.5, wide * 0.3);
  for (let i = 0; i < out.length; i += 1) {
    const v = out[i];
    if (v === null) continue;
    const ctx: number[] = [];
    for (let k = Math.max(0, i - 5); k <= Math.min(out.length - 1, i + 5); k += 1) if (k !== i && beside[k] !== null) ctx.push(beside[k]!);
    if (ctx.length >= 4 && Math.abs(v - medianOf(ctx)) > limit) out[i] = null;
  }
  return out;
}

function interpolateBeside(beside: readonly (number | null)[], index: number, maxSpan: number): number | null {
  let leftI = -1, rightI = -1;
  for (let k = index - 1; k >= Math.max(0, index - maxSpan); k -= 1) if (beside[k] !== null) { leftI = k; break; }
  for (let k = index + 1; k <= Math.min(beside.length - 1, index + maxSpan); k += 1) if (beside[k] !== null) { rightI = k; break; }
  if (leftI >= 0 && rightI >= 0) {
    const t = (index - leftI) / (rightI - leftI);
    return beside[leftI]! * (1 - t) + beside[rightI]! * t;
  }
  return leftI >= 0 ? beside[leftI]! : rightI >= 0 ? beside[rightI]! : null;
}

/** Detect outer shaded rims flanking a bright/dark core of opposite polarity (pale cable crossing a wall gradient). */
function flankingRimsOf(row: Float32Array, sRow: Float32Array, out: number, refWide: number): readonly [number, number] | null {
  const last = 2 * out, top = Math.max(...row), bar = Math.max(5, 0.4 * top), corePol = Math.sign(sRow[out]!);
  if (top < 10 || corePol === 0 || row[out]! < bar * 0.5) return null;
  let lo = out, hi = out;
  while (lo > 0 && sRow[lo]! * corePol > 0) lo -= 1;
  while (hi < last && sRow[hi]! * corePol > 0) hi += 1;
  if (lo <= 1 || hi >= last - 1) return null;
  let pL = lo, pR = hi, maxL = 0, maxR = 0;
  for (let k = lo; k >= Math.max(1, lo - 6); k -= 1) { const v = -corePol * sRow[k]!; if (v > maxL) { maxL = v; pL = k; } }
  for (let k = hi; k <= Math.min(last - 1, hi + 6); k += 1) { const v = -corePol * sRow[k]!; if (v > maxR) { maxR = v; pR = k; } }
  if (maxL < 6 || maxR < 6 || Math.min(maxL, maxR) < Math.max(maxL, maxR) * 0.45) return null;
  const barL = Math.max(4, 0.4 * maxL), barR = Math.max(4, 0.4 * maxR);
  let outL = pL, outR = pR;
  while (outL > 0 && -corePol * sRow[outL]! >= barL) outL -= 1;
  while (outR < last && -corePol * sRow[outR]! >= barR) outR += 1;
  if (-corePol * sRow[outL]! >= barL || -corePol * sRow[outR]! >= barR) return null;
  const a = outL + crossAt(-corePol * sRow[outL]!, -corePol * sRow[outL + 1]!, barL) - out;
  const b = outR - crossAt(-corePol * sRow[outR]!, -corePol * sRow[outR - 1]!, barR) - out;
  return b - a >= refWide * 0.85 && b - a <= refWide * 1.65 ? [a, b] : null;
}

/** Where the cable ends on both sides, between pixels. Null when that is not before the place where the wall is measured. */
function sidesOf(row: Float32Array, out: number): readonly [number, number] | null {
  const top = Math.max(...row), bar = Math.max(5, 0.4 * top), last = 2 * out;
  if (top < 10) return null;
  let lo = out, hi = out;
  if (row[out]! >= bar) {
    // The line is on the cable, and only what is joined to it is that cable: a second wire may hang close by.
    while (lo > 0 && row[lo]! >= bar) lo -= 1;
    while (hi < last && row[hi]! >= bar) hi += 1;
    if (row[lo]! >= bar || row[hi]! >= bar) return null;
  } else {
    // Its middle is as light as the wall, or the line runs beside it.
    if (row[0]! >= bar || row[last]! >= bar) return null;
    lo = 0; hi = last;
    while (row[lo + 1]! < bar) lo += 1;
    while (row[hi - 1]! < bar) hi -= 1;
  }
  return [lo + crossAt(row[lo]!, row[lo + 1]!, bar) - out, hi - crossAt(row[hi]!, row[hi - 1]!, bar) - out];
}

/**
 * When a thin find (< 8 px) sits on one shaded side of a round pale cable, find the matching opposite side.
 * Requires both sides to match within a third in width and strength, share polarity, curve more gently inward
 * into the cylinder than outward to the wall (rejecting even softly blurred parallel wires), and keep sloping
 * across the middle span rather than plateauing on flat wall.
 */
function pairSides(row: Float32Array, sRow: Float32Array, out: number): readonly [number, number] | null {
  const top = Math.max(...row), bar = Math.max(5, 0.4 * top), last = 2 * out;
  if (top < 10 || row[out]! < bar) return null;
  let loA = out, hiA = out;
  while (loA > 0 && row[loA]! >= bar) loA -= 1;
  while (hiA < last && row[hiA]! >= bar) hiA += 1;
  if (row[loA]! >= bar || row[hiA]! >= bar) return null;
  const a0 = loA + crossAt(row[loA]!, row[loA + 1]!, bar), a1 = hiA - crossAt(row[hiA]!, row[hiA - 1]!, bar), wA = a1 - a0;
  if (wA >= 8) return null;
  let pA = out;
  for (let k = loA + 1; k < hiA; k += 1) if (row[k]! > row[pA]!) pA = k;
  const topA = row[pA]!, signA = Math.sign(sRow[pA]!);
  if (signA === 0) return null;

  const tone = (k: number): number => -signA * sRow[k]!;
  const interpTone = (pos: number): number => { const i = clamp(Math.floor(pos), 0, last - 1); return tone(i) * (1 - (pos - i)) + tone(i + 1) * (pos - i); };
  const slopeSpan = (from: number, to: number, step: 1 | -1, low: number, rise: number): number => {
    const t05 = low + 0.05 * rise, t90 = low + 0.9 * rise;
    let p05: number | null = null, p90: number | null = null;
    for (let k = from; k !== to; k += step) {
      const v0 = tone(k), v1 = tone(k + step);
      if (p05 === null && v1 >= t05) p05 = k + step * (v1 > v0 ? clamp((t05 - v0) / (v1 - v0), 0, 1) : 1);
      if (p90 === null && v1 >= t90) { p90 = k + step * (v1 > v0 ? clamp((t90 - v0) / (v1 - v0), 0, 1) : 1); break; }
    }
    return p05 !== null && p90 !== null ? Math.abs(p90 - p05) : 0;
  };

  let found: readonly [number, number] | null = null;
  for (const dir of [-1, 1] as const) {
    let k = dir < 0 ? loA : hiA;
    while (k > 0 && k < last && row[k]! < bar) k += dir;
    if (k <= 0 || k >= last || row[k]! < bar) continue;
    let loB = dir < 0 ? k : k - 1, hiB = dir < 0 ? k + 1 : k;
    if (dir < 0) { while (loB > 0 && row[loB]! >= bar) loB -= 1; if (row[loB]! >= bar) continue; }
    else { while (hiB < last && row[hiB]! >= bar) hiB += 1; if (row[hiB]! >= bar) continue; }
    const b0 = loB + crossAt(row[loB]!, row[loB + 1]!, bar), b1 = hiB - crossAt(row[hiB]!, row[hiB - 1]!, bar), wB = b1 - b0;
    let pB = loB + 1;
    for (let j = loB + 1; j < hiB; j += 1) if (row[j]! > row[pB]!) pB = j;
    const topB = row[pB]!;
    if (Math.min(wA, wB) < Math.max(wA, wB) * (2 / 3) || Math.min(topA, topB) < Math.max(topA, topB) * (2 / 3) || sRow[pA]! * sRow[pB]! <= 0) continue;

    const leftP = Math.min(pA, pB), rightP = Math.max(pA, pB), span = rightP - leftP;
    if (span < 6) continue;
    let midP = leftP + 1, midMax = -Infinity;
    for (let j = leftP + 1; j < rightP; j += 1) if (tone(j) > midMax) { midMax = tone(j); midP = j; }
    const riseL = midMax - tone(leftP), riseR = midMax - tone(rightP);
    if (riseL < 5 || riseR < 5) continue;
    const inL = slopeSpan(leftP, midP, 1, tone(leftP), riseL), inR = slopeSpan(rightP, midP, -1, tone(rightP), riseR);
    if (inL < 0.25 * span || inR < 0.25 * span) continue;
    // Two separate wires (even softly blurred) are symmetric around each peak; a round cable's shaded rim is steeper outside than inside.
    const outL = slopeSpan(leftP, 0, -1, tone(leftP), Math.max(1, -tone(leftP)));
    const outR = slopeSpan(rightP, last, 1, tone(rightP), Math.max(1, -tone(rightP)));
    if (inL < 1.3 * Math.max(0.5, outL) || inR < 1.3 * Math.max(0.5, outR)) continue;
    // Reject a flat wall plateau between the two peaks.
    if (midMax - interpTone(leftP + 0.25 * span) < 0.08 * riseL || midMax - interpTone(rightP - 0.25 * span) < 0.08 * riseR) continue;
    // Matching on both sides means a periodic grating, not one round cable.
    if (found) return null;
    found = [Math.min(a0, b0) - out, Math.max(a1, b1) - out];
  }
  return found;
}

/** Per-point outer bounds for a paired pale cable, searching near the expected span. */
function pairedBoundsOf(row: Float32Array, out: number, expected: readonly [number, number]): readonly [number, number] | null {
  const last = 2 * out, winLo = clamp(Math.floor(expected[0] + out) - 4, 0, last), winHi = clamp(Math.ceil(expected[1] + out) + 4, 0, last);
  let top = 0;
  for (let k = winLo; k <= winHi; k += 1) if (row[k]! > top) top = row[k]!;
  const bar = Math.max(5, 0.4 * top);
  if (top < 10 || row[winLo]! >= bar || row[winHi]! >= bar) return null;
  let lo = winLo, hi = winHi;
  while (lo < winHi && row[lo + 1]! < bar) lo += 1;
  while (hi > winLo && row[hi - 1]! < bar) hi -= 1;
  if (lo >= hi) return null;
  const a = lo + crossAt(row[lo]!, row[lo + 1]!, bar) - out, b = hi - crossAt(row[hi]!, row[hi - 1]!, bar) - out;
  const expWide = expected[1] - expected[0];
  return Math.abs(b - a - expWide) < Math.max(2, 0.25 * expWide) ? [a, b] : null;
}

/** Trim either end where the cross-section changes for good (width off by > 1/3, inverted/hollow middle, or blank wall) for >= 10 points. */
function trimRange(
  sampled: SampledRows, heres: readonly (readonly [number, number] | null)[], out: number,
  usual: Float32Array, sUsual: Float32Array, whole: readonly [number, number], wide: number, paired: boolean,
): readonly [number, number] {
  const n = sampled.rows.length;
  if (n < END_CHANGED_RUN + 6) return [0, n - 1];
  const midIdx = clamp(Math.round(out + (whole[0] + whole[1]) / 2), 0, 2 * out), topUsual = Math.max(...usual);
  // Treat solid dark (-1) and solid bright (+1) cables symmetrically; hollow/pale cables (0) have wall-like middles.
  const solidPol: -1 | 0 | 1 = !paired && usual[midIdx]! >= 0.45 * topUsual && Math.abs(sUsual[midIdx]!) >= 15 ? (sUsual[midIdx]! < 0 ? -1 : 1) : 0;
  const maxWidthDiff = Math.max(1.5, wide / 3), maxPaleW = wide + Math.max(2, wide * 0.5);

  type Mark = 'ok' | 'bad' | 'border';
  const marks: Mark[] = sampled.rows.map((row, i) => {
    if (!row) return 'border';
    const sRow = sampled.signed[i]!, here = heres[i];
    if (solidPol !== 0) {
      if (!here || Math.abs(here[1] - here[0] - wide) > maxWidthDiff) return 'bad';
      const hMid = clamp(Math.round(out + (here[0] + here[1]) / 2), 0, 2 * out), hTop = Math.max(...row);
      if (solidPol < 0) return -sRow[hMid]! < 4 || row[hMid]! < 0.45 * hTop ? 'bad' : 'ok';
      if (sRow[hMid]! < -4) return 'bad';
      if (row[hMid]! >= 0.45 * hTop && sRow[hMid]! >= 4) return 'ok';
      // A pale cable crossing onto a bright wall keeps a wall-colored middle brighter than its two shaded rims.
      const loI = clamp(Math.ceil(out + here[0]), 0, 2 * out), hiI = clamp(Math.floor(out + here[1]), 0, 2 * out);
      let minL = Infinity, minR = Infinity;
      for (let k = loI; k < hMid; k += 1) if (sRow[k]! < minL) minL = sRow[k]!;
      for (let k = hMid + 1; k <= hiI; k += 1) if (sRow[k]! < minR) minR = sRow[k]!;
      return sRow[hMid]! - minL >= 5 && sRow[hMid]! - minR >= 5 ? 'ok' : 'bad';
    }
    return Math.max(...row) < 10 || !here || here[1] - here[0] > maxPaleW ? 'bad' : 'ok';
  });
  const isTip = (i: number): boolean => {
    const row = sampled.rows[i], here = heres[i];
    if (!row || !here) return false;
    if (solidPol === 0) return Math.max(...row) >= 10 && here[1] - here[0] <= maxPaleW;
    if (here[1] - here[0] > wide + maxWidthDiff) return false;
    const hMid = clamp(Math.round(out + (here[0] + here[1]) / 2), 0, 2 * out);
    return solidPol * sampled.signed[i]![hMid]! >= 4 && row[hMid]! >= 0.45 * Math.max(...row);
  };
  // A genuine cable stretch has at least 3 matching points in a 5-point window (ignoring single-point noise flukes).
  const inRun = (i: number): boolean => {
    if (marks[i] !== 'ok') return false;
    let count = 0;
    for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k += 1) if (marks[k] === 'ok') count += 1;
    return count >= 3;
  };
  const scanEnd = (from: number, step: 1 | -1): number => {
    let bad = 0;
    for (let i = from; i >= 0 && i < n; i += step) {
      if (inRun(i)) return bad >= END_CHANGED_RUN && i !== from ? (isTip(i - step) ? i - step : i) : from;
      if (marks[i] === 'bad') bad += 1;
    }
    return from;
  };

  const start = scanEnd(0, 1), end = scanEnd(n - 1, -1);
  return end - start + 1 >= 6 ? [start, end] : [0, n - 1];
}

function cumDist(points: readonly CablePoint[]): number[] {
  let run = 0;
  return points.map((p, i) => { const q = points[i - 1] ?? p; run += Math.hypot(p.x - q.x, p.y - q.y); return run; });
}
