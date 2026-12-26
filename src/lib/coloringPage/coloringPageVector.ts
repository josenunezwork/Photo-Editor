import type { VectorContent, VectorShape, VectorStroke, VectorSubpath } from '@/model/VectorContent';

import { fitCalmCurve } from './coloringPageCurves';
import { buildCoherentColoringPage } from './coloringPageLines';
import { oklabDistSq, segmentColoringPage, type SegmentedPage } from './coloringPageRegions';
import { ColoringPageCancelledError, type ColoringPageOptions, type ColoringPageResult, type ColoringPageSubjectGuide, type FieldNumberPlacement } from './coloringPageTypes';

interface Pt { readonly x: number; readonly y: number }
interface Chain { readonly closed: boolean; readonly isFrame: boolean; readonly isThing: boolean; readonly meanGrad: number; readonly colorJumpSq: number; readonly points: Pt[] }
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const GLYPHS = ['21 41 53 57 49 29 17 13 21', '22 31 39;29 59', '12 21 31 51 63 55 19 69', '12 21 41 62 54 35 56 68 49 29 18', '59 51 17 67', '51 11 15 34 54 67 59 39 19', '51 41 21 15 18 39 59 67 55 35 16', '11 61 29', '35 14 12 21 31 41 52 54 35;35 16 18 29 39 59 68 56 35', '54 45 25 13 21 31 51 65 58 39 19'];

function extractChains({ width: w, height: h, regionMap, grad, smoothed: sm }: SegmentedPage): Chain[] {
  const sv = w + 1; const nv = sv * (h + 1);
  const at = (x: number, y: number) => (x < 0 || x >= w || y < 0 || y >= h ? -2 : regionMap[y * w + x]!);
  const edges: Array<[number, number, number, number, number, number]> = []; const deg = new Uint8Array(nv);
  const push = (u: number, v: number, l: number, r: number, g: number, f: number) => { edges.push([u, v, l, r, g, f]); deg[u]! += 1; deg[v]! += 1; };
  for (let y = 0; y <= h; y += 1) for (let x = 0; x < w; x += 1) { const l = at(x, y - 1); const r = at(x, y); if (l !== r && (l >= 0 || r >= 0)) push(y * sv + x, y * sv + x + 1, l, r, Math.max(y > 0 ? grad[(y - 1) * w + x]! : 0, y < h ? grad[y * w + x]! : 0), y === 0 || y === h ? 1 : 0); }
  for (let y = 0; y < h; y += 1) for (let x = 0; x <= w; x += 1) { const l = at(x, y); const r = at(x - 1, y); if (l !== r && (l >= 0 || r >= 0)) push(y * sv + x, (y + 1) * sv + x, l, r, Math.max(x < w ? grad[y * w + x]! : 0, x > 0 ? grad[y * w + x - 1]! : 0), x === 0 || x === w ? 1 : 0); }
  const nc = edges.length; const off = new Int32Array(nv + 1); for (let v = 0; v < nv; v += 1) off[v + 1] = off[v]! + deg[v]!;
  const cur = new Int32Array(off); const adj = new Int32Array(nc * 2);
  for (let e = 0; e < nc; e += 1) { adj[cur[edges[e]![0]]++] = e * 2; adj[cur[edges[e]![1]]++] = e * 2 + 1; }
  const nextH = new Int32Array(nc * 2).fill(-1); const junc = new Uint8Array(nv);
  for (let v = 0; v < nv; v += 1) if (deg[v]) {
    const vx = v % sv; const vy = (v - vx) / sv;
    if (deg[v] === 2 && !((vx === 0 || vx === w) && (vy === 0 || vy === h)) && edges[adj[off[v]!]! >> 1]![5] === edges[adj[off[v]! + 1]! >> 1]![5]) { const h0 = adj[off[v]!]!; const h1 = adj[off[v]! + 1]!; nextH[h0 ^ 1] = h1; nextH[h1 ^ 1] = h0; } else junc[v] = 1;
  }
  const vis = new Uint8Array(nc); const chains: Chain[] = [];
  const emit = (halfs: number[], closed: boolean) => {
    const [, , l, r] = edges[halfs[0]! >> 1]!; let gSum = 0; let isFrame = true;
    const points = halfs.map((hk) => { const ed = edges[hk >> 1]!; gSum += ed[4]; if (!ed[5]) isFrame = false; const u = ed[hk & 1]!; return { x: u % sv, y: (u - (u % sv)) / sv }; });
    if (!closed) { const u = edges[halfs.at(-1)! >> 1]![(halfs.at(-1)! & 1) ^ 1]!; points.push({ x: u % sv, y: (u - (u % sv)) / sv }); }
    const idx = (pt: Pt) => Math.max(0, Math.min(h - 1, Math.round(pt.y))) * w + Math.max(0, Math.min(w - 1, Math.round(pt.x)));
    const pA = idx(points[points.length >> 1]!); const pB = idx(points[0]!);
    chains.push({ closed, isFrame, isThing: !isFrame && ((l === -1 && r >= 0) || (r === -1 && l >= 0)), meanGrad: gSum / Math.max(1, halfs.length), colorJumpSq: l < 0 || r < 0 ? 0.4 : oklabDistSq(sm.L[pA]!, sm.a[pA]!, sm.b[pA]!, sm.L[pB]!, sm.a[pB]!, sm.b[pB]!), points });
  };
  for (let v = 0; v < nv; v += 1) if (junc[v]) for (let k = off[v]!; k < off[v + 1]!; k += 1) if (!vis[adj[k]! >> 1]) { const list: number[] = []; let hk = adj[k]!; while (hk >= 0) { vis[hk >> 1] = 1; list.push(hk); if (junc[edges[hk >> 1]![(hk & 1) ^ 1]!]) break; hk = nextH[hk]!; } emit(list, false); }
  for (let e = 0; e < nc; e += 1) if (!vis[e]) { const list: number[] = []; let hk = e * 2; do { vis[hk >> 1] = 1; list.push(hk); hk = nextH[hk]!; } while (hk >= 0 && hk !== e * 2); emit(list, true); }
  return chains;
}

function fitPaintBorderCurve(raw: readonly Pt[], closed: boolean, lineW: number, detailNorm: number, w: number, h: number): VectorSubpath | null {
  const minBend = Math.max(lineW * 3, 4.5 - detailNorm * 1.4);
  const fitTol = Math.max(0.85, 1.55 - detailNorm * 0.45);
  return fitCalmCurve(raw, closed, {
    minBendPx: minBend,
    fitTolPx: fitTol,
    cornerAngleRad: (58 * Math.PI) / 180,
    bounds: { width: w, height: h },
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

export function buildColoringPage(
  rgba: Uint8Array | Uint8ClampedArray, srcW: number, srcH: number, options: ColoringPageOptions,
  guide: ColoringPageSubjectGuide | null = null, hooks: Readonly<{ signal?: AbortSignal; onProgress?: (p: number) => void }> = {},
): ColoringPageResult {
  if (options.kind === 'coloring') {
    return buildCoherentColoringPage(rgba, srcW, srcH, options, guide, hooks);
  }
  const page = segmentColoringPage(rgba, srcW, srcH, options, guide, hooks.signal, hooks.onProgress);
  if (hooks.signal?.aborted) throw new ColoringPageCancelledError();
  const { width: w, height: h, subjectMask } = page;
  const detail = Math.max(0, Math.min(100, Number.isFinite(options.detail) ? options.detail : 50));
  const t = detail / 100; const long = Math.max(w, h);
  const outerW = r2(Math.max(1, long * (0.0032 - t * 0.001)));
  const innerW = r2(Math.max(0.65, outerW * 0.68));
  const subjectOnly = options.scope === 'subject' && page.hasSubject;
  const chains = extractChains(page);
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
  for (const ch of chains) {
    if (ch.isFrame) continue;
    const sal = ch.meanGrad * 0.65 + Math.sqrt(ch.colorJumpSq) * 0.35;
    const isOuter = ch.isThing || (sal >= 0.06 && hugsSub(ch.points)) || (sal >= strong && ch.points.length >= 14);
    const sub = fitPaintBorderCurve(ch.points, ch.closed, isOuter ? outerW : innerW, t, w, h); if (!sub) continue;
    if (isOuter) outerSubs.push(sub); else innerSubs.push(sub);
  }
  if (!subjectOnly) { const pad = r2(outerW * 0.5); outerSubs.push({ closed: true, anchors: [{ x: pad, y: pad }, { x: r2(w - pad), y: pad }, { x: r2(w - pad), y: r2(h - pad) }, { x: pad, y: r2(h - pad) }] }); }
  const toContent = (subs: VectorSubpath[], pfx: string, width: number): VectorContent => ({
    shapes: subs.map((sub, i) => ({ id: `${pfx}-${(i + 1).toString()}`, path: { subpaths: [sub] }, fill: { color: '#000000', alpha: 0, enabled: false }, stroke: { color: '#000000', alpha: 1, width, enabled: true, cap: 'round', join: 'round' } satisfies VectorStroke })),
  });
  hooks.onProgress?.(1);
  return { kind: 'paint-by-numbers', scope: subjectOnly ? 'subject' : 'whole', width: w, height: h, hasSubject: page.hasSubject, outerLines: toContent(outerSubs, 'coloring-out', outerW), innerLines: toContent(innerSubs, 'coloring-in', innerW), numberLines: buildNumberShapes(page.numbers), palette: page.palette, numbers: page.numbers, referenceImage: page.referenceImage, quality: page.quality, outerStrokeWidth: outerW, innerStrokeWidth: innerW };
}
