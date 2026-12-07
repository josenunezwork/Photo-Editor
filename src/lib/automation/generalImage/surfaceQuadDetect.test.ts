import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import type { RgbaImage } from '@/lib/marketplace/types';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas } from './layerProgramTypes';
import { detectImageSurfacePanel, fitSurfaceArtwork, paintBrandMark, resolveSurfacePanel } from './logoPlacement';
import { runSourceWithContext } from './sources';

function renderTiltedPanelInBox(options: {
  readonly width?: number;
  readonly height?: number;
  readonly scale?: number;
  readonly corners?: QuadCorners;
  readonly panelRgb?: readonly [number, number, number];
  readonly bgRgb?: readonly [number, number, number];
  readonly grainAmp?: number;
  readonly gradientSpan?: number;
  readonly boxPadding?: number;
  readonly notchProtected?: boolean;
} = {}) {
  const scale = options.scale ?? 1;
  const width = Math.round((options.width ?? 220) * scale);
  const height = Math.round((options.height ?? 176) * scale);
  const baseCorners: QuadCorners = options.corners ?? [
    { x: 42, y: 40 },
    { x: 182, y: 54 },
    { x: 170, y: 136 },
    { x: 52, y: 146 },
  ];
  const corners: QuadCorners = [
    { x: baseCorners[0].x * scale, y: baseCorners[0].y * scale },
    { x: baseCorners[1].x * scale, y: baseCorners[1].y * scale },
    { x: baseCorners[2].x * scale, y: baseCorners[2].y * scale },
    { x: baseCorners[3].x * scale, y: baseCorners[3].y * scale },
  ];
  const forward = homographyFromUnitSquare(corners)!;
  const inverse = invertHomography(forward)!;
  const panelRgb = options.panelRgb ?? [210, 206, 198];
  const bgRgb = options.bgRgb ?? [58, 66, 78];
  const grainAmp = options.grainAmp ?? 4;
  const gradientSpan = options.gradientSpan ?? 24;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      // 4x4 supersampled anti-aliased panel boundary, like a real photographed edge.
      let cov = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const p = applyHomography(inverse, { x: x + (sx + 0.5) / 4, y: y + (sy + 0.5) / 4 });
          if (p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) cov += 1 / 16;
        }
      }
      const grad = ((x / width) - 0.5) * gradientSpan;
      const hash = (Math.imul(x, 0x45d9f3b) ^ Math.imul(y, 0x119de1f3)) & 15;
      const grain = ((hash / 15) * 2 - 1) * grainAmp;
      const o = i * 4;
      for (let c = 0; c < 3; c++) {
        const bg = bgRgb[c]! + grain * 0.5;
        const fg = panelRgb[c]! + grad + grain;
        data[o + c] = Math.max(0, Math.min(255, Math.round(bg * (1 - cov) + fg * cov)));
      }
      data[o + 3] = 255;
    }
  }
  const pad = Math.round((options.boxPadding ?? 16) * scale);
  const box = { x: pad, y: pad, width: width - pad * 2, height: height - pad * 2 };
  const mask = new Uint8Array(width * height);
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      if (options.notchProtected && x < box.x + Math.round(12 * scale) && y < box.y + Math.round(20 * scale)) continue;
      mask[y * width + x] = 255;
    }
  }
  const image: RgbaImage = { width, height, data };
  return { image, mask, box, corners };
}

function maxCornerError(expected: QuadCorners, actual: QuadCorners): number {
  return Math.max(...expected.map((p, i) => Math.hypot(p.x - actual[i]!.x, p.y - actual[i]!.y)));
}

describe('detectImageSurfacePanel', () => {
  it('detects tilted planar surfaces inside an axis-aligned box at sub-pixel accuracy across 1x and 2.15x scales', () => {
    const geometries: readonly QuadCorners[] = [
      [{ x: 42, y: 40 }, { x: 182, y: 54 }, { x: 170, y: 136 }, { x: 52, y: 146 }],
      [{ x: 48, y: 56 }, { x: 178, y: 38 }, { x: 186, y: 142 }, { x: 42, y: 130 }],
      [{ x: 52, y: 34 }, { x: 176, y: 42 }, { x: 164, y: 144 }, { x: 64, y: 138 }],
    ];
    let worstErr = 0;
    let reached = 0;
    for (const scale of [1, 2.15]) {
      for (const corners of geometries) {
        const scene = renderTiltedPanelInBox({ scale, corners, notchProtected: scale === 1 });
        const detected = detectImageSurfacePanel(scene.image, scene.mask, scene.box);
        reached++;
        expect(detected).not.toBeNull();
        const err = maxCornerError(scene.corners, detected!);
        worstErr = Math.max(worstErr, err);
        expect(err).toBeLessThan(1.25 * scale);
        expect(resolveSurfacePanel(scene.image, scene.mask, scene.box)).toEqual(detected);
      }
    }
    console.log(`detectImageSurfacePanel positive reached=${reached} triggered=${reached} worstCornerPx=${worstErr.toFixed(3)}`);
  });

  it('rejects solid crops, axis-aligned rectangles, circles, and parallel stripes fail-closed', () => {
    const width = 200, height = 160;
    const box = { x: 12, y: 12, width: 176, height: 136 };
    const mask = new Uint8Array(width * height);
    for (let y = box.y; y < box.y + box.height; y++) {
      mask.fill(255, y * width + box.x, y * width + box.x + box.width);
    }

    // 1. Solid white crop.
    const solid: RgbaImage = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
    expect(detectImageSurfacePanel(solid, mask, box)).toBeNull();

    // 2. Axis-aligned rectangle inside box (no tilt).
    const aligned = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const inside = x >= 45 && x < 155 && y >= 35 && y < 125;
      aligned.set(inside ? [210, 210, 210, 255] : [60, 65, 72, 255], (y * width + x) * 4);
    }
    expect(detectImageSurfacePanel({ width, height, data: aligned }, mask, box)).toBeNull();

    // 3. Circle / ellipse inside box (curved, not 4 straight edges).
    const circle = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const inside = ((x - 100) / 52) ** 2 + ((y - 80) / 42) ** 2 <= 1;
      circle.set(inside ? [220, 215, 200, 255] : [55, 62, 70, 255], (y * width + x) * 4);
    }
    expect(detectImageSurfacePanel({ width, height, data: circle }, mask, box)).toBeNull();

    // 4. Parallel diagonal stripes (no closed 4-edge quad).
    const stripes = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const band = ((x + y) % 18) < 9 ? 200 : 70;
      stripes.set([band, band, band, 255], (y * width + x) * 4);
    }
    expect(detectImageSurfacePanel({ width, height, data: stripes }, mask, box)).toBeNull();

    console.log('detectImageSurfacePanel negative reached=4 triggered=0 adversarialRejected=4');
  });

  it('rejects a tilted surface that overlaps an interior protected cutout in the mask', () => {
    const scene = renderTiltedPanelInBox({ scale: 1 });
    // Carve a protected hole right in the center of the tilted panel.
    for (let y = 80; y < 96; y++) {
      for (let x = 102; x < 118; x++) {
        scene.mask[y * scene.image.width + x] = 0;
      }
    }
    expect(detectImageSurfacePanel(scene.image, scene.mask, scene.box)).toBeNull();
  });

  it('rejects a tilted quad whose interior holds dense high-contrast printed strokes', () => {
    const scene = renderTiltedPanelInBox({ scale: 1 });
    const project = homographyFromUnitSquare(scene.corners)!;
    // Stamp high-contrast vertical/horizontal glyph-like strokes across the panel interior.
    for (let v = 0.25; v <= 0.75; v += 0.015) {
      for (let u = 0.20; u <= 0.80; u += 0.015) {
        const band = (Math.floor(u * 20) % 2 === 0) || (Math.floor(v * 14) % 2 === 0);
        if (!band) continue;
        const p = applyHomography(project, { x: u, y: v });
        if (!p) continue;
        const x = Math.floor(p.x), y = Math.floor(p.y);
        scene.image.data.set([28, 22, 20, 255], (y * scene.image.width + x) * 4);
      }
    }
    expect(detectImageSurfacePanel(scene.image, scene.mask, scene.box)).toBeNull();
  });

  it('ignores strong background frame lines around a tilted panel and detects dark-on-light panels too', () => {
    // 1. Cluttered frame-line surround (horizontal + vertical door frame bars right outside the tilted panel).
    const cluttered = renderTiltedPanelInBox({
      scale: 1,
      corners: [{ x: 46, y: 52 }, { x: 180, y: 70 }, { x: 168, y: 146 }, { x: 58, y: 132 }],
      panelRgb: [216, 214, 208],
      bgRgb: [108, 112, 118],
    });
    const { width, height, data } = cluttered.image;
    const inverse = invertHomography(homographyFromUnitSquare(cluttered.corners)!)!;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 });
        if (p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) continue;
        // Strong horizontal frame step at y = 26 and vertical frame bar at x = 28, mimicking mailbox frames.
        if (y < 26) data.set([168, 170, 174, 255], (y * width + x) * 4);
        else if (x < 28) data.set([42, 46, 52, 255], (y * width + x) * 4);
      }
    }
    const detected = detectImageSurfacePanel(cluttered.image, cluttered.mask, cluttered.box);
    expect(detected).not.toBeNull();
    expect(maxCornerError(cluttered.corners, detected!)).toBeLessThan(1.0);

    // 2. Dark panel on bright surround with strong linear gradient (polarity-agnostic check).
    const darkPanel = renderTiltedPanelInBox({
      scale: 1,
      panelRgb: [58, 64, 74],
      bgRgb: [224, 220, 214],
      gradientSpan: 44,
    });
    const detectedDark = detectImageSurfacePanel(darkPanel.image, darkPanel.mask, darkPanel.box);
    expect(detectedDark).not.toBeNull();
    expect(maxCornerError(darkPanel.corners, detectedDark!)).toBeLessThan(1.0);

    // 3. Light panel on an equally bright studio backdrop separated by a narrow contact shadow
    // (opposite-polarity shadow falloff 4 px outside must not suppress the true panel edges in Hough).
    const swW = 220, swH = 176;
    const swCorners: QuadCorners = [{ x: 42, y: 40 }, { x: 182, y: 54 }, { x: 170, y: 136 }, { x: 52, y: 146 }];
    const swInv = invertHomography(homographyFromUnitSquare(swCorners)!)!;
    const swD = new Uint8Array(swW * swH * 4);
    for (let y = 0; y < swH; y++) {
      for (let x = 0; x < swW; x++) {
        let cov = 0;
        for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
          const sp = applyHomography(swInv, { x: x + (sx + 0.5) / 4, y: y + (sy + 0.5) / 4 });
          if (sp && sp.x >= 0 && sp.x <= 1 && sp.y >= 0 && sp.y <= 1) cov += 1 / 16;
        }
        const p = applyHomography(swInv, { x: x + 0.5, y: y + 0.5 })!;
        const inside = p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
        const dist = inside ? 0 : Math.hypot(Math.max(0, -p.x, p.x - 1) * 140, Math.max(0, -p.y, p.y - 1) * 100);
        const ao = inside ? 1 : 1 - 0.65 * Math.exp(-((dist / 5.5) ** 2));
        const grad = ((x / swW) - 0.5) * 12;
        const bg = 224 * ao;
        const fg = 216 + grad;
        const v = Math.max(0, Math.min(255, Math.round(bg * (1 - cov) + fg * cov)));
        swD.set([v, v, v, 255], (y * swW + x) * 4);
      }
    }
    const swBox = { x: 16, y: 16, width: swW - 32, height: swH - 32 };
    const swMask = new Uint8Array(swW * swH);
    for (let y = swBox.y; y < swBox.y + swBox.height; y++) {
      swMask.fill(255, y * swW + swBox.x, y * swW + swBox.x + swBox.width);
    }
    const detectedStudio = detectImageSurfacePanel({ width: swW, height: swH, data: swD }, swMask, swBox);
    expect(detectedStudio).not.toBeNull();
    expect(maxCornerError(swCorners, detectedStudio!)).toBeLessThan(1.0);

    // 4. Heavy parallel horizontal louvers/slats in the surround must not starve the vertical edge buckets.
    const louvered = renderTiltedPanelInBox({
      scale: 1,
      corners: [{ x: 46, y: 52 }, { x: 180, y: 70 }, { x: 168, y: 146 }, { x: 58, y: 132 }],
      panelRgb: [216, 214, 208],
      bgRgb: [110, 114, 120],
    });
    const lvInv = invertHomography(homographyFromUnitSquare(louvered.corners)!)!;
    for (let y = 0; y < louvered.image.height; y++) {
      for (let x = 0; x < louvered.image.width; x++) {
        const p = applyHomography(lvInv, { x: x + 0.5, y: y + 0.5 });
        if (p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) continue;
        const slat = Math.floor(y / 12) % 2 === 0 ? 156 : 52;
        louvered.image.data.set([slat, slat, slat, 255], (y * louvered.image.width + x) * 4);
      }
    }
    const detectedLouvered = detectImageSurfacePanel(louvered.image, louvered.mask, louvered.box);
    expect(detectedLouvered).not.toBeNull();
    expect(maxCornerError(louvered.corners, detectedLouvered!)).toBeLessThan(1.0);
  });

  it('rejects a false background frame-line lock and thin wireframe lines fail-closed', () => {
    // 1. Frame-line trap: top panel edge blends smoothly into a mid-tone upper band while a sharp
    // horizontal background frame line sits 24 px higher. Locking onto that frame line would swallow
    // a contrasting background wedge; the planar surface coherence guard must return null.
    const trap = renderTiltedPanelInBox({
      scale: 1,
      corners: [{ x: 48, y: 58 }, { x: 178, y: 74 }, { x: 168, y: 146 }, { x: 58, y: 134 }],
      panelRgb: [215, 213, 208],
      bgRgb: [115, 118, 124],
    });
    const { width, height, data } = trap.image;
    const inverse = invertHomography(homographyFromUnitSquare(trap.corners)!)!;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 });
        const o = (y * width + x) * 4;
        if (y < 32) {
          // Sharp horizontal background frame edge at y = 32.
          data.set([52, 56, 64, 255], o);
        } else if (p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y < 0.25) {
          // Fade the true top edge into the mid-tone surround so only the y = 32 frame edge is crisp.
          const t = p.y / 0.25;
          data.set([
            Math.round(115 * (1 - t) + 215 * t),
            Math.round(118 * (1 - t) + 213 * t),
            Math.round(124 * (1 - t) + 208 * t),
            255,
          ], o);
        }
      }
    }
    expect(detectImageSurfacePanel(trap.image, trap.mask, trap.box)).toBeNull();

    // 2. Thin wireframe tilted quad over uniform background (no sustained interior-vs-exterior step).
    const wireData = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) wireData.set([185, 185, 185, 255], i * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 });
        if (!p || p.x < -0.02 || p.x > 1.02 || p.y < -0.02 || p.y > 1.02) continue;
        const onBorder = p.x < 0.02 || p.x > 0.98 || p.y < 0.02 || p.y > 0.98;
        if (onBorder) wireData.set([40, 40, 40, 255], (y * width + x) * 4);
      }
    }
    expect(detectImageSurfacePanel({ width, height, data: wireData }, trap.mask, trap.box)).toBeNull();
    console.log('detectImageSurfacePanel frame-line guards reached=2 triggered=0 adversarialRejected=2');
  });

  it('routes an axis-aligned box over a tilted planar surface to surface-quad with exact Keep-vs-cold-native parity', async () => {
    const working = renderTiltedPanelInBox({ scale: 1, gradientSpan: 42 });
    const native = renderTiltedPanelInBox({ scale: 2.15, gradientSpan: 42 });
    const artW = 36, artH = 18;
    const artData = new Uint8Array(artW * artH * 4);
    for (let y = 2; y < artH - 2; y++) {
      for (let x = 2; x < artW - 2; x++) {
        if (x < 10 || y < 6 || y >= artH - 6 || (x >= 22 && x < 28)) {
          artData.set([38, 92, 168, 255], (y * artW + x) * 4);
        }
      }
    }
    const asset: RgbaImage = { width: artW, height: artH, data: artData };
    const cropMask = (mask: Uint8Array, width: number, roi?: { x: number; y: number; width: number; height: number }) => {
      if (!roi) return mask;
      const out = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const offset = (roi.y + y) * width + roi.x;
        out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
      }
      return out;
    };
    const atlas: PartAtlas = {
      workingSize: working.image,
      nativeSize: native.image,
      listParts: () => ['box-selection'],
      listPicks: () => [],
      isReliable: () => true,
      getMask: (_ref, grid, roi) => {
        const src = grid === 'working' ? working : native;
        return cropMask(src.mask, src.image.width, roi);
      },
    };
    const program: LayerProgram = {
      programId: 'box-tilted-surface',
      sourceSha256: 'a'.repeat(64),
      steerEpoch: 0,
      intent: [],
      queries: [],
      attempts: [],
      reframe: null,
      post: [],
      pre: [{
        id: 'insert',
        kind: 'patch',
        where: { part: 'box-selection' },
        source: { asset: 'graphic', fit: 'contain' },
        detail: 'none',
      }],
    };
    const run = (src: Parameters<typeof runSourceWithContext>[0], crop: Parameters<typeof runSourceWithContext>[1], alpha: Uint8Array, ring: Uint8Array) =>
      runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => asset });

    const draft = await executeLayerProgram({
      program,
      atlas,
      target: 'preview',
      workingSource: working.image,
      nativeSource: native.image,
      cache: createLayerRenderCache(),
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: run,
      writePermissionMask: { size: native.image, alpha: native.mask },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    const publication = await renderNativeLayerProgramPublication(
      native.image,
      retained.programSteps!,
      AbortSignal.timeout(10_000),
      native.mask,
    );
    const cold = await executeLayerProgram({
      program,
      atlas,
      target: 'native-keep',
      workingSource: working.image,
      nativeSource: native.image,
      cache: createLayerRenderCache(),
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: run,
      writePermissionMask: { size: native.image, alpha: native.mask },
    });

    // Retained native Keep matches cold native execution byte-for-byte with zero outside writes.
    expect(publication.after.data).toEqual(cold.raster.data);
    for (let i = 0; i < native.mask.length; i++) {
      const p = i * 4;
      expect(publication.after.data[p + 3]).toBe(native.image.data[p + 3]);
      if (!native.mask[i]) {
        expect(publication.after.data.subarray(p, p + 4)).toEqual(native.image.data.subarray(p, p + 4));
      }
    }

    // Verify rendered output matches the true surface-quad homography projection to < 0.5 MAE
    // (confirming it took the surface-quad path with panel-only illumination rather than box-averaged shading).
    const oracleCorners = fitSurfaceArtwork(asset, native.corners, 2)!;
    const oracle = paintBrandMark(native.image, asset, { kind: 'surface-quad', corners: oracleCorners }, {
      allowed: native.mask,
      surface: { finish: 'print', panel: native.box, panelCorners: native.corners },
    })!;
    let absErr = 0, changedCount = 0;
    for (let i = 0; i < native.mask.length; i++) {
      if (!native.mask[i]) continue;
      const p = i * 4;
      const isInk = oracle.data[p] !== native.image.data[p]
        || oracle.data[p + 1] !== native.image.data[p + 1]
        || oracle.data[p + 2] !== native.image.data[p + 2];
      if (!isInk) continue;
      absErr += Math.abs(publication.after.data[p]! - oracle.data[p]!)
        + Math.abs(publication.after.data[p + 1]! - oracle.data[p + 1]!)
        + Math.abs(publication.after.data[p + 2]! - oracle.data[p + 2]!);
      changedCount++;
    }
    expect(changedCount).toBeGreaterThan(2_000);
    const mae = absErr / (changedCount * 3);
    expect(mae).toBeLessThan(0.5);
    console.log(`box-tilted-surface end-to-end changedPx=${changedCount} maeVsOracle=${mae.toFixed(4)} keepVsColdMaxDelta=0`);
  });
});

function renderShadeScene(options: {
  readonly corners: QuadCorners;
  readonly panel: (u: number, v: number) => readonly [number, number, number];
  readonly background: (u: number, v: number, x: number, y: number) => readonly [number, number, number];
  readonly width?: number;
  readonly height?: number;
}) {
  const width = options.width ?? 220;
  const height = options.height ?? 176;
  const inverse = invertHomography(homographyFromUnitSquare(options.corners)!)!;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let cov = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const p = applyHomography(inverse, { x: x + (sx + 0.5) / 4, y: y + (sy + 0.5) / 4 });
          if (p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) cov += 1 / 16;
        }
      }
      const c = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 }) ?? { x: 0.5, y: 0.5 };
      const bg = options.background(c.x, c.y, x, y);
      const fg = options.panel(Math.max(0, Math.min(1, c.x)), Math.max(0, Math.min(1, c.y)));
      const hash = (Math.imul(x, 0x45d9f3b) ^ Math.imul(y, 0x119de1f3)) & 15;
      const grain = ((hash / 15) * 2 - 1) * 2;
      for (let ch = 0; ch < 3; ch++) {
        data[(y * width + x) * 4 + ch] = Math.max(0, Math.min(255, Math.round((bg[ch]! * (1 - cov) + fg[ch]! * cov) + grain)));
      }
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  const pad = 16;
  const box = { x: pad, y: pad, width: width - pad * 2, height: height - pad * 2 };
  const mask = new Uint8Array(width * height);
  for (let y = box.y; y < box.y + box.height; y++) mask.fill(255, y * width + box.x, y * width + box.x + box.width);
  return { image: { width, height, data } as RgbaImage, mask, box, corners: options.corners };
}

const SHADE_CORNERS: QuadCorners = [{ x: 42, y: 40 }, { x: 182, y: 54 }, { x: 170, y: 136 }, { x: 52, y: 146 }];

describe('detectImageSurfacePanel shadowed and slatted panels', () => {
  it('locks a tilted panel whose bottom and right sides sit in shadow beside a bright top and left', () => {
    // Background luma ~62 beside the top/left sides (panel step ~138) and ~186 beside the
    // bottom/right sides (panel step ~14): one global gradient threshold starves the soft sides.
    const ramp = (t: number) => Math.max(0, Math.min(1, (t - 0.85) / 0.3));
    const scene = renderShadeScene({
      corners: SHADE_CORNERS,
      panel: () => [200, 198, 190],
      background: (u, v) => {
        const l = 62 + 124 * ramp(u + v);
        return [l, l, l];
      },
    });
    const detected = detectImageSurfacePanel(scene.image, scene.mask, scene.box);
    expect(detected).not.toBeNull();
    expect(maxCornerError(scene.corners, detected!)).toBeLessThan(2.5);
  });

  it('tolerates a single side with only a faint step while the other three are crisp, and rejects a uniformly faint panel', () => {
    const ramp = (t: number) => Math.max(0, Math.min(1, (t - 0.85) / 0.3));
    const oneSoft = renderShadeScene({
      corners: SHADE_CORNERS,
      panel: () => [200, 198, 190],
      background: (_u, v) => {
        const l = 62 + 130 * ramp(v);
        return [l, l, l];
      },
    });
    const detected = detectImageSurfacePanel(oneSoft.image, oneSoft.mask, oneSoft.box);
    expect(detected).not.toBeNull();
    expect(maxCornerError(oneSoft.corners, detected!)).toBeLessThan(2.5);

    const faint = renderShadeScene({
      corners: SHADE_CORNERS,
      panel: () => [200, 198, 190],
      background: () => [194, 193, 186],
    });
    expect(detectImageSurfacePanel(faint.image, faint.mask, faint.box)).toBeNull();
  });

  it('locks a tilted panel whose edge against the background is chromatic with almost no luma step', () => {
    const scene = renderShadeScene({
      corners: SHADE_CORNERS,
      panel: () => [196, 120, 70],
      background: () => [70, 150, 200],
    });
    // Same luma on both sides (to within a few levels), clearly different hue.
    const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    expect(Math.abs(luma(196, 120, 70) - luma(70, 150, 200))).toBeLessThan(8);
    const detected = detectImageSurfacePanel(scene.image, scene.mask, scene.box);
    expect(detected).not.toBeNull();
    expect(maxCornerError(scene.corners, detected!)).toBeLessThan(2.5);
  });

  it('returns the outer quad of a tilted slatted panel, not a slat', () => {
    const seam = (v: number) => Math.min(Math.abs(v - 0.34), Math.abs(v - 0.67)) < 0.018;
    const scene = renderShadeScene({
      corners: SHADE_CORNERS,
      panel: (_u, v) => (seam(v) ? [96, 94, 90] : [206, 204, 196]),
      background: () => [58, 66, 78],
    });
    const detected = detectImageSurfacePanel(scene.image, scene.mask, scene.box);
    expect(detected).not.toBeNull();
    expect(maxCornerError(scene.corners, detected!)).toBeLessThan(2.5);
  });

  it('still rejects a slatted panel lying flat and axis-aligned (control)', () => {
    const flat: QuadCorners = [{ x: 42, y: 40 }, { x: 182, y: 40 }, { x: 182, y: 146 }, { x: 42, y: 146 }];
    const scene = renderShadeScene({
      corners: flat,
      panel: (_u, v) => (Math.abs(v - 0.5) < 0.02 ? [96, 94, 90] : [206, 204, 196]),
      background: () => [58, 66, 78],
    });
    expect(detectImageSurfacePanel(scene.image, scene.mask, scene.box)).toBeNull();
  });
});
