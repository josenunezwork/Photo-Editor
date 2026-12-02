import { describe, expect, it } from 'vitest';
import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import type { RgbaImage } from '@/lib/marketplace/types';
import {
  computeDefaultMarkTargetRect,
  explicitBoxCoverage,
  findClearRectInMask,
  fitSurfaceArtworkInPanel,
  hasClippedAssetInk,
  normRectToCropRect,
} from './assetPlacement';
import { fitSurfaceArtwork, measureSurfacePanel, paintBrandMark } from './logoPlacement';
import { maskBoundingBox } from './sceneModelAnalysis';

it('measures the intersection against the original box area before pixel rounding', () => {
  const size = { width: 4000, height: 4000 };
  const roi = { x: 1000, y: 1000, width: 2000, height: 2000 };
  const box = { left: 2000, top: 3500, right: 4500, bottom: 6000 };
  expect(explicitBoxCoverage(box, size, roi)).toBe(0.8);
  expect(explicitBoxCoverage({ ...box, left: 500, right: 4500 }, size, roi)).toBe(0.5);
  expect(explicitBoxCoverage({ ...box, left: 499, right: 4500 }, size, roi)).toBeLessThan(0.5);
  expect(explicitBoxCoverage({ ...box, left: 7500, right: 9000 }, size, roi)).toBe(0);
});

function makeSolidAsset(width: number, height: number, rgb: readonly [number, number, number] = [20, 95, 70]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  }
  return { width, height, data };
}

function makeCircleBadgeAsset(size: number): RgbaImage {
  const data = new Uint8Array(size * size * 4);
  const c = (size - 1) * 0.5;
  const r = size * 0.46;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (Math.hypot(x - c, y - c) <= r) {
        data.set([210, 28, 32, 255], (y * size + x) * 4);
      }
    }
  }
  return { width: size, height: size, data };
}

function makeTiltedPanelWithVents(scale = 1) {
  const width = Math.round(240 * scale);
  const height = Math.round(280 * scale);
  // Mirrors a mailbox front panel with a sloped bottom edge and central vent-hole grid.
  const corners: QuadCorners = [
    { x: 24 * scale, y: 24 * scale },
    { x: 216 * scale, y: 24 * scale },
    { x: 216 * scale, y: 244 * scale },
    { x: 24 * scale, y: 256 * scale },
  ];
  const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
  const allowed = new Uint8Array(width * height);
  const protectedMask = new Uint8Array(width * height);
  const data = new Uint8Array(width * height * 4);

  const ventX0 = Math.round(72 * scale), ventX1 = Math.round(168 * scale);
  const ventY0 = Math.round(92 * scale), ventY1 = Math.round(200 * scale);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const p = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 });
      const inside = Boolean(p && p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1);
      const inVent = inside && x >= ventX0 && x < ventX1 && y >= ventY0 && y < ventY1;
      if (inVent) protectedMask[i] = 255;
      else if (inside) allowed[i] = 255;
      const base = inVent ? 24 : inside ? Math.round(176 - (x / width) * 14) : 250;
      data.set([base, base - 4, base - 10, 255], i * 4);
    }
  }
  return {
    source: { width, height, data },
    allowed,
    protectedMask,
    corners,
    ventY0,
  };
}

describe('assetPlacement', () => {
  it('places a mark proportionately inside a tall door panel while clearing hardware obstacles', () => {
    const width = 160, height = 290;
    const mask = new Uint8Array(width * height);
    const hardware = new Uint8Array(width * height);
    for (let y = 10; y < 280; y++) {
      for (let x = 10; x < 150; x++) {
        // Number plate + lock handle on lower-left of the door.
        const isHw = x >= 22 && x < 54 && y >= 158 && y < 274;
        if (isHw) hardware[y * width + x] = 255;
        else mask[y * width + x] = 255;
      }
    }
    const panelBox = maskBoundingBox(mask, width, height, 1)!;
    const asset = makeSolidAsset(100, 100);
    const target = computeDefaultMarkTargetRect(panelBox, asset);
    const slot = findClearRectInMask(mask, width, height, asset, {
      searchBox: panelBox,
      targetRect: target,
      preferredClearancePx: 5,
    });
    expect(slot).not.toBeNull();
    // Sized as a mark (~45-60% of door width), not filling the 140px door edge-to-edge.
    expect(slot!.width).toBeGreaterThanOrEqual(55);
    expect(slot!.width).toBeLessThanOrEqual(84);
    expect(slot!.width).toBe(slot!.height);
    // Every pixel of the placed mark lies on allowed === 255 and avoids hardware.
    for (let y = slot!.y; y < slot!.y + slot!.height; y++) {
      for (let x = slot!.x; x < slot!.x + slot!.width; x++) {
        expect(mask[y * width + x]).toBe(255);
        expect(hardware[y * width + x]).toBe(0);
      }
    }
  });

  it('avoids clipping a circular badge inside an L-notched corner matte', () => {
    const width = 160, height = 160;
    const mask = new Uint8Array(width * height);
    for (let y = 12; y < 148; y++) {
      for (let x = 12; x < 148; x++) {
        // Upper-right cutout (e.g., decorative corner flower excluded from the matte).
        const inCutout = x >= 88 && y < 74;
        if (!inCutout) mask[y * width + x] = 255;
      }
    }
    const badge = makeCircleBadgeAsset(80);
    const box = maskBoundingBox(mask, width, height, 1)!;
    expect(hasClippedAssetInk(mask, width, height, badge, box.x, box.y, box.width, box.height)).toBe(true);

    const clear = findClearRectInMask(mask, width, height, badge, {
      searchBox: box,
      targetRect: box,
      preferredClearancePx: 3,
    });
    expect(clear).not.toBeNull();
    expect(clear!.width).toBeGreaterThanOrEqual(50);
    expect(hasClippedAssetInk(mask, width, height, badge, clear!.x, clear!.y, clear!.width, clear!.height)).toBe(false);
  });

  it('projects a logo in perspective above vent holes on a tilted panel with zero protected overlap', () => {
    const scene = makeTiltedPanelWithVents(1);
    const panelBox = maskBoundingBox(scene.allowed, scene.source.width, scene.source.height, 1)!;
    const panel = measureSurfacePanel(scene.source, scene.allowed, panelBox);
    expect(panel).not.toBeNull();

    const logo = makeSolidAsset(160, 60, [22, 42, 118]);
    // Normalized box above the vent holes (y ~ 32..86 on 280px height).
    const aboveVents = normRectToCropRect(
      { left: 1800, top: 1150, right: 8200, bottom: 3050 },
      scene.source,
      { x: 0, y: 0, width: scene.source.width, height: scene.source.height },
    )!;
    const fitted = fitSurfaceArtworkInPanel(scene.source, logo, panel!, scene.allowed, {
      mode: 'mark',
      insetPx: 2,
      targetRect: aboveVents,
      panelBox,
    });
    expect(fitted).not.toBeNull();
    // Bottom corners must stay strictly above the vent holes.
    expect(fitted![2].y).toBeLessThan(scene.ventY0);
    expect(fitted![3].y).toBeLessThan(scene.ventY0);

    const painted = paintBrandMark(scene.source, logo, { kind: 'surface-quad', corners: fitted! }, {
      allowed: scene.allowed,
      surface: { finish: 'print', panel: panelBox },
    });
    expect(painted).not.toBeNull();
    // Zero protected pixels changed.
    for (let i = 0; i < scene.protectedMask.length; i++) {
      if (!scene.protectedMask[i]) continue;
      const p = i * 4;
      expect(painted!.data.subarray(p, p + 4)).toEqual(scene.source.data.subarray(p, p + 4));
    }
  });

  it('still refuses a centered contain placement over an interior protected pixel on a tilted panel', () => {
    const scene = makeTiltedPanelWithVents(1);
    const panelBox = maskBoundingBox(scene.allowed, scene.source.width, scene.source.height, 1)!;
    const panel = measureSurfacePanel(scene.source, scene.allowed, panelBox)!;
    const logo = makeSolidAsset(80, 40, [22, 42, 118]);
    const refused = fitSurfaceArtworkInPanel(scene.source, logo, panel, scene.allowed, {
      mode: 'contain',
      insetPx: 2,
      panelBox,
    });
    expect(refused).toBeNull();
  });

  it('recovers from a slightly ragged outer matte rim on contain without bypassing interior protection', () => {
    const width = 140, height = 110;
    const corners: QuadCorners = [{ x: 18, y: 18 }, { x: 122, y: 28 }, { x: 114, y: 88 }, { x: 24, y: 96 }];
    const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
    const allowed = new Uint8Array(width * height);
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const p = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 });
        const inside = Boolean(p && p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1);
        // Chip 4 pixels off the left rim just below the top-left corner (keeping the corner vertex intact for measureSurfacePanel).
        const rimChip = inside && p!.x < 0.05 && p!.y > 0.04 && p!.y < 0.09;
        if (inside && !rimChip) allowed[i] = 255;
        data.set(inside ? [185, 180, 174, 255] : [245, 245, 245, 255], i * 4);
      }
    }
    const source: RgbaImage = { width, height, data };
    const panelBox = maskBoundingBox(allowed, width, height, 1)!;
    const panel = measureSurfacePanel(source, allowed, panelBox);
    expect(panel).not.toBeNull();
    // Aspect matches the panel (~1.38:1) so naive insetPx=2 reaches x≈0.02, y≈0.03 and hits the corner chip.
    const logo = makeSolidAsset(97, 70, [30, 60, 140]);
    const naive = fitSurfaceArtwork(logo, panel!, 2)!;
    expect(paintBrandMark(source, logo, { kind: 'surface-quad', corners: naive }, {
      allowed,
      surface: { finish: 'print', panel: panelBox },
    })).toBeNull();
    const recovered = fitSurfaceArtworkInPanel(source, logo, panel!, allowed, {
      mode: 'contain',
      insetPx: 2,
      panelBox,
    });
    expect(recovered).not.toBeNull();
    const painted = paintBrandMark(source, logo, { kind: 'surface-quad', corners: recovered! }, {
      allowed,
      surface: { finish: 'print', panel: panelBox },
    });
    expect(painted).not.toBeNull();
  });
});
