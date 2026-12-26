import { srgbToLinearChannel } from '@/lib/color/color';
import { oklabOf } from '@/lib/color/oklab';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';

export async function decodeResizedBitmap(blob: Blob, maxEdge: number, resizeQuality: ResizeQuality = 'high') {
  const safeMax = Math.max(16, Math.round(maxEdge));
  const probed = await probeImageDimensionsFast(blob);
  if (probed && probed.width > 0 && probed.height > 0) {
    const maxDim = Math.max(probed.width, probed.height);
    if (maxDim > safeMax && probed.width * probed.height > 1_000_000) {
      const s = safeMax / maxDim;
      return { bitmap: await createImageBitmap(blob, { resizeWidth: Math.max(1, Math.round(probed.width * s)), resizeHeight: Math.max(1, Math.round(probed.height * s)), resizeQuality }), width: probed.width, height: probed.height };
    }
    return { bitmap: await createImageBitmap(blob), width: probed.width, height: probed.height };
  }
  const full = await createImageBitmap(blob), w = Math.max(1, full.width), h = Math.max(1, full.height), maxDim = Math.max(w, h);
  if (maxDim > safeMax && w * h > 1_000_000) {
    const s = safeMax / maxDim;
    try { return { bitmap: await createImageBitmap(full, { resizeWidth: Math.max(1, Math.round(w * s)), resizeHeight: Math.max(1, Math.round(h * s)), resizeQuality }), width: w, height: h }; }
    finally { try { full.close(); } catch { /* closed */ } }
  }
  return { bitmap: full, width: w, height: h };
}

export type MosaicTileShape = 'square' | '3:2' | 'hexagon';
export interface MosaicPoint { readonly x: number; readonly y: number }
export interface MosaicTileCell {
  readonly index: number; readonly col: number; readonly row: number;
  readonly x: number; readonly y: number; readonly w: number; readonly h: number;
  readonly cx: number; readonly cy: number; readonly pitchX: number; readonly pitchY: number;
  readonly hexVertices?: readonly MosaicPoint[];
}
export interface MosaicPhotoDescriptor {
  readonly photoId: string; readonly name: string; readonly width: number; readonly height: number;
  readonly cropX: number; readonly cropY: number; readonly oklab3x3: Float32Array;
}
export interface MosaicTargetTile {
  readonly cell: MosaicTileCell; readonly oklab3x3: Float32Array; readonly srgb3x3: Uint8Array; readonly detailWeight: number;
}
export interface MosaicTileAssignment {
  readonly tileIndex: number; readonly photoIndex: number; readonly distance: number; readonly manual: boolean;
}
export interface MosaicPlan {
  readonly targetWidth: number; readonly targetHeight: number; readonly shape: MosaicTileShape;
  readonly columns: number; readonly rows: number; readonly gapRatio: number;
  readonly cells: readonly MosaicTileCell[]; readonly targetTiles: readonly MosaicTargetTile[];
  readonly assignments: readonly MosaicTileAssignment[];
  readonly usedUniqueCount: number; readonly totalPhotos: number; readonly minSamePhotoDistance: number;
}
export interface MosaicSettings { readonly shape: MosaicTileShape; readonly columns: number; readonly gapRatio: number; readonly tintStrength: number }

export const DEFAULT_MOSAIC_SETTINGS: MosaicSettings = { shape: 'square', columns: 46, gapRatio: 0.02, tintStrength: 0.25 };
export const MIN_MOSAIC_PHOTOS = 30;
export const MOSAIC_MIN_REPEAT_DISTANCE = 5;
export const MOSAIC_MAX_PRINT_EDGE = 20_000;
export const MOSAIC_GAP_FILL = '#121214';

// --- Tile grid geometry ---

const SQRT3 = Math.sqrt(3), HEX_H_OVER_W = 2 / SQRT3;
export const tileShapeAspect = (s: MosaicTileShape) => (s === '3:2' ? 1.5 : s === 'hexagon' ? 1 / HEX_H_OVER_W : 1);

export function columnsForLongEdge(w: number, h: number, longEdge: number, shape: MosaicTileShape): number {
  const desired = Math.max(6, Math.min(100, Math.round(longEdge)));
  if (Math.max(1, w) >= Math.max(1, h)) return desired;
  const aspect = Math.max(1, w) / Math.max(1, h);
  const raw = shape === 'hexagon' ? desired * (SQRT3 * 0.5) * aspect : (desired * aspect) / tileShapeAspect(shape);
  return Math.max(6, Math.min(desired, Math.round(raw)));
}

export function buildMosaicGrid(targetWidth: number, targetHeight: number, shape: MosaicTileShape, columns: number) {
  const aspect = Math.max(1, targetWidth) / Math.max(1, targetHeight), cols = Math.max(6, Math.min(140, Math.round(columns)));
  const cells: MosaicTileCell[] = [];
  if (shape === 'hexagon') {
    const hexW = 1 / cols, hexH = hexW * HEX_H_OVER_W * aspect, rowDy = hexH * 0.75, hw = hexW * 0.5, hh = hexH * 0.5;
    const rows = Math.max(4, Math.ceil((1 + hh) / rowDy) + 1);
    for (let row = 0; row < rows; row += 1) {
      const cy = row * rowDy + hh * 0.5, odd = (row & 1) === 1;
      if (cy - hh > 1 + 1e-6) break;
      for (let col = odd ? -1 : 0; col <= cols; col += 1) {
        const cx = (col + 0.5) * hexW + (odd ? hw : 0);
        if (cx + hw < -1e-6 || cx - hw > 1 + 1e-6) continue;
        cells.push({
          index: cells.length, col, row, x: cx - hw, y: cy - hh, w: hexW, h: hexH, cx, cy,
          pitchX: col + 0.5 + (odd ? 0.5 : 0), pitchY: (row * 0.75 + 0.25) * HEX_H_OVER_W,
          hexVertices: [
            { x: cx, y: cy - hh }, { x: cx + hw, y: cy - hh * 0.5 }, { x: cx + hw, y: cy + hh * 0.5 },
            { x: cx, y: cy + hh }, { x: cx - hw, y: cy + hh * 0.5 }, { x: cx - hw, y: cy - hh * 0.5 },
          ],
        });
      }
    }
    return { cells, columns: cols, rows };
  }
  const rows = Math.max(4, Math.round((cols * tileShapeAspect(shape)) / aspect)), tw = 1 / cols, th = 1 / rows;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      cells.push({ index: cells.length, col, row, x: col * tw, y: row * th, w: tw, h: th, cx: (col + 0.5) * tw, cy: (row + 0.5) * th, pitchX: col + 0.5, pitchY: row + 0.5 });
    }
  }
  return { cells, columns: cols, rows };
}

export const isInsidePointyHex = (ux: number, uy: number) => Math.abs(ux) <= 1 && Math.abs(uy) <= 1 && Math.abs(ux) * 0.5 + Math.abs(uy) <= 1;

export function hitTestMosaicTile(cells: readonly MosaicTileCell[], nx: number, ny: number, shape: MosaicTileShape): number {
  if (nx < 0 || ny < 0 || nx > 1 || ny > 1) return -1;
  let best = -1, bestD = Infinity;
  for (let i = 0; i < cells.length; i += 1) {
    const c = cells[i]!;
    if (nx < c.x || nx > c.x + c.w || ny < c.y || ny > c.y + c.h) continue;
    if (shape !== 'hexagon') return i;
    const ux = (nx - c.cx) / (c.w * 0.5), uy = (ny - c.cy) / (c.h * 0.5);
    if (isInsidePointyHex(ux, uy) && ux * ux + uy * uy < bestD) { bestD = ux * ux + uy * uy; best = i; }
  }
  return best;
}

export function computeCoverCropRect(srcW: number, srcH: number, dstAspect: number, cropX: number, cropY: number) {
  const w = Math.max(1, srcW), h = Math.max(1, srcH), srcA = w / h;
  const sw = srcA > dstAspect ? h * dstAspect : w, sh = srcA < dstAspect ? w / dstAspect : h;
  return { sx: Math.min(Math.max(0, Math.min(1, Math.max(0, cropX)) * w - sw * 0.5), w - sw), sy: Math.min(Math.max(0, Math.min(1, Math.max(0, cropY)) * h - sh * 0.5), h - sh), sw, sh };
}

export function insetTilePixelBox(cell: MosaicTileCell, cw: number, ch: number, gapRatio: number) {
  const xEnd = cell.x === cell.col * cell.w ? (cell.col + 1) * cell.w : cell.x + cell.w;
  const yEnd = cell.y === cell.row * cell.h ? (cell.row + 1) * cell.h : cell.y + cell.h;
  const x0 = Math.round(cell.x * cw), x1 = Math.round(xEnd * cw);
  const y0 = Math.round(cell.y * ch), y1 = Math.round(yEnd * ch);
  const g = Math.round(Math.max(0, Math.min(0.16, gapRatio)) * Math.min(cell.w * cw, cell.h * ch));
  const lead = Math.floor(g / 2), trail = g - lead;
  return { x: x0 + lead, y: y0 + lead, w: Math.max(1, x1 - x0 - lead - trail), h: Math.max(1, y1 - y0 - lead - trail) };
}

export function insetHexPixelVertices(cell: MosaicTileCell, cw: number, ch: number, gapRatio: number): MosaicPoint[] {
  const cx = cell.cx * cw, cy = cell.cy * ch;
  const clamped = Math.max(0, Math.min(0.16, gapRatio)), minDim = Math.min(cell.w * cw, cell.h * ch);
  const gapPx = clamped * minDim;
  const s = gapPx < 1 ? 1 + 1.2 / Math.max(2, minDim) : Math.max(0.75, 1 - clamped);
  return (cell.hexVertices ?? []).map((p) => ({ x: cx + (p.x * cw - cx) * s, y: cy + (p.y * ch - cy) * s }));
}

// --- 3x3 OKLab descriptors & saliency smart crop ---

const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));

function readRgb(px: Uint8Array, o: number, ch: 3 | 4): readonly [number, number, number] {
  const r = px[o]!, g = px[o + 1]!, b = px[o + 2]!;
  if (ch !== 4 || px[o + 3]! >= 255) return [r, g, b];
  const a = px[o + 3]!;
  if (a <= 0) return [128, 128, 128];
  const af = a / 255, inv = 128 * (1 - af);
  return [Math.round(r * af + inv), Math.round(g * af + inv), Math.round(b * af + inv)];
}

export function findSmartCropFocus(px: Uint8Array, w: number, h: number, ch: 3 | 4, targetAspect: number) {
  if (Math.abs(w / Math.max(1, h) - targetAspect) < 0.04 || w < 6 || h < 6) return { cropX: 0.5, cropY: 0.5 };
  const luma = Float32Array.from({ length: w * h }, (_, i) => {
    const [r, g, b] = readRgb(px, i * ch, ch);
    return 0.299 * r + 0.587 * g + 0.114 * b;
  });
  let wx = 0, wy = 0, wt = 0;
  for (let y = 1; y < h - 1; y += 1) {
    const ny = (y + 0.5) / h, yPrior = 1 + 0.3 * Math.exp(-((ny - 0.42) ** 2) / 0.16);
    for (let x = 1; x < w - 1; x += 1) {
      const [r, g, b] = readRgb(px, (y * w + x) * ch, ch);
      const grad = Math.hypot(luma[y * w + x + 1]! - luma[y * w + x - 1]!, luma[(y + 1) * w + x]! - luma[(y - 1) * w + x]!) / 255;
      const e = (grad * 1.6 + ((Math.max(r, g, b) - Math.min(r, g, b)) / 255) * 0.4) * yPrior;
      wx += ((x + 0.5) / w) * e; wy += ny * e; wt += e;
    }
  }
  return wt > 1e-4 ? { cropX: wx / wt, cropY: wy / wt } : { cropX: 0.5, cropY: 0.5 };
}

function compute3x3(px: Uint8Array, w: number, h: number, ch: 3 | 4, sx: number, sy: number, sw: number, sh: number, isHex: boolean) {
  const oklab3x3 = new Float32Array(27), srgb3x3 = new Uint8Array(27), sum = new Float64Array(54), cnt = new Float64Array(9);
  for (let py = 0; py < 12; py += 1) {
    const v = (py + 0.5) / 12, gy = Math.min(2, Math.floor(v * 3)), iy = Math.max(0, Math.min(h - 1, Math.floor(sy + v * sh)));
    for (let pxI = 0; pxI < 12; pxI += 1) {
      const u = (pxI + 0.5) / 12;
      if (isHex && !isInsidePointyHex(u * 2 - 1, v * 2 - 1)) continue;
      const cell = gy * 3 + Math.min(2, Math.floor(u * 3)), ix = Math.max(0, Math.min(w - 1, Math.floor(sx + u * sw)));
      const [r, g, b] = readRgb(px, (iy * w + ix) * ch, ch);
      const [okL, okA, okB] = oklabOf(SRGB_TO_LIN[r & 255]!, SRGB_TO_LIN[g & 255]!, SRGB_TO_LIN[b & 255]!);
      const b6 = cell * 6;
      sum[b6]! += r; sum[b6 + 1]! += g; sum[b6 + 2]! += b;
      sum[b6 + 3]! += okL; sum[b6 + 4]! += okA; sum[b6 + 5]! += okB;
      cnt[cell]! += 1;
    }
  }
  let mL = 0, mA = 0, mB = 0, vSum = 0;
  for (let c = 0; c < 9; c += 1) {
    const n = Math.max(1, cnt[c]!), b6 = c * 6, o = c * 3;
    srgb3x3[o] = Math.round(sum[b6]! / n); srgb3x3[o + 1] = Math.round(sum[b6 + 1]! / n); srgb3x3[o + 2] = Math.round(sum[b6 + 2]! / n);
    oklab3x3[o] = sum[b6 + 3]! / n; oklab3x3[o + 1] = sum[b6 + 4]! / n; oklab3x3[o + 2] = sum[b6 + 5]! / n;
    mL += oklab3x3[o]! / 9; mA += oklab3x3[o + 1]! / 9; mB += oklab3x3[o + 2]! / 9;
  }
  for (let c = 0; c < 9; c += 1) vSum += (oklab3x3[c * 3]! - mL) ** 2 * 2 + (oklab3x3[c * 3 + 1]! - mA) ** 2 + (oklab3x3[c * 3 + 2]! - mB) ** 2;
  return { oklab3x3, srgb3x3, detailWeight: Math.sqrt(vSum / 9) };
}

export function analyzeSourceThumbnail(px: Uint8Array, w: number, h: number, ch: 3 | 4, shape: MosaicTileShape) {
  const aspect = tileShapeAspect(shape), { cropX, cropY } = findSmartCropFocus(px, w, h, ch, aspect);
  const r = computeCoverCropRect(w, h, aspect, cropX, cropY);
  return { cropX, cropY, oklab3x3: compute3x3(px, w, h, ch, r.sx, r.sy, r.sw, r.sh, shape === 'hexagon').oklab3x3 };
}

export function extractTargetTileDescriptors(rgba: Uint8Array, w: number, h: number, cells: readonly MosaicTileCell[], shape: MosaicTileShape): MosaicTargetTile[] {
  const isHex = shape === 'hexagon';
  return cells.map((cell) => ({ cell, ...compute3x3(rgba, w, h, 4, cell.x * w, cell.y * h, cell.w * w, cell.h * h, isHex) }));
}

// --- Constrained 5-tile-spaced matching & swap ---

export function descriptorDistanceSq(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < 27; i += 3) sum += (a[i]! - b[i]!) ** 2 * 1.65 + (a[i + 1]! - b[i + 1]!) ** 2 + (a[i + 2]! - b[i + 2]!) ** 2;
  return sum;
}

const violates = (cell: MosaicTileCell, placed: readonly MosaicTileCell[], minSq: number, ignore = -1) =>
  placed.some((o) => o.index !== ignore && (cell.pitchX - o.pitchX) ** 2 + (cell.pitchY - o.pitchY) ** 2 < minSq);

export function measureMinSamePhotoDistance(cells: readonly MosaicTileCell[], assignments: readonly MosaicTileAssignment[], photoCount: number): number {
  const byP: MosaicTileCell[][] = Array.from({ length: photoCount }, () => []);
  for (const a of assignments) byP[a.photoIndex]?.push(cells[a.tileIndex]!);
  let minD = Infinity;
  for (const list of byP) {
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) minD = Math.min(minD, Math.hypot(list[i]!.pitchX - list[j]!.pitchX, list[i]!.pitchY - list[j]!.pitchY));
    }
  }
  return minD;
}

export function matchMosaicTiles(
  targetWidth: number, targetHeight: number, shape: MosaicTileShape, columns: number, rows: number, gapRatio: number,
  targetTiles: readonly MosaicTargetTile[], photos: readonly MosaicPhotoDescriptor[],
  options: { readonly minRepeatDistance?: number; readonly manualOverrides?: ReadonlyMap<number, number> } = {},
): MosaicPlan {
  const nT = targetTiles.length, nP = photos.length, cells = targetTiles.map((t) => t.cell);
  if (!nT || !nP) return { targetWidth, targetHeight, shape, columns, rows, gapRatio, cells, targetTiles, assignments: [], usedUniqueCount: 0, totalPhotos: nP, minSamePhotoDistance: Infinity };

  const reqDist = options.minRepeatDistance ?? MOSAIC_MIN_REPEAT_DISTANCE;
  const radii = [reqDist, 4.5, 4, 3.5, 3, 2.5, 2, 1.5];
  const assigned = new Int32Array(nT).fill(-1), distSq = new Float64Array(nT), manual = new Uint8Array(nT), usage = new Int32Array(nP);
  const placed: MosaicTileCell[][] = Array.from({ length: nP }, () => []);
  const assign = (t: number, p: number, d2: number) => {
    const prev = assigned[t]!, cell = cells[t]!;
    if (prev === p) return;
    if (prev >= 0) { const k = placed[prev]!.indexOf(cell); if (k >= 0) placed[prev]!.splice(k, 1); usage[prev]! -= 1; }
    assigned[t] = p; distSq[t] = d2; usage[p]! += 1; placed[p]!.push(cell);
  };

  for (const [t, p] of options.manualOverrides ?? []) {
    if (t >= 0 && t < nT && p >= 0 && p < nP) { manual[t] = 1; assign(t, p, descriptorDistanceSq(targetTiles[t]!.oklab3x3, photos[p]!.oklab3x3)); }
  }

  const order = Array.from({ length: nT }, (_, i) => i).filter((i) => assigned[i] === -1).sort((a, b) => {
    const diff = targetTiles[b]!.detailWeight - targetTiles[a]!.detailWeight;
    return Math.abs(diff) > 0.002 ? diff : (((a * 2654435761) >>> 0) - ((b * 2654435761) >>> 0));
  });

  const reuseStep = 0.0045 / Math.sqrt(Math.max(1, nT / nP));
  for (const t of order) {
    const cell = cells[t]!, tv = targetTiles[t]!.oklab3x3;
    let chosen = -1, chosenRaw = Infinity;
    for (const r of radii) {
      let bestScore = Infinity;
      for (let p = 0; p < nP; p += 1) {
        if (violates(cell, placed[p]!, r * r)) continue;
        const raw = descriptorDistanceSq(tv, photos[p]!.oklab3x3), score = raw + usage[p]! * reuseStep;
        if (score < bestScore) { bestScore = score; chosen = p; chosenRaw = raw; }
      }
      if (chosen !== -1) break;
    }
    if (chosen === -1) for (let p = 0; p < nP; p += 1) { const raw = descriptorDistanceSq(tv, photos[p]!.oklab3x3); if (raw < chosenRaw) { chosenRaw = raw; chosen = p; } }
    assign(t, chosen, chosenRaw);
  }

  if (nT - manual.reduce((a, v) => a + v, 0) >= nP) {
    for (let p = 0; p < nP; p += 1) {
      if (usage[p]! > 0) continue;
      let bestT = -1, bestDelta = Infinity, bestD2 = Infinity;
      for (let t = 0; t < nT; t += 1) {
        if (manual[t] || usage[assigned[t]!]! < 2) continue;
        const d2 = descriptorDistanceSq(targetTiles[t]!.oklab3x3, photos[p]!.oklab3x3);
        const delta = (d2 - distSq[t]!) * (1 + targetTiles[t]!.detailWeight * 6);
        if (delta < bestDelta) { bestDelta = delta; bestT = t; bestD2 = d2; }
      }
      if (bestT !== -1) assign(bestT, p, bestD2);
    }
  }

  // Repair spacing violations on tighter pools (30-60 photos) via direct replacement or 1-step augmenting swap.
  const strictSq = reqDist * reqDist;
  if (reqDist > 1.5 && nP >= 25) {
    const stride = nT > 256 ? 3 : 1;
    for (let pass = 0; pass < 4; pass += 1) {
      let repaired = false;
      for (let t = 0; t < nT; t += 1) {
        if (manual[t] || !violates(cells[t]!, placed[assigned[t]!]!, strictSq, t)) continue;
        const curP = assigned[t]!, cellT = cells[t]!, tvT = targetTiles[t]!.oklab3x3;
        let dp = -1, dd = Infinity;
        for (let q = 0; q < nP; q += 1) {
          if (q !== curP && !violates(cellT, placed[q]!, strictSq, t)) { const d2 = descriptorDistanceSq(tvT, photos[q]!.oklab3x3); if (d2 < dd) { dd = d2; dp = q; } }
        }
        if (dp !== -1) { assign(t, dp, dd); repaired = true; continue; }
        let bU = -1, bR = -1, bDt = Infinity, bDu = Infinity, bDelta = Infinity, checked = 0;
        for (let step = 0; step < nT && checked < 96; step += 1) {
          const u = (t + 1 + step * stride) % nT, qu = assigned[u]!;
          if (u === t || manual[u] || qu === curP || violates(cellT, placed[qu]!, strictSq, u)) continue;
          checked += 1;
          const dt = descriptorDistanceSq(tvT, photos[qu]!.oklab3x3), deltaT = dt - distSq[t]!;
          if (deltaT > bDelta + distSq[u]!) continue;
          let rBest = -1, rD2 = Infinity;
          for (let r = 0; r < nP; r += 1) {
            if (r !== qu && !violates(cells[u]!, placed[r]!, strictSq, r === curP ? t : -1)) {
              const du = descriptorDistanceSq(targetTiles[u]!.oklab3x3, photos[r]!.oklab3x3);
              if (du < rD2) { rD2 = du; rBest = r; }
            }
          }
          if (rBest !== -1 && deltaT + (rD2 - distSq[u]!) < bDelta) { bDelta = deltaT + (rD2 - distSq[u]!); bU = u; bR = rBest; bDt = dt; bDu = rD2; }
        }
        if (bU !== -1 && bR !== -1) { const qu = assigned[bU]!; assign(t, qu, bDt); assign(bU, bR, bDu); repaired = true; }
      }
      if (!repaired) break;
    }
  }

  let usedUniqueCount = 0;
  for (let p = 0; p < nP; p += 1) if (usage[p]! > 0) usedUniqueCount += 1;
  const assignments: MosaicTileAssignment[] = Array.from({ length: nT }, (_, i) => ({
    tileIndex: i, photoIndex: assigned[i]!, distance: Math.sqrt(Math.max(0, distSq[i]!)), manual: manual[i] === 1,
  }));
  return { targetWidth, targetHeight, shape, columns, rows, gapRatio, cells, targetTiles, assignments, usedUniqueCount, totalPhotos: nP, minSamePhotoDistance: measureMinSamePhotoDistance(cells, assignments, nP) };
}

export function findAlternativePhotosForTile(plan: MosaicPlan, photos: readonly MosaicPhotoDescriptor[], tileIndex: number, limit = 8) {
  const target = plan.targetTiles[tileIndex], cur = plan.assignments[tileIndex];
  if (!target || !cur) return [];
  const tooClose = new Uint8Array(photos.length), minSq = MOSAIC_MIN_REPEAT_DISTANCE ** 2;
  for (let i = 0; i < plan.assignments.length; i += 1) {
    if (i !== tileIndex && (target.cell.pitchX - plan.cells[i]!.pitchX) ** 2 + (target.cell.pitchY - plan.cells[i]!.pitchY) ** 2 < minSq) tooClose[plan.assignments[i]!.photoIndex] = 1;
  }
  return photos
    .map((p, idx) => ({ photoIndex: idx, distance: Math.sqrt(Math.max(0, descriptorDistanceSq(target.oklab3x3, p.oklab3x3))), respectsSpacing: tooClose[idx] === 0 }))
    .filter((c) => c.photoIndex !== cur.photoIndex)
    .sort((a, b) => (a.respectsSpacing !== b.respectsSpacing ? (a.respectsSpacing ? -1 : 1) : a.distance - b.distance))
    .slice(0, limit);
}

export function applyTilePhotoSwap(plan: MosaicPlan, photos: readonly MosaicPhotoDescriptor[], tileIndex: number, newPhotoIndex: number, manual = true): MosaicPlan {
  const target = plan.targetTiles[tileIndex], photo = photos[newPhotoIndex];
  if (!target || !photo) return plan;
  const next = plan.assignments.slice();
  next[tileIndex] = { tileIndex, photoIndex: newPhotoIndex, distance: Math.sqrt(Math.max(0, descriptorDistanceSq(target.oklab3x3, photo.oklab3x3))), manual };
  const seen = new Uint8Array(photos.length);
  let usedUniqueCount = 0;
  for (const a of next) if (!seen[a.photoIndex]) { seen[a.photoIndex] = 1; usedUniqueCount += 1; }
  return { ...plan, assignments: next, usedUniqueCount, minSamePhotoDistance: measureMinSamePhotoDistance(plan.cells, next, photos.length) };
}

// --- Contrast-preserving 3x3 photographic tile tint ---

function softLight(base: number, blend: number): number {
  if (blend <= 0.5) return base - (1 - 2 * blend) * base * (1 - base);
  return base + (2 * blend - 1) * ((base <= 0.25 ? ((16 * base - 12) * base + 4) * base : Math.sqrt(base)) - base);
}

function sample3x3(srgb: Uint8Array, u: number, v: number, ch: number): number {
  const fx = Math.max(0, Math.min(2, u * 3 - 0.5)), fy = Math.max(0, Math.min(2, v * 3 - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(2, x0 + 1), y1 = Math.min(2, y0 + 1), tx = fx - x0;
  const top = srgb[(y0 * 3 + x0) * 3 + ch]! + (srgb[(y0 * 3 + x1) * 3 + ch]! - srgb[(y0 * 3 + x0) * 3 + ch]!) * tx;
  const bot = srgb[(y1 * 3 + x0) * 3 + ch]! + (srgb[(y1 * 3 + x1) * 3 + ch]! - srgb[(y1 * 3 + x0) * 3 + ch]!) * tx;
  return (top + (bot - top) * (fy - y0)) / 255;
}

export function applyPhotographicTileTint(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, target3x3: Uint8Array, tintStrength: number): void {
  const s = Math.max(0, Math.min(1, tintStrength));
  if (s <= 0.001 || w <= 0 || h <= 0) return;
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let i = 0; i < w * h; i += 1) if (rgba[i * 4 + 3]) { sr += rgba[i * 4]!; sg += rgba[i * 4 + 1]!; sb += rgba[i * 4 + 2]!; n += 1; }
  const inv = 1 / Math.max(1, n * 255), mR = sr * inv, mG = sg * inv, mB = sb * inv;
  const shift = Math.min(0.95, 0.34 * Math.pow(s / 0.25, 0.72)), keep = 1 - 0.22 * s - 0.38 * s * s, soft = Math.min(0.65, s * 0.85);
  for (let y = 0; y < h; y += 1) {
    const v = (y + 0.5) / h, row = y * w * 4;
    for (let x = 0; x < w; x += 1) {
      const o = row + x * 4;
      if (!rgba[o + 3]) continue;
      const u = (x + 0.5) / w;
      const tr = sample3x3(target3x3, u, v, 0), tg = sample3x3(target3x3, u, v, 1), tb = sample3x3(target3x3, u, v, 2);
      const cr = Math.max(0, Math.min(1, mR + (tr - mR) * shift + (rgba[o]! / 255 - mR) * keep));
      const cg = Math.max(0, Math.min(1, mG + (tg - mG) * shift + (rgba[o + 1]! / 255 - mG) * keep));
      const cb = Math.max(0, Math.min(1, mB + (tb - mB) * shift + (rgba[o + 2]! / 255 - mB) * keep));
      rgba[o] = Math.max(0, Math.min(255, Math.round((cr + (softLight(cr, tr) - cr) * soft) * 255)));
      rgba[o + 1] = Math.max(0, Math.min(255, Math.round((cg + (softLight(cg, tg) - cg) * soft) * 255)));
      rgba[o + 2] = Math.max(0, Math.min(255, Math.round((cb + (softLight(cb, tb) - cb) * soft) * 255)));
    }
  }
}
