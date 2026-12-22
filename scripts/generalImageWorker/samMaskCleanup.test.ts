import { describe, expect, it, vi } from 'vitest';
import { cpuBudgetMs, measureBestCpuMs } from '@/test/cpuBudget';
import {
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Response,
  parseSam31Request,
  type Sam31Status,
  SAM31_BACKEND,
  type Sam31Request,
} from '@/lib/segmentation/sam31Protocol';
import { cleanSam31ResponseMasks, cleanSamMask, growTextOverlayMask, refineRecolorProductMask, TEXT_OVERLAY_MIN_DILATE_AT_1000, TEXT_OVERLAY_SHADOW_SEARCH_MAX_PX } from './samMaskCleanup';
import {
  SAM_NAME_CHECK_MIN_IOU,
  SAM_REGION_UNRELIABLE_ROUGHNESS,
  isUnreliableSamMask,
  samBoxPixels,
  samDetectionUnion,
  samMaskIou,
  samMaskRoughness,
  samNameCheck,
  samNameUnion,
} from './samRegionCheck';
import { filterRepeatedPaneBank, SAM_BANK_MIN_INSTANCES, type SamBankAcceptedBox } from './samBankRegularity';
import {
  SAM_SELECTION_VERSION,
  parseSamSelectionStatus,
  type SamSelectionRequest,
} from '@/lib/segmentation/samSelectionProtocol';
import { sam31ToSamSelection, samSelectionStatus, samSelectionToSam31 } from './samSelectionAdapter';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { measureGlassPaneCount } from './glassPaneCount';
import { createGeneralImageWorkerService } from './service';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels, bytesToBase64 } from '@/lib/automation/generalImage/pixels';
import { resolveMatte, SceneModelCache } from '@/lib/automation/generalImage/sceneModel';
import {
  createWorkerSceneModelTools,
  resolveWorkerSceneModel,
  type WorkerSceneModelSegmenter,
} from './sceneModelWorkerAdapter';

function mask(width: number, height: number, fill: (x: number, y: number) => boolean): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (fill(x, y)) alpha[y * width + x] = 255;
  return alpha;
}
const rect = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
const count = (alpha: Uint8Array) => alpha.reduce((sum, value) => sum + (value ? 1 : 0), 0);

describe('cleanSamMask', () => {
  it('removes specks under the size floor and keeps the subject', () => {
    const blob = rect(10, 10, 90, 90);
    const alpha = mask(100, 100, (x, y) => blob(x, y) || (x === 2 && y === 2) || rect(94, 2, 98, 7)(x, y));
    const result = cleanSamMask(alpha, 100, 100);
    expect(result.removedPixels).toBe(1 + 20);
    expect(result.guarded).toBe(false);
    expect(result.alpha).toEqual(mask(100, 100, blob));
  });

  it('keeps a part exactly at the floor and removes one pixel smaller', () => {
    // Largest part 6400 px: the floor is max(24, ceil(12.8)) = 24.
    const blob = rect(10, 10, 90, 90);
    const at = cleanSamMask(mask(100, 100, (x, y) => blob(x, y) || rect(92, 0, 98, 4)(x, y)), 100, 100);
    expect(at.removedPixels).toBe(0);
    const below = cleanSamMask(mask(100, 100, (x, y) => blob(x, y) || (rect(92, 0, 98, 4)(x, y) && !(x === 97 && y === 3))), 100, 100);
    expect(below.removedPixels).toBe(23);
  });

  it('scales the floor with the largest part', () => {
    // Largest part 40000 px: the floor is ceil(0.002 x 40000) = 80, so a 70 px part goes and a 90 px part stays.
    const blob = rect(0, 0, 200, 200);
    const alpha = mask(300, 300, (x, y) => blob(x, y) || rect(250, 10, 260, 17)(x, y) || rect(250, 100, 260, 109)(x, y));
    const result = cleanSamMask(alpha, 300, 300);
    expect(result.removedPixels).toBe(70);
    expect(count(result.alpha)).toBe(40_000 + 90);
  });

  it('fills an enclosed hole and leaves a hole open to the border', () => {
    const alpha = mask(100, 100, (x, y) => rect(0, 10, 90, 90)(x, y) && !rect(40, 40, 44, 44)(x, y) && !rect(0, 50, 3, 53)(x, y));
    const result = cleanSamMask(alpha, 100, 100);
    expect(result.filledPixels).toBe(16);
    expect(result.alpha[42 * 100 + 42]).toBe(255);
    expect(result.alpha[51 * 100 + 1]).toBe(0);
  });

  it('leaves a 3-pixel bar attached to a blob untouched', () => {
    const alpha = mask(120, 100, (x, y) => rect(10, 10, 60, 90)(x, y) || rect(60, 48, 118, 51)(x, y));
    const result = cleanSamMask(alpha, 120, 100);
    expect(result.alpha).toBe(alpha);
    expect(result.removedPixels + result.filledPixels).toBe(0);
  });

  it('keeps two large separate objects', () => {
    const alpha = mask(200, 100, (x, y) => rect(5, 5, 90, 95)(x, y) || rect(110, 20, 160, 70)(x, y));
    expect(cleanSamMask(alpha, 200, 100).alpha).toBe(alpha);
  });

  it('returns the original when cleanup would change more than 5% of the foreground', () => {
    // 1600 px subject and 100 one-pixel specks: 101 of 1700 is about 5.9%.
    const alpha = mask(100, 100, (x, y) => rect(10, 10, 50, 50)(x, y) || (x >= 60 && x % 4 === 0 && y % 4 === 0 && y < 40));
    const specks = count(alpha) - 1600;
    expect(specks).toBe(100);
    const result = cleanSamMask(alpha, 100, 100);
    expect(result.guarded).toBe(true);
    expect(result.alpha).toBe(alpha);
    // 80 specks (80 of 1680, 4.8%) are under the guard and are cleaned.
    let kept = 0;
    const fewer = mask(100, 100, (x, y) => rect(10, 10, 50, 50)(x, y) || (x >= 60 && x % 4 === 0 && y % 4 === 0 && y < 64 && x < 100 && kept++ < 80));
    const cleaned = cleanSamMask(fewer, 100, 100);
    expect(cleaned.guarded).toBe(false);
    expect(cleaned.removedPixels).toBe(80);
    expect(count(cleaned.alpha)).toBe(1600);
  });

  it('is idempotent', () => {
    let seed = 7; const random = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
    const blob = rect(20, 20, 180, 180);
    const alpha = mask(200, 200, (x, y) => (blob(x, y) ? random() > 0.01 : random() < 0.004));
    const once = cleanSamMask(alpha, 200, 200);
    expect(once.guarded).toBe(false);
    expect(once.removedPixels).toBeGreaterThan(0);
    expect(once.filledPixels).toBeGreaterThan(0);
    const twice = cleanSamMask(once.alpha, 200, 200);
    expect(twice.alpha).toBe(once.alpha);
  });

  it('returns empty, full and non-binary-free masks as they are, and binarises a cleaned one', () => {
    const empty = new Uint8Array(64); const full = new Uint8Array(64).fill(255);
    expect(cleanSamMask(empty, 8, 8).alpha).toBe(empty);
    expect(cleanSamMask(full, 8, 8).alpha).toBe(full);
    const soft = mask(100, 100, rect(10, 10, 90, 90)); soft[0] = 200; soft[55 * 100 + 55] = 100;
    const result = cleanSamMask(soft, 100, 100);
    expect(result.alpha[0]).toBe(0);
    expect(result.alpha[55 * 100 + 55]).toBe(255);
    expect(new Set(result.alpha)).toEqual(new Set([0, 255]));
    expect(() => cleanSamMask(empty, 9, 8)).toThrow(RangeError);
  });

  it('cleans a 4-megapixel mask well under a second', () => {
    const size = 2048;
    const alpha = mask(size, size, (x, y) => ((x - 1024) ** 2 + (y - 1024) ** 2 < 700 ** 2) !== (x % 97 === 0 && y % 89 === 0));
    let result = null as ReturnType<typeof cleanSamMask> | null;
    const elapsed = measureBestCpuMs(() => {
      result = cleanSamMask(alpha, size, size);
    });
    expect(result!.guarded).toBe(false);
    expect(result!.removedPixels + result!.filledPixels).toBeGreaterThan(100);
    expect(elapsed).toBeLessThan(cpuBudgetMs(1000));
  });
});

describe('cleanSam31ResponseMasks', () => {
  it('cleans each candidate on its own and keeps scores and unchanged masks byte-identical', () => {
    const clean = mask(40, 40, rect(5, 5, 35, 35));
    const specked = new Uint8Array(clean); specked[0] = 255;
    const b64 = (alpha: Uint8Array) => Buffer.from(alpha).toString('base64');
    const response: Sam31Response = { version: SAM31_VERSION, requestId: 'r', sourceSha256: 'a'.repeat(64), width: 40, height: 40, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'interactive', masks: [{ alpha8Base64: b64(specked), score: 0.9, scoreKind: 'predicted-iou' }, { alpha8Base64: b64(clean), score: 0.4, scoreKind: 'predicted-iou' }], detectedCount: 2, hasMore: false, elapsedMs: { encode: 1, decode: 1 } };
    const cleaned = cleanSam31ResponseMasks(response);
    expect(cleaned.masks).toEqual([{ alpha8Base64: b64(clean), score: 0.9, scoreKind: 'predicted-iou' }, response.masks[1]]);
    expect(cleaned.masks[1]).toBe(response.masks[1]);
    expect({ ...cleaned, masks: [] }).toEqual({ ...response, masks: [] });
  });
});

function makeRgba(width: number, height: number, fill: readonly [number, number, number, number]): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = fill[0]; rgba[i + 1] = fill[1]; rgba[i + 2] = fill[2]; rgba[i + 3] = fill[3];
  }
  return rgba;
}
function paintRect(rgba: Uint8Array, width: number, x0: number, y0: number, bw: number, bh: number, color: readonly [number, number, number, number]): void {
  for (let y = y0; y < y0 + bh; y += 1) {
    for (let x = x0; x < x0 + bw; x += 1) {
      const off = (y * width + x) * 4;
      rgba[off] = color[0]; rgba[off + 1] = color[1]; rgba[off + 2] = color[2]; rgba[off + 3] = color[3];
    }
  }
}

describe('growTextOverlayMask shadow and halo dilation', () => {

  it('defaults to at least 8 px at 1000 px scale without falsely inflating on a dark bronze surface', () => {
    expect(TEXT_OVERLAY_MIN_DILATE_AT_1000).toBe(8);
    expect(TEXT_OVERLAY_SHADOW_SEARCH_MAX_PX).toBe(16);
    const w = 1000;
    const h = 1000;
    const bronze = makeRgba(w, h, [58, 45, 36, 255]);
    paintRect(bronze, w, 300, 450, 320, 40, [220, 50, 45, 255]);
    const textMask = mask(w, h, rect(300, 450, 620, 490));
    const grown = growTextOverlayMask(textMask, bronze, w, h);
    expect(grown.radiusPx).toBe(8);
    expect(grown.alpha[(450 - 8) * w + 400]).toBe(255);
    expect(grown.alpha[(450 - 9) * w + 400]).toBe(0);
  });

  it('measures a dark drop shadow within 16 px and dilates to cover it completely', () => {
    const w = 1000;
    const h = 1000;
    const rgba = makeRgba(w, h, [235, 235, 235, 255]);
    // Dark drop shadow extending 10 px down and right from the red lettering bar
    paintRect(rgba, w, 304, 454, 326, 46, [55, 55, 55, 255]);
    paintRect(rgba, w, 300, 450, 320, 40, [225, 55, 48, 255]);
    const textMask = mask(w, h, rect(300, 450, 620, 490));
    const grown = growTextOverlayMask(textMask, rgba, w, h);
    expect(grown.radiusPx).toBeGreaterThanOrEqual(10);
    expect(grown.radiusPx).toBeLessThanOrEqual(16);
    // The full drop shadow bottom-right corner at (x=629, y=499) is covered.
    expect(grown.alpha[499 * w + 629]).toBe(255);
  });

  it('measures a light halo companion within 16 px on a dark background and dilates to cover it', () => {
    const w = 1000;
    const h = 1000;
    const rgba = makeRgba(w, h, [45, 45, 50, 255]);
    // Light halo extending 11 px outward around dark text
    paintRect(rgba, w, 289, 439, 342, 62, [235, 235, 240, 255]);
    paintRect(rgba, w, 300, 450, 320, 40, [20, 20, 25, 255]);
    const textMask = mask(w, h, rect(300, 450, 620, 490));
    const grown = growTextOverlayMask(textMask, rgba, w, h);
    expect(grown.radiusPx).toBeGreaterThanOrEqual(11);
    expect(grown.radiusPx).toBeLessThanOrEqual(16);
    expect(grown.alpha[(450 - 11) * w + 400]).toBe(255);
  });

  it('measures a soft Gaussian drop-shadow tail on a flat grey panel and includes it in the one-step mask', () => {
    const w = 1000;
    const h = 1000;
    const rgba = makeRgba(w, h, [166, 166, 164, 255]);
    // Soft Gaussian drop shadow extending down-left from the red lettering bar:
    // strong core (~0.24 luma drop) out to 10 px, fading smoothly through 0.03-0.07 out to 19 px.
    for (let y = 450; y < 520; y += 1) {
      for (let x = 270; x < 640; x += 1) {
        const dx = x < 300 ? 300 - x : x >= 620 ? x - 619 : 0;
        const dy = y < 450 ? 450 - y : y >= 490 ? y - 489 : 0;
        // Cast down-left: shift shadow center (-6, +6)
        const sdx = x < 294 ? 294 - x : x >= 614 ? x - 613 : 0;
        const sdy = y < 456 ? 456 - y : y >= 496 ? y - 495 : 0;
        const dist = Math.hypot(sdx, sdy);
        if (dx === 0 && dy === 0) continue;
        if (dist <= 16) {
          const drop = Math.round(62 * Math.exp(-(dist * dist) / (2 * 6.0 * 6.0)));
          const off = (y * w + x) * 4;
          rgba[off] = Math.max(0, 166 - drop);
          rgba[off + 1] = Math.max(0, 166 - drop);
          rgba[off + 2] = Math.max(0, 164 - drop);
        }
      }
    }
    paintRect(rgba, w, 300, 450, 320, 40, [225, 55, 48, 255]);
    const textMask = mask(w, h, rect(300, 450, 620, 490));
    const grown = growTextOverlayMask(textMask, rgba, w, h);
    expect(grown.radiusPx).toBeGreaterThanOrEqual(19);
    expect(grown.radiusPx).toBeLessThanOrEqual(24);
    // The soft drop-shadow tail 19 px left and 19 px below the red bar is covered in one step.
    expect(grown.alpha[(489 + 19) * w + (300 - 19)]).toBe(255);
  });
});

describe('refineRecolorProductMask', () => {
  it('excludes studio-white perforation holes and dilates 4 px into missed neutral steel without painting background or nearby badge', () => {
    const w = 160;
    const h = 120;
    const rgba = makeRgba(w, h, [255, 255, 255, 255]);
    // Grey steel locker panel [30..120) x [20..100)
    paintRect(rgba, w, 30, 20, 90, 80, [176, 174, 171, 255]);
    // Studio-white diamond/square vent holes inside the panel
    paintRect(rgba, w, 85, 35, 6, 6, [255, 255, 255, 255]);
    paintRect(rgba, w, 100, 55, 6, 6, [255, 255, 255, 255]);
    // Dark corner badge separated by a 2 px white gap at x=122..145
    paintRect(rgba, w, 122, 85, 23, 18, [30, 50, 80, 255]);
    // SAM mask stops 4 px short on top and right, and erroneously covers the white vent holes
    const sam = mask(w, h, rect(30, 24, 116, 100));

    const refined = refineRecolorProductMask(sam, rgba, w, h);
    expect(refined.studioWhiteBackground).toBe(true);
    expect(refined.excludedWhiteHolePixels).toBe(72);
    expect(refined.dilatedPixels).toBeGreaterThan(500);
    // White vent holes are excluded
    expect(refined.alpha[37 * w + 87]).toBe(0);
    expect(refined.alpha[57 * w + 102]).toBe(0);
    // Missed 4 px steel edge is included
    expect(refined.alpha[20 * w + 70]).toBe(255);
    expect(refined.alpha[60 * w + 119]).toBe(255);
    // Exterior white background and badge across the 2 px gap remain 0
    expect(refined.alpha[19 * w + 70]).toBe(0);
    expect(refined.alpha[60 * w + 120]).toBe(0);
    expect(refined.alpha[92 * w + 130]).toBe(0);
  });

  it('dilates a chromatic tan surface by 4 px guarded against white background and skips white products', () => {
    const w = 160;
    const h = 120;
    const rgba = makeRgba(w, h, [255, 255, 255, 255]);
    paintRect(rgba, w, 30, 20, 90, 80, [218, 186, 150, 255]);
    const sam = mask(w, h, rect(34, 24, 116, 96));
    const refined = refineRecolorProductMask(sam, rgba, w, h, { dilateRadiusPx: 4 });
    expect(refined.alpha[20 * w + 70]).toBe(255);
    expect(refined.alpha[60 * w + 30]).toBe(255);
    expect(refined.alpha[60 * w + 119]).toBe(255);
    expect(refined.alpha[19 * w + 70]).toBe(0);
    expect(refined.alpha[60 * w + 120]).toBe(0);

    // White product on white background must not be erased
    const whiteRgba = makeRgba(w, h, [255, 255, 255, 255]);
    paintRect(whiteRgba, w, 30, 20, 90, 80, [245, 245, 245, 255]);
    const whiteMask = mask(w, h, rect(30, 20, 120, 100));
    const whiteRes = refineRecolorProductMask(whiteMask, whiteRgba, w, h);
    expect(whiteRes.excludedWhiteHolePixels).toBe(0);
    expect(whiteRes.alpha[50 * w + 60]).toBe(255);
  });
});

describe('samRegionCheck', () => {
const size = 64;
function mask(fill: (x: number, y: number) => boolean, width = size, height = size): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (fill(x, y)) alpha[y * width + x] = 255;
  return alpha;
}
const rect = (x0: number, y0: number, x1: number, y1: number) => mask((x, y) => x >= x0 && x < x1 && y >= y0 && y < y1);
/** The 31-bit LCG the reference values were generated with (Lane 6's `roughness` in Python, numpy). */
function speckled(): Uint8Array {
  const alpha = rect(10, 10, 30, 30); let seed = 12345n;
  for (let index = 0; index < 300; index += 1) { seed = (seed * 1103515245n + 12345n) % 2147483648n; alpha[Number(seed % 4096n)] = 255; }
  return alpha;
}

describe('SAM region roughness', () => {
  it('matches the measurement definition on known shapes', () => {
    // Reference values from the Lane 6 `roughness` function on the same masks.
    expect(samMaskRoughness(mask((x, y) => (x - 31.5) ** 2 + (y - 31.5) ** 2 <= 400), size, size)).toBeCloseTo(4.500351603704096, 12);
    expect(samMaskRoughness(speckled(), size, size)).toBeCloseTo(40.96153846153846, 12);
    expect(samMaskRoughness(rect(10, 10, 30, 30), size, size)).toBe(4);
    // The image border is not boundary: a 5 x 5 corner square has 10 edges over sqrt(25).
    expect(samMaskRoughness(mask((x, y) => x < 5 && y < 5, 10, 10), 10, 10)).toBe(2);
    expect(samMaskRoughness(new Uint8Array(16), 4, 4)).toBeNaN();
  });
  it('flags only above the threshold, never an empty mask', () => {
    expect(SAM_REGION_UNRELIABLE_ROUGHNESS).toBe(30);
    expect(isUnreliableSamMask(speckled(), size, size)).toBe(true);
    expect(isUnreliableSamMask(rect(10, 10, 30, 30), size, size)).toBe(false);
    expect(isUnreliableSamMask(new Uint8Array(size * size), size, size)).toBe(false);
    // 400 isolated pixels: 1,600 edges, less the 40 on the image border, over sqrt(400) = 78.
    const sparse = mask((x, y) => x % 2 === 0 && y % 2 === 0 && x < 40 && y < 40);
    expect(samMaskRoughness(sparse, size, size)).toBe(78);
    expect(isUnreliableSamMask(sparse, size, size)).toBe(true);
    expect(() => samMaskRoughness(new Uint8Array(3), 2, 2)).toThrow(RangeError);
  });
  it('treats a clean multi-instance pane bank union as reliable even when total roughness scales with sqrt(N), while still flagging noisy unions', () => {
    // 48 disjoint 12x24 rectangular panes on a 240x160 grid: each pane has roughness ~4.24,
    // so total roughness is ~4.24 * sqrt(48) ~= 29.4..33+ (exceeding 30 as aspect or count grows).
    const w = 320;
    const h = 200;
    const bank = new Uint8Array(w * h);
    let panes = 0;
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 14; col += 1) {
        const x0 = 4 + col * 22;
        const y0 = 6 + row * 46;
        for (let y = y0; y < y0 + 36; y += 1) {
          for (let x = x0; x < x0 + 14; x += 1) bank[y * w + x] = 255;
        }
        panes += 1;
      }
    }
    expect(panes).toBe(56);
    expect(samMaskRoughness(bank, w, h)).toBeGreaterThan(SAM_REGION_UNRELIABLE_ROUGHNESS);
    // Single-mask check keeps its raw threshold, whereas the multi-instance union check evaluates per-component compactness.
    expect(isUnreliableSamMask(bank, w, h)).toBe(true);
    expect(isUnreliableSamMask(bank, w, h, panes)).toBe(false);

    // A speckled/scattered multi-instance mask still fails the union reliability check.
    const noisy = speckled();
    expect(isUnreliableSamMask(noisy, size, size, 4)).toBe(true);
  });
  it('measures 4 MP in well under a second', () => {
    const width = 2048, height = 2048, alpha = new Uint8Array(width * height);
    for (let y = 500; y < 1500; y += 1) alpha.fill(255, y * width + 500, y * width + 1500);
    let roughness = 0;
    const cpuMs = measureBestCpuMs(() => {
      roughness = samMaskRoughness(alpha, width, height);
    });
    expect(roughness).toBe(4);
    expect(cpuMs).toBeLessThan(cpuBudgetMs(1000));
  });
});

describe('SAM name cross-check helpers', () => {
  it('computes IoU on foregrounds and agrees on two empty masks', () => {
    expect(samMaskIou(rect(0, 0, 10, 10), rect(5, 0, 15, 10))).toBeCloseTo(50 / 150, 12);
    expect(samMaskIou(new Uint8Array(4), new Uint8Array(4))).toBe(1);
    expect(() => samMaskIou(new Uint8Array(4), new Uint8Array(5))).toThrow(RangeError);
  });
  it('grows the box by three pixels, truncates corners like the measurement and stays inside the image', () => {
    expect(samBoxPixels([[0.45, 0.18], [0.81, 0.65]], 800, 534)).toEqual({ x0: 357, y0: 93, x1: 651, y1: 350 });
    expect(samBoxPixels([[0, 0], [1, 1]], 10, 10)).toEqual({ x0: 0, y0: 0, x1: 10, y1: 10 });
  });
  it('unites detections at or above 0.5, clips them to the grown box and reports the weakest member', () => {
    const inside = rect(20, 20, 30, 30), straddling = rect(25, 0, 35, 64), weak = rect(40, 40, 50, 50), outside = rect(0, 0, 4, 4);
    const union = samNameUnion([{ alpha: inside, score: 0.9 }, { alpha: straddling, score: 0.5 }, { alpha: weak, score: 0.49 }, { alpha: outside, score: 0.95 }], size, size, [[16 / 64, 16 / 64], [40 / 64, 40 / 64]]);
    expect(union).not.toBeNull();
    expect(union!.instances).toBe(2);
    expect(union!.score).toBe(0.5);
    // The box covers 16..39, grown to 13..42: the straddling bar is clipped to rows 13..42.
    expect(union!.alpha).toEqual(mask((x, y) => (x >= 20 && x < 30 && y >= 20 && y < 30) || (x >= 25 && x < 35 && y >= 13 && y < 43)));
    expect(samNameUnion([{ alpha: outside, score: 0.99 }], size, size, [[0.5, 0.5], [0.9, 0.9]])).toBeNull();
    expect(samDetectionUnion([{ alpha: inside, score: 0.8 }, { alpha: outside, score: 0.7 }], size, size)).toMatchObject({ instances: 2, score: 0.7 });
  });
  it('replaces the box mask only below 0.85 IoU, and keeps it when the name finds nothing in the box', () => {
    expect(SAM_NAME_CHECK_MIN_IOU).toBe(0.85);
    const object = rect(20, 20, 40, 40), box = [[16 / 64, 16 / 64], [44 / 64, 44 / 64]] as const;
    const backdrop = rect(14, 14, 44, 44);
    const wrong = samNameCheck(backdrop, [{ alpha: object, score: 0.93 }], size, size, box);
    expect(wrong.iou).toBeCloseTo(400 / 900, 12);
    expect(wrong.replacement).toMatchObject({ instances: 1, score: 0.93, alpha: object });
    // 400 / 441 = 0.907: agreement keeps the box answer.
    expect(samNameCheck(rect(20, 20, 41, 41), [{ alpha: object, score: 0.93 }], size, size, box)).toEqual({ iou: 400 / 441, replacement: null });
    expect(samNameCheck(backdrop, [{ alpha: rect(0, 0, 4, 4), score: 0.93 }], size, size, box)).toEqual({ iou: null, replacement: null });
    expect(samNameCheck(backdrop, [], size, size, box)).toEqual({ iou: null, replacement: null });
  });
});
});

describe('samBankRegularity', () => {
const WIDTH = 1380;
const HEIGHT = 698;

/**
 * Recorded 12-column x 4-row locker bank geometry from `warehouse-lockers-composite.webp` (1380 x 698),
 * plus the 8 bright square warehouse wall windows (`x > 880`) and open doorless cubby at Col 6 Row 0.
 */
const RECORDED_CLOSED_PANES: readonly Readonly<{ col: number; row: number; x: number; y: number; width: number; height: number }>[] = [
  // Col 0 (clipped at left border x=0)
  { col: 0, row: 0, x: 0, y: 142, width: 43, height: 107 },
  { col: 0, row: 1, x: 0, y: 286, width: 43, height: 108 },
  { col: 0, row: 2, x: 0, y: 429, width: 43, height: 112 },
  { col: 0, row: 3, x: 0, y: 573, width: 43, height: 115 },
  // Col 1
  { col: 1, row: 0, x: 79, y: 142, width: 48, height: 103 },
  { col: 1, row: 1, x: 79, y: 281, width: 48, height: 106 },
  { col: 1, row: 2, x: 79, y: 420, width: 48, height: 109 },
  { col: 1, row: 3, x: 79, y: 558, width: 48, height: 113 },
  // Col 2
  { col: 2, row: 0, x: 161, y: 141, width: 47, height: 101 },
  { col: 2, row: 1, x: 161, y: 276, width: 47, height: 102 },
  { col: 2, row: 2, x: 161, y: 410, width: 47, height: 106 },
  { col: 2, row: 3, x: 161, y: 545, width: 47, height: 109 },
  // Col 3
  { col: 3, row: 0, x: 242, y: 141, width: 46, height: 97 },
  { col: 3, row: 1, x: 242, y: 271, width: 46, height: 99 },
  { col: 3, row: 2, x: 242, y: 401, width: 46, height: 103 },
  { col: 3, row: 3, x: 242, y: 531, width: 46, height: 106 },
  // Col 4
  { col: 4, row: 0, x: 320, y: 140, width: 44, height: 95 },
  { col: 4, row: 1, x: 320, y: 266, width: 44, height: 97 },
  { col: 4, row: 2, x: 320, y: 392, width: 44, height: 100 },
  { col: 4, row: 3, x: 320, y: 518, width: 44, height: 103 },
  // Col 5
  { col: 5, row: 0, x: 395, y: 140, width: 43, height: 91 },
  { col: 5, row: 1, x: 395, y: 261, width: 43, height: 94 },
  { col: 5, row: 2, x: 395, y: 383, width: 43, height: 97 },
  { col: 5, row: 3, x: 395, y: 505, width: 43, height: 100 },
  // Col 6 (Row 0 is the open doorless cubby — omitted here)
  { col: 6, row: 1, x: 469, y: 257, width: 41, height: 91 },
  { col: 6, row: 2, x: 469, y: 375, width: 41, height: 94 },
  { col: 6, row: 3, x: 469, y: 493, width: 41, height: 96 },
  // Col 7 (Row 0 is the swung-open glass door leaf)
  { col: 7, row: 0, x: 534, y: 132, width: 40, height: 93 },
  { col: 7, row: 1, x: 537, y: 253, width: 40, height: 88 },
  { col: 7, row: 2, x: 537, y: 367, width: 40, height: 91 },
  { col: 7, row: 3, x: 537, y: 482, width: 40, height: 93 },
  // Col 8
  { col: 8, row: 0, x: 603, y: 139, width: 40, height: 83 },
  { col: 8, row: 1, x: 603, y: 249, width: 40, height: 86 },
  { col: 8, row: 2, x: 603, y: 360, width: 40, height: 88 },
  { col: 8, row: 3, x: 603, y: 470, width: 40, height: 91 },
  // Col 9
  { col: 9, row: 0, x: 668, y: 138, width: 37, height: 82 },
  { col: 9, row: 1, x: 668, y: 245, width: 37, height: 83 },
  { col: 9, row: 2, x: 668, y: 352, width: 37, height: 86 },
  { col: 9, row: 3, x: 668, y: 460, width: 37, height: 87 },
  // Col 10
  { col: 10, row: 0, x: 731, y: 138, width: 36, height: 79 },
  { col: 10, row: 1, x: 731, y: 241, width: 36, height: 81 },
  { col: 10, row: 2, x: 731, y: 345, width: 36, height: 83 },
  { col: 10, row: 3, x: 731, y: 449, width: 36, height: 85 },
  // Col 11
  { col: 11, row: 0, x: 791, y: 138, width: 35, height: 76 },
  { col: 11, row: 1, x: 791, y: 237, width: 35, height: 79 },
  { col: 11, row: 2, x: 791, y: 338, width: 35, height: 81 },
  { col: 11, row: 3, x: 791, y: 439, width: 35, height: 82 },
];

const OPEN_CUBBY = { x: 453, y: 120, width: 65, height: 119 };

const RECORDED_WALL_WINDOWS: readonly Readonly<{ x: number; y: number; width: number; height: number }>[] = [
  { x: 883, y: 126, width: 30, height: 39 },
  { x: 984, y: 128, width: 30, height: 37 },
  { x: 1051, y: 122, width: 32, height: 41 },
  { x: 1157, y: 120, width: 34, height: 42 },
  { x: 1157, y: 213, width: 34, height: 43 },
  { x: 1229, y: 214, width: 35, height: 43 },
  { x: 1230, y: 119, width: 33, height: 42 },
  { x: 1341, y: 223, width: 34, height: 33 },
];

function fillRectAlpha(mask: Uint8Array, width: number, height: number, rect: Readonly<{ x: number; y: number; width: number; height: number }>, value = 255): void {
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(width, rect.x + rect.width);
  const y1 = Math.min(height, rect.y + rect.height);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      mask[y * width + x] = value;
    }
  }
}

function buildSyntheticLockerScene(): Uint8Array {
  const rgba = new Uint8Array(WIDTH * HEIGHT * 4);
  // Steel locker body tone (measured from warehouse-lockers-composite: ~[72, 71, 68]).
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const at = (y * WIDTH + x) * 4;
      const onLocker = x < 840 && y >= 90;
      rgba[at] = onLocker ? 72 : 165;
      rgba[at + 1] = onLocker ? 71 : 170;
      rgba[at + 2] = onLocker ? 68 : 175;
      rgba[at + 3] = 255;
    }
  }
  // Closed pane interiors (darker recessed interior ~[48, 52, 56]) surrounded by painted steel rails.
  for (const pane of RECORDED_CLOSED_PANES) {
    for (let y = pane.y; y < pane.y + pane.height; y += 1) {
      for (let x = pane.x; x < pane.x + pane.width; x += 1) {
        const at = (y * WIDTH + x) * 4;
        rgba[at] = 52;
        rgba[at + 1] = 56;
        rgba[at + 2] = 60;
      }
    }
  }
  // Open doorless cubby at Col 6 Row 0: pitch-black interior void extending above the normal rail height (~[8, 7, 7]).
  for (let y = OPEN_CUBBY.y; y < OPEN_CUBBY.y + OPEN_CUBBY.height; y += 1) {
    for (let x = OPEN_CUBBY.x; x < OPEN_CUBBY.x + OPEN_CUBBY.width; x += 1) {
      const at = (y * WIDTH + x) * 4;
      rgba[at] = 8;
      rgba[at + 1] = 7;
      rgba[at + 2] = 7;
    }
  }
  // Bright warehouse wall windows (~[232, 234, 232]).
  for (const win of RECORDED_WALL_WINDOWS) {
    for (let y = win.y; y < win.y + win.height; y += 1) {
      for (let x = win.x; x < win.x + win.width; x += 1) {
        const at = (y * WIDTH + x) * 4;
        rgba[at] = 232;
        rgba[at + 1] = 234;
        rgba[at + 2] = 232;
      }
    }
  }
  return rgba;
}

describe('filterRepeatedPaneBank on the recorded locker bank geometry', () => {
  it('recovers all 47 closed panes, infers missed closed cells, and excludes the open cubby and 8 wall windows', () => {
    const sourceRgba = buildSyntheticLockerScene();
    // Simulate SAM detecting 43 of the 47 closed panes (4 missed on the right) + 8 wall windows = 51 total matches.
    const missedIndices = new Set([30, 34, 39, 43]);
    const detectedPanes = RECORDED_CLOSED_PANES.filter((_, index) => !missedIndices.has(index));
    const boxes: SamBankAcceptedBox[] = [
      ...detectedPanes.map((pane, index) => ({
        score: 0.905 - index * 0.002,
        bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
        area: pane.width * pane.height,
      })),
      ...RECORDED_WALL_WINDOWS.map((win, index) => ({
        score: 0.72 - index * 0.01,
        bbox: win,
        area: win.width * win.height,
      })),
    ];
    expect(boxes).toHaveLength(51);

    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
    });

    expect(result.applied).toBe(true);
    expect(result.keptPanes).toHaveLength(47);
    expect(result.inferredPanes).toHaveLength(4);
    expect(result.excludedOutliers).toHaveLength(8);
    expect(result.excludedOpenSlots).toHaveLength(1);

    // Every one of the 8 warehouse wall windows must be completely unmasked.
    for (const win of RECORDED_WALL_WINDOWS) {
      let inside = 0;
      for (let y = win.y; y < win.y + win.height; y += 1) {
        for (let x = win.x; x < win.x + win.width; x += 1) {
          if (result.alpha[y * WIDTH + x]! > 0) inside += 1;
        }
      }
      expect(inside).toBe(0);
    }

    // Col 6 Row 0 open doorless cubby must stay completely unmasked.
    let openCubbyPixels = 0;
    for (let y = OPEN_CUBBY.y; y < OPEN_CUBBY.y + OPEN_CUBBY.height; y += 1) {
      for (let x = OPEN_CUBBY.x; x < OPEN_CUBBY.x + OPEN_CUBBY.width; x += 1) {
        if (result.alpha[y * WIDTH + x]! > 0) openCubbyPixels += 1;
      }
    }
    expect(openCubbyPixels).toBe(0);

    // Every one of the 47 closed panes (including the 4 inferred ones) must be covered.
    for (const pane of RECORDED_CLOSED_PANES) {
      const cx = Math.floor(pane.x + pane.width / 2);
      const cy = Math.floor(pane.y + pane.height / 2);
      expect(result.alpha[cy * WIDTH + cx]).toBe(255);
    }
  });

  it('also rejects an open cubby when SAM mistakenly included it as a detection', () => {
    const sourceRgba = buildSyntheticLockerScene();
    const boxes: SamBankAcceptedBox[] = [
      ...RECORDED_CLOSED_PANES.map((pane, index) => ({
        score: 0.905 - index * 0.001,
        bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
        area: pane.width * pane.height,
      })),
      { score: 0.78, bbox: OPEN_CUBBY, area: OPEN_CUBBY.width * OPEN_CUBBY.height },
      ...RECORDED_WALL_WINDOWS.map((win, index) => ({
        score: 0.7 - index * 0.01,
        bbox: win,
        area: win.width * win.height,
      })),
    ];
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
    });

    expect(result.applied).toBe(true);
    expect(result.keptPanes).toHaveLength(47);
    expect(result.excludedOpenSlots.length + result.excludedOutliers.length).toBeGreaterThanOrEqual(9);
    // Open cubby center must not be editable.
    expect(result.alpha[(OPEN_CUBBY.y + 40) * WIDTH + (OPEN_CUBBY.x + 30)]).toBe(0);
  });

  it('subtracts person masks (dilated by 2 px) and protruding keypad masks from the editable region', () => {
    const sourceRgba = buildSyntheticLockerScene();
    const boxes: SamBankAcceptedBox[] = RECORDED_CLOSED_PANES.map((pane, index) => ({
      score: 0.9 - index * 0.001,
      bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
      area: pane.width * pane.height,
    }));
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    // Worker's khaki sleeve overlapping Col 11 Rows 1-2.
    const personMask = new Uint8Array(WIDTH * HEIGHT);
    fillRectAlpha(personMask, WIDTH, HEIGHT, { x: 805, y: 220, width: 90, height: 170 });

    // Protruding keypad intruding 5 px into the left edge of Col 5 Row 1.
    const keypadMask = new Uint8Array(WIDTH * HEIGHT);
    fillRectAlpha(keypadMask, WIDTH, HEIGHT, { x: 389, y: 290, width: 11, height: 32 });

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
      personMasks: [personMask],
      hardwareMasks: [keypadMask],
    });

    // Zero overlap with personMask (and 2 px border around it).
    for (let y = 218; y < 392; y += 1) {
      for (let x = 803; x < 897; x += 1) {
        expect(result.alpha[y * WIDTH + x]).toBe(0);
      }
    }
    // Zero overlap with keypad protrusion AND 3 px clearance around the keypad bezel.
    for (let y = 287; y < 325; y += 1) {
      for (let x = 386; x < 403; x += 1) {
        expect(result.alpha[y * WIDTH + x]).toBe(0);
      }
    }
    // Outer 2 px frame border of interior panes (e.g. Col 5 Row 1: x=395..438, y=261..355) is eroded clear of frames.
    const col5Row1 = RECORDED_CLOSED_PANES.find(p => p.col === 5 && p.row === 1)!;
    expect(result.alpha[col5Row1.y * WIDTH + (col5Row1.x + 20)]).toBe(0);
    expect(result.alpha[(col5Row1.y + 1) * WIDTH + (col5Row1.x + 20)]).toBe(0);
    expect(result.alpha[(col5Row1.y + col5Row1.height - 1) * WIDTH + (col5Row1.x + 20)]).toBe(0);
    expect(result.alpha[(col5Row1.y + 40) * WIDTH + (col5Row1.x + col5Row1.width - 1)]).toBe(0);
    // Unoccluded right interior of Col 5 Row 1 stays editable.
    expect(result.alpha[305 * WIDTH + 420]).toBe(255);
  });

  it('never invents a 12th rectangle from 11 grid detections on a uniform grey image', () => {
    const w = 400;
    const h = 300;
    const grey = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      grey.set([128, 128, 128, 255], i * 4);
    }

    // 4 cols x 3 rows = 12 lattice slots; omit (col=3, row=2).
    const boxes: SamBankAcceptedBox[] = [];
    const unionAlpha = new Uint8Array(w * h);
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        if (c === 3 && r === 2) continue;
        const bbox = { x: 40 + c * 80, y: 30 + r * 80, width: 48, height: 60 };
        boxes.push({ score: 0.9, bbox, area: bbox.width * bbox.height });
        fillRectAlpha(unionAlpha, w, h, bbox);
      }
    }
    expect(boxes).toHaveLength(11);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: w,
      height: h,
      sourceRgba: grey,
    });

    expect(result.inferredPanes).toHaveLength(0);
    expect(result.keptPanes).toHaveLength(11);
    expect(result.keptPanes.every(p => !p.inferred)).toBe(true);
    // The 12th slot at (280, 190, 48, 60) must have 0 masked pixels.
    let inventedPixels = 0;
    for (let y = 190; y < 250; y += 1) {
      for (let x = 280; x < 328; x += 1) {
        if (result.alpha[y * w + x]! > 0) inventedPixels += 1;
      }
    }
    expect(inventedPixels).toBe(0);
  });

  it('never invents cells when sourceRgba is absent or when fewer than 3 sides show edge evidence', () => {
    const w = 400;
    const h = 300;
    const boxes: SamBankAcceptedBox[] = [];
    const unionAlpha = new Uint8Array(w * h);
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        if (c === 3 && r === 2) continue;
        const bbox = { x: 40 + c * 80, y: 30 + r * 80, width: 48, height: 60 };
        boxes.push({ score: 0.9, bbox, area: bbox.width * bbox.height });
        fillRectAlpha(unionAlpha, w, h, bbox);
      }
    }

    // Without image pixels, never infer.
    const noImage = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: w,
      height: h,
      sourceRgba: null,
    });
    expect(noImage.inferredPanes).toHaveLength(0);

    // Draw real dark panes for all 11 detected slots, but only a 2-sided corner (top + left bar) at the 12th slot.
    const twoSided = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) twoSided.set([110, 110, 108, 255], i * 4);
    for (const box of boxes) {
      for (let y = box.bbox.y; y < box.bbox.y + box.bbox.height; y += 1) {
        for (let x = box.bbox.x; x < box.bbox.x + box.bbox.width; x += 1) {
          twoSided.set([48, 52, 56, 255], (y * w + x) * 4);
        }
      }
    }
    // At the 12th slot (280..328, 190..250): darken a large open region extending right & down so only top and left have edges.
    for (let y = 190; y < h; y += 1) {
      for (let x = 280; x < w; x += 1) {
        twoSided.set([48, 52, 56, 255], (y * w + x) * 4);
      }
    }

    const partial = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: w,
      height: h,
      sourceRgba: twoSided,
    });
    expect(partial.inferredPanes).toHaveLength(0);
  });

  it('rejects a 12th slot whose interior color differs strongly from its detected neighbours even with 4-sided edges', () => {
    const w = 400;
    const h = 300;
    const scene = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) scene.set([110, 110, 108, 255], i * 4);
    const boxes: SamBankAcceptedBox[] = [];
    const unionAlpha = new Uint8Array(w * h);
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        const bbox = { x: 40 + c * 80, y: 30 + r * 80, width: 48, height: 60 };
        const color: readonly [number, number, number, number] = c === 3 && r === 2
          ? [195, 40, 40, 255] // red sign, NOT a dark glass pane
          : [48, 52, 56, 255];
        for (let y = bbox.y; y < bbox.y + bbox.height; y += 1) {
          for (let x = bbox.x; x < bbox.x + bbox.width; x += 1) {
            scene.set(color, (y * w + x) * 4);
          }
        }
        if (c === 3 && r === 2) continue;
        boxes.push({ score: 0.9, bbox, area: bbox.width * bbox.height });
        fillRectAlpha(unionAlpha, w, h, bbox);
      }
    }

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: w,
      height: h,
      sourceRgba: scene,
    });
    expect(result.inferredPanes).toHaveLength(0);
  });

  it('activates at 4 detections (SAM_BANK_MIN_INSTANCES) and recovers a 4-pane sparse oblique grid', () => {
    expect(SAM_BANK_MIN_INSTANCES).toBe(4);
    const sourceRgba = buildSyntheticLockerScene();
    // Only 4 panes detected: Col 2 Rows 0-1 and Col 3 Rows 0-1 (2 columns x 2 rows = 4 detections).
    const sparse = RECORDED_CLOSED_PANES.filter(p => (p.col === 2 || p.col === 3) && (p.row === 0 || p.row === 1));
    expect(sparse).toHaveLength(4);
    const boxes: SamBankAcceptedBox[] = sparse.map((pane, index) => ({
      score: 0.72 - index * 0.02,
      bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
      area: pane.width * pane.height,
    }));
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
    });

    expect(result.applied).toBe(true);
    // Perspective outward column extension recovers closed cells along the oblique locker bank without touching wall windows.
    expect(result.keptPanes.length).toBeGreaterThanOrEqual(16);
    expect(result.inferredPanes.length).toBeGreaterThanOrEqual(12);
    for (const win of RECORDED_WALL_WINDOWS) {
      let inside = 0;
      for (let y = win.y; y < win.y + win.height; y += 1) {
        for (let x = win.x; x < win.x + win.width; x += 1) {
          if (result.alpha[y * WIDTH + x]! > 0) inside += 1;
        }
      }
      expect(inside).toBe(0);
    }
    expect(result.alpha[(OPEN_CUBBY.y + 40) * WIDTH + (OPEN_CUBBY.x + 30)]).toBe(0);
  });

  it('reconstructs an entire missing interior column with perspective width and pitch taper', () => {
    const sourceRgba = buildSyntheticLockerScene();
    // Drop ALL 4 panes of Col 5 (x=395, width=43) so SAM completely missed an interior column.
    const detectedPanes = RECORDED_CLOSED_PANES.filter(p => p.col !== 5);
    const boxes: SamBankAcceptedBox[] = detectedPanes.map((pane, index) => ({
      score: 0.9 - index * 0.002,
      bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
      area: pane.width * pane.height,
    }));
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
    });

    expect(result.applied).toBe(true);
    expect(result.keptPanes).toHaveLength(47);
    expect(result.inferredPanes).toHaveLength(4);
    for (const col5Pane of RECORDED_CLOSED_PANES.filter(p => p.col === 5)) {
      const cx = Math.floor(col5Pane.x + col5Pane.width / 2);
      const cy = Math.floor(col5Pane.y + col5Pane.height / 2);
      expect(result.alpha[cy * WIDTH + cx]).toBe(255);
    }
  });

  it('recovers a 4-row oblique bank with zero full 4-row columns via perspective fan slopes', () => {
    const sourceRgba = buildSyntheticLockerScene();
    // 6 panes spanning 3 columns and all 4 rows, with zero full 4-row columns (max 2 per column).
    const sparse = RECORDED_CLOSED_PANES.filter(p =>
      (p.col === 1 && (p.row === 0 || p.row === 3))
      || (p.col === 2 && (p.row === 1 || p.row === 2))
      || (p.col === 3 && (p.row === 0 || p.row === 3)),
    );
    expect(sparse).toHaveLength(6);
    const boxes: SamBankAcceptedBox[] = sparse.map((pane, index) => ({
      score: 0.78 - index * 0.02,
      bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
      area: pane.width * pane.height,
    }));
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
    });

    expect(result.applied).toBe(true);
    expect(result.keptPanes.length).toBeGreaterThanOrEqual(40);
    expect(result.alpha[(OPEN_CUBBY.y + 40) * WIDTH + (OPEN_CUBBY.x + 30)]).toBe(0);
  });
});
});

describe('samSelectionAdapter', () => {
  const source = { width: 1, height: 1, rgbaBase64: 'AAAA/w==', sha256: 'a'.repeat(64) };
  const request: SamSelectionRequest = { version: SAM_SELECTION_VERSION, requestId: 'select_1', source, prompts: { foreground: [[0.5, 0.5]], background: [[0.1, 0.1]], box: [[0, 0], [1, 1]] } };
  const native: Sam31Response = { version: SAM31_VERSION, requestId: 'select_1', sourceSha256: source.sha256, width: 1, height: 1, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'interactive', masks: [{ alpha8Base64: '/w==', score: 0.75, scoreKind: 'predicted-iou' }], detectedCount: 1, hasMore: false, elapsedMs: { encode: 3, decode: 1 } };
  const ready: Sam31Status = { version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['interactive', 'text'] };

  describe('SAM selection adapter', () => {
    it('sends a selection request as a valid SAM 3.1 interactive request with the same prompts', () => {
      const translated = samSelectionToSam31(request);
      expect(translated).toEqual({ version: SAM31_VERSION, requestId: 'select_1', source, mode: 'interactive', prompts: request.prompts });
      expect(parseSam31Request(translated)).toEqual(translated);
    });

    it('returns the real model identity and score kind and drops native-only fields', () => {
      const translated = sam31ToSamSelection(request, native);
      expect(translated).toEqual({ version: SAM_SELECTION_VERSION, requestId: 'select_1', sourceSha256: source.sha256, width: 1, height: 1, modelId: 'sam3.1-multiplex', checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', score: 0.75, scoreKind: 'predicted-iou' }], elapsedMs: { encode: 3, decode: 1 } });
      expect(Object.keys(translated!)).not.toContain('mode');
      expect(Object.keys(translated!)).not.toContain('detectedCount');
      expect(Object.keys(translated!)).not.toContain('hasMore');
    });

    it('refuses a text answer or an answer bound to another request', () => {
      expect(sam31ToSamSelection(request, { ...native, mode: 'text', masks: [{ alpha8Base64: '/w==', score: 0.9, scoreKind: 'detector-confidence' }] })).toBeNull();
      expect(sam31ToSamSelection(request, { ...native, mode: 'text' })).toBeNull();
      expect(sam31ToSamSelection(request, { ...native, requestId: 'other' })).toBeNull();
      expect(sam31ToSamSelection(request, { ...native, sourceSha256: 'b'.repeat(64) })).toBeNull();
      expect(sam31ToSamSelection(request, { ...native, masks: [] })).toBeNull();
    });

    it('reports a ready runner as ready and anything else as the unavailable SAM 3.1 identity', () => {
      expect(samSelectionStatus(ready)).toEqual({ version: SAM_SELECTION_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' });
      for (const status of [null, { ...ready, state: 'unavailable' as const, backend: null }]) {
        const reported = samSelectionStatus(status);
        expect(reported).toEqual({ version: SAM_SELECTION_VERSION, state: 'unavailable', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: null });
        expect(parseSamSelectionStatus(reported)).toEqual(reported);
      }
      expect(parseSamSelectionStatus(samSelectionStatus(ready))).not.toBeNull();
    });
  });
});

describe('glassPaneCount', () => {
const width = 100;
const height = 100;
const rgba = Buffer.alloc(width * height * 4, 120);
const source = { width, height, rgbaBase64: rgba.toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') };
const boxes = [
  { x: 10, y: 10, width: 20, height: 25 }, { x: 50, y: 10, width: 20, height: 25 },
  { x: 10, y: 50, width: 20, height: 25 }, { x: 50, y: 50, width: 20, height: 25 },
];
const alpha = Buffer.alloc(width * height);
for (const box of boxes) {
  for (let y = box.y; y < box.y + box.height; y++) alpha.fill(255, y * width + box.x, y * width + box.x + box.width);
}
const response: Sam31Response = {
  version: SAM31_VERSION, requestId: 'glass_pane_count', sourceSha256: source.sha256, width, height,
  modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND,
  mode: 'text', masks: [], detectedCount: 4, hasMore: true,
  acceptedUnion: { alpha8Base64: alpha.toString('base64'), instances: 4, minScore: 0.9, areaFraction: 0.2 },
  acceptedBoxes: boxes.map(bbox => ({ bbox, area: bbox.width * bbox.height, score: 0.9 })),
  elapsedMs: { encode: 1, decode: 1 },
};
const signal = () => new AbortController().signal;

describe('measureGlassPaneCount', () => {
  it('measures a regular repeated bank from a complete source-bound union', async () => {
    const segment = vi.fn(async () => response);
    expect(await measureGlassPaneCount(source, segment, signal())).toBe(4);
    expect(segment.mock.calls).toHaveLength(1);
  });

  it('leaves a single detection and incomplete or unbound evidence unknown', async () => {
    const missing = { ...response, acceptedUnion: undefined, acceptedBoxes: undefined, detectedCount: 1 };
    const wrongSource = { ...response, sourceSha256: 'a'.repeat(64) };
    const incomplete = { ...response, detectedCount: 5 };
    for (const value of [missing, wrongSource, incomplete]) {
      expect(await measureGlassPaneCount(source, async () => value, signal())).toBeNull();
    }
  });

  it('requires a regular bank rather than a count of detections', async () => {
    const sameColumn = response.acceptedBoxes!.map((box, index) => ({ ...box, bbox: { ...box.bbox, x: 10, y: index * 20 } }));
    expect(await measureGlassPaneCount(source, async () => ({ ...response, acceptedBoxes: sameColumn }), signal())).toBeNull();
  });

  it('rejects a source whose pixels do not match its digest', async () => {
    const segment = vi.fn(async () => response);
    expect(await measureGlassPaneCount({ ...source, sha256: 'a'.repeat(64) }, segment, signal())).toBeNull();
    expect(segment).not.toHaveBeenCalled();
  });

  it('preserves cancellation and treats unavailable segmentation as unknown', async () => {
    expect(await measureGlassPaneCount(source, async () => { throw new Error('unavailable'); }, signal())).toBeNull();
    const controller = new AbortController();
    controller.abort();
    await expect(measureGlassPaneCount(source, async () => response, controller.signal)).rejects.toThrow();
  });

  it('returns only the source-bound measurement to a paired caller without dispatching a model', async () => {
    const origin = 'http://127.0.0.1:6248';
    const token = 'e'.repeat(64);
    const propose = vi.fn();
    const imageEdit = vi.fn();
    const segment = vi.fn(async () => response);
    const port = await new Promise<number>((resolve, reject) => {
      const probe = createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address();
        probe.close(error => error || !address || typeof address === 'string'
          ? reject(error ?? new Error('No port')) : resolve(address.port));
      });
    });
    const worker = createGeneralImageWorkerService({
      port, origin, token,
      backend: { status: async () => candidateFixtureStatus, propose, imageEdit },
      runner: { available: async () => true, experiment: vi.fn(), cancel: vi.fn() },
      sam31: { segment, close: vi.fn(), status: async () => ({
        version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
        backend: SAM31_BACKEND, capabilities: ['text'],
      }) },
    });
    try {
      await worker.listen();
      const url = `http://127.0.0.1:${port}/v1/sam/glass-pane-count`;
      const body = JSON.stringify({ version: GENERAL_IMAGE_PROTOCOL, source: {
        id: 'source', role: 'source', name: 'Source', width, height, rgbaBase64: source.rgbaBase64,
      } });
      const post = (authorization: string) => fetch(url, {
        method: 'POST', headers: { Origin: origin, Authorization: authorization, 'Content-Type': 'application/json' }, body,
      });
      expect((await post('Bearer unrelated')).status).toBe(403);
      expect(segment).not.toHaveBeenCalled();
      const result = await post(`Bearer ${token}`);
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({ sourceSha256: source.sha256, panes: 4 });
      expect(segment).toHaveBeenCalledOnce();
      expect(propose).not.toHaveBeenCalled();
      expect(imageEdit).not.toHaveBeenCalled();
    } finally {
      await worker.close();
    }
  });
});
});

describe('sceneModelWorkerAdapter', () => {
  function makePhoto(width = 160, height = 140) {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      data[i * 4] = 246;
      data[i * 4 + 1] = 246;
      data[i * 4 + 2] = 246;
      data[i * 4 + 3] = 255;
    }
    for (let y = 26; y < 116; y++) {
      for (let x = 36; x < 126; x++) {
        const o = (y * width + x) * 4;
        data[o] = 48;
        data[o + 1] = 88;
        data[o + 2] = 160;
        data[o + 3] = 255;
      }
    }
    const pixels = encodeGeneralImagePixels(width, height, data)!;
    const sha = createHash('sha256').update(data).digest('hex');
    return { pixels, data, sha, width, height };
  }

  describe('sceneModelWorkerAdapter', () => {
    it('grounds PartQuery via SAM text with within scoping and resolves MatteExpr through PartAtlas', async () => {
      const photo = makePhoto();
      const handleMask = new Uint8Array(photo.width * photo.height);
      for (let y = 52; y < 74; y++) handleMask.fill(255, y * photo.width + 62, y * photo.width + 82);
      const outsideSpill = new Uint8Array(photo.width * photo.height);
      for (let y = 4; y < 18; y++) outsideSpill.fill(255, y * photo.width + 4, y * photo.width + 20);

      const segment = vi.fn(async (req: Sam31Request): Promise<Sam31Response> => {
        expect(req.mode).toBe('text');
        return {
          version: SAM31_VERSION,
          requestId: req.requestId,
          sourceSha256: photo.sha,
          width: photo.width,
          height: photo.height,
          mode: 'text',
          modelId: SAM31_MODEL_ID,
          checkpointSha256: SAM31_CHECKPOINT_SHA256,
          backend: SAM31_BACKEND,
          detectedCount: 2,
          hasMore: false,
          elapsedMs: { encode: 1, decode: 1 },
          masks: [
            {
              alpha8Base64: bytesToBase64(outsideSpill),
              score: 0.95,
              scoreKind: 'detector-confidence',
            },
            {
              alpha8Base64: bytesToBase64(handleMask),
              score: 0.91,
              scoreKind: 'detector-confidence',
            },
          ],
        };
      });
      const segmenter: WorkerSceneModelSegmenter = { segment };
      const cache = new SceneModelCache(4);
      const scene = resolveWorkerSceneModel({
        source: photo.pixels,
        documentRevision: 'worker-rev-1',
        sourceSha256: photo.sha,
        segmenter,
        cache,
      })!;

      // #1 is product, #2 is backdrop.
      expect(scene.getPartByPick(1)?.name).toBe('product');
      expect(scene.getPartByPick(2)?.name).toBe('backdrop');

      // `within: { pick: 1 }` rejects the higher-scoring outsideSpill mask and selects the handle inside product.
      const grounded = await scene.groundPartQuery('door_handle', {
        kind: 'find',
        noun: 'metal handle',
        count: 'one',
        within: { pick: 1 },
      });
      expect(grounded.status).toBe('resolved');
      if (grounded.status !== 'resolved') throw new Error('expected resolved');
      expect(grounded.parts[0]?.name).toBe('door_handle');

      const atlas = scene.toPartAtlas();
      const resolved = resolveMatte({ minus: [{ pick: 1 }, { part: 'door_handle' }] }, undefined, atlas, 'working');
      expect(resolved.reliable).toBe(true);
      // Inside handle is excluded (0), inside product outside handle is included (255).
      expect(resolved.alpha[60 * photo.width + 70]).toBe(0);
      expect(resolved.alpha[35 * photo.width + 45]).toBe(255);
      expect(resolved.alpha[5 * photo.width + 5]).toBe(0);

      // Second call hits the worker cache for the same revision and source digest.
      const cached = resolveWorkerSceneModel({
        source: photo.pixels,
        documentRevision: 'worker-rev-1',
        sourceSha256: photo.sha,
        segmenter,
        cache,
      });
      expect(cached).toBe(scene);
    });

    it('returns a completed empty text search separately from a failed search', async () => {
      const photo = makePhoto();
      const segmenter: WorkerSceneModelSegmenter = {
        async segment(req) {
          if (req.mode === 'text' && req.text === 'human face') throw new Error('Detector unavailable');
          return {
            version: SAM31_VERSION, requestId: req.requestId, sourceSha256: photo.sha,
            width: photo.width, height: photo.height, mode: 'text', modelId: SAM31_MODEL_ID,
            checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND,
            detectedCount: 0, hasMore: false, elapsedMs: { encode: 1, decode: 1 }, masks: [],
          };
        },
      };
      const tools = createWorkerSceneModelTools(photo.pixels, photo.sha, segmenter);
      const signal = new AbortController().signal;
      expect(await tools.segmentText!('person', signal)).toEqual([]);
      expect(await tools.segmentText!('human face', signal)).toBeNull();
    });

    it('admits a corroborable 0.68 text mask across the transport and reports a sub-floor search as empty, not failed', async () => {
      const photo = makePhoto();
      const plug = new Uint8Array(photo.width * photo.height);
      for (let y = 60; y < 70; y++) plug.fill(255, y * photo.width + 60, y * photo.width + 76);
      const answer = (req: Sam31Request, scores: number[], text: boolean): Sam31Response => ({
        version: SAM31_VERSION, requestId: req.requestId, sourceSha256: photo.sha, width: photo.width, height: photo.height,
        mode: text ? 'text' : 'interactive', modelId: SAM31_MODEL_ID,
        checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND, detectedCount: scores.length, hasMore: false,
        elapsedMs: { encode: 1, decode: 1 },
        masks: scores.map(score => ({ alpha8Base64: bytesToBase64(plug), score, scoreKind: text ? 'detector-confidence' as const : 'predicted-iou' as const })),
      } as Sam31Response);
      const scores = new Map<string, number[]>([['plug', [0.68]], ['sticker', [0.3]], ['human face', [0.2]]]);
      const segmenter: WorkerSceneModelSegmenter = {
        async segment(req) {
          return answer(req, req.mode === 'text' ? scores.get(req.text) ?? [] : [0.62, 0.3], req.mode === 'text');
        },
      };
      const tools = createWorkerSceneModelTools(photo.pixels, photo.sha, segmenter);
      const signal = new AbortController().signal;
      expect((await tools.segmentText!('plug', signal))?.map(m => m.score)).toEqual([0.68]);
      expect(await tools.segmentText!('sticker', signal), 'completed, nothing above 0.50: [] not null').toEqual([]);
      expect((await tools.segmentText!('human face', signal))?.map(m => m.score), 'protection keeps weak scores').toEqual([0.2]);
      const box = { left: 0, top: 0, right: 10000, bottom: 10000 };
      expect((await tools.segmentBox!(box, 'plug', signal))?.map(m => m.score)).toEqual([0.62]);
    });

    it('degrades cleanly to Tier-0 when segmenter is failed or absent', () => {
      const photo = makePhoto();
      const cache = new SceneModelCache(2);
      const scene = resolveWorkerSceneModel({
        source: photo.pixels,
        documentRevision: 'worker-rev-no-sam',
        sourceSha256: photo.sha,
        segmenter: { segment: vi.fn(), failed: true },
        cache,
      })!;
      expect(scene.hasPart('product')).toBe(true);
      expect(scene.toPartAtlas().listPicks()).toContain(1);
    });
  });
});
