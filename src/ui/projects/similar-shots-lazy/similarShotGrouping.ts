import type { LibraryCaptureMetadata, LibraryDocumentRef } from '@/lib/library/types';
import { SIMILAR_GRID_SIDE, type SimilarShotFeature } from './similarShotFeatures';

export type BestShotReasonCode = 'sharpest' | 'nobody-cut-off' | 'best-light' | 'most-level';
export type RunnerUpNoteCode = 'softer' | 'cut-off' | 'clipped-light' | 'tilted' | null;

export interface SimilarShotInput { readonly id: string; readonly capture?: LibraryCaptureMetadata; readonly width: number; readonly height: number; readonly feature: SimilarShotFeature | null }
export interface SimilarShotMatch { readonly similarity: number; readonly shiftX: number; readonly shiftY: number }
export interface RankedSimilarShot {
  readonly id: string; readonly score: number; readonly isBest: boolean; readonly bestReason: BestShotReasonCode | null;
  readonly runnerUpNote: RunnerUpNoteCode; readonly shiftX: number; readonly shiftY: number; readonly subjectX: number; readonly subjectY: number;
}
export interface SimilarShotStack { readonly id: string; readonly shots: readonly RankedSimilarShot[]; readonly bestId: string; readonly bestReason: BestShotReasonCode | null }
export interface SimilarShotsGrouping { readonly stacks: readonly SimilarShotStack[]; readonly singles: readonly string[] }
export interface FlagDecision { readonly id: string; readonly flag: 'pick' | 'reject' }

const S = SIMILAR_GRID_SIDE;
const ZOOM_SCALES = [0.92, 1.09, 0.86, 1.16] as const;
const COARSE_ANCHORS = [[0, 0], [-2, 0], [2, 0], [0, -2], [0, 2]] as const;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export function requiredVisualThreshold(
  a: Pick<SimilarShotInput, 'capture' | 'width' | 'height'>,
  b: Pick<SimilarShotInput, 'capture' | 'width' | 'height'>,
): number | null {
  if (a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0 && Math.abs(Math.log((a.width / a.height) / (b.width / b.height))) > 0.14) return null;
  const cam = (c?: LibraryCaptureMetadata) => { const m = `${c?.make?.trim().toLowerCase() ?? ''}|${c?.model?.trim().toLowerCase() ?? ''}`; return m === '|' ? null : m; };
  const cA = cam(a.capture), cB = cam(b.capture);
  if (cA && cB && cA !== cB) return null;
  const tA = a.capture?.capturedAt, tB = b.capture?.capturedAt;
  if (typeof tA === 'number' && Number.isFinite(tA) && typeof tB === 'number' && Number.isFinite(tB)) {
    const dt = Math.abs(tA - tB);
    if (dt > 30 * 60_000) return null;
    return dt <= 15_000 ? 0.75 : dt <= 120_000 ? 0.78 : dt <= 600_000 ? 0.82 : 0.86;
  }
  return 0.78;
}

function sample(g: readonly number[], x: number, y: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(S - 1, x0 + 1), y1 = Math.min(S - 1, y0 + 1);
  const fx = x - x0, fy = y - y0, r0 = y0 * S, r1 = y1 * S;
  return (g[r0 + x0]! * (1 - fx) + g[r0 + x1]! * fx) * (1 - fy) + (g[r1 + x0]! * (1 - fx) + g[r1 + x1]! * fx) * fy;
}

const corr = (n: number, sA: number, sB: number, sAA: number, sBB: number, sAB: number) => {
  const vA = sAA - (sA * sA) / n, vB = sBB - (sB * sB) / n;
  return vA > 1 && vB > 1 ? clamp((sAB - (sA * sB) / n) / Math.sqrt(vA * vB), -1, 1) : 0;
};

/** Single-pass shift/zoom alignment scorer (weighted luma, edges, chroma, and 4x4 region color veto). */
function evaluateAlignment(a: SimilarShotFeature, b: SimilarShotFeature, scale: number, dx: number, dy: number): number {
  const half = (S - 1) * 0.5, maxC = S - 1, unit = scale === 1;
  let n = 0, wSum = 0, wA = 0, wB = 0, wAA = 0, wBB = 0, wAB = 0, eA = 0, eB = 0, eAA = 0, eBB = 0, eAB = 0, cDiff = 0;
  const bN = new Int16Array(16), bDA = new Float32Array(16), bDB = new Float32Array(16);

  for (let y = 0; y < S; y++) {
    const by = unit ? y + dy : (y - half) * scale + half + dy;
    if (by < 0 || by > maxC) continue;
    const rowA = y * S, bRow = Math.floor(y / 6) * 4;
    for (let x = 0; x < S; x++) {
      const bx = unit ? x + dx : (x - half) * scale + half + dx;
      if (bx < 0 || bx > maxC) continue;
      const iA = rowA + x, iB = unit ? by * S + bx : 0;
      const la = a.lumaGrid[iA]!, lb = unit ? b.lumaGrid[iB]! : sample(b.lumaGrid, bx, by);
      const ea = a.edgeGrid[iA]!, eb = unit ? b.edgeGrid[iB]! : sample(b.edgeGrid, bx, by);
      const da = a.chromaA[iA]! - (unit ? b.chromaA[iB]! : sample(b.chromaA, bx, by));
      const db = a.chromaB[iA]! - (unit ? b.chromaB[iB]! : sample(b.chromaB, bx, by));
      const w = (a.fgWeight[iA]! + (unit ? b.fgWeight[iB]! : sample(b.fgWeight, bx, by))) * 0.5;
      n++; wSum += w;
      wA += w * la; wB += w * lb; wAA += w * la * la; wBB += w * lb * lb; wAB += w * la * lb;
      eA += ea; eB += eb; eAA += ea * ea; eBB += eb * eb; eAB += ea * eb;
      cDiff += w * (Math.abs(da) + Math.abs(db));
      const blk = bRow + Math.floor(x / 6);
      bN[blk]! += 1; bDA[blk]! += da; bDB[blk]! += db;
    }
  }
  if (n < 300 || wSum <= 0) return 0;

  let maxBlkChroma = 0;
  for (let i = 0; i < 16; i++) if (bN[i]! >= 16) maxBlkChroma = Math.max(maxBlkChroma, Math.hypot(bDA[i]! / bN[i]!, bDB[i]! / bN[i]!));
  const l01 = Math.max(0, corr(wSum, wA, wB, wAA, wBB, wAB)), e01 = Math.max(0, corr(n, eA, eB, eAA, eBB, eAB));
  const chromaSim = clamp(1 - cDiff / wSum / 48, 0, 1);
  let sim = 0.55 * l01 + 0.25 * chromaSim + 0.20 * e01;
  if (chromaSim < 0.6) sim *= chromaSim / 0.6;
  if (maxBlkChroma > 12) sim *= Math.max(0.45, 1 - (maxBlkChroma - 12) / 22);
  if (l01 < 0.58) sim *= l01 / 0.58;
  if (e01 < 0.48) sim *= 0.74 + 0.26 * (e01 / 0.48);
  return sim;
}

export function compareShotFeatures(a: SimilarShotFeature, b: SimilarShotFeature): SimilarShotMatch {
  const zero: SimilarShotMatch = { similarity: 0, shiftX: 0, shiftY: 0 };
  if (Math.abs(Math.log(a.aspectRatio / b.aspectRatio)) > 0.14 || Math.hypot(a.meanA - b.meanA, a.meanB - b.meanB) > 0.36) return zero;
  let best = zero, bestDx = 0, bestDy = 0;
  const probe = (scale: number, dx: number, dy: number) => {
    const similarity = evaluateAlignment(a, b, scale, dx, dy);
    if (similarity > best.similarity) { bestDx = dx; bestDy = dy; best = { similarity, shiftX: clamp(dx / S, -0.12, 0.12), shiftY: clamp(dy / S, -0.12, 0.12) }; }
    return best.similarity >= 0.89;
  };
  for (const [dx, dy] of COARSE_ANCHORS) if (probe(1, dx, dy)) return best;
  if (best.similarity < 0.38) return best;
  const ax = bestDx, ay = bestDy;
  for (let dy = Math.max(-3, ay - 1); dy <= Math.min(3, ay + 1); dy++) {
    for (let dx = Math.max(-3, ax - 1); dx <= Math.min(3, ax + 1); dx++) if ((dx !== ax || dy !== ay) && probe(1, dx, dy)) return best;
  }
  const cx = clamp(bestDx, -2, 2), cy = clamp(bestDy, -2, 2);
  for (const sc of ZOOM_SCALES) {
    if (probe(sc, cx, cy)) return best;
    if (sc === 0.92 || sc === 1.09) for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const dx = cx + ox, dy = cy + oy;
      if (dx >= -2 && dx <= 2 && dy >= -2 && dy <= 2 && probe(sc, dx, dy)) return best;
    }
  }
  return best;
}

export function rankStackShots(
  members: readonly SimilarShotInput[],
  pairShifts: ReadonlyMap<string, { readonly shiftX: number; readonly shiftY: number }>,
): { readonly shots: readonly RankedSimilarShot[]; readonly bestReason: BestShotReasonCode | null } {
  const sharp = members.map(m => m.feature?.subjectSharpness ?? 0), noise = members.map(m => m.feature?.noise ?? 0);
  const cut = members.map(m => m.feature?.borderCutScore ?? 0), tilt = members.map(m => (m.feature && m.feature.tiltConfidence >= 0.3 ? Math.abs(m.feature.tiltDegrees) : 0));
  const light = members.map(({ feature: f }) => {
    if (!f) return 0;
    const clip = 2.8 * Math.max(0, f.subjectHighlightsClipped - 0.03) + 0.9 * Math.max(0, f.highlightsClipped - 0.06) + 2.4 * Math.max(0, f.subjectShadowsClipped - 0.02) + 0.8 * Math.max(0, f.shadowsClipped - 0.05);
    const ext = f.subjectLumaMean < 0.26 ? (0.26 - f.subjectLumaMean) * 2.8 : f.subjectLumaMean > 0.8 ? (f.subjectLumaMean - 0.8) * 2.6 : 0;
    return clamp(1 - clip - ext - (f.lumaContrast < 0.26 ? (0.26 - f.lumaContrast) * 1.8 : 0) - 0.55 * Math.max(0, (f.noise - 2.5) / 14), 0, 1);
  });
  const maxSharp = Math.max(1e-6, ...sharp), minSharp = Math.min(...sharp), maxLight = Math.max(...light), minLight = Math.min(...light);
  const maxCut = Math.max(...cut), minCut = Math.min(...cut), maxTilt = Math.max(...tilt), minTilt = Math.min(...tilt);

  const scored = members.map((member, i) => {
    const sR = sharp[i]! / maxSharp, level = 1 - clamp(Math.max(0, tilt[i]! - 1.5) / 12, 0, 1);
    const defect = (sR < 0.72 ? (0.72 - sR) * 0.85 : 0) + (minCut <= 0.24 && cut[i]! - minCut > 0.22 ? (cut[i]! - minCut - 0.22) * 0.55 : 0)
      + (maxLight - light[i]! > 0.14 ? (maxLight - light[i]! - 0.14) * 0.8 : 0) + (tilt[i]! - minTilt > 3.5 ? ((tilt[i]! - minTilt - 3.5) / 10) * 0.18 : 0);
    return { member, i, total: 0.54 * sR + 0.21 * light[i]! + 0.18 * (minCut <= 0.24 ? 1 - cut[i]! : 1) + 0.07 * level - defect };
  }).sort((a, b) => b.total - a.total || sharp[b.i]! - sharp[a.i]! || a.member.id.localeCompare(b.member.id));

  const w = scored[0]!, r = scored[1]!, others = scored.slice(1);
  const avg = (arr: readonly number[]) => others.reduce((s, o) => s + arr[o.i]!, 0) / others.length;
  const sWin = (0.85 * (sharp[w.i]! - sharp[r.i]!) + 0.15 * (sharp[w.i]! - avg(sharp))) / maxSharp;
  const cWin = 0.85 * (cut[r.i]! - cut[w.i]!) + 0.15 * (avg(cut) - cut[w.i]!);
  const lWin = 0.85 * (light[w.i]! - light[r.i]!) + 0.15 * (light[w.i]! - avg(light));
  const tWin = (0.85 * (tilt[r.i]! - tilt[w.i]!) + 0.15 * (avg(tilt) - tilt[w.i]!)) / 10;

  const eligible = ([
    { code: 'sharpest', s: sWin * 1.9, ok: sharp[w.i]! >= sharp[r.i]! * 0.995 && maxSharp - minSharp > maxSharp * 0.005 },
    { code: 'nobody-cut-off', s: cWin * 1.25, ok: cut[w.i]! <= 0.24 && maxCut - minCut > 0.2 && cWin > 0.18 && cut[w.i]! <= minCut + 0.06 },
    { code: 'best-light', s: lWin * 1.2, ok: maxLight - minLight > 0.08 && lWin > 0.07 && light[w.i]! >= maxLight - 0.04 },
    { code: 'most-level', s: tWin * 1.1, ok: maxTilt - minTilt > 2.2 && tWin > 0.2 && tilt[w.i]! <= minTilt + 1.2 },
  ] as const).filter(c => c.ok).sort((a, b) => b.s - a.s);
  const tied = maxSharp - minSharp <= maxSharp * 0.005 && maxLight - minLight <= 0.02 && maxCut - minCut <= 0.08 && maxTilt - minTilt <= 1.5;
  const bestReason: BestShotReasonCode | null = eligible[0]?.code ?? (tied ? null : sharp[w.i]! < sharp[r.i]!
    ? (cut[w.i]! <= 0.24 && cut[r.i]! - cut[w.i]! > 0.08 ? 'nobody-cut-off' : light[w.i]! - light[r.i]! > 0.02 ? 'best-light' : tilt[r.i]! - tilt[w.i]! > 1.5 ? 'most-level' : 'sharpest')
    : 'sharpest');

  const shots: RankedSimilarShot[] = scored.map((entry, rank) => {
    const isBest = rank === 0, f = entry.member.feature;
    const direct = isBest ? undefined : pairShifts.get(`${w.member.id}|${entry.member.id}`), rev = isBest || direct ? undefined : pairShifts.get(`${entry.member.id}|${w.member.id}`);
    let note: RunnerUpNoteCode = null;
    if (!isBest) {
      const lGap = light[w.i]! - light[entry.i]!;
      if (cut[entry.i]! - cut[w.i]! > 0.16) note = 'cut-off';
      else if ((sharp[w.i]! - sharp[entry.i]!) / maxSharp > 0.1) note = 'softer';
      else if (lGap > 0.11 || (noise[entry.i]! - noise[w.i]! > 5 && lGap > 0.05)) note = 'clipped-light';
      else if (tilt[entry.i]! - tilt[w.i]! > 3) note = 'tilted';
    }
    return {
      id: entry.member.id, score: Math.round(entry.total * 1000) / 1000, isBest, bestReason: isBest ? bestReason : null,
      runnerUpNote: note, shiftX: direct ? direct.shiftX : rev ? -rev.shiftX : 0, shiftY: direct ? direct.shiftY : rev ? -rev.shiftY : 0,
      subjectX: f?.subjectX ?? 0.5, subjectY: f?.subjectY ?? 0.5,
    };
  });
  return { shots, bestReason };
}

export function rerankFilteredStack(stack: SimilarShotStack, members: readonly SimilarShotInput[]): SimilarShotStack {
  const shifts = new Map<string, { readonly shiftX: number; readonly shiftY: number }>();
  for (let i = 0; i < members.length; i++) if (members[i]!.feature) for (let j = i + 1; j < members.length; j++) if (members[j]!.feature) {
    const m = compareShotFeatures(members[i]!.feature!, members[j]!.feature!);
    shifts.set(`${members[i]!.id}|${members[j]!.id}`, { shiftX: m.shiftX, shiftY: m.shiftY });
  }
  const { shots, bestReason } = rankStackShots(members, shifts);
  return { ...stack, shots, bestId: shots[0]!.id, bestReason };
}

export function groupSimilarShots(inputs: readonly SimilarShotInput[]): SimilarShotsGrouping {
  const n = inputs.length;
  if (n < 2) return { stacks: [], singles: inputs.map(i => i.id) };
  const pKey = (i: number, j: number) => (i < j ? `${i}:${j}` : `${j}:${i}`);
  const sims = new Map<string, number>(), shifts = new Map<string, { readonly shiftX: number; readonly shiftY: number }>();
  const edges: Array<{ i: number; j: number; sim: number; margin: number }> = [];

  for (let i = 0; i < n; i++) if (inputs[i]!.feature) for (let j = i + 1; j < n; j++) if (inputs[j]!.feature) {
    const th = requiredVisualThreshold(inputs[i]!, inputs[j]!);
    if (th === null) continue;
    const m = compareShotFeatures(inputs[i]!.feature!, inputs[j]!.feature!);
    if (m.similarity >= th - 0.08) { sims.set(pKey(i, j), m.similarity); shifts.set(`${inputs[i]!.id}|${inputs[j]!.id}`, { shiftX: m.shiftX, shiftY: m.shiftY }); }
    if (m.similarity >= th) edges.push({ i, j, sim: m.similarity, margin: m.similarity - th });
  }
  edges.sort((a, b) => b.sim - a.sim || b.margin - a.margin);

  const clusterOf = Int32Array.from({ length: n }, (_, i) => i), clusters = Array.from({ length: n }, (_, i) => [i]);
  for (const e of edges) {
    const cA = clusterOf[e.i]!, cB = clusterOf[e.j]!;
    if (cA === cB) continue;
    let sum = 0, cnt = 0, ok = true;
    outer: for (const u of clusters[cA]!) for (const v of clusters[cB]!) {
      const inU = inputs[u]!, inV = inputs[v]!, th = requiredVisualThreshold(inU, inV);
      const tU = inU.capture?.capturedAt, tV = inV.capture?.capturedAt;
      if (th === null || (typeof tU === 'number' && typeof tV === 'number' && Math.abs(tU - tV) > 10 * 60_000)) { ok = false; break outer; }
      let s = sims.get(pKey(u, v));
      if (s === undefined && inU.feature && inV.feature) {
        const m = compareShotFeatures(inU.feature, inV.feature);
        s = m.similarity; sims.set(pKey(u, v), s); shifts.set(`${inU.id}|${inV.id}`, { shiftX: m.shiftX, shiftY: m.shiftY });
      }
      if ((s ?? 0) < th - 0.14) { ok = false; break outer; }
      sum += s ?? 0; cnt++;
    }
    if (!ok || !cnt || sum / cnt < (requiredVisualThreshold(inputs[e.i]!, inputs[e.j]!) ?? 0.79) - 0.03) continue;
    const dst = Math.min(cA, cB), src = Math.max(cA, cB);
    for (const m of clusters[src]!) { clusters[dst]!.push(m); clusterOf[m] = dst; }
    clusters[src] = [];
  }

  const stacks: SimilarShotStack[] = [], singles: string[] = [];
  for (const idxs of clusters.filter(c => c.length > 0).sort((a, b) => Math.min(...a) - Math.min(...b))) {
    if (idxs.length < 2) { singles.push(inputs[idxs[0]!]!.id); continue; }
    const members = idxs.map(i => inputs[i]!);
    const { shots, bestReason } = rankStackShots(members, shifts);
    stacks.push({ id: `stack:${members.map(m => m.id).sort().join(',')}`, shots, bestId: shots[0]!.id, bestReason });
  }
  return { stacks, singles };
}

export const isHandRated = (ref: Pick<LibraryDocumentRef, 'rating'>) => typeof ref.rating === 'number' && ref.rating >= 1 && ref.rating <= 5;
export const isHandChosenOrRated = (ref: Pick<LibraryDocumentRef, 'flag' | 'rating'>) => ref.flag === 'pick' || isHandRated(ref);

export function planKeepBestOfEachFlags(
  stacks: readonly SimilarShotStack[],
  docs: ReadonlyMap<string, Pick<LibraryDocumentRef, 'id' | 'flag' | 'rating'>>,
  fullById?: ReadonlyMap<string, SimilarShotStack>,
): { readonly decisions: readonly FlagDecision[]; readonly stacksAffected: number; readonly skippedManualStacks: number } {
  const decisions: FlagDecision[] = [];
  let stacksAffected = 0, skippedManualStacks = 0;
  for (const stack of stacks) {
    const refs = (fullById?.get(stack.id) ?? stack).shots.map(s => docs.get(s.id)).filter((r): r is Pick<LibraryDocumentRef, 'id' | 'flag' | 'rating'> => Boolean(r));
    if (refs.length < 2) continue;
    if (refs.some(isHandChosenOrRated)) { skippedManualStacks++; continue; }
    const keeper = refs.find(r => r.flag !== 'reject');
    if (!keeper) continue;
    let changed = false;
    if (keeper.flag !== 'pick') { decisions.push({ id: keeper.id, flag: 'pick' }); changed = true; }
    for (const r of refs) if (r.id !== keeper.id && r.flag !== 'reject' && !isHandChosenOrRated(r)) { decisions.push({ id: r.id, flag: 'reject' }); changed = true; }
    if (changed) stacksAffected++;
  }
  return { decisions, stacksAffected, skippedManualStacks };
}

export function planKeepOneInStackFlags(
  stack: SimilarShotStack,
  keepId: string,
  docs: ReadonlyMap<string, Pick<LibraryDocumentRef, 'id' | 'flag' | 'rating'>>,
  replaceable?: ReadonlySet<string>,
): { readonly decisions: readonly FlagDecision[]; readonly sparedManualCount: number } {
  const decisions: FlagDecision[] = [];
  let sparedManualCount = 0;
  const keeper = docs.get(keepId);
  if (!keeper) return { decisions, sparedManualCount };
  if (keeper.flag !== 'pick') decisions.push({ id: keeper.id, flag: 'pick' });
  for (const shot of stack.shots) {
    if (shot.id === keepId) continue;
    const r = docs.get(shot.id);
    if (!r) continue;
    if (isHandChosenOrRated(r) && !(r.flag === 'pick' && !isHandRated(r) && replaceable?.has(r.id))) { sparedManualCount++; continue; }
    if (r.flag !== 'reject') decisions.push({ id: r.id, flag: 'reject' });
  }
  return { decisions, sparedManualCount };
}
