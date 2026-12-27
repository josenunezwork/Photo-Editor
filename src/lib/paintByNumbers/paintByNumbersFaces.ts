import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { boxBlurSeparable } from '@/lib/pixelOps/scalarFieldFilter';

import { closedFields, lineEvidence, type LabPlanes } from './paintByNumbersFields';
import type { PaintByNumbersSubjectGuide } from './paintByNumbersTypes';

export interface FaceOklabImage {
  readonly width: number;
  readonly height: number;
  readonly L: Float32Array;
  readonly a: Float32Array;
  readonly b: Float32Array;
}

export interface FaceRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly fw: number;
  readonly fh: number;
}

export interface FaceRegion {
  readonly id: number;
  readonly colorIndex: number;
  readonly thingId: number;
  readonly pixels: number;
  readonly sumL: number;
  readonly sumA: number;
  readonly sumB: number;
  readonly touchesFrame: boolean;
  readonly inscribedRadius: number;
  readonly faceHits: number;
  readonly subHits: number;
}

export function paintByNumbersWorkLimit(srcW: number, srcH: number, faceBoxes?: PaintByNumbersSubjectGuide['faceBoxes']): number {
  if (!faceBoxes?.length) return 768;
  const h768 = srcH * Math.min(1, 768 / Math.max(1, srcW, srcH));
  return faceBoxes.some((bx) => bx.height * h768 < 220) ? 1152 : 768;
}

export function buildFaceProtectMask(
  faceBoxes: PaintByNumbersSubjectGuide['faceBoxes'],
  subjectMask: Uint8Array | null,
  w: number,
  h: number,
): { readonly protectMask: Uint8Array | null; readonly faceRects: readonly FaceRect[] } {
  if (!faceBoxes?.length) return { protectMask: null, faceRects: [] };
  const protectMask = new Uint8Array(w * h);
  const faceRects: FaceRect[] = [];
  for (const bx of faceBoxes) {
    const x0 = Math.max(0, Math.floor(bx.x * w));
    const x1 = Math.min(w - 1, Math.ceil((bx.x + bx.width) * w) - 1);
    const y0 = Math.max(0, Math.floor(bx.y * h));
    const y1 = Math.min(h - 1, Math.ceil((bx.y + bx.height) * h) - 1);
    const fw = x1 - x0 + 1;
    const fh = y1 - y0 + 1;
    if (fw < 4 || fh < 4) continue;
    faceRects.push({ x0, y0, x1, y1, fw, fh });
    const cx = (x0 + x1) * 0.5;
    const cy = (y0 + y1) * 0.5;
    const rx = fw * 0.575;
    const ry = fh * 0.56;
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 1) continue;
        const i = y * w + x;
        if (!subjectMask || subjectMask[i]! >= 128) protectMask[i] = 1;
      }
    }
  }
  return { protectMask: faceRects.length ? protectMask : null, faceRects };
}

/**
 * Computes wide line evidence at half resolution and upsamples back when the page was upscaled above 768 px,
 * keeping small-face runtime well under the ceiling without altering 768 px non-face pages.
 */
export function wideLineStrengthScaled(lab: LabPlanes, w: number, h: number): Float32Array {
  const hw = Math.max(16, w >> 1);
  const hh = Math.max(16, h >> 1);
  const hLab = lab.map((plane) => {
    const out = new Float32Array(hw * hh);
    for (let y = 0; y < hh; y += 1) {
      const sy = Math.min(h - 2, y * 2);
      for (let x = 0; x < hw; x += 1) {
        const sx = Math.min(w - 2, x * 2);
        const i = sy * w + sx;
        out[y * hw + x] = (plane[i]! + plane[i + 1]! + plane[i + w]! + plane[i + w + 1]!) * 0.25;
      }
    }
    return out;
  }) as unknown as LabPlanes;
  const low = lineEvidence(hLab, hw, hh, Math.max(hw, hh) * 0.011).strength;
  const up = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const fy = (y + 0.5) * (hh / h) - 0.5;
    const y0 = Math.max(0, Math.min(hh - 1, Math.floor(fy)));
    const y1 = Math.min(hh - 1, y0 + 1);
    const wy = Math.max(0, Math.min(1, fy - y0));
    for (let x = 0; x < w; x += 1) {
      const fx = (x + 0.5) * (hw / w) - 0.5;
      const x0 = Math.max(0, Math.min(hw - 1, Math.floor(fx)));
      const x1 = Math.min(hw - 1, x0 + 1);
      const wx = Math.max(0, Math.min(1, fx - x0));
      const a = low[y0 * hw + x0]! * (1 - wx) + low[y0 * hw + x1]! * wx;
      const b = low[y1 * hw + x0]! * (1 - wx) + low[y1 * hw + x1]! * wx;
      up[y * w + x] = a * (1 - wy) + b * wy;
    }
  }
  return up;
}

/**
 * Runs local `near` line evidence + `closedFields` strictly inside each face crop so real facial features
 * stay crisp while cheeks/freckles remain calm and pixels outside `protectMask` stay identical to baseline.
 */
export function flattenFaceCrops(
  original: FaceOklabImage,
  smoothed: FaceOklabImage,
  baseFlattened: FaceOklabImage,
  t: number,
  protect: Uint8Array,
  faceRects: readonly FaceRect[],
): FaceOklabImage {
  const { width: w, height: h, L, a, b } = original;
  const long = Math.max(w, h);
  const outL = new Float32Array(baseFlattened.L);
  const outA = new Float32Array(baseFlattened.a);
  const outB = new Float32Array(baseFlattened.b);
  for (const fr of faceRects) {
    const reach = Math.max(1.8, Math.min(3.4, fr.fh * 0.011));
    const pad = Math.ceil(reach * 2) + 2;
    const cx0 = Math.max(0, fr.x0 - pad);
    const cy0 = Math.max(0, fr.y0 - pad);
    const cx1 = Math.min(w - 1, fr.x1 + pad);
    const cy1 = Math.min(h - 1, fr.y1 + pad);
    const cw = cx1 - cx0 + 1;
    const ch = cy1 - cy0 + 1;
    const cL = new Float32Array(cw * ch);
    const cA = new Float32Array(cw * ch);
    const cB = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y += 1) {
      const sRow = (cy0 + y) * w + cx0;
      const dRow = y * cw;
      for (let x = 0; x < cw; x += 1) {
        cL[dRow + x] = L[sRow + x]!;
        cA[dRow + x] = a[sRow + x]! * 2.45;
        cB[dRow + x] = b[sRow + x]! * 2.45;
      }
    }
    const faceNear = lineEvidence([cL, cA, cB], cw, ch, reach);
    // Boost strong feature edges up to x6 so small eyes/brows/mouth survive closedFields without amplifying smooth cheek shading or freckles.
    const boosted = new Float32Array(faceNear.strength.length);
    for (let i = 0; i < boosted.length; i += 1) {
      const s = faceNear.strength[i]!;
      const u = Math.max(0, Math.min(1, (s - 0.04) / 0.05));
      boosted[i] = s * (1 + 5 * u * u * (3 - 2 * u));
    }
    const fields = closedFields(
      { strength: boosted, turn: faceNear.turn },
      [cL, cA, cB],
      cw,
      ch,
      { keep: 0.04 - t * 0.024, calmArea: w * h * (0.004 - t * 0.003), calmWidth: long * 0.016 },
    );
    const sumL: number[] = [];
    const sumA: number[] = [];
    const sumB: number[] = [];
    const cnt: number[] = [];
    for (let y = 0; y < ch; y += 1) {
      const sRow = (cy0 + y) * w + cx0;
      const dRow = y * cw;
      for (let x = 0; x < cw; x += 1) {
        const f = fields[dRow + x]!;
        sumL[f] = (sumL[f] ?? 0) + smoothed.L[sRow + x]!;
        sumA[f] = (sumA[f] ?? 0) + smoothed.a[sRow + x]!;
        sumB[f] = (sumB[f] ?? 0) + smoothed.b[sRow + x]!;
        cnt[f] = (cnt[f] ?? 0) + 1;
      }
    }
    for (let y = fr.y0; y <= fr.y1; y += 1) {
      for (let x = fr.x0; x <= fr.x1; x += 1) {
        const gi = y * w + x;
        if (!protect[gi]) continue;
        const f = fields[(y - cy0) * cw + (x - cx0)]!;
        const c = cnt[f]!;
        outL[gi] = sumL[f]! / c;
        outA[gi] = sumA[f]! / c;
        outB[gi] = sumB[f]! / c;
      }
    }
  }
  return { width: w, height: h, L: outL, a: outA, b: outB };
}

/**
 * Merges adjacent skin patches in or touching a face whose tint matches and lightness differs by less than 0.06,
 * without chaining across highlight-to-shadow or merging subject skin into background.
 */
export function calmFaceSkin(
  regionMap: Int32Array,
  regions: readonly FaceRegion[],
  labelMap: Int32Array,
  thingMap: Uint8Array,
  protect: Uint8Array,
  subjectMask: Uint8Array | null,
  w: number,
  h: number,
): boolean {
  const isSubject = (r: FaceRegion) => !subjectMask || r.subHits >= r.pixels * 0.6;
  const isFaceCore = (r: FaceRegion) => r.faceHits >= r.pixels * 0.5;
  const touchesFace = (r: FaceRegion) => r.faceHits >= Math.min(40, r.pixels * 0.2);
  const border = new Map<number, { u: number; v: number; total: number; inFace: number }>();
  const add = (u: number, v: number, inFace: boolean) => {
    if (u === v) return;
    const ru = regions[u]!;
    const rv = regions[v]!;
    if (ru.thingId !== rv.thingId || !isSubject(ru) || !isSubject(rv)) return;
    if (!((isFaceCore(ru) && touchesFace(rv)) || (isFaceCore(rv) && touchesFace(ru)))) return;
    const lo = u < v ? u : v;
    const hi = u < v ? v : u;
    const key = lo * regions.length + hi;
    let entry = border.get(key);
    if (!entry) {
      entry = { u: lo, v: hi, total: 0, inFace: 0 };
      border.set(key, entry);
    }
    entry.total += 1;
    if (inFace) entry.inFace += 1;
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const r = regionMap[i]!;
      if (r < 0) continue;
      if (x + 1 < w && regionMap[i + 1]! >= 0 && regionMap[i + 1] !== r) {
        add(r, regionMap[i + 1]!, Boolean(protect[i] || protect[i + 1]));
      }
      if (y + 1 < h && regionMap[i + w]! >= 0 && regionMap[i + w] !== r) {
        add(r, regionMap[i + w]!, Boolean(protect[i] || protect[i + w]));
      }
    }
  }
  const cands = [...border.values()]
    .filter((e) => e.inFace >= e.total * 0.45)
    .map(({ u, v }) => {
      const ru = regions[u]!;
      const rv = regions[v]!;
      const dL = Math.abs(ru.sumL / ru.pixels - rv.sumL / rv.pixels);
      const dT = Math.hypot(ru.sumA / ru.pixels - rv.sumA / rv.pixels, ru.sumB / ru.pixels - rv.sumB / rv.pixels);
      return { u, v, dL, dT };
    })
    .filter((c) => c.dL < 0.06 && c.dT < 0.032)
    .sort((x, y) => (x.dL + x.dT * 2) - (y.dL + y.dT * 2));
  if (!cands.length) return false;
  const par = Int32Array.from({ length: regions.length }, (_, i) => i);
  const cPx = Float64Array.from(regions, (r) => r.pixels);
  const minL = Float64Array.from(regions, (r) => r.sumL / r.pixels);
  const maxL = Float64Array.from(minL);
  const minA = Float64Array.from(regions, (r) => r.sumA / r.pixels);
  const maxA = Float64Array.from(minA);
  const minB = Float64Array.from(regions, (r) => r.sumB / r.pixels);
  const maxB = Float64Array.from(minB);
  const find = (x: number): number => { let c = x; while (par[c] !== c) c = par[c]!; return c; };
  let merged = false;
  for (const { u, v } of cands) {
    const ru = find(u);
    const rv = find(v);
    if (ru === rv) continue;
    const loL = Math.min(minL[ru]!, minL[rv]!);
    const hiL = Math.max(maxL[ru]!, maxL[rv]!);
    if (hiL - loL >= 0.06) continue;
    const loA = Math.min(minA[ru]!, minA[rv]!);
    const hiA = Math.max(maxA[ru]!, maxA[rv]!);
    const loB = Math.min(minB[ru]!, minB[rv]!);
    const hiB = Math.max(maxB[ru]!, maxB[rv]!);
    if (Math.hypot(hiA - loA, hiB - loB) >= 0.034) continue;
    const [into, gone] = cPx[ru]! >= cPx[rv]! ? [ru, rv] : [rv, ru];
    par[gone] = into;
    cPx[into]! += cPx[gone]!;
    minL[into] = loL;
    maxL[into] = hiL;
    minA[into] = loA;
    maxA[into] = hiA;
    minB[into] = loB;
    maxB[into] = hiB;
    merged = true;
  }
  if (!merged) return false;
  for (let i = 0; i < regionMap.length; i += 1) {
    const rid = regionMap[i]!;
    if (rid < 0) continue;
    const rt = find(rid);
    if (rt !== rid) {
      labelMap[i] = regions[rt]!.colorIndex;
      thingMap[i] = regions[rt]!.thingId;
    }
  }
  return true;
}

/**
 * Monotonically resolves every 2x2 diagonal saddle until fixpoint so every boundary vertex has degree 2
 * and `traceBorders` emits strictly closed contours with zero dropped open chains.
 */
export function resolveMaskSaddles(mask: Uint8Array, w: number, h: number, x0 = 0, y0 = 0, x1 = w - 2, y1 = h - 2): void {
  const minX = Math.max(0, x0);
  const minY = Math.max(0, y0);
  const maxX = Math.min(w - 2, x1);
  const maxY = Math.min(h - 2, y1);
  let changed = true;
  while (changed) {
    changed = false;
    for (let y = minY; y <= maxY; y += 1) {
      const row = y * w;
      for (let x = minX; x <= maxX; x += 1) {
        const i = row + x;
        const a = mask[i]!;
        const b = mask[i + 1]!;
        const c = mask[i + w]!;
        const d = mask[i + w + 1]!;
        if (a && d && !b && !c) { mask[i + 1] = 1; changed = true; }
        else if (b && c && !a && !d) { mask[i] = 1; changed = true; }
      }
    }
  }
}

/** Maximum pixel distance from any pixel of a component to its boundary (approximate half-thickness). */
function maxComponentRadius(labels: Int32Array, id: number, x0: number, y0: number, bw: number, bh: number, stride: number): number {
  const dist = new Int16Array(bw * bh);
  for (let y = 0; y < bh; y += 1) {
    for (let x = 0; x < bw; x += 1) {
      if (labels[(y0 + y) * stride + x0 + x] !== id) continue;
      if (x === 0 || y === 0 || x === bw - 1 || y === bh - 1) { dist[y * bw + x] = 1; continue; }
      const up = dist[(y - 1) * bw + x]!;
      const left = dist[y * bw + x - 1]!;
      dist[y * bw + x] = Math.min(up, left) + 1;
    }
  }
  let maxD = 0;
  for (let y = bh - 1; y >= 0; y -= 1) {
    for (let x = bw - 1; x >= 0; x -= 1) {
      let d = dist[y * bw + x]!;
      if (!d) continue;
      if (x < bw - 1 && y < bh - 1) {
        d = Math.min(d, dist[(y + 1) * bw + x]! + 1, dist[y * bw + x + 1]! + 1);
        dist[y * bw + x] = d;
      }
      if (d > maxD) maxD = d;
    }
  }
  return maxD;
}

/**
 * Collects unreadable (`< strictRad`) small dark facial features (eyes/lashes, brows, nostrils, mouth parting line)
 * inside strictly symmetric face feature zones, scaled by `detail`, into a saddle-free component map for dark-gray printing.
 */
export function buildFilledDarkMap(
  original: FaceOklabImage,
  protect: Uint8Array,
  faceRects: readonly FaceRect[],
  strictRad: number,
  faceMinRad: number,
  faceMinArea: number,
  detailNorm: number,
): Int32Array<ArrayBuffer> | null {
  const { width: w, height: h, L } = original;
  const n = w * h;
  if (!faceRects.length) return null;

  const mask = new Uint8Array(n);
  let anyDark = false;
  // Detail scales minimum size, contrast threshold, and max filled shapes per face so "Small children" (d20) stays calm.
  const minArea = Math.round(faceMinArea * (1.15 - detailNorm * 0.55));
  const maxPerFace = detailNorm <= 0.3 ? 5 : detailNorm <= 0.65 ? 8 : 11;
  // Gate strictly below `strictRad` (areas where no readable number fits).
  const maxThickRad = strictRad * 0.85;

  let minMaskX = w - 1; let minMaskY = h - 1; let maxMaskX = 0; let maxMaskY = 0;

  for (const fr of faceRects) {
    const { x0, y0, fw, fh } = fr;
    const crop = new Float32Array(fw * fh);
    const innerLs: number[] = [];
    for (let y = 0; y < fh; y += 1) {
      const sampleRow = (y & 1) === 0 && y >= fh * 0.22 && y <= fh * 0.80;
      for (let x = 0; x < fw; x += 1) {
        const gi = (y0 + y) * w + (x0 + x);
        const lv = L[gi]!;
        crop[y * fw + x] = lv;
        // Sample every column on even rows so horizontal mirroring produces the exact same skin lightness percentile.
        if (sampleRow && protect[gi] && Math.abs((x + 0.5) / fw - 0.5) <= 0.34) {
          innerLs.push(lv);
        }
      }
    }
    if (!innerLs.length) continue;
    innerLs.sort((u, v) => u - v);
    const skinP65 = innerLs[Math.floor(innerLs.length * 0.65)]!;

    // Scale lightness drop slightly with skin lightness so dark-skin mouth lines show while fair-skin pink lips do not turn into heavy bars.
    const toneScale = 0.60 + 0.60 * skinP65;
    const valleyDrop = (0.138 - detailNorm * 0.024) * toneScale;
    const mouthCreaseDrop = (0.072 - detailNorm * 0.018) * toneScale;
    const fine = boxBlurSeparable(crop, fw, fh, Math.max(1, Math.round(fh * 0.0035)));
    const bg = boxBlurSeparable(crop, fw, fh, Math.max(6, Math.round(fh * 0.042)));
    // Tight surround (~1.7% of face height) isolates the mouth parting crease from a broad shaded upper lip.
    const bgTight = boxBlurSeparable(crop, fw, fh, Math.max(3, Math.round(fh * 0.017)));
    const margin = Math.max(4, Math.round(fw * 0.04));
    const darkV = new Uint8Array(fw * fh);
    const yStart = Math.max(margin, Math.floor(fh * 0.25));
    const yEnd = Math.min(fh - 1 - margin, Math.ceil(fh * 0.80));
    for (let y = yStart; y <= yEnd; y += 1) {
      const relY = (y + 0.5) / fh;
      // Strictly symmetric horizontal bounds around 0.5: upper band holds 3/4 eyes/brows while trimming ears;
      // lower band holds nostrils and mouth line while cutting out ear/hair sides and under-lip chin shadows (> 0.80).
      const halfSpan = relY > 0.50 ? 0.34 : 0.37;
      const inMouthBand = relY > 0.68;
      for (let x = margin; x < fw - margin; x += 1) {
        if (Math.abs((x + 0.5) / fw - 0.5) > halfSpan) continue;
        const gi = (y0 + y) * w + (x0 + x);
        if (!protect[gi] || !protect[gi - margin] || !protect[gi + margin]) continue;
        if (y0 + y - margin >= 0 && !protect[gi - margin * w]) continue;
        if (y0 + y + margin < h && !protect[gi + margin * w]) continue;
        const li = y * fw + x;
        if (fine[li]! >= skinP65 - (inMouthBand ? 0.095 : 0.065) * toneScale) continue;
        if (bg[li]! - fine[li]! < (inMouthBand ? valleyDrop * 0.88 : valleyDrop)) continue;
        if (inMouthBand && bgTight[li]! - fine[li]! < mouthCreaseDrop) continue;
        darkV[li] = 1;
      }
    }

    const { labels, components } = labelComponents(darkV, fw, fh, 4);
    type Cand = { readonly id: number; readonly box: typeof components[number]['box']; readonly score: number; readonly band: 0 | 1 | 2 };
    const scored: Cand[] = [];
    for (const c of components) {
      const { x: cx, y: cy, width: bw, height: bh } = c.box;
      const relY = (cy + bh * 0.5) / fh;
      const band: 0 | 1 | 2 = relY <= 0.50 ? 0 : relY <= 0.68 ? 1 : 2;
      const bandMinArea = band === 0 ? Math.round(minArea * 1.65) : band === 1 ? Math.round(minArea * 0.72) : minArea;
      const maxH = band === 2 ? fh * 0.065 : fh * 0.14;
      if (c.pixels < bandMinArea || Math.min(bw, bh) < faceMinRad * 1.25 || bh > maxH || bw > fw * 0.42) continue;
      // Eyes, brows, nostrils and mouth creases are horizontal or compact (including foreshortened 3/4 eyes) — never tall vertical cheek slashes or hair strands.
      if (bh > bw * 1.45) continue;
      const rad = maxComponentRadius(labels, c.id, cx, cy, bw, bh, fw);
      if (rad >= (band === 2 ? strictRad * 0.55 : maxThickRad)) continue;
      let sumDrop = 0; let maxDrop = 0; let sumL = 0;
      for (let y = cy; y < cy + bh; y += 1) {
        for (let x = cx; x < cx + bw; x += 1) {
          const li = y * fw + x;
          if (labels[li] !== c.id) continue;
          const drop = bg[li]! - fine[li]!;
          sumDrop += drop;
          if (drop > maxDrop) maxDrop = drop;
          sumL += fine[li]!;
        }
      }
      const meanDrop = sumDrop / c.pixels;
      const meanL = sumL / c.pixels;
      if (maxDrop < valleyDrop + 0.02 * toneScale || skinP65 - meanL < 0.09 * toneScale) continue;
      scored.push({ id: c.id, box: c.box, score: (meanDrop + (skinP65 - meanL) * 0.5) * Math.sqrt(c.pixels), band });
    }
    scored.sort((u, v) => v.score - u.score);
    // Reserve slots per facial band (eyes/brows, nose, mouth) before filling the remainder so low detail keeps all three.
    const bandNeed = detailNorm <= 0.3 ? [2, 1, 1] : [4, 2, 2];
    const picked: Cand[] = [];
    const chosen = new Set<number>();
    for (const b of [0, 1, 2] as const) {
      let taken = 0;
      for (const cand of scored) {
        if (cand.band !== b || taken >= bandNeed[b]!) continue;
        picked.push(cand); chosen.add(cand.id); taken += 1;
      }
    }
    for (const cand of scored) {
      if (picked.length >= maxPerFace) break;
      if (!chosen.has(cand.id)) { picked.push(cand); chosen.add(cand.id); }
    }
    for (const { id, box } of picked.slice(0, maxPerFace)) {
      for (let y = box.y; y < box.y + box.height; y += 1) {
        for (let x = box.x; x < box.x + box.width; x += 1) {
          if (labels[y * fw + x] !== id) continue;
          const gx = x0 + x;
          const gy = y0 + y;
          if (gx > 0 && gx < w - 1 && gy > 0 && gy < h - 1) {
            mask[gy * w + gx] = 1;
            anyDark = true;
            if (gx < minMaskX) minMaskX = gx;
            if (gx > maxMaskX) maxMaskX = gx;
            if (gy < minMaskY) minMaskY = gy;
            if (gy > maxMaskY) maxMaskY = gy;
          }
        }
      }
    }
  }
  if (!anyDark) return null;

  resolveMaskSaddles(mask, w, h, Math.max(1, minMaskX - 1), Math.max(1, minMaskY - 1), Math.min(w - 2, maxMaskX), Math.min(h - 2, maxMaskY));
  const { labels, components } = labelComponents(mask, w, h, 4);
  if (!components.length) return null;
  const map = new Int32Array(n);
  for (let i = 0; i < n; i += 1) map[i] = labels[i]! - 1;
  return map;
}
