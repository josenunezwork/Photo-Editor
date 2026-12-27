import { boxBlurSeparable } from '@/lib/pixelOps/scalarFieldFilter';
import type { VectorContent, VectorShape, VectorStroke, VectorSubpath } from '@/model/VectorContent';

import { fitCalmCurve } from './paintByNumbersCurves';
import { traceBorders } from './paintByNumbersFields';
import { joinThroughAcrossStrength } from './paintByNumbersLines';
import { oklabDistSq, segmentPaintByNumbers } from './paintByNumbersRegions';
import { straightenTrackedLines } from './paintByNumbersStraight';
import { PaintByNumbersCancelledError, type PaintByNumbersOptions, type PaintByNumbersResult, type PaintByNumbersSubjectGuide, type FieldNumberPlacement } from './paintByNumbersTypes';

interface Pt { readonly x: number; readonly y: number }
interface Chain { readonly closed: boolean; readonly isFrame: boolean; readonly isThing: boolean; readonly meanGrad: number; readonly colorJumpSq: number; readonly points: Pt[] }
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const GLYPHS = ['21 41 53 57 49 29 17 13 21', '22 31 39;29 59', '12 21 31 51 63 55 19 69', '12 21 41 62 54 35 56 68 49 29 18', '59 51 17 67', '51 11 15 34 54 67 59 39 19', '51 41 21 15 18 39 59 67 55 35 16', '11 61 29', '35 14 12 21 31 41 52 54 35;35 16 18 29 39 59 68 56 35', '54 45 25 13 21 31 51 65 58 39 19'];

function fitPaintBorderCurve(raw: readonly Pt[], closed: boolean, lineW: number, detailNorm: number, w: number, h: number, corners?: readonly number[]): VectorSubpath | null {
  const minBend = Math.max(lineW * 3, 4.5 - detailNorm * 1.4);
  const fitTol = Math.max(0.85, 1.55 - detailNorm * 0.45);
  return fitCalmCurve(raw, closed, {
    minBendPx: minBend,
    fitTolPx: fitTol,
    cornerAngleRad: (58 * Math.PI) / 180,
    bounds: { width: w, height: h },
    ...(corners?.length ? { corners } : {}),
  });
}

const buildNumberShapes = (numbers: readonly FieldNumberPlacement[]): VectorContent => ({
  shapes: numbers.map((it, i): VectorShape => {
    const txt = it.colorNumber.toString(); const h = it.fontSize;
    const x0 = it.x - ((txt.length * 0.64 + (txt.length - 1) * 0.16) * h) * 0.5; const y0 = it.y - h * 0.5;
    const subpaths: VectorSubpath[] = [];
    for (let d = 0; d < txt.length; d += 1) for (const stroke of (GLYPHS[Number(txt[d])] ?? '').split(';')) {
      const anchors = stroke.split(' ').filter(Boolean).map((p) => ({ x: r2(x0 + (d * 0.8 + Number(p[0]) * 0.1) * h), y: r2(y0 + Number(p[1]) * 0.1 * h) }));
      if (anchors.length >= 2) subpaths.push({ closed: false, anchors });
    }
    return { id: `pbn-n-${(i + 1).toString()}`, path: { subpaths }, fill: { color: '#000000', alpha: 0, enabled: false }, stroke: { color: '#222224', alpha: 1, width: Math.max(0.85, Math.round(h * 0.5) / 4), enabled: true, cap: 'round', join: 'round' } };
  }),
});

export function buildPaintByNumbers(
  rgba: Uint8Array | Uint8ClampedArray, srcW: number, srcH: number, options: PaintByNumbersOptions,
  guide: PaintByNumbersSubjectGuide | null = null, hooks: Readonly<{ signal?: AbortSignal; onProgress?: (p: number) => void }> = {},
): PaintByNumbersResult {
  const page = segmentPaintByNumbers(rgba, srcW, srcH, options, guide, hooks.signal, hooks.onProgress);
  if (hooks.signal?.aborted) throw new PaintByNumbersCancelledError();
  const { width: w, height: h, subjectMask } = page;
  const detail = Math.max(0, Math.min(100, Number.isFinite(options.detail) ? options.detail : 50));
  const t = detail / 100; const long = Math.max(w, h);
  const outerW = r2(Math.max(1, long * (0.0032 - t * 0.001)));
  const innerW = r2(Math.max(0.65, outerW * 0.68));
  const subjectOnly = options.scope === 'subject' && page.hasSubject;
  const { L, a: tintA, b: tintB } = page.smoothed;
  const colorAt = (p: Pt) => { const i = Math.max(0, Math.min(h - 1, Math.round(p.y))) * w + Math.max(0, Math.min(w - 1, Math.round(p.x))); return [L[i]!, tintA[i]!, tintB[i]!] as const; };
  const chains = traceBorders(page.regionMap, page.grad, w, h).map(({ closed, isFrame, left, right, strength, points }): Chain => ({
    closed, isFrame, isThing: !isFrame && (left === -1) !== (right === -1), meanGrad: strength,
    colorJumpSq: left < 0 || right < 0 ? 0.4 : oklabDistSq(...colorAt(points[points.length >> 1]!), ...colorAt(points[0]!)), points,
  }));
  const scores = chains.filter((c) => !c.isFrame && !c.isThing).map((c) => c.meanGrad * 0.65 + Math.sqrt(c.colorJumpSq) * 0.35).sort((a, b) => a - b);
  const strong = scores.length > 4 ? Math.max(0.095, scores[Math.floor(scores.length * 0.7)]!) : 0.11;
  const hugsSub = (pts: readonly Pt[]) => {
    if (!subjectMask || pts.length < 10) return false;
    let hits = 0; let samples = 0;
    for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 24))) {
      const px = Math.max(2, Math.min(w - 3, Math.round(pts[i]!.x))); const py = Math.max(2, Math.min(h - 3, Math.round(pts[i]!.y)));
      samples += 1; let fg = false; let bg = false;
      for (let dy = -2; dy <= 2; dy += 2) for (let dx = -2; dx <= 2; dx += 2) { if (subjectMask[(py + dy) * w + px + dx]! >= 128) fg = true; else bg = true; }
      if (fg && bg) hits += 1;
    }
    return samples > 0 && hits / samples >= 0.45;
  };
  const outerSubs: VectorSubpath[] = []; const innerSubs: VectorSubpath[] = [];
  const lines = joinThroughAcrossStrength(chains.filter((ch) => !ch.isFrame).map((ch) => {
    const sal = ch.meanGrad * 0.65 + Math.sqrt(ch.colorJumpSq) * 0.35;
    return { points: ch.points, closed: ch.closed, strong: ch.isThing || (sal >= 0.06 && hugsSub(ch.points)) || (sal >= strong && ch.points.length >= 14) };
  }));
  const [sL, sA, sB] = [page.original.L, page.original.a, page.original.b].map((v) => boxBlurSeparable(boxBlurSeparable(v, w, h, 1), w, h, 1)) as [Float32Array, Float32Array, Float32Array];
  const edge = new Float32Array(w * h);
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x;
    const dl = ((sL[i + 1]! + sL[i + 1 - w]!) - (sL[i - 2]! + sL[i - 2 - w]!)) ** 2 + ((sL[i + w]! + sL[i + w - 1]!) - (sL[i - 2 * w]! + sL[i - 2 * w - 1]!)) ** 2;
    const da = ((sA[i + 1]! + sA[i + 1 - w]!) - (sA[i - 2]! + sA[i - 2 - w]!)) ** 2 + ((sA[i + w]! + sA[i + w - 1]!) - (sA[i - 2 * w]! + sA[i - 2 * w - 1]!)) ** 2;
    const db = ((sB[i + 1]! + sB[i + 1 - w]!) - (sB[i - 2]! + sB[i - 2 - w]!)) ** 2 + ((sB[i + w]! + sB[i + w - 1]!) - (sB[i - 2 * w]! + sB[i - 2 * w - 1]!)) ** 2;
    edge[i] = Math.sqrt(dl + (da + db) * 6);
  }
  const clear = w >= 5 && h >= 5 ? (p: Pt) => edge[Math.max(2, Math.min(h - 3, Math.round(p.y))) * w + Math.max(2, Math.min(w - 3, Math.round(p.x)))]! : () => 1;
  const keepOut = page.numbers.map((num) => ({
    x: num.x,
    y: num.y,
    r: Math.min(Math.max(0, num.radius - 0.3), num.fontSize * (num.colorNumber >= 10 ? 0.72 : 0.5) + outerW * 0.55 + 0.8),
  }));
  const finalized = straightenTrackedLines(lines, long, clear, { width: w, height: h }, keepOut);
  const shiftAnchor = (a: VectorSubpath['anchors'][number], target: Pt, isTail: boolean) => {
    const dx = r2(target.x) - a.x; const dy = r2(target.y) - a.y;
    const hKey = isTail ? 'hIn' : 'hOut'; const hPt = a[hKey];
    return { ...a, x: r2(target.x), y: r2(target.y), ...(hPt ? { [hKey]: { x: r2(hPt.x + dx), y: r2(hPt.y + dy) } } : {}) };
  };
  for (const { strong: isStrong, closed, points, corners, headShift, tailShift } of finalized) {
    const sub = fitPaintBorderCurve(points, closed, isStrong ? outerW : innerW, t, w, h, corners);
    if (!sub) continue;
    if (!sub.closed && (headShift || tailShift) && sub.anchors.length >= 2) {
      const anchors = [...sub.anchors];
      if (headShift) anchors[0] = shiftAnchor(anchors[0]!, headShift, false);
      if (tailShift) anchors[anchors.length - 1] = shiftAnchor(anchors.at(-1)!, tailShift, true);
      (isStrong ? outerSubs : innerSubs).push({ closed: false, anchors });
    } else {
      (isStrong ? outerSubs : innerSubs).push(sub);
    }
  }
  if (!subjectOnly) { const pad = r2(outerW * 0.5); outerSubs.push({ closed: true, anchors: [{ x: pad, y: pad }, { x: r2(w - pad), y: pad }, { x: r2(w - pad), y: r2(h - pad) }, { x: pad, y: r2(h - pad) }] }); }
  const toContent = (subs: VectorSubpath[], pfx: string, width: number): VectorContent => ({
    shapes: subs.map((sub, i) => ({ id: `${pfx}-${(i + 1).toString()}`, path: { subpaths: [sub] }, fill: { color: '#000000', alpha: 0, enabled: false }, stroke: { color: '#000000', alpha: 1, width, enabled: true, cap: 'round', join: 'round' } satisfies VectorStroke })),
  });
  const filledShapes: VectorShape[] = [];
  if (page.filledMap) {
    const byId = new Map<number, { area: number; pts: Pt[] }[]>();
    const signedArea = (pts: readonly Pt[]) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]!; return s + (p.x * q.y - q.x * p.y); }, 0) * 0.5;
    for (const ch of traceBorders(page.filledMap, page.grad, w, h)) {
      const cid = Math.max(ch.left, ch.right); if (!ch.closed || cid < 0 || ch.points.length < 3) continue;
      const list = byId.get(cid) ?? []; list.push({ area: signedArea(ch.points), pts: ch.points }); byId.set(cid, list);
    }
    const bend = Math.max(2, innerW * 1.4);
    for (const loops of byId.values()) {
      loops.sort((u, v) => Math.abs(v.area) - Math.abs(u.area));
      const subpaths = loops.map(({ area, pts }, idx) => fitCalmCurve((idx === 0 ? area < 0 : area > 0) ? [...pts].reverse() : pts, true, { minBendPx: bend, fitTolPx: 0.65, bounds: { width: w, height: h } })).filter((s): s is VectorSubpath => s !== null);
      if (subpaths.length) filledShapes.push({ id: `pbn-fill-${(filledShapes.length + 1).toString()}`, path: { subpaths }, fill: { color: '#38383a', alpha: 1, enabled: true }, stroke: { color: '#000000', alpha: 0, width: 0, enabled: false } });
    }
  }
  hooks.onProgress?.(1);
  return { scope: subjectOnly ? 'subject' : 'whole', width: w, height: h, hasSubject: page.hasSubject, outerLines: toContent(outerSubs, 'pbn-out', outerW), innerLines: toContent(innerSubs, 'pbn-in', innerW), filledLines: { shapes: filledShapes }, numberLines: buildNumberShapes(page.numbers), palette: page.palette, numbers: page.numbers, referenceImage: page.referenceImage, quality: page.quality, outerStrokeWidth: outerW, innerStrokeWidth: innerW };
}
