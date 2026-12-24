import { describe, expect, it } from 'vitest';
import type { Raster } from './layerProgramTypes';
import {
  auditHardwareInventory,
  computeInkNullspaceGradient,
  fftMaskedZnccBestMatch,
  fftZnccBestMatch,
  fitPeriodicHardwareLattice,
  fitThroughInkOpacity,
  invertThroughInkGammaSrgb,
  proposeThroughInkHardwareRepair,
} from './throughInkHardware';

function makePanel(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fill(x, y);
      const o = (y * width + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function drawBlockGlyph(raster: Raster, x0: number, y0: number, mask?: Uint8Array): void {
  // Draw a 2D '2P'-like asymmetric metallic stamp (16x12) with horizontal + vertical strokes.
  const pattern = [
    '111110011111',
    '100010010001',
    '000100010001',
    '001000011111',
    '010000010000',
    '111110010000',
    '111110010000',
    '000000010000',
  ];
  for (let dy = 0; dy < pattern.length; dy++) {
    const row = pattern[dy]!;
    for (let dx = 0; dx < row.length; dx++) {
      if (row[dx] !== '1') continue;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const x = x0 + dx * 2 + sx;
          const y = y0 + dy * 2 + sy;
          if (x < 0 || x >= raster.width || y < 0 || y >= raster.height) continue;
          const p = y * raster.width + x;
          raster.data.set([20, 22, 24, 255], p * 4);
          if (mask) mask[p] = 255;
        }
      }
    }
  }
}

function drawLockStamp(raster: Raster, cx: number, cy: number, mask?: Uint8Array): void {
  for (let y = cy - 7; y <= cy + 7; y++) {
    for (let x = cx - 7; x <= cx + 7; x++) {
      if (x < 0 || x >= raster.width || y < 0 || y >= raster.height) continue;
      const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (d2 > 49) continue;
      const p = y * raster.width + x;
      const keyway = Math.abs(x - cx) <= 1 && y >= cy - 3 && y <= cy + 4;
      const rgb: [number, number, number] = keyway ? [16, 18, 20] : d2 >= 30 ? [28, 30, 34] : [82, 84, 88];
      raster.data.set([...rgb, 255], p * 4);
      if (mask) mask[p] = 255;
    }
  }
}

function compositeTranslucentInk(
  truth: Raster,
  overlay: Uint8Array,
  inkRgb: readonly [number, number, number],
  alpha: number,
): Raster {
  const data = truth.data.slice();
  for (let p = 0; p < overlay.length; p++) {
    if (!overlay[p]) continue;
    const o = p * 4;
    for (let c = 0; c < 3; c++) {
      data[o + c] = Math.round(truth.data[o + c]! * (1 - alpha) + inkRgb[c]! * alpha);
    }
  }
  return { width: truth.width, height: truth.height, data };
}

describe('through-ink hardware recovery and inventory audit', () => {
  it('blindly fits translucent ink opacity/colour across varying substrates and abstains on opaque ink', () => {
    const w = 128, h = 96;
    const truth = makePanel(w, h, (x, y) => {
      const base = 135 + Math.round((x / w) * 60) + Math.round((y / h) * 30);
      return [base, base - 4, base - 8];
    });
    const overlay = new Uint8Array(w * h);
    const auth = new Uint8Array(w * h).fill(255);
    for (let y = 24; y < 72; y++) for (let x = 28; x < 100; x++) overlay[y * w + x] = 255;

    const ink: readonly [number, number, number] = [220, 38, 28];
    const translucent = compositeTranslucentInk(truth, overlay, ink, 0.62);
    const fit = fitThroughInkOpacity(translucent, truth, overlay, auth);
    expect(fit.valid).toBe(true);
    expect(Math.abs(fit.alphaScalar - 0.62)).toBeLessThan(0.04);
    expect(Math.abs(fit.inkRgb[0] - ink[0])).toBeLessThan(12);
    expect(Math.abs(fit.inkRgb[1] - ink[1])).toBeLessThan(12);
    expect(Math.abs(fit.inkRgb[2] - ink[2])).toBeLessThan(12);

    const inverted = invertThroughInkGammaSrgb(translucent, fit.alphaMap, fit.inkRgb, fit.coverMap, fit.shadowRgb);
    let errSum = 0, errCnt = 0;
    for (let y = 30; y < 66; y++) for (let x = 34; x < 94; x++) {
      const p = y * w + x;
      errSum += Math.abs(inverted[p * 3]! - truth.data[p * 4]!)
        + Math.abs(inverted[p * 3 + 1]! - truth.data[p * 4 + 1]!)
        + Math.abs(inverted[p * 3 + 2]! - truth.data[p * 4 + 2]!);
      errCnt++;
    }
    expect(errSum / (errCnt * 3)).toBeLessThan(2.0);

    // Opaque ink (alpha = 1.0) destroys substrate transmission and must abstain.
    const opaque = compositeTranslucentInk(truth, overlay, ink, 1.0);
    const opaqueFit = fitThroughInkOpacity(opaque, truth, overlay, auth);
    expect(opaqueFit.valid).toBe(false);
  });

  it('annihilates ink-rim gradients in the ink nullspace while preserving metallic hardware relief', () => {
    const w = 96, h = 80;
    const base = makePanel(w, h, () => [186, 184, 180]);
    const overlay = new Uint8Array(w * h);
    for (let y = 20; y < 60; y++) for (let x = 20; x < 76; x++) overlay[y * w + x] = 255;
    const ink: readonly [number, number, number] = [210, 44, 34];

    const pureInk = compositeTranslucentInk(base, overlay, ink, 0.64);
    const alphaMap = Float32Array.from(overlay, v => (v ? 0.64 : 0));
    const localBg = new Float32Array(w * h * 3);
    for (let p = 0; p < w * h; p++) {
      localBg[p * 3] = 186; localBg[p * 3 + 1] = 184; localBg[p * 3 + 2] = 180;
    }
    const nullPure = computeInkNullspaceGradient(pureInk, ink, alphaMap, undefined, localBg);

    const withHw = { width: w, height: h, data: base.data.slice() };
    const hwMask = new Uint8Array(w * h);
    drawLockStamp(withHw, 48, 40, hwMask);
    const hwUnderInk = compositeTranslucentInk(withHw, overlay, ink, 0.64);
    const nullHw = computeInkNullspaceGradient(hwUnderInk, ink, alphaMap, undefined, localBg);

    let rimMax = 0, hwPeak = 0;
    for (let y = 19; y <= 61; y++) {
      const p = y * w + 20;
      if (!hwMask[p] && nullPure[p]! > rimMax) rimMax = nullPure[p]!;
    }
    for (let p = 0; p < w * h; p++) {
      if (hwMask[p] && nullHw[p]! > hwPeak) hwPeak = nullHw[p]!;
    }
    expect(rimMax).toBeLessThan(3.0);
    expect(hwPeak).toBeGreaterThan(35.0);
  });

  it('recovers under-ink erased hardware, strips ZNCC-duplicated donor stamps, protects neighbours, and leaves shams byte-identical', () => {
    const w = 160, h = 120;
    const base = makePanel(w, h, (x, y) => {
      const tone = 165 + Math.round((x / w) * 35) - Math.round((y / h) * 15);
      return [tone, tone - 2, tone - 4];
    });
    const truth = { width: w, height: h, data: base.data.slice() };
    const erasedMask = new Uint8Array(w * h);
    // Genuine hardware under translucent ink (lock at (56, 56)) + intact donor plate '2P' at (116, 26).
    drawLockStamp(truth, 56, 56, erasedMask);
    drawBlockGlyph(truth, 112, 18);

    // Draft erases the under-ink lock AND stamps a duplicated '2P' clone at (112, 66).
    const draft = { width: w, height: h, data: base.data.slice() };
    drawBlockGlyph(draft, 112, 18);
    const dupMask = new Uint8Array(w * h);
    drawBlockGlyph(draft, 112, 66, dupMask);

    const overlay = new Uint8Array(w * h);
    for (let y = 34; y < 84; y++) for (let x = 28; x < 92; x++) overlay[y * w + x] = 255;
    const auth = new Uint8Array(w * h);
    for (let y = 12; y < 108; y++) for (let x = 16; x < 146; x++) auth[y * w + x] = 255;
    const prot = new Uint8Array(w * h);
    // Protected neighbour right beside the lock.
    for (let y = 50; y < 62; y++) for (let x = 66; x < 72; x++) {
      prot[y * w + x] = 255;
      auth[y * w + x] = 0;
    }

    const ink: readonly [number, number, number] = [224, 36, 23];
    const source = compositeTranslucentInk(truth, overlay, ink, 0.62);

    const beforeAudit = auditHardwareInventory({
      source, draft, authorizedWriteMask: auth, overlayMask: overlay, protectedMask: prot,
    });
    expect(beforeAudit.admitted).toBe(false);
    expect(beforeAudit.erasedIslands.length).toBeGreaterThanOrEqual(1);
    expect(beforeAudit.duplicatedMatches.length).toBeGreaterThanOrEqual(1);
    expect(beforeAudit.duplicatedMatches[0]!.ncc).toBeGreaterThanOrEqual(0.78);

    const candidate = proposeThroughInkHardwareRepair(draft, auth, beforeAudit, prot);
    expect(candidate).not.toBeNull();

    // Strict write-scope invariant check: 0 outside, 0 protected, 0 alpha drift.
    let outsideWrites = 0, protectedWrites = 0, alphaWrites = 0;
    let errBefore = 0, errAfter = 0, targetPx = 0;
    for (let p = 0; p < w * h; p++) {
      const i = p * 4;
      const changed = candidate!.raster.data[i] !== draft.data[i]
        || candidate!.raster.data[i + 1] !== draft.data[i + 1]
        || candidate!.raster.data[i + 2] !== draft.data[i + 2];
      if (candidate!.raster.data[i + 3] !== draft.data[i + 3]) alphaWrites++;
      if (changed && !auth[p]) outsideWrites++;
      if (changed && prot[p]) protectedWrites++;
      if ((erasedMask[p] || dupMask[p]) && auth[p]) {
        targetPx++;
        errBefore += Math.abs(draft.data[i]! - truth.data[i]!) + Math.abs(draft.data[i + 1]! - truth.data[i + 1]!) + Math.abs(draft.data[i + 2]! - truth.data[i + 2]!);
        errAfter += Math.abs(candidate!.raster.data[i]! - truth.data[i]!) + Math.abs(candidate!.raster.data[i + 1]! - truth.data[i + 1]!) + Math.abs(candidate!.raster.data[i + 2]! - truth.data[i + 2]!);
      }
    }
    expect(outsideWrites).toBe(0);
    expect(protectedWrites).toBe(0);
    expect(alphaWrites).toBe(0);
    expect(errAfter / (targetPx * 3)).toBeLessThan(errBefore / (targetPx * 3) * 0.25);

    const afterAudit = auditHardwareInventory({
      source, draft: candidate!.raster, authorizedWriteMask: auth, overlayMask: overlay, protectedMask: prot,
      inkRgb: beforeAudit.opacityFit.inkRgb, cohortOpacity: beforeAudit.opacityFit.alphaScalar,
    });
    expect(afterAudit.duplicatedMatches.length).toBe(0);
    expect(afterAudit.erasedIslands.length).toBe(0);

    // Clean sham (draft === truth) must be admitted with 0 candidate pixels.
    const shamAudit = auditHardwareInventory({
      source, draft: truth, authorizedWriteMask: auth, overlayMask: overlay, protectedMask: prot,
    });
    expect(shamAudit.admitted).toBe(true);
    expect(proposeThroughInkHardwareRepair(truth, auth, shamAudit, prot)).toBeNull();

    console.info('throughInkHardware', {
      reached: beforeAudit.stats.reached + shamAudit.stats.reached,
      triggered: beforeAudit.stats.triggered,
      recovered: candidate!.pixelsRestored,
      adversarialRejected: beforeAudit.stats.adversarialRejected,
    });
  });

  it('does not amplify faint flat-panel noise in ZNCC clone search', () => {
    const w = 64, h = 48;
    const tw = 12, th = 8;
    const tpl = new Float64Array(tw * th);
    for (let i = 0; i < tpl.length; i++) tpl[i] = ((i * 37) % 61) - 30;
    const img = new Float32Array(w * h).fill(130);
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) img[(1 + y) * w + (1 + x)] = 130 + tpl[y * tw + x]! * 0.03;
    const excluded = { x: 26, y: 14, width: tw, height: th };
    expect(fftZnccBestMatch(img, w, h, tpl, tw, th, excluded).ncc).toBeLessThan(0.78);
    expect(fftMaskedZnccBestMatch(img, w, h, tpl, new Float64Array(tw * th).fill(1), tw, th, excluded).ncc).toBeLessThan(0.78);

    // Plant a true full-contrast donor copy at (47, 29): ZNCC must lock onto it at ~1.0.
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) img[(29 + y) * w + (47 + x)] = 130 + tpl[y * tw + x]!;
    const hit = fftMaskedZnccBestMatch(img, w, h, tpl, new Float64Array(tw * th).fill(1), tw, th, excluded);
    expect(hit.ncc).toBeGreaterThan(0.99);
    expect(hit.donorBox).toEqual({ x: 47, y: 29, width: tw, height: th });
  });

  it('fits periodic hardware lattices, catches missing and extra sites, and abstains on non-grid layouts', () => {
    const cleanSites: [number, number][] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        if (r === 2 && c === 2) continue;
        cleanSites.push([20 + c * 60, 30 + r * 48]);
      }
    }
    const w = 260, h = 200;
    const auth = new Uint8Array(w * h);
    for (let y = 100; y < 160; y++) for (let x = 110; x < 175; x++) auth[y * w + x] = 255;

    const missing = fitPeriodicHardwareLattice(cleanSites, {
      authorizedMask: auth, width: w, height: h, candidateCentroids: [[158, 144]],
    });
    expect(missing.fitted).toBe(true);
    expect(Math.abs(missing.dxCol - 60)).toBeLessThan(1);
    expect(Math.abs(missing.dyRow - 48)).toBeLessThan(1);
    expect(missing.missingSites).toHaveLength(1);
    expect(missing.extraSites).toHaveLength(1);

    const restored = fitPeriodicHardwareLattice(cleanSites, {
      authorizedMask: auth, width: w, height: h, candidateCentroids: [[140, 126]],
    });
    expect(restored.fitted).toBe(true);
    expect(restored.missingSites).toHaveLength(0);
    expect(restored.extraSites).toHaveLength(0);

    // Irregular layout and < 3 points must abstain cleanly.
    const irregular = fitPeriodicHardwareLattice([[22, 31], [97, 54], [141, 119], [189, 44]], {
      authorizedMask: auth, width: w, height: h,
    });
    expect(irregular.fitted).toBe(false);
    expect(fitPeriodicHardwareLattice([[20, 30], [80, 30]], { authorizedMask: auth, width: w, height: h }).fitted).toBe(false);
  });

  it('abstains on embossed, engraved, and beveled opaque marks on stone, metal, and wood while preserving low-variance chromatic recovery', () => {
    const w = 180, h = 100;
    const makeEmbossed = (
      bgFn: (x: number, y: number) => readonly [number, number, number],
      faceRgb: readonly [number, number, number],
      hiRgb: readonly [number, number, number],
      loRgb: readonly [number, number, number],
    ) => {
      const draft = makePanel(w, h, bgFn);
      const source: Raster = { width: w, height: h, data: draft.data.slice() };
      const rawMask = new Uint8Array(w * h);
      const rects = [
        { x0: 25, y0: 25, x1: 75, y1: 42 },
        { x0: 25, y0: 55, x1: 75, y1: 72 },
        { x0: 100, y0: 25, x1: 150, y1: 72 },
      ];
      for (const r of rects) {
        for (let y = r.y0; y < r.y1; y++) {
          for (let x = r.x0; x < r.x1; x++) {
            const p = y * w + x;
            rawMask[p] = 255;
            const col = (y - r.y0 < 3 || x - r.x0 < 3) ? hiRgb : (r.y1 - 1 - y < 3 || r.x1 - 1 - x < 3) ? loRgb : faceRgb;
            const jitter = ((x * 13 + y * 29) % 5) - 2;
            source.data.set([
              Math.max(0, Math.min(255, col[0] + jitter)),
              Math.max(0, Math.min(255, col[1] + jitter)),
              Math.max(0, Math.min(255, col[2] + jitter)),
              255,
            ], p * 4);
          }
        }
      }
      const mask = rawMask.slice();
      for (let y = 2; y < h - 2; y++) {
        for (let x = 2; x < w - 2; x++) {
          if (!rawMask[y * w + x]) continue;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mask[(y + dy) * w + (x + dx)] = 255;
        }
      }
      return { source, draft, mask };
    };

    // 1. White embossed engraving on textured sandstone (bright face + dark bevel).
    const sandstone = makeEmbossed(
      (x, y) => { const n = ((x * 37 + y * 53) % 7) - 3; return [218 + n, 210 + n, 198 + n]; },
      [244, 243, 241], [253, 253, 252], [150, 142, 132],
    );
    const sandstoneAudit = auditHardwareInventory({
      source: sandstone.source, draft: sandstone.draft, authorizedWriteMask: sandstone.mask, overlayMask: sandstone.mask,
    });
    expect(sandstoneAudit.opacityFit.valid).toBe(false);
    expect(sandstoneAudit.erasedIslands).toHaveLength(0);
    expect(sandstoneAudit.admitted).toBe(true);
    expect(proposeThroughInkHardwareRepair(sandstone.draft, sandstone.mask, sandstoneAudit)).toBeNull();

    // 2. Dark carved mark on wood grain and dark stamped mark on brushed metal.
    for (const [bgFn, face, hi, lo] of [
      [(x: number, y: number) => { const g = Math.round(Math.sin(y * 0.4) * 8 + ((x * 17 + y * 31) % 5)); return [165 + g, 125 + g, 88 + g] as const; }, [82, 58, 38] as const, [202, 168, 128] as const, [45, 30, 18] as const],
      [(x: number, y: number) => { const g = Math.round(Math.sin(y * 0.8) * 3 + (x / w) * 6); return [178 + g, 180 + g, 184 + g] as const; }, [110, 112, 115] as const, [225, 227, 230] as const, [58, 60, 64] as const],
    ] as const) {
      const sample = makeEmbossed(bgFn, face, hi, lo);
      const audit = auditHardwareInventory({
        source: sample.source, draft: sample.draft, authorizedWriteMask: sample.mask, overlayMask: sample.mask,
      });
      expect(audit.opacityFit.valid).toBe(false);
      expect(audit.erasedIslands).toHaveLength(0);
      expect(audit.admitted).toBe(true);
    }

    // 3. Opaque saturated red beveled badge (high aMin) and metallic gold embossed mark on dark stone (out-of-gamut bevels).
    const redBadge = makeEmbossed(
      (x, y) => { const n = ((x * 31 + y * 19) % 7) - 3; return [210 + n, 206 + n, 198 + n]; },
      [208, 45, 36], [248, 185, 180], [95, 22, 18],
    );
    const redAudit = auditHardwareInventory({
      source: redBadge.source, draft: redBadge.draft, authorizedWriteMask: redBadge.mask, overlayMask: redBadge.mask,
    });
    expect(redAudit.opacityFit.valid).toBe(false);
    expect(redAudit.erasedIslands).toHaveLength(0);
    expect(redAudit.admitted).toBe(true);

    const goldEmboss = makeEmbossed(
      (x, y) => { const n = ((x * 23 + y * 41) % 7) - 3; return [95 + n, 92 + n, 88 + n]; },
      [198, 162, 85], [242, 220, 150], [105, 80, 35],
    );
    const goldAudit = auditHardwareInventory({
      source: goldEmboss.source, draft: goldEmboss.draft, authorizedWriteMask: goldEmboss.mask, overlayMask: goldEmboss.mask,
    });
    expect(goldAudit.erasedIslands).toHaveLength(0);
    expect(goldAudit.admitted).toBe(true);

    // 4. Genuine chromatic translucent overlay over hidden hardware on a flat low-variance panel must still recover via fallback.
    const flatBase = makePanel(140, 100, (x, y) => {
      const n = ((x * 11 + y * 7) % 3) - 1;
      return [138 + n, 138 + n, 138 + n];
    });
    const flatTruth: Raster = { width: 140, height: 100, data: flatBase.data.slice() };
    drawLockStamp(flatTruth, 70, 50);
    const flatOverlay = new Uint8Array(140 * 100);
    for (let y = 26; y < 74; y++) for (let x = 36; x < 104; x++) flatOverlay[y * 140 + x] = 255;
    const flatAuth = flatOverlay.slice();
    const flatSource = compositeTranslucentInk(flatTruth, flatOverlay, [246, 151, 19], 0.64);
    const flatAudit = auditHardwareInventory({
      source: flatSource, draft: flatBase, authorizedWriteMask: flatAuth, overlayMask: flatOverlay,
    });
    expect(flatAudit.opacityFit.valid).toBe(true);
    expect(flatAudit.opacityFit.usedFallback).toBe(true);
    expect(flatAudit.erasedIslands.length).toBeGreaterThanOrEqual(1);
    const flatRepair = proposeThroughInkHardwareRepair(flatBase, flatAuth, flatAudit);
    expect(flatRepair).not.toBeNull();
    expect(flatRepair!.pixelsRestored).toBeGreaterThan(20);
  });

  it('does not flag reconstructed periodic structure behind an opaque overlay as a duplicated donor stamp', () => {
    const w = 160, h = 100;
    const periodic = makePanel(w, h, (_x, y) => {
      const slat = (y % 12) < 4 ? 42 : 196;
      return [slat, slat, slat];
    });
    const overlay = new Uint8Array(w * h);
    for (let y = 26; y < 74; y++) for (let x = 44; x < 116; x++) overlay[y * w + x] = 255;
    // Opaque flat badge completely occludes the periodic slats in source.
    const source = compositeTranslucentInk(periodic, overlay, [215, 42, 34], 1.0);
    // Draft cleanly reconstructs the exact underlying periodic slats.
    const draft: Raster = { width: w, height: h, data: periodic.data.slice() };
    const auth = overlay.slice();

    const audit = auditHardwareInventory({
      source, draft, authorizedWriteMask: auth, overlayMask: overlay,
    });
    expect(audit.opacityFit.valid).toBe(false);
    expect(audit.erasedIslands).toHaveLength(0);
    expect(audit.duplicatedMatches).toHaveLength(0);
    expect(audit.admitted).toBe(true);
    expect(proposeThroughInkHardwareRepair(draft, auth, audit)).toBeNull();
  });
});

describe('an opaque printed mark is not hardware seen through ink', () => {
  // A red sticker with white lettering on cardboard: uniform enough for the prior-opacity fit, but its lettering
  // could not be anything seen through red ink.
  function sticker(letterRgb: readonly [number, number, number]) {
    const width = 160, height = 120;
    const base = makePanel(width, height, (x, y) => { const n = ((x * 13 + y * 29) % 5) - 2; return [150 + n, 110 + n, 70 + n]; });
    const source: Raster = { width, height, data: base.data.slice() };
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const d = Math.hypot(x - 80, y - 60);
      if (d <= 44) mask[y * width + x] = 255;
      if (d > 40) continue;
      const letter = y >= 48 && y < 72 && x >= 52 && x < 108 && Math.floor((x - 52) / 7) % 2 === 0;
      source.data.set([...(letter ? letterRgb : [150, 29, 30] as const), 255], (y * width + x) * 4);
    }
    return { source, base, mask };
  }

  it('admits the clean removal of a sticker with its own lettering', () => {
    const { source, base, mask } = sticker([236, 236, 234]);
    const audit = auditHardwareInventory({ source, draft: base, authorizedWriteMask: mask, overlayMask: mask });
    expect(audit.opacityFit.valid).toBe(false);
    expect(audit.stats.erasedCount).toBe(0);
    expect(audit.admitted).toBe(true);
  });

  it('still refuses when the detail under the same red mark is possible through the ink', () => {
    // Dark strokes under translucent red stay inside the gamut after inversion: that is hardware, and removing it is refused.
    const width = 160, height = 120;
    const base = makePanel(width, height, (x, y) => { const n = ((x * 13 + y * 29) % 5) - 2; return [150 + n, 110 + n, 70 + n]; });
    const truth: Raster = { width, height, data: base.data.slice() };
    drawLockStamp(truth, 80, 60);
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (Math.hypot(x - 80, y - 60) <= 40) mask[y * width + x] = 255;
    const source = compositeTranslucentInk(truth, mask, [150, 4, 8], 0.7);
    const audit = auditHardwareInventory({ source, draft: base, authorizedWriteMask: mask, overlayMask: mask });
    expect(audit.stats.erasedCount).toBeGreaterThanOrEqual(1);
    expect(audit.admitted).toBe(false);
  });
});

describe('hardware is never invented or deleted: bounded audit, lattice, opaque occluders', () => {
  const ink: readonly [number, number, number] = [224, 36, 23];
  const rect = (w: number, h: number, x0: number, y0: number, x1: number, y1: number): Uint8Array => {
    const m = new Uint8Array(w * h);
    for (let y = y0; y < y1; y++) m.fill(255, y * w + x0, y * w + x1);
    return m;
  };

  it('audits a write area above the single-pass limit in bounded tiles instead of admitting it unchecked', () => {
    const w = 768, h = 640;
    const base = makePanel(w, h, (x, y) => {
      const tone = 165 + Math.round((x / w) * 35) - Math.round((y / h) * 15);
      return [tone, tone - 2, tone - 4];
    });
    const truth = { width: w, height: h, data: base.data.slice() };
    drawLockStamp(truth, 300, 320);
    const overlay = rect(w, h, 260, 290, 340, 350);
    const source = compositeTranslucentInk(truth, overlay, ink, 0.62);
    const auth = rect(w, h, 60, 60, 720, 600); // 356,400 written pixels, 491,520 in the raster
    const erased = auditHardwareInventory({ source, draft: base, authorizedWriteMask: auth, overlayMask: overlay });
    expect(erased.stats.reached).toBe(1);
    expect(erased.stats.unaudited).toBe(0);
    expect(erased.stats.tiles).toBeGreaterThan(1);
    expect(erased.stats.maxTilePixels).toBeLessThanOrEqual(262_144);
    expect(erased.admitted).toBe(false);
    expect(erased.erasedIslands.length).toBeGreaterThanOrEqual(1);
    const [cx, cy] = erased.erasedIslands[0]!.centroid;
    expect(Math.hypot(cx - 300, cy - 320)).toBeLessThan(8);
    // Full-frame outputs are kept by default, so the recovery proposal still works on the large raster.
    expect(proposeThroughInkHardwareRepair(base, auth, erased)).not.toBeNull();

    const sham = auditHardwareInventory({ source, draft: truth, authorizedWriteMask: auth, overlayMask: overlay });
    expect(sham.stats.reached).toBe(1);
    expect(sham.admitted).toBe(true);
  });

  it('fails closed when even a bounded audit cannot run, and runs in summary mode', () => {
    const w = 2100, h = 2000;
    const source = makePanel(w, h, () => [180, 178, 176]);
    const auth = rect(w, h, 1000, 1000, 1100, 1100);
    const overlay = rect(w, h, 1020, 1020, 1080, 1080);
    const retained = auditHardwareInventory({ source, draft: source, authorizedWriteMask: auth, overlayMask: overlay });
    expect(retained.stats.unaudited).toBe(1);
    expect(retained.admitted).toBe(false);
    const summary = auditHardwareInventory({ source, draft: source, authorizedWriteMask: auth, overlayMask: overlay, retainRasters: false });
    expect(summary.stats.unaudited).toBe(0);
    expect(summary.stats.reached).toBe(1);
    expect(summary.admitted).toBe(true);
  });

  it('refuses hardware invented over an opaque occluder and admits the plain clean plate', () => {
    const w = 160, h = 120;
    const truth = makePanel(w, h, (x, y) => {
      const tone = 170 + Math.round((x / w) * 20) - Math.round((y / h) * 10);
      return [tone, tone - 2, tone - 4];
    });
    const overlay = rect(w, h, 40, 30, 120, 90);
    const source = compositeTranslucentInk(truth, overlay, ink, 1.0);
    const auth = rect(w, h, 36, 26, 124, 94);
    const clean = auditHardwareInventory({ source, draft: truth, authorizedWriteMask: auth, overlayMask: overlay });
    expect(clean.opacityFit.valid).toBe(false);
    expect(clean.admitted).toBe(true);
    const invented = { width: w, height: h, data: truth.data.slice() };
    drawLockStamp(invented, 80, 60);
    const audit = auditHardwareInventory({ source, draft: invented, authorizedWriteMask: auth, overlayMask: overlay });
    expect(audit.stats.opaqueInvented).toBeGreaterThanOrEqual(1);
    expect(audit.hallucinatedCount).toBeGreaterThanOrEqual(1);
    expect(audit.admitted).toBe(false);
  });

  describe('a row of repeated hardware', () => {
    const w = 320, h = 120;
    const panel = () => makePanel(w, h, () => [182, 180, 176]);
    const truth = panel();
    for (const x of [40, 80, 120, 160, 200, 240, 280]) drawLockStamp(truth, x, 60);
    const overlay = rect(w, h, 168, 40, 192, 80); // a sticker between two locks, covering neither
    const source = compositeTranslucentInk(truth, overlay, ink, 1.0);
    const auth = rect(w, h, 146, 36, 214, 84); // both neighbouring locks lie inside the write area
    const deleted = panel();
    for (const x of [40, 80, 120, 160, 240, 280]) drawLockStamp(deleted, x, 60);

    it('refuses a removal that deletes a visible lattice element and admits one that keeps the row', () => {
      const kept = auditHardwareInventory({ source, draft: truth, authorizedWriteMask: auth, overlayMask: overlay });
      expect(kept.lattice.fitted).toBe(true);
      expect(kept.stats.latticeRemoved).toBe(0);
      expect(kept.admitted).toBe(true);
      const audit = auditHardwareInventory({ source, draft: deleted, authorizedWriteMask: auth, overlayMask: overlay });
      expect(audit.stats.latticeRemoved).toBeGreaterThanOrEqual(1);
      expect(audit.admitted).toBe(false);
    });

    it('refuses a removal that fills a blank visible lattice site', () => {
      const gapSource = compositeTranslucentInk(deleted, overlay, ink, 1.0); // the source row has no lock at x = 200
      const plain = auditHardwareInventory({ source: gapSource, draft: deleted, authorizedWriteMask: auth, overlayMask: overlay });
      expect(plain.stats.latticeAdded).toBe(0);
      expect(plain.admitted).toBe(true);
      const filled = auditHardwareInventory({ source: gapSource, draft: truth, authorizedWriteMask: auth, overlayMask: overlay });
      expect(filled.stats.latticeAdded).toBeGreaterThanOrEqual(1);
      expect(filled.admitted).toBe(false);
    });

    it('uses the whole frame around a tight crop to find the lattice', () => {
      const crop = { x: 140, y: 20, width: 80, height: 80 };
      const cut = (r: Raster): Raster => {
        const data = new Uint8Array(crop.width * crop.height * 4);
        for (let y = 0; y < crop.height; y++) data.set(r.data.subarray(((crop.y + y) * w + crop.x) * 4, ((crop.y + y) * w + crop.x + crop.width) * 4), y * crop.width * 4);
        return { width: crop.width, height: crop.height, data };
      };
      const cutPlane = (m: Uint8Array) => Uint8Array.from({ length: crop.width * crop.height }, (_, i) => m[(crop.y + Math.floor(i / crop.width)) * w + crop.x + (i % crop.width)]!);
      const tight = { source: cut(source), draft: cut(deleted), authorizedWriteMask: cutPlane(auth), overlayMask: cutPlane(overlay) };
      expect(auditHardwareInventory(tight).stats.latticeRemoved).toBe(0);
      const withContext = auditHardwareInventory({ ...tight, fullFrameContext: { raster: source, x: crop.x, y: crop.y } });
      expect(withContext.lattice.fitted).toBe(true);
      expect(withContext.stats.latticeRemoved).toBeGreaterThanOrEqual(1);
      expect(withContext.admitted).toBe(false);
      const keptContext = auditHardwareInventory({ ...tight, draft: cut(truth), fullFrameContext: { raster: source, x: crop.x, y: crop.y } });
      expect(keptContext.admitted).toBe(true);
    });
  });
});

describe('a round part the mark only partly covered', () => {
  const w = 300, h = 220;
  type Part = Readonly<{ x: number; y: number; r: number; length?: number; tone?: readonly [number, number, number]; rimless?: boolean; from?: number; cut?: number }>;
  const knob: Part = { x: 120, y: 110, r: 26 };
  const steel = [78, 80, 84] as const;
  /** Parts are discs with a dark rim; `length` draws a bar with round ends, `from` paints right of that x only, `cut` ends the part there. */
  const scene = (parts: readonly Part[]): Raster => {
    const image = makePanel(w, h, (x, y) => { const n = ((x * 37 + y * 53) % 7) - 3; return [186 + n, 184 + n, 180 + n]; });
    for (const { x: cx, y: cy, r, length = 0, tone = steel, rimless, from = 0, cut = w } of parts) {
      for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.max(from, Math.floor(cx - r)); x <= Math.min(cut, cx + length + r); x++) {
        const d = Math.hypot(x - Math.max(cx, Math.min(cx + length, x)), y - cy) / r;
        if (d <= 1) image.data.set([...(!rimless && d > 0.82 ? [34, 36, 40] : tone), 255], (y * w + x) * 4);
      }
    }
    return image;
  };
  const plane = (x0: number, y0: number, x1: number, y1: number) => {
    const m = new Uint8Array(w * h);
    for (let y = y0; y < y1; y++) m.fill(255, y * w + x0, y * w + x1);
    return m;
  };
  /** Pastes `reply` over a photo of `parts` with an opaque sticker from `left` rightward, 6 px beyond the sticker. */
  const audit = (parts: readonly Part[], reply: Raster, left: number, markKnown = true, acceptVisibleCompletions = true) => {
    const mark = plane(left, 60, 240, 160), auth = plane(left - 6, 54, 246, 166);
    const source = compositeTranslucentInk(scene(parts), mark, [206, 40, 44], 1.0);
    const draft: Raster = { width: w, height: h, data: source.data.slice() };
    for (let p = 0; p < w * h; p++) if (auth[p]) draft.data.set(reply.data.subarray(p * 4, p * 4 + 4), p * 4);
    return auditHardwareInventory({
      source, draft, authorizedWriteMask: auth, overlayMask: auth, markCore: markKnown ? mark : new Uint8Array(w * h),
      ...(acceptVisibleCompletions ? { acceptVisibleCompletions } : {}),
    });
  };
  const LEFT = 138;

  it.each([[true, LEFT], [false, LEFT + 6]] as const)('admits the true knob when well over half its rim shows (mark known: %s)', (known, left) => {
    const today = audit([knob], scene([knob]), left, known, false);
    expect(today.stats.opaqueInvented).toBeGreaterThanOrEqual(1);
    expect(today.admitted).toBe(false);
    const result = audit([knob], scene([knob]), left, known);
    expect(result.stats.opaqueCompleted).toBeGreaterThanOrEqual(1);
    expect(result.stats.opaqueInvented).toBe(0);
    expect(result.admitted).toBe(true);
  });

  it.each<[string, readonly Part[]]>([
    ['moved', [{ ...knob, x: 126 }]],
    ['larger', [{ ...knob, r: 32 }]],
    ['smaller', [{ ...knob, r: 20 }]],
    ['joined by a second knob', [knob, { x: 172, y: 110, r: 12 }]],
    ['joined by a second knob touching it', [knob, { x: 156, y: 110, r: 11 }]],
    ['given a lever', [{ x: 146, y: 110, r: 7, length: 30, tone: [120, 120, 120], rimless: true }, knob]],
    ['given a pale plate', [{ x: 120, y: 110, r: 38, tone: [235, 235, 235], rimless: true, from: 121 }, knob]],
    ['finished in copper at the same brightness', [knob, { ...knob, tone: [138, 66, 44], from: LEFT }]],
    ['given a slightly lighter button', [knob, { x: 139, y: 110, r: 4, tone: [104, 106, 110], rimless: true }]],
    ['given a dark hole', [knob, { x: 138, y: 110, r: 3, tone: [12, 12, 12], rimless: true }]],
  ])('still refuses the knob when it is %s', (_name, reply) => {
    expect(audit([knob], scene(reply), LEFT, true, false).admitted).toBe(false);
    const result = audit([knob], scene(reply), LEFT);
    expect(result.stats.opaqueCompleted).toBe(0);
    expect(result.admitted).toBe(false);
  });

  it('refuses where the shown rim could also be another shape', () => {
    // Half the rim is what a bar pull's round end and a half-moon plate show too: the same photo either way.
    expect(audit([knob], scene([knob]), knob.x).admitted).toBe(false);
    expect(audit([{ ...knob, length: 70 }], scene([knob]), knob.x).admitted).toBe(false);
    expect(audit([{ ...knob, cut: knob.x }], scene([knob]), knob.x).admitted).toBe(false);
    // Where the bar's straight sides show, they rule the circle out.
    expect(audit([{ ...knob, length: 70 }], scene([knob]), LEFT).stats.opaqueCompleted).toBe(0);
  });

  it('still refuses a knob where the photo shows none of it', () => {
    expect(audit([], scene([knob]), 90).admitted).toBe(false); // nothing under the mark
    expect(audit([knob], scene([knob]), 90).admitted).toBe(false); // a knob wholly under it: the same photo
  });
});
