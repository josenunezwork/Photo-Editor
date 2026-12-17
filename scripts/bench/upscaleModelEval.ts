// Synthetic-only upscale model evaluation harness:
//   npx vite-node scripts/bench/upscaleModelEval.ts [--model path/to/srvgg.tflite] [--model-name name] [--tile-size 160] [--hr-size 512] [--timing-edge 512] [--out path.json]
//
// Compares bicubic, bundled FSRCNN x4 (fsrcnn-x4-160.tflite), and an optional converted
// Real-ESRGAN-class SRVGGNetCompact x4 .tflite model on five synthetic scenes generated in memory:
//   1. sharp-edges
//   2. text-strokes
//   3. fine-texture
//   4. smooth-gradient
//   5. printed-logo-backdrop (flat studio backdrop with a crisp printed-logo-like pattern)
//
// Reports PSNR, SSIM, engine source-fidelity delta (measureGeneralImageUpscale), Laplacian and Sobel
// sharpness, time per megapixel of LR input at the tile size used, peak RSS, and print-guard gating.
// Refuses any held-out or photo-fixture path and makes zero network calls.

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { measureGenerativeHallucination } from '@/lib/automation/generalImage/generativeHallucination';
import {
  UPSCALE_RGB_CONTEXT,
  UPSCALE_RGB_TILE_SIZE,
  measureGeneralImageUpscale,
  renderGeneralImageRgbUpscaleRgba,
} from '@/lib/automation/generalImage/upscaleRaster';
import { createLiteRtGeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleLiteRt';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { loadLiteRtInNode, unloadLiteRtInNode } from '../marketplaceBatch/liteRtNode';

const FORBIDDEN_PATH_RE = /hold-?out|held-?out|tests[\\/]fixtures[\\/]photos/i;

export function refuseForbiddenEvalPath(path: string): void {
  if (FORBIDDEN_PATH_RE.test(path)) {
    throw new Error(`Refusing forbidden held-out or photo fixture path: ${path}`);
  }
}

export type SyntheticSceneId =
  | 'sharp-edges'
  | 'text-strokes'
  | 'fine-texture'
  | 'smooth-gradient'
  | 'printed-logo-backdrop';

export interface SyntheticUpscaleScene {
  readonly id: SyntheticSceneId;
  readonly hr: RgbaImage;
  readonly lr: RgbaImage;
  readonly logoRect?: PixelRect;
}

const clampByte = (value: number) => (value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value));

function setPixel(data: Uint8Array, width: number, x: number, y: number, r: number, g: number, b: number): void {
  if (x < 0 || y < 0 || x >= width) return;
  const idx = (y * width + x) * 4;
  if (idx < 0 || idx + 3 >= data.length) return;
  data[idx] = clampByte(r);
  data[idx + 1] = clampByte(g);
  data[idx + 2] = clampByte(b);
  data[idx + 3] = 255;
}

function fillRect(
  data: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
): void {
  const xStart = Math.max(0, Math.floor(x0));
  const yStart = Math.max(0, Math.floor(y0));
  const xEnd = Math.min(width, Math.ceil(x0 + w));
  const yEnd = Math.min(height, Math.ceil(y0 + h));
  for (let y = yStart; y < yEnd; y += 1) {
    for (let x = xStart; x < xEnd; x += 1) {
      setPixel(data, width, x, y, r, g, b);
    }
  }
}

function makeSharpEdges(size: number): RgbaImage {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const diag = x + y < size;
      let r = diag ? 236 : 36;
      let g = diag ? 238 : 42;
      let b = diag ? 242 : 52;
      // High-contrast crisp bars and a rotated square
      const cx = x - size * 0.5;
      const cy = y - size * 0.5;
      const diamond = Math.abs(cx) + Math.abs(cy) < size * 0.24;
      if (diamond) {
        r = 212; g = 64; b = 48;
      }
      if (Math.abs(Math.abs(cx) + Math.abs(cy) - size * 0.24) < 2) {
        r = 20; g = 24; b = 28;
      }
      // Thin vertical & horizontal calibration lines
      if ((x > size * 0.12 && x < size * 0.36 && y % 16 < 3) || (y > size * 0.64 && y < size * 0.88 && x % 16 < 3)) {
        r = 18; g = 28; b = 44;
      }
      setPixel(data, size, x, y, r, g, b);
    }
  }
  return { width: size, height: size, data };
}

function makeTextStrokes(size: number): RgbaImage {
  const data = new Uint8Array(size * size * 4);
  fillRect(data, size, size, 0, 0, size, size, 245, 244, 240);
  // Crisp synthetic glyph-like strokes (H, E, L, O, N, A) at two scales
  const drawGlyphRow = (top: number, cell: number, stroke: number, color: [number, number, number]) => {
    const gap = Math.max(4, Math.round(cell * 0.28));
    const count = Math.floor((size - gap * 2) / (cell + gap));
    const startX = Math.floor((size - (count * (cell + gap) - gap)) / 2);
    for (let i = 0; i < count; i += 1) {
      const gx = startX + i * (cell + gap);
      const kind = i % 5;
      const [r, g, b] = color;
      if (kind === 0) {
        // H
        fillRect(data, size, size, gx, top, stroke, cell, r, g, b);
        fillRect(data, size, size, gx + cell - stroke, top, stroke, cell, r, g, b);
        fillRect(data, size, size, gx, top + cell * 0.45, cell, stroke, r, g, b);
      } else if (kind === 1) {
        // E
        fillRect(data, size, size, gx, top, stroke, cell, r, g, b);
        fillRect(data, size, size, gx, top, cell, stroke, r, g, b);
        fillRect(data, size, size, gx, top + cell * 0.45, cell * 0.8, stroke, r, g, b);
        fillRect(data, size, size, gx, top + cell - stroke, cell, stroke, r, g, b);
      } else if (kind === 2) {
        // O
        fillRect(data, size, size, gx, top, cell, stroke, r, g, b);
        fillRect(data, size, size, gx, top + cell - stroke, cell, stroke, r, g, b);
        fillRect(data, size, size, gx, top, stroke, cell, r, g, b);
        fillRect(data, size, size, gx + cell - stroke, top, stroke, cell, r, g, b);
      } else if (kind === 3) {
        // L
        fillRect(data, size, size, gx, top, stroke, cell, r, g, b);
        fillRect(data, size, size, gx, top + cell - stroke, cell, stroke, r, g, b);
      } else {
        // Z (with crisp diagonal)
        fillRect(data, size, size, gx, top, cell, stroke, r, g, b);
        fillRect(data, size, size, gx, top + cell - stroke, cell, stroke, r, g, b);
        for (let t = 0; t < cell; t += 1) {
          const dx = gx + cell - stroke - Math.round((t * (cell - stroke)) / Math.max(1, cell - 1));
          fillRect(data, size, size, dx, top + t, stroke, 1, r, g, b);
        }
      }
    }
  };
  drawGlyphRow(Math.round(size * 0.14), Math.max(24, Math.round(size * 0.12)), Math.max(4, Math.round(size * 0.018)), [22, 26, 32]);
  drawGlyphRow(Math.round(size * 0.42), Math.max(16, Math.round(size * 0.075)), Math.max(3, Math.round(size * 0.012)), [34, 48, 72]);
  drawGlyphRow(Math.round(size * 0.68), Math.max(12, Math.round(size * 0.05)), Math.max(2, Math.round(size * 0.008)), [44, 44, 44]);
  return { width: size, height: size, data };
}

function makeFineTexture(size: number): RgbaImage {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const weave = 22 * Math.sin((x * Math.PI) / 4) * Math.cos((y * Math.PI) / 4);
      const rib = 16 * Math.sin(((x + y * 0.5) * Math.PI) / 6);
      const base = 136 + weave + rib;
      const tint = 12 * Math.sin((x / size) * Math.PI * 2);
      setPixel(data, size, x, y, base + tint, base - 4, base - tint - 8);
    }
  }
  return { width: size, height: size, data };
}

function makeSmoothGradient(size: number): RgbaImage {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const ny = y / Math.max(1, size - 1);
    for (let x = 0; x < size; x += 1) {
      const nx = x / Math.max(1, size - 1);
      const dx = nx - 0.35;
      const dy = ny - 0.35;
      const radial = Math.exp(-(dx * dx + dy * dy) * 3.2);
      const r = 48 + 150 * nx + 42 * radial;
      const g = 62 + 110 * (1 - ny) + 54 * radial;
      const b = 96 + 120 * ny + 26 * radial;
      setPixel(data, size, x, y, r, g, b);
    }
  }
  return { width: size, height: size, data };
}

function makePrintedLogoBackdrop(size: number): { readonly hr: RgbaImage; readonly logoRect: PixelRect } {
  const data = new Uint8Array(size * size * 4);
  // Flat neutral studio backdrop
  fillRect(data, size, size, 0, 0, size, size, 240, 240, 238);
  // Subtle product panel in center
  const panelX = Math.round(size * 0.25);
  const panelY = Math.round(size * 0.25);
  const panelW = Math.round(size * 0.5);
  const panelH = Math.round(size * 0.5);
  fillRect(data, size, size, panelX, panelY, panelW, panelH, 224, 226, 230);
  // Panel border
  const border = Math.max(2, Math.round(size * 0.008));
  fillRect(data, size, size, panelX, panelY, panelW, border, 110, 116, 124);
  fillRect(data, size, size, panelX, panelY + panelH - border, panelW, border, 110, 116, 124);
  fillRect(data, size, size, panelX, panelY, border, panelH, 110, 116, 124);
  fillRect(data, size, size, panelX + panelW - border, panelY, border, panelH, 110, 116, 124);

  // Crisp printed-logo-like pattern inside the panel (badge emblem + crisp geometric stripes)
  const logoX = Math.round(size * 0.34);
  const logoY = Math.round(size * 0.36);
  const logoW = Math.round(size * 0.32);
  const logoH = Math.round(size * 0.28);
  const bar = Math.max(4, Math.round(size * 0.016));
  // Outer emblem frame
  fillRect(data, size, size, logoX, logoY, logoW, bar, 24, 52, 92);
  fillRect(data, size, size, logoX, logoY + logoH - bar, logoW, bar, 24, 52, 92);
  fillRect(data, size, size, logoX, logoY, bar, logoH, 24, 52, 92);
  fillRect(data, size, size, logoX + logoW - bar, logoY, bar, logoH, 24, 52, 92);
  // Inner crisp logo bars (high contrast printed mark)
  const innerTop = logoY + Math.round(logoH * 0.28);
  const innerH = Math.round(logoH * 0.44);
  const innerStart = logoX + Math.round(logoW * 0.16);
  const step = Math.max(8, Math.round(logoW * 0.17));
  for (let i = 0; i < 4; i += 1) {
    fillRect(data, size, size, innerStart + i * step, innerTop, bar, innerH, 192, 42, 36);
  }
  fillRect(data, size, size, innerStart, innerTop + Math.round(innerH * 0.42), step * 3 + bar, bar, 24, 52, 92);

  return {
    hr: { width: size, height: size, data },
    logoRect: { x: logoX, y: logoY, width: logoW, height: logoH },
  };
}

export function generateSyntheticUpscaleSuite(hrSize = 512): readonly SyntheticUpscaleScene[] {
  if (!Number.isSafeInteger(hrSize) || hrSize < 64 || hrSize % 4 !== 0) {
    throw new Error('hrSize must be a multiple of 4 and at least 64.');
  }
  const lrSize = hrSize / 4;
  const toScene = (id: SyntheticSceneId, hr: RgbaImage, logoRect?: PixelRect): SyntheticUpscaleScene => {
    const lrData = downsampleWholePhotoRgba(hr.data, hr.width, hr.height, lrSize, lrSize);
    return {
      id,
      hr,
      lr: { width: lrSize, height: lrSize, data: lrData },
      ...(logoRect ? { logoRect } : {}),
    };
  };
  const logo = makePrintedLogoBackdrop(hrSize);
  return [
    toScene('sharp-edges', makeSharpEdges(hrSize)),
    toScene('text-strokes', makeTextStrokes(hrSize)),
    toScene('fine-texture', makeFineTexture(hrSize)),
    toScene('smooth-gradient', makeSmoothGradient(hrSize)),
    toScene('printed-logo-backdrop', logo.hr, logo.logoRect),
  ];
}

function cubicWeight(t: number): number {
  const a = -0.5; // Catmull-Rom bicubic
  const x = Math.abs(t);
  if (x <= 1) return ((a + 2) * x - (a + 3)) * x * x + 1;
  if (x < 2) return ((a * x - 5 * a) * x + 8 * a) * x - 4 * a;
  return 0;
}

/** Deterministic Catmull-Rom bicubic baseline upscaler. */
export function bicubicUpscaleRgba(source: RgbaImage, target: Size): RgbaImage {
  const { width, height, data } = source;
  const out = new Uint8Array(target.width * target.height * 4);
  const scaleX = width / target.width;
  const scaleY = height / target.height;
  for (let y = 0; y < target.height; y += 1) {
    const sy = (y + 0.5) * scaleY - 0.5;
    const iy = Math.floor(sy);
    const wy = [cubicWeight(sy - (iy - 1)), cubicWeight(sy - iy), cubicWeight(sy - (iy + 1)), cubicWeight(sy - (iy + 2))];
    for (let x = 0; x < target.width; x += 1) {
      const sx = (x + 0.5) * scaleX - 0.5;
      const ix = Math.floor(sx);
      const wx = [cubicWeight(sx - (ix - 1)), cubicWeight(sx - ix), cubicWeight(sx - (ix + 1)), cubicWeight(sx - (ix + 2))];
      let r = 0, g = 0, b = 0, a = 0, wSum = 0;
      for (let ky = 0; ky < 4; ky += 1) {
        const py = Math.max(0, Math.min(height - 1, iy + ky - 1));
        const row = py * width;
        const wyv = wy[ky]!;
        for (let kx = 0; kx < 4; kx += 1) {
          const px = Math.max(0, Math.min(width - 1, ix + kx - 1));
          const w = wyv * wx[kx]!;
          const p = (row + px) * 4;
          r += data[p]! * w;
          g += data[p + 1]! * w;
          b += data[p + 2]! * w;
          a += data[p + 3]! * w;
          wSum += w;
        }
      }
      const dst = (y * target.width + x) * 4;
      const inv = wSum !== 0 ? 1 / wSum : 1;
      out[dst] = clampByte(r * inv);
      out[dst + 1] = clampByte(g * inv);
      out[dst + 2] = clampByte(b * inv);
      out[dst + 3] = clampByte(a * inv);
    }
  }
  return { width: target.width, height: target.height, data: out };
}

export function computePsnr(reference: RgbaImage, candidate: RgbaImage): number {
  if (reference.width !== candidate.width || reference.height !== candidate.height) {
    throw new Error('PSNR requires matching dimensions.');
  }
  let mseSum = 0;
  const pixels = reference.width * reference.height;
  for (let i = 0; i < pixels * 4; i += 4) {
    const dr = reference.data[i]! - candidate.data[i]!;
    const dg = reference.data[i + 1]! - candidate.data[i + 1]!;
    const db = reference.data[i + 2]! - candidate.data[i + 2]!;
    mseSum += dr * dr + dg * dg + db * db;
  }
  const mse = mseSum / (pixels * 3);
  if (mse === 0) return 99;
  return 10 * Math.log10((255 * 255) / mse);
}

function lumaPlane(image: RgbaImage): Float32Array {
  const n = image.width * image.height;
  const out = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    out[i] = 0.299 * image.data[p]! + 0.587 * image.data[p + 1]! + 0.114 * image.data[p + 2]!;
  }
  return out;
}

/** Windowed 8x8 luminance SSIM (Wang et al. 2004). */
export function computeSsim(reference: RgbaImage, candidate: RgbaImage): number {
  if (reference.width !== candidate.width || reference.height !== candidate.height) {
    throw new Error('SSIM requires matching dimensions.');
  }
  const a = lumaPlane(reference);
  const b = lumaPlane(candidate);
  const { width, height } = reference;
  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  const win = 8;
  let sum = 0;
  let count = 0;
  for (let y = 0; y + win <= height; y += win) {
    for (let x = 0; x + win <= width; x += win) {
      let meanA = 0, meanB = 0;
      const n = win * win;
      for (let dy = 0; dy < win; dy += 1) {
        const row = (y + dy) * width + x;
        for (let dx = 0; dx < win; dx += 1) {
          meanA += a[row + dx]!;
          meanB += b[row + dx]!;
        }
      }
      meanA /= n;
      meanB /= n;
      let varA = 0, varB = 0, cov = 0;
      for (let dy = 0; dy < win; dy += 1) {
        const row = (y + dy) * width + x;
        for (let dx = 0; dx < win; dx += 1) {
          const da = a[row + dx]! - meanA;
          const db = b[row + dx]! - meanB;
          varA += da * da;
          varB += db * db;
          cov += da * db;
        }
      }
      varA /= n - 1;
      varB /= n - 1;
      cov /= n - 1;
      sum += ((2 * meanA * meanB + c1) * (2 * cov + c2)) / ((meanA * meanA + meanB * meanB + c1) * (varA + varB + c2));
      count += 1;
    }
  }
  return count > 0 ? sum / count : 1;
}

/** Mean 4-neighbour |Laplacian| on luminance (matches photoPhysicsProfile.ts & cloneFromBox.ts). */
export function computeLaplacianSharpness(image: RgbaImage): number {
  const luma = lumaPlane(image);
  const { width, height } = image;
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      sum += Math.abs(4 * luma[i]! - luma[i - 1]! - luma[i + 1]! - luma[i - width]! - luma[i + width]!);
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}

/** Mean Sobel gradient magnitude (|gx| + |gy|) / 4 (matches throughInkPrint.ts & compositeQuality.ts). */
export function computeSobelSharpness(image: RgbaImage): number {
  const luma = lumaPlane(image);
  const { width, height } = image;
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const up = (y - 1) * width;
    const mid = y * width;
    const dn = (y + 1) * width;
    for (let x = 1; x < width - 1; x += 1) {
      const gx = (luma[up + x + 1]! - luma[up + x - 1]!) + 2 * (luma[mid + x + 1]! - luma[mid + x - 1]!) + (luma[dn + x + 1]! - luma[dn + x - 1]!);
      const gy = (luma[dn + x - 1]! - luma[up + x - 1]!) + 2 * (luma[dn + x]! - luma[up + x]!) + (luma[dn + x + 1]! - luma[up + x + 1]!);
      sum += (Math.abs(gx) + Math.abs(gy)) / 4;
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}

export interface PrintGuardEvalResult {
  readonly cleanFidelityMad: number;
  readonly cleanFidelityPassed: boolean;
  readonly cleanHallucinationFlagged: boolean;
  readonly cleanLandmarksCorrupted: number;
  readonly hallucinatedFidelityMad: number;
  readonly hallucinatedFidelityPassed: boolean;
  readonly hallucinatedHallucinationFlagged: boolean;
  readonly hallucinatedLandmarksCorrupted: number;
  readonly guardsGateHallucination: boolean;
}

/**
 * Verifies that the engine's existing print/hallucination guards (`measureGeneralImageUpscale`
 * source-fidelity threshold MAD <= 12 and `measureGenerativeHallucination`) accept clean upscales
 * of a flat-backdrop printed-logo scene while gating hallucinated texture on backdrop/print.
 */
export function evaluatePrintGuards(scene: SyntheticUpscaleScene, cleanCandidate: RgbaImage): PrintGuardEvalResult {
  const { width, height } = cleanCandidate;
  const lrPixels = encodeGeneralImagePixels(scene.lr.width, scene.lr.height, scene.lr.data)!;
  const cleanPixels = encodeGeneralImagePixels(width, height, cleanCandidate.data)!;
  const cleanFidelity = measureGeneralImageUpscale(lrPixels, cleanPixels);
  // Mask the flat upper studio backdrop band (leaving an unmasked flat surround so simpleSurround calibrates cleanly),
  // while checking the printed logo via the landmark gradient-correlation guard.
  const backdropMask = new Uint8Array(width * height);
  const pad = Math.max(8, Math.round(width * 0.04));
  const bandBottom = Math.round(height * 0.22);
  for (let y = pad; y < bandBottom; y += 1) {
    for (let x = pad; x < width - pad; x += 1) {
      backdropMask[y * width + x] = 255;
    }
  }
  const landmarks = scene.logoRect ? [scene.logoRect] : [];
  const cleanHalluc = measureGenerativeHallucination(scene.hr, cleanCandidate, backdropMask, landmarks);

  // Inject hallucinated texture inside the flat backdrop band + flatten the printed logo landmark
  const hallucData = cleanCandidate.data.slice();
  const blockSize = Math.max(8, Math.round(width * 0.03));
  for (let i = 0; i < 4; i += 1) {
    const bx = pad + Math.round(width * 0.04) + i * Math.round(blockSize * 1.8);
    const by = pad + Math.max(4, Math.round((bandBottom - pad - blockSize) * 0.5));
    fillRect(hallucData, width, height, bx, by, blockSize, blockSize, 28, 30, 34);
  }
  for (let y = pad; y < bandBottom; y += 1) {
    for (let x = pad; x < width - pad; x += 1) {
      const checker = ((x >> 2) ^ (y >> 2)) & 1;
      const v = checker ? 40 : 210;
      setPixel(hallucData, width, x, y, v, v, v);
    }
  }
  // Corrupt printed logo landmark gradient by flattening it
  if (scene.logoRect) {
    fillRect(hallucData, width, height, scene.logoRect.x, scene.logoRect.y, scene.logoRect.width, scene.logoRect.height, 224, 226, 230);
  }
  const hallucCandidate: RgbaImage = { width, height, data: hallucData };
  const hallucPixels = encodeGeneralImagePixels(width, height, hallucData)!;
  const hallucFidelity = measureGeneralImageUpscale(lrPixels, hallucPixels);
  const hallucReport = measureGenerativeHallucination(scene.hr, hallucCandidate, backdropMask, landmarks);

  const cleanFidelityMad = cleanFidelity?.meanAbsoluteDelta ?? Number.POSITIVE_INFINITY;
  const hallucinatedFidelityMad = hallucFidelity?.meanAbsoluteDelta ?? Number.POSITIVE_INFINITY;
  const cleanFidelityPassed = cleanFidelityMad <= 12;
  const hallucinatedFidelityPassed = hallucinatedFidelityMad <= 12;
  const guardsGateHallucination =
    cleanFidelityPassed
    && !cleanHalluc.hallucinationFlagged
    && cleanHalluc.landmarksCorrupted === 0
    && !hallucinatedFidelityPassed
    && hallucReport.hallucinationFlagged
    && hallucReport.landmarksCorrupted > 0;

  return {
    cleanFidelityMad: Math.round(cleanFidelityMad * 1000) / 1000,
    cleanFidelityPassed,
    cleanHallucinationFlagged: cleanHalluc.hallucinationFlagged,
    cleanLandmarksCorrupted: cleanHalluc.landmarksCorrupted,
    hallucinatedFidelityMad: Math.round(hallucinatedFidelityMad * 1000) / 1000,
    hallucinatedFidelityPassed,
    hallucinatedHallucinationFlagged: hallucReport.hallucinationFlagged,
    hallucinatedLandmarksCorrupted: hallucReport.landmarksCorrupted,
    guardsGateHallucination,
  };
}

export interface SceneMethodScore {
  readonly scene: SyntheticSceneId;
  readonly psnrDb: number;
  readonly ssim: number;
  readonly fidelityMad: number;
  readonly laplacianSharpness: number;
  readonly hrLaplacianSharpness: number;
  readonly sobelSharpness: number;
  readonly hrSobelSharpness: number;
  readonly elapsedMs: number;
}

export interface ModelEvalReport {
  readonly method: string;
  readonly tileSize: number;
  readonly context: number;
  readonly scenes: readonly SceneMethodScore[];
  readonly meanPsnrDb: number;
  readonly meanSsim: number;
  readonly meanLaplacianSharpness: number;
  readonly msPerMegapixelInput: number;
  readonly peakRssMiB: number;
  readonly printGuards?: PrintGuardEvalResult;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const rssMiB = () => Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;

async function evaluateMethod(
  method: string,
  tileSize: number,
  context: number,
  scenes: readonly SyntheticUpscaleScene[],
  timingInput: RgbaImage,
  run: (lr: RgbaImage, target: Size) => Promise<RgbaImage>,
): Promise<ModelEvalReport> {
  const scores: SceneMethodScore[] = [];
  let peakRss = rssMiB();
  let printGuards: PrintGuardEvalResult | undefined;

  for (const scene of scenes) {
    const t0 = performance.now();
    const out = await run(scene.lr, { width: scene.hr.width, height: scene.hr.height });
    const elapsedMs = performance.now() - t0;
    peakRss = Math.max(peakRss, rssMiB());
    const lrPixels = encodeGeneralImagePixels(scene.lr.width, scene.lr.height, scene.lr.data)!;
    const outPixels = encodeGeneralImagePixels(out.width, out.height, out.data)!;
    const fidelity = measureGeneralImageUpscale(lrPixels, outPixels);
    scores.push({
      scene: scene.id,
      psnrDb: round3(computePsnr(scene.hr, out)),
      ssim: round3(computeSsim(scene.hr, out)),
      fidelityMad: round3(fidelity?.meanAbsoluteDelta ?? Number.NaN),
      laplacianSharpness: round3(computeLaplacianSharpness(out)),
      hrLaplacianSharpness: round3(computeLaplacianSharpness(scene.hr)),
      sobelSharpness: round3(computeSobelSharpness(out)),
      hrSobelSharpness: round3(computeSobelSharpness(scene.hr)),
      elapsedMs: Math.round(elapsedMs * 10) / 10,
    });
    if (scene.id === 'printed-logo-backdrop') {
      printGuards = evaluatePrintGuards(scene, out);
    }
  }

  // Dedicated timing pass on timingInput (normalized to 1.0 MP of LR input)
  const timingTarget = { width: timingInput.width * 4, height: timingInput.height * 4 };
  const tStart = performance.now();
  await run(timingInput, timingTarget);
  const timingMs = performance.now() - tStart;
  peakRss = Math.max(peakRss, rssMiB());
  const inputMp = (timingInput.width * timingInput.height) / 1_000_000;
  const msPerMegapixelInput = Math.round((timingMs / inputMp) * 10) / 10;

  return {
    method,
    tileSize,
    context,
    scenes: scores,
    meanPsnrDb: round3(scores.reduce((s, r) => s + r.psnrDb, 0) / scores.length),
    meanSsim: round3(scores.reduce((s, r) => s + r.ssim, 0) / scores.length),
    meanLaplacianSharpness: round3(scores.reduce((s, r) => s + r.laplacianSharpness, 0) / scores.length),
    msPerMegapixelInput,
    peakRssMiB: peakRss,
    ...(printGuards ? { printGuards } : {}),
  };
}

export interface UpscaleModelEvalOptions {
  readonly hrSize?: number;
  readonly timingEdge?: number;
  readonly modelPath?: string;
  readonly modelName?: string;
  readonly tileSize?: number;
  readonly context?: number;
  readonly threads?: number;
}

export async function runUpscaleModelEval(options: UpscaleModelEvalOptions = {}): Promise<{
  readonly hrSize: number;
  readonly timingEdge: number;
  readonly reports: readonly ModelEvalReport[];
}> {
  const hrSize = options.hrSize ?? 512;
  const timingEdge = options.timingEdge ?? 256;
  const tileSize = options.tileSize ?? UPSCALE_RGB_TILE_SIZE;
  const context = options.context ?? UPSCALE_RGB_CONTEXT;
  const threads = options.threads ?? 4;

  if (options.modelPath) refuseForbiddenEvalPath(options.modelPath);

  const scenes = generateSyntheticUpscaleSuite(hrSize);
  const timingInput = generateSyntheticUpscaleSuite(timingEdge * 4)[0]!.lr;
  const reports: ModelEvalReport[] = [];

  // 1. Bicubic baseline
  reports.push(
    await evaluateMethod('bicubic', 0, 0, scenes, timingInput, async (lr, target) => bicubicUpscaleRgba(lr, target)),
  );

  // 2. Shipped FSRCNN x4 (LiteRT WASM)
  const fsrcnnUrl = new URL('../../src/assets/models/fsrcnn-x4-160.tflite', import.meta.url);
  const fsrcnnBytes = new Uint8Array(readFileSync(fsrcnnUrl));
  const litert = await loadLiteRtInNode({ threads });
  try {
    const fsrcnn = createLiteRtGeneralImageUpscaler(async () => ({
      module: {
        Tensor: litert.Tensor,
        loadAndCompile: (model, opts) => litert.loadAndCompile(model, { ...opts, cpuOptions: { numThreads: threads } }),
      },
      bytes: fsrcnnBytes,
    }));
    try {
      reports.push(
        await evaluateMethod('fsrcnn-x4-160 (LiteRT WASM)', 160, 16, scenes, timingInput, (lr, target) =>
          fsrcnn.upscaleRgba(lr, target, new AbortController().signal),
        ),
      );
    } finally {
      fsrcnn.release();
    }

    // 3. Optional converted SRVGGNetCompact x4 RGB .tflite model
    if (options.modelPath) {
      const modelBytes = new Uint8Array(readFileSync(options.modelPath));
      const compiled = await litert.loadAndCompile(modelBytes, { accelerator: 'wasm', cpuOptions: { numThreads: threads } });
      try {
        const label = options.modelName ?? `srvgg-x4-${tileSize} (LiteRT WASM)`;
        reports.push(
          await evaluateMethod(label, tileSize, context, scenes, timingInput, (lr, target) =>
            renderGeneralImageRgbUpscaleRgba(
              lr,
              target,
              async tile => {
                const tensor = new litert.Tensor(tile, [1, tileSize, tileSize, 3]);
                let outputs: Awaited<ReturnType<typeof compiled.run>> = [];
                try {
                  outputs = await compiled.run(tensor);
                  const values = (await outputs[0]!.data()) as Float32Array;
                  return values.slice();
                } finally {
                  outputs.forEach(o => o.delete());
                  tensor.delete();
                }
              },
              new AbortController().signal,
              { tileSize, context },
            ),
          ),
        );
      } finally {
        compiled.delete();
      }
    }
  } finally {
    await unloadLiteRtInNode();
  }

  return { hrSize, timingEdge, reports };
}

function readFlag(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

async function main(): Promise<void> {
  const modelPath = readFlag('--model');
  const outPath = readFlag('--out');
  if (modelPath) refuseForbiddenEvalPath(modelPath);
  if (outPath) refuseForbiddenEvalPath(outPath);

  const result = await runUpscaleModelEval({
    ...(readFlag('--hr-size') ? { hrSize: Number(readFlag('--hr-size')) } : {}),
    ...(readFlag('--timing-edge') ? { timingEdge: Number(readFlag('--timing-edge')) } : {}),
    ...(modelPath ? { modelPath: resolve(modelPath) } : {}),
    ...(readFlag('--model-name') ? { modelName: readFlag('--model-name') } : {}),
    ...(readFlag('--tile-size') ? { tileSize: Number(readFlag('--tile-size')) } : {}),
    ...(readFlag('--threads') ? { threads: Number(readFlag('--threads')) } : {}),
  });

  const payload = JSON.stringify(result, null, 2) + '\n';
  if (outPath) {
    const abs = resolve(outPath);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, payload, 'utf8');
  }
  process.stdout.write(payload);
}

if (!process.env.VITEST) {
  await main();
}
