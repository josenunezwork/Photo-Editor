import type { Point } from '@/model/types';
import type { PixelBox, Quad4, StrokeExtractionResult } from './types';

const SRGB_TO_LINEAR = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    const c = i / 255;
    lut[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return lut;
})();

function labF(t: number): number {
  return t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116;
}

export function rgbToLabInto(r8: number, g8: number, b8: number, out: Float32Array, offset: number): void {
  const r = SRGB_TO_LINEAR[r8]!;
  const g = SRGB_TO_LINEAR[g8]!;
  const b = SRGB_TO_LINEAR[b8]!;
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);
  out[offset] = 116 * fy - 16;
  out[offset + 1] = 500 * (fx - fy);
  out[offset + 2] = 200 * (fy - fz);
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const hex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}

export function percentileOf(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
  return sorted[idx]!;
}

export function pointInConvexQuad(x: number, y: number, quad: Quad4): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i]!;
    const b = quad[(i + 1) & 3]!;
    const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    if (Math.abs(cross) < 1e-6) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

export function quadBounds(quad: Quad4): PixelBox {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of quad) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const x = Math.floor(minX);
  const y = Math.floor(minY);
  return { x, y, w: Math.max(1, Math.ceil(maxX) - x), h: Math.max(1, Math.ceil(maxY) - y) };
}

/** Chessboard distance from each non-zero pixel to the nearest zero pixel. */
export function chessboardDepth(mask: Uint8Array, width: number, height: number): Uint16Array {
  const depth = new Uint16Array(width * height);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : depth[y * width + x]!);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (mask[i]) depth[i] = 1 + Math.min(at(x - 1, y), at(x - 1, y - 1), at(x, y - 1), at(x + 1, y - 1));
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const i = y * width + x;
      if (mask[i]) {
        depth[i] = Math.min(depth[i]!, 1 + Math.min(at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1)));
      }
    }
  }
  return depth;
}

/** Separable chessboard dilation by `radius` pixels. */
export function dilateBinary(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return mask.slice();
  const horiz = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let last = -1e9;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]) last = x;
      if (x - last <= radius) horiz[row + x] = 1;
    }
    last = 1e9;
    for (let x = width - 1; x >= 0; x -= 1) {
      if (mask[row + x]) last = x;
      if (last - x <= radius) horiz[row + x] = 1;
    }
  }
  const out = new Uint8Array(mask.length);
  for (let x = 0; x < width; x += 1) {
    let last = -1e9;
    for (let y = 0; y < height; y += 1) {
      if (horiz[y * width + x]) last = y;
      if (y - last <= radius) out[y * width + x] = 1;
    }
    last = 1e9;
    for (let y = height - 1; y >= 0; y -= 1) {
      if (horiz[y * width + x]) last = y;
      if (last - y <= radius) out[y * width + x] = 1;
    }
  }
  return out;
}

/**
 * Estimates local background surface Lab across `width × height` using only pixels where `allowed[i] === 1`.
 * Empty cells (e.g. covered by bold display strokes) are filled smoothly by iterative diffusion from neighbours.
 */
export function estimateLocalSurfaceLab(
  lab: Float32Array,
  width: number,
  height: number,
  allowed: Uint8Array,
  cellSize: number,
): Float32Array {
  const cell = Math.max(6, Math.min(40, Math.round(cellSize)));
  const cols = Math.max(1, Math.ceil(width / cell));
  const rows = Math.max(1, Math.ceil(height / cell));
  const gridL = new Float32Array(cols * rows);
  const gridA = new Float32Array(cols * rows);
  const gridB = new Float32Array(cols * rows);
  const valid = new Uint8Array(cols * rows);

  const bufL: number[] = [];
  const bufA: number[] = [];
  const bufB: number[] = [];
  const sampleStep = Math.max(1, Math.floor(cell / 6));
  for (let cy = 0; cy < rows; cy += 1) {
    const y0 = cy * cell;
    const y1 = Math.min(height, y0 + cell);
    for (let cx = 0; cx < cols; cx += 1) {
      const x0 = cx * cell;
      const x1 = Math.min(width, x0 + cell);
      bufL.length = 0;
      bufA.length = 0;
      bufB.length = 0;
      let sampled = 0;
      for (let y = y0; y < y1; y += sampleStep) {
        for (let x = x0; x < x1; x += sampleStep) {
          sampled += 1;
          const i = y * width + x;
          if (!allowed[i]) continue;
          const off = i * 3;
          bufL.push(lab[off]!);
          bufA.push(lab[off + 1]!);
          bufB.push(lab[off + 2]!);
        }
      }
      if (bufL.length >= Math.max(3, Math.floor(sampled * 0.12))) {
        const gi = cy * cols + cx;
        gridL[gi] = medianOf(bufL);
        gridA[gi] = medianOf(bufA);
        gridB[gi] = medianOf(bufB);
        valid[gi] = 1;
      }
    }
  }

  // Fallback if everything was masked out: use all pixels in each cell.
  let anyValid = false;
  for (let i = 0; i < valid.length; i += 1) if (valid[i]) { anyValid = true; break; }
  if (!anyValid) {
    for (let cy = 0; cy < rows; cy += 1) {
      for (let cx = 0; cx < cols; cx += 1) {
        bufL.length = 0; bufA.length = 0; bufB.length = 0;
        for (let y = cy * cell; y < Math.min(height, (cy + 1) * cell); y += 1) {
          for (let x = cx * cell; x < Math.min(width, (cx + 1) * cell); x += 1) {
            const off = (y * width + x) * 3;
            bufL.push(lab[off]!); bufA.push(lab[off + 1]!); bufB.push(lab[off + 2]!);
          }
        }
        const gi = cy * cols + cx;
        gridL[gi] = medianOf(bufL);
        gridA[gi] = medianOf(bufA);
        gridB[gi] = medianOf(bufB);
        valid[gi] = 1;
      }
    }
  }

  // Diffuse valid cells into any empty cells (e.g. interior of heavy lettering).
  const maxPasses = cols + rows + 2;
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let missing = 0;
    const nextL = gridL.slice();
    const nextA = gridA.slice();
    const nextB = gridB.slice();
    const nextValid = valid.slice();
    for (let cy = 0; cy < rows; cy += 1) {
      for (let cx = 0; cx < cols; cx += 1) {
        const gi = cy * cols + cx;
        if (valid[gi]) continue;
        missing += 1;
        let sl = 0, sa = 0, sb = 0, wsum = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = cy + dy;
          if (ny < 0 || ny >= rows) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= cols) continue;
            const ni = ny * cols + nx;
            if (!valid[ni]) continue;
            const w = dx === 0 || dy === 0 ? 1 : 0.7;
            sl += gridL[ni]! * w;
            sa += gridA[ni]! * w;
            sb += gridB[ni]! * w;
            wsum += w;
          }
        }
        if (wsum > 0) {
          nextL[gi] = sl / wsum;
          nextA[gi] = sa / wsum;
          nextB[gi] = sb / wsum;
          nextValid[gi] = 1;
        }
      }
    }
    gridL.set(nextL); gridA.set(nextA); gridB.set(nextB); valid.set(nextValid);
    if (missing === 0) break;
  }

  // Gentle 3x3 median smoothing across cells to reject single-cell stroke spillover.
  const smL = new Float32Array(cols * rows);
  const smA = new Float32Array(cols * rows);
  const smB = new Float32Array(cols * rows);
  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      bufL.length = 0; bufA.length = 0; bufB.length = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = cy + dy;
        if (ny < 0 || ny >= rows) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = cx + dx;
          if (nx < 0 || nx >= cols) continue;
          const ni = ny * cols + nx;
          bufL.push(gridL[ni]!); bufA.push(gridA[ni]!); bufB.push(gridB[ni]!);
        }
      }
      const gi = cy * cols + cx;
      smL[gi] = medianOf(bufL);
      smA[gi] = medianOf(bufA);
      smB[gi] = medianOf(bufB);
    }
  }

  // Bilinearly interpolate to every pixel.
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const gy = Math.max(0, Math.min(rows - 1, (y + 0.5) / cell - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(rows - 1, y0 + 1);
    const fy = gy - y0;
    for (let x = 0; x < width; x += 1) {
      const gx = Math.max(0, Math.min(cols - 1, (x + 0.5) / cell - 0.5));
      const x0 = Math.floor(gx);
      const x1 = Math.min(cols - 1, x0 + 1);
      const fx = gx - x0;
      const i00 = y0 * cols + x0;
      const i10 = y0 * cols + x1;
      const i01 = y1 * cols + x0;
      const i11 = y1 * cols + x1;
      const dst = (y * width + x) * 3;
      const interp = (arr: Float32Array) =>
        (arr[i00]! * (1 - fx) + arr[i10]! * fx) * (1 - fy) + (arr[i01]! * (1 - fx) + arr[i11]! * fx) * fy;
      out[dst] = interp(smL);
      out[dst + 1] = interp(smA);
      out[dst + 2] = interp(smB);
    }
  }
  return out;
}

/**
 * Extracts only the old letter strokes and a thin surrounding edge inside `quad` (document coordinates)
 * from a crop `rgba` whose top-left sits at `(cropRect.x, cropRect.y)` in document coordinates.
 * The crop should include a collar of 12..32 px outside `quad` so heavy display lettering does not bias
 * the background surface estimate.
 */
export function extractWordStrokes(
  rgba: Uint8Array | Uint8ClampedArray,
  cropRect: PixelBox,
  quad: Quad4,
): StrokeExtractionResult {
  const { w: width, h: height, x: ox, y: oy } = cropRect;
  const count = width * height;
  const empty = (): StrokeExtractionResult => ({
    found: false,
    rect: cropRect,
    core: new Uint8Array(count),
    fillMask: new Uint8Array(count),
    inkHex: '#ffffff',
    inkRgb: [255, 255, 255],
    inkLab: [100, 0, 0],
    contrastDe: 0,
    strokeDepthPx: 1,
    corePixels: 0,
    maskPixels: 0,
  });
  if (width < 6 || height < 6 || rgba.length !== count * 4) return empty();

  const localQuad: Quad4 = [
    { x: quad[0].x - ox, y: quad[0].y - oy },
    { x: quad[1].x - ox, y: quad[1].y - oy },
    { x: quad[2].x - ox, y: quad[2].y - oy },
    { x: quad[3].x - ox, y: quad[3].y - oy },
  ];
  const inside = new Uint8Array(count);
  const collar = new Uint8Array(count);
  let insideCount = 0;
  let collarCount = 0;
  let minInsideX = width, minInsideY = height, maxInsideX = -1, maxInsideY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (rgba[i * 4 + 3]! < 128) continue;
      if (pointInConvexQuad(x + 0.5, y + 0.5, localQuad)) {
        inside[i] = 1;
        insideCount += 1;
        if (x < minInsideX) minInsideX = x;
        if (x > maxInsideX) maxInsideX = x;
        if (y < minInsideY) minInsideY = y;
        if (y > maxInsideY) maxInsideY = y;
      } else {
        collar[i] = 1;
        collarCount += 1;
      }
    }
  }
  if (insideCount < 16) return empty();

  const lab = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    rgbToLabInto(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!, lab, i * 3);
  }

  const boxW = Math.max(4, maxInsideX - minInsideX + 1);
  const boxH = Math.max(4, maxInsideY - minInsideY + 1);
  const shortSide = Math.min(boxW, boxH);
  const cell = Math.max(8, Math.min(36, Math.round(shortSide / 4)));

  // Pass 1 surface: prefer outer collar when available (clean background even under dense bold headlines),
  // falling back to whole crop if collar is absent (box touches all photo edges).
  const surfacePass1 = estimateLocalSurfaceLab(lab, width, height, collarCount >= 24 ? collar : inside, cell);

  // Measure collar background variation so textured wood/cloth sets an appropriate contrast floor.
  const collarDeltas: number[] = [];
  if (collarCount >= 16) {
    const step = Math.max(1, Math.floor(collarCount / 600));
    let seen = 0;
    for (let i = 0; i < count; i += 1) {
      if (!collar[i]) continue;
      if ((seen++ % step) !== 0) continue;
      const off = i * 3;
      collarDeltas.push(Math.hypot(
        lab[off]! - surfacePass1[off]!,
        lab[off + 1]! - surfacePass1[off + 1]!,
        lab[off + 2]! - surfacePass1[off + 2]!,
      ));
    }
  }
  collarDeltas.sort((a, b) => a - b);
  const collarP80 = collarDeltas.length > 0 ? percentileOf(collarDeltas, 0.8) : 5;
  const minInkDe = Math.max(12, Math.min(28, collarP80 * 1.45 + 6));

  // Build coarse collar Lab histogram to down-weight background textures that also appear outside the box.
  const collarBins = new Map<number, number>();
  const labBinKey = (L: number, a: number, b: number) =>
    Math.floor(L / 10) * 4096 + (Math.floor(a / 10) + 32) * 64 + Math.floor(b / 10) + 32;
  if (collarCount >= 16) {
    for (let i = 0; i < count; i += 1) {
      if (!collar[i]) continue;
      const off = i * 3;
      const k = labBinKey(lab[off]!, lab[off + 1]!, lab[off + 2]!);
      collarBins.set(k, (collarBins.get(k) ?? 0) + 1);
    }
  }

  // Vote for the dominant ink color among interior pixels well separated from the local surface.
  const findInkFromSurface = (surface: Float32Array, minDe: number) => {
    const bins = new Map<number, number>();
    const candidates: number[] = [];
    for (let i = 0; i < count; i += 1) {
      if (!inside[i]) continue;
      const off = i * 3;
      const de = Math.hypot(lab[off]! - surface[off]!, lab[off + 1]! - surface[off + 1]!, lab[off + 2]! - surface[off + 2]!);
      if (de < minDe) continue;
      candidates.push(i);
      const key = labBinKey(lab[off]!, lab[off + 1]!, lab[off + 2]!);
      const collarShare = collarCount > 0 ? (collarBins.get(key) ?? 0) / collarCount : 0;
      // Pixels whose color is uncommon in the collar get full weight; recurring background texture gets dampened.
      const weight = (1 + Math.min(2, de / 35)) * (collarShare > 0.12 ? 0.25 : collarShare > 0.04 ? 0.6 : 1);
      bins.set(key, (bins.get(key) ?? 0) + weight);
    }
    if (candidates.length < Math.max(8, Math.round(insideCount * 0.002))) return null;
    let bestKey = 0, bestScore = -1;
    for (const [k, score] of bins) {
      if (score > bestScore || (score === bestScore && k < bestKey)) {
        bestKey = k;
        bestScore = score;
      }
    }
    let inkL = (Math.floor(bestKey / 4096) + 0.5) * 10;
    let inkA = ((Math.floor(bestKey / 64) % 64) - 32 + 0.5) * 10;
    let inkB = ((bestKey % 64) - 32 + 0.5) * 10;
    for (let iter = 0; iter < 3; iter += 1) {
      let sl = 0, sa = 0, sb = 0, n = 0;
      const radius = iter === 0 ? 18 : 14;
      for (const i of candidates) {
        const off = i * 3;
        if (Math.hypot(lab[off]! - inkL, lab[off + 1]! - inkA, lab[off + 2]! - inkB) > radius) continue;
        sl += lab[off]!; sa += lab[off + 1]!; sb += lab[off + 2]!; n += 1;
      }
      if (n > 0) { inkL = sl / n; inkA = sa / n; inkB = sb / n; }
    }
    return [inkL, inkA, inkB] as const;
  };

  let inkLab = findInkFromSurface(surfacePass1, minInkDe) ?? findInkFromSurface(surfacePass1, 10);
  if (!inkLab) return empty();

  // Segment helper: projects pixels along (surface -> ink) in CIELAB.
  const segment = (surface: Float32Array, ink: readonly [number, number, number], coreThresh: number, edgeThresh: number) => {
    const core = new Uint8Array(count);
    const edge = new Uint8Array(count);
    let coreN = 0;
    const contrasts: number[] = [];
    for (let i = 0; i < count; i += 1) {
      if (!inside[i]) continue;
      const off = i * 3;
      const kl = ink[0] - surface[off]!;
      const ka = ink[1] - surface[off + 1]!;
      const kb = ink[2] - surface[off + 2]!;
      const span2 = kl * kl + ka * ka + kb * kb;
      if (span2 < 100) continue;
      const span = Math.sqrt(span2);
      const pl = lab[off]! - surface[off]!;
      const pa = lab[off + 1]! - surface[off + 1]!;
      const pb = lab[off + 2]! - surface[off + 2]!;
      const t = (pl * kl + pa * ka + pb * kb) / span2;
      if (t < edgeThresh) continue;
      const perp = Math.hypot(pl - t * kl, pa - t * ka, pb - t * kb);
      if (perp > Math.max(12, 0.42 * span)) continue;
      edge[i] = 1;
      if (t >= coreThresh) {
        core[i] = 1;
        coreN += 1;
        contrasts.push(span);
      }
    }
    return { core, edge, coreN, contrast: contrasts.length ? medianOf(contrasts) : 0 };
  };

  // Pass 1 provisional mask -> exclude strokes -> Pass 2 refined interior surface!
  const pass1 = segment(surfacePass1, inkLab, 0.48, 0.22);
  let surface = surfacePass1;
  if (pass1.coreN >= 8 && pass1.coreN < insideCount * 0.72) {
    const provDilated = dilateBinary(pass1.edge, width, height, 2);
    const bgAllowed = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) {
      if (rgba[i * 4 + 3]! >= 128 && !provDilated[i]) bgAllowed[i] = 1;
    }
    surface = estimateLocalSurfaceLab(lab, width, height, bgAllowed, Math.max(8, Math.min(28, Math.round(shortSide / 5))));
    inkLab = findInkFromSurface(surface, Math.max(10, minInkDe * 0.85)) ?? inkLab;
  }

  const pass2 = segment(surface, inkLab, 0.46, 0.2);
  if (pass2.coreN < 6) return empty();

  // Connected-component cleanup on `core`: drop 1..2 px noise specks and massive background leaks.
  const labels = new Int32Array(count);
  const stack = new Int32Array(count);
  const minCompArea = Math.max(3, Math.min(18, Math.round(shortSide * 0.05)));
  const keptIds = new Set<number>();
  let nextId = 1;
  for (let start = 0; start < count; start += 1) {
    if (!pass2.core[start] || labels[start] !== 0) continue;
    const id = nextId++;
    let top = 0;
    labels[start] = id;
    stack[top++] = start;
    let area = 0;
    let borderTouch = 0;
    while (top > 0) {
      const idx = stack[--top]!;
      area += 1;
      const px = idx % width;
      const py = (idx - px) / width;
      if (px <= minInsideX + 1 || px >= maxInsideX - 1 || py <= minInsideY + 1 || py >= maxInsideY - 1) borderTouch += 1;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = py + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = px + dx;
          if (nx < 0 || nx >= width) continue;
          const next = ny * width + nx;
          if (pass2.core[next] && labels[next] === 0) {
            labels[next] = id;
            stack[top++] = next;
          }
        }
      }
    }
    // Reject background floods that fill > 75% of the box and hug the entire perimeter.
    const isFlood = area > insideCount * 0.72 && borderTouch > (boxW + boxH) * 1.1;
    if (area >= minCompArea && !isFlood) keptIds.add(id);
  }
  if (keptIds.size === 0) return empty();

  const core = new Uint8Array(count);
  let corePixels = 0;
  for (let i = 0; i < count; i += 1) {
    if (keptIds.has(labels[i]!)) {
      core[i] = 255;
      corePixels += 1;
    }
  }
  if (corePixels < 6) return empty();

  // Compute stroke depth & sample the ink color strictly from the medial interior of the strokes.
  const coreBin = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) if (core[i]) coreBin[i] = 1;
  const depth = chessboardDepth(coreBin, width, height);
  const depths: number[] = [];
  let maxDepth = 0;
  const depthStride = Math.max(1, Math.floor(corePixels / 8000));
  let depthSeen = 0;
  for (let i = 0; i < count; i += 1) {
    if (!coreBin[i]) continue;
    const d = depth[i]!;
    if (d > maxDepth) maxDepth = d;
    if ((depthSeen++ % depthStride) === 0) depths.push(d);
  }
  depths.sort((a, b) => a - b);
  const strokeDepthPx = percentileOf(depths, 0.9);
  const medialMinDepth = maxDepth >= 3 ? Math.max(2, Math.floor(percentileOf(depths, 0.65))) : maxDepth;

  const medR: number[] = [];
  const medG: number[] = [];
  const medB: number[] = [];
  const medL: number[] = [];
  const medA: number[] = [];
  const medLabB: number[] = [];
  let medSeen = 0;
  for (let i = 0; i < count; i += 1) {
    if (!coreBin[i] || depth[i]! < medialMinDepth) continue;
    if ((medSeen++ % depthStride) !== 0) continue;
    const p = i * 4;
    const o = i * 3;
    medR.push(rgba[p]!);
    medG.push(rgba[p + 1]!);
    medB.push(rgba[p + 2]!);
    medL.push(lab[o]!);
    medA.push(lab[o + 1]!);
    medLabB.push(lab[o + 2]!);
  }
  const inkR = Math.round(medianOf(medR));
  const inkG = Math.round(medianOf(medG));
  const inkB = Math.round(medianOf(medB));
  const finalInkLab: readonly [number, number, number] = [medianOf(medL), medianOf(medA), medianOf(medLabB)];

  // Hysteresis edge: keep anti-aliased fringe pixels only when adjacent to surviving core strokes.
  const nearCore = dilateBinary(coreBin, width, height, 2);
  const strokesWithFringe = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    if (coreBin[i] || (pass2.edge[i] && nearCore[i])) strokesWithFringe[i] = 1;
  }

  // Thin dilation around strokes (plus soft 1px feather ring) so untouched background keeps its own pixels.
  const grow = Math.max(2, Math.min(5, Math.round(strokeDepthPx * 0.45) + 2));
  const solidFill = dilateBinary(strokesWithFringe, width, height, grow);
  const featherFill = dilateBinary(solidFill, width, height, 1);

  // Only absorb a real drop-shadow on smooth surfaces (textured linen/wood weave has dark threads beside strokes).
  let shadowDilated: Uint8Array | null = null;
  if (collarP80 < 5.5) {
    const shadowReach = dilateBinary(solidFill, width, height, Math.min(4, grow + 1));
    const shadowMask = new Uint8Array(count);
    let shadowCount = 0;
    for (let i = 0; i < count; i += 1) {
      if (!inside[i] || solidFill[i] || !shadowReach[i]) continue;
      const off = i * 3;
      const darker = surface[off]! - lab[off]!;
      const chromaDiff = Math.hypot(lab[off + 1]! - surface[off + 1]!, lab[off + 2]! - surface[off + 2]!);
      if (darker >= 11 && chromaDiff <= 8) {
        shadowMask[i] = 1;
        shadowCount += 1;
      }
    }
    const includeShadow = shadowCount >= Math.max(12, Math.round(corePixels * 0.1)) && shadowCount <= corePixels * 0.85;
    if (includeShadow) shadowDilated = dilateBinary(shadowMask, width, height, 1);
  }

  const fillMask = new Uint8Array(count);
  let maskPixels = 0;
  for (let i = 0; i < count; i += 1) {
    if (!inside[i] && !nearCore[i]) continue;
    if (solidFill[i] || (shadowDilated && shadowDilated[i])) {
      fillMask[i] = 255;
      maskPixels += 1;
    } else if (featherFill[i]) {
      fillMask[i] = 160;
      maskPixels += 1;
    }
  }

  return {
    found: maskPixels > 0,
    rect: cropRect,
    core,
    fillMask,
    inkHex: rgbToHex(inkR, inkG, inkB),
    inkRgb: [inkR, inkG, inkB],
    inkLab: finalInkLab,
    contrastDe: pass2.contrast,
    strokeDepthPx,
    corePixels,
    maskPixels,
  };
}

/** Distance between two points. */
export function pointDist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}
