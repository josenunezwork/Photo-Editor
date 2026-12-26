import { boxBlurSeparable } from '@/lib/pixelOps/scalarFieldFilter';
import type { VectorAnchor, VectorContent, VectorShape, VectorStroke, VectorSubpath } from '@/model/VectorContent';

import { oklabDistSq, segmentColoringPage, type SegmentedPage } from './coloringPageRegions';
import { ColoringPageCancelledError, type ColoringPageOptions, type ColoringPageResult, type ColoringPageSubjectGuide, type FieldNumberPlacement } from './coloringPageTypes';

interface Pt { readonly x: number; readonly y: number }
interface Chain { readonly closed: boolean; readonly isFrame: boolean; readonly isThing: boolean; readonly meanGrad: number; readonly colorJumpSq: number; readonly points: Pt[] }
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const GLYPHS = ['30 51 65 59 39 19 15 11 30', '22 31 39;29 59', '12 21 31 51 63 55 19 69', '12 21 41 62 54 35 56 68 49 29 18', '59 51 17 67', '51 11 15 34 54 67 59 39 19', '51 41 21 15 18 39 59 67 55 35 16', '11 61 29', '35 14 12 21 31 41 52 54 35;35 16 18 29 39 59 68 56 35', '54 45 25 13 21 31 51 65 58 39 19'];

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

function rdp(pts: readonly Pt[], tol: number): Pt[] {
  if (pts.length <= 2) return [...pts];
  const a = pts[0]!; const b = pts.at(-1)!; const dx = b.x - a.x; const dy = b.y - a.y; const len = Math.hypot(dx, dy);
  let maxD = 0; let idx = 0;
  for (let i = 1; i < pts.length - 1; i += 1) { const d = len > 1e-5 ? Math.abs((pts[i]!.x - a.x) * dy - (pts[i]!.y - a.y) * dx) / len : Math.hypot(pts[i]!.x - a.x, pts[i]!.y - a.y); if (d > maxD) { maxD = d; idx = i; } }
  return maxD > tol ? [...rdp(pts.slice(0, idx + 1), tol).slice(0, -1), ...rdp(pts.slice(idx), tol)] : [a, b];
}

function fitSmoothBezier(raw: readonly Pt[], closed: boolean, passes: number, tol: number): VectorSubpath | null {
  const n = raw.length; if (n < 2) return null;
  let cur = raw.map((p) => ({ ...p })); let nxt = cur.map((p) => ({ ...p }));
  for (let p = 0; p < passes && n >= 3; p += 1) for (const f of [0.5, -0.46]) {
    for (let i = 0; i < n; i += 1) { const s = cur[i]!; if (!closed && (i === 0 || i === n - 1)) { nxt[i] = s; continue; } const a = cur[(i - 1 + n) % n]!; const b = cur[(i + 1) % n]!; nxt[i] = { x: s.x + ((a.x + b.x) * 0.5 - s.x) * f, y: s.y + ((a.y + b.y) * 0.5 - s.y) * f }; }
    [cur, nxt] = [nxt, cur];
  }
  let simp: Pt[];
  if (!closed) { simp = rdp(cur, tol); } else {
    let sp = 0; let best = -1;
    for (let i = 1; i < cur.length; i += 1) { const d = Math.hypot(cur[i]!.x - cur[0]!.x, cur[i]!.y - cur[0]!.y); if (d > best) { best = d; sp = i; } }
    simp = [...rdp(cur.slice(0, sp + 1), tol).slice(0, -1), ...rdp([...cur.slice(sp), cur[0]!], tol).slice(0, -1)];
  }
  if (simp.length < 2) return null;
  const m = simp.length;
  const anchors: VectorAnchor[] = simp.map((p, i) => {
    if (!closed && (i === 0 || i === m - 1)) return { x: r2(p.x), y: r2(p.y) };
    const prev = simp[(i - 1 + m) % m]!; const next = simp[(i + 1) % m]!;
    const l1 = Math.hypot(p.x - prev.x, p.y - prev.y); const l2 = Math.hypot(next.x - p.x, next.y - p.y);
    if (l1 < 1e-4 || l2 < 1e-4 || ((p.x - prev.x) * (next.x - p.x) + (p.y - prev.y) * (next.y - p.y)) / (l1 * l2) < 0.3) return { x: r2(p.x), y: r2(p.y) };
    const tx = (next.x - prev.x) / 6; const ty = (next.y - prev.y) / 6;
    return { x: r2(p.x), y: r2(p.y), hIn: { x: r2(p.x - tx), y: r2(p.y - ty) }, hOut: { x: r2(p.x + tx), y: r2(p.y + ty) } };
  });
  return { closed, anchors };
}

function extractFacialLines({ width: w, height: h, original, regionMap, distSq, protectMask }: SegmentedPage, outerW: number, detail: number, tol: number): VectorSubpath[] {
  if (!protectMask) return [];
  const minD2 = Math.max(10, Math.min(16, outerW * 3)) ** 2; const th = 0.062 - (detail / 100) * 0.012;
  const sm = boxBlurSeparable(original.L, w, h, 1); const lg = boxBlurSeparable(original.L, w, h, 5);
  const val = new Float32Array(w * h); const ridge = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) if (protectMask[i] && regionMap[i]! >= 0 && distSq[i]! >= minD2 && sm[i]! < 0.72) val[i] = Math.max(0, lg[i]! - sm[i]!);
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) { const i = y * w + x; const v = val[i]!; if (v >= th && ((v >= val[i - w]! && v >= val[i + w]!) || (v >= val[i - 1]! && v >= val[i + 1]!))) ridge[i] = 1; }
  const vis = new Uint8Array(w * h); const out: VectorSubpath[] = [];
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]] as const;
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) if (ridge[y * w + x] && !vis[y * w + x]) {
    const pts: Pt[] = []; let cx = x; let cy = y;
    while (true) { vis[cy * w + cx] = 1; pts.push({ x: cx + 0.5, y: cy + 0.5 }); let nx = -1; let ny = -1; let bv = 0; for (const [dx, dy] of dirs) { const ni = (cy + dy) * w + cx + dx; if (ridge[ni] && !vis[ni] && val[ni]! > bv) { bv = val[ni]!; nx = cx + dx; ny = cy + dy; } } if (nx < 0) break; cx = nx; cy = ny; }
    if (pts.length >= Math.max(7, Math.round(Math.min(w, h) * 0.015))) { const sub = fitSmoothBezier(pts, false, 2, tol * 0.85); if (sub) out.push(sub); }
  }
  return out;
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
  const page = segmentColoringPage(rgba, srcW, srcH, options, guide, hooks.signal, hooks.onProgress);
  if (hooks.signal?.aborted) throw new ColoringPageCancelledError();
  const { width: w, height: h, subjectMask } = page;
  const detail = Math.max(0, Math.min(100, Number.isFinite(options.detail) ? options.detail : 50));
  const t = detail / 100; const long = Math.max(w, h);
  const outerW = r2(options.kind === 'coloring' ? Math.max(1.2, long * (0.0056 - t * 0.002)) : Math.max(1, long * (0.0032 - t * 0.001)));
  const innerW = r2(Math.max(0.65, outerW * (options.kind === 'coloring' ? 0.52 : 0.68)));
  const subjectOnly = options.scope === 'subject' && page.hasSubject;
  const chains = extractChains(page);
  const tol = options.kind === 'paint-by-numbers' ? 1.8 - t * 0.5 : 1.6 - t * 0.55;
  const passes = options.kind === 'paint-by-numbers' ? (t < 0.35 ? 6 : 5) : (t < 0.35 ? 4 : 3);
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
    const sub = fitSmoothBezier(ch.points, ch.closed, passes, tol); if (!sub) continue;
    const sal = ch.meanGrad * 0.65 + Math.sqrt(ch.colorJumpSq) * 0.35;
    if (ch.isThing || (sal >= 0.06 && hugsSub(ch.points)) || (sal >= strong && ch.points.length >= 14)) outerSubs.push(sub); else innerSubs.push(sub);
  }
  if (!subjectOnly) { const pad = r2(outerW * 0.5); outerSubs.push({ closed: true, anchors: [{ x: pad, y: pad }, { x: r2(w - pad), y: pad }, { x: r2(w - pad), y: r2(h - pad) }, { x: pad, y: r2(h - pad) }] }); }
  if (options.kind === 'coloring' && page.protectMask) innerSubs.push(...extractFacialLines(page, outerW, detail, tol));
  const toContent = (subs: VectorSubpath[], pfx: string, width: number): VectorContent => ({
    shapes: subs.map((sub, i) => ({ id: `${pfx}-${(i + 1).toString()}`, path: { subpaths: [sub] }, fill: { color: '#000000', alpha: 0, enabled: false }, stroke: { color: '#000000', alpha: 1, width, enabled: true, cap: 'round', join: 'round' } satisfies VectorStroke })),
  });
  hooks.onProgress?.(1);
  return { kind: options.kind, scope: subjectOnly ? 'subject' : 'whole', width: w, height: h, hasSubject: page.hasSubject, outerLines: toContent(outerSubs, 'coloring-out', outerW), innerLines: toContent(innerSubs, 'coloring-in', innerW), numberLines: options.kind === 'paint-by-numbers' ? buildNumberShapes(page.numbers) : { shapes: [] }, palette: page.palette, numbers: page.numbers, referenceImage: page.referenceImage, quality: page.quality, outerStrokeWidth: outerW, innerStrokeWidth: innerW };
}
