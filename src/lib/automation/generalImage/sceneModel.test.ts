import { describe, expect, it, vi } from 'vitest';
import { operationTestPhoto } from './operationTestFixtures';
import { encodeGeneralImagePixels } from './pixels';
import {
  buildTier0SceneModel,
  detectPeriodicSurface,
  formatSceneModelSummary,
  getOrBuildSceneModel,
  parseSceneModelDescription,
  SCENE_MODEL_VERSION,
  SceneModelCache,
  type SceneGlassPaneDetection,
  type SceneModelTools,
} from './sceneModel';

function makeStudioPhoto(options: {
  width?: number;
  height?: number;
  bg?: readonly [number, number, number];
  product?: readonly [number, number, number];
  cornerMark?: 'bottom-right' | 'top-left' | null;
  castShadow?: boolean;
  periodicVents?: boolean;
} = {}) {
  const width = options.width ?? 160;
  const height = options.height ?? 160;
  const bg = options.bg ?? [245, 245, 245];
  const product = options.product ?? [40, 90, 170];
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }
  // Centered product box with gentle top-left shading gradient.
  const px0 = Math.round(width * 0.28);
  const px1 = Math.round(width * 0.72);
  const py0 = Math.round(height * 0.22);
  const py1 = Math.round(height * 0.76);
  for (let y = py0; y < py1; y++) {
    for (let x = px0; x < px1; x++) {
      const idx = (y * width + x) * 4;
      const shade = Math.round(((x - px0) / Math.max(1, px1 - px0) + (y - py0) / Math.max(1, py1 - py0)) * -18 + 18);
      const vent = options.periodicVents && y >= py0 + 14 && y <= py0 + 50 && ((y - py0) % 6 < 2) ? -38 : 0;
      data[idx] = Math.max(0, Math.min(255, product[0] + shade + vent));
      data[idx + 1] = Math.max(0, Math.min(255, product[1] + shade + vent));
      data[idx + 2] = Math.max(0, Math.min(255, product[2] + shade + vent));
      data[idx + 3] = 255;
    }
  }
  if (options.castShadow) {
    // Cast shadow extending to the right and slightly down from the product base.
    for (let y = py1 - 12; y < Math.min(height - 4, py1 + 14); y++) {
      for (let x = px1; x < Math.min(width - 6, px1 + 26); x++) {
        const idx = (y * width + x) * 4;
        data[idx] = 175;
        data[idx + 1] = 175;
        data[idx + 2] = 175;
        data[idx + 3] = 255;
      }
    }
  }
  if (options.cornerMark === 'bottom-right') {
    for (let y = height - 22; y < height - 6; y++) {
      for (let x = width - 26; x < width - 6; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = 200;
        data[idx + 1] = 30;
        data[idx + 2] = 30;
        data[idx + 3] = 255;
      }
    }
  } else if (options.cornerMark === 'top-left') {
    for (let y = 6; y < 22; y++) {
      for (let x = 6; x < 26; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = 30;
        data[idx + 1] = 30;
        data[idx + 2] = 200;
        data[idx + 3] = 255;
      }
    }
  }
  const pixels = encodeGeneralImagePixels(width, height, data)!;
  return { pixels, data, width, height };
}

function makeTiltedVerticalsWithPerspectiveHorizontals(width = 200, height = 200) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 210;
    data[i * 4 + 1] = 210;
    data[i * 4 + 2] = 210;
    data[i * 4 + 3] = 255;
  }
  // Draw plumb vertical locker doors (0 degrees) and sloped perspective horizontal ceiling/floor lines (+3 deg).
  for (const vx of [40, 80, 120, 160]) {
    for (let y = 16; y < height - 16; y++) {
      for (let dx = -1; dx <= 1; dx++) {
        const idx = (y * width + vx + dx) * 4;
        data[idx] = 30; data[idx + 1] = 30; data[idx + 2] = 30;
      }
    }
  }
  const slope = Math.tan(3 * Math.PI / 180);
  for (const hy of [55, 145]) {
    for (let x = 10; x < width - 10; x++) {
      const y = Math.round(hy + (x - width / 2) * slope);
      if (y < 2 || y >= height - 2) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const idx = ((y + dy) * width + x) * 4;
        data[idx] = 40; data[idx + 1] = 40; data[idx + 2] = 40;
      }
    }
  }
  return encodeGeneralImagePixels(width, height, data)!;
}

describe('SceneModel (Tier-0, Tier-1, cache, gates, and description)', () => {
  it('builds Tier-0 parts, surface descriptors, lighting, relations, and native masks lazily', () => {
    const cornerPixels = operationTestPhoto(true);
    const cornerScene = buildTier0SceneModel({
      pixels: cornerPixels,
      nativeSize: { width: cornerPixels.width * 4, height: cornerPixels.height * 4 },
      documentRevision: 'doc-rev-corner',
    })!;
    expect(cornerScene.version).toBe(SCENE_MODEL_VERSION);
    expect(cornerScene.tierState.tier0Complete).toBe(true);
    expect(cornerScene.geometry.backdrop).toBe('plain');
    expect(cornerScene.hasPart('product')).toBe(true);
    expect(cornerScene.hasPart('backdrop')).toBe(true);
    expect(cornerScene.hasPart('corner-mark:bottom-right')).toBe(true);
    expect(cornerScene.getCornerRepair('bottom-right')).not.toBeNull();
    expect(cornerScene.getFrameFacts()).not.toBeNull();
    expect(cornerScene.listRelations('corner-mark:bottom-right').length).toBeGreaterThan(0);

    // Verify lazy native ROI mask resolution scales cleanly to native grid without upfront 12MP allocation.
    const product = cornerScene.getPart('product')!;
    expect(product.mask.retainedBytes).toBe(cornerPixels.width * cornerPixels.height);
    const nb = product.bounds.native;
    const roiMask = cornerScene.resolvePartMask('product', cornerScene.geometry.native, {
      x: nb.x + Math.floor(nb.width / 4),
      y: nb.y + Math.floor(nb.height / 4),
      width: 64,
      height: 64,
    });
    expect(roiMask).not.toBeNull();
    expect(roiMask!.length).toBe(64 * 64);
    expect(roiMask!.some(v => v >= 200)).toBe(true);

    // Compact description round-trips strictly through protocol parser.
    const desc = cornerScene.toCompactDescription();
    const parsed = parseSceneModelDescription(JSON.parse(JSON.stringify(desc)));
    expect(parsed).toEqual(desc);
    const summary = formatSceneModelSummary(desc);
    expect(summary).toContain('product [product]');
    expect(summary).toContain('corner-mark:bottom-right [logo]');

    // Verify cast shadow + shading light direction estimation.
    const shadedPhoto = makeStudioPhoto({ castShadow: true });
    const shadedScene = buildTier0SceneModel({
      pixels: shadedPhoto.pixels,
      nativeSize: { width: 1600, height: 1600 },
      documentRevision: 'doc-rev-1',
    })!;
    expect(['left', 'top-left', 'top']).toContain(shadedScene.lighting.direction);
  });

  it('detects periodic surfaces (vents/louvers) deterministically', () => {
    const photo = makeStudioPhoto({ periodicVents: true });
    const per = detectPeriodicSurface(
      { width: photo.width, height: photo.height, data: photo.data },
      { x: 48, y: 48, width: 64, height: 40 },
    );
    expect(per.isPeriodic).toBe(true);
    expect(per.axis).toBe('horizontal');
    expect(per.periodPx).toBeGreaterThanOrEqual(5);
    expect(per.periodPx).toBeLessThanOrEqual(7);
  });

  it('separates vertical vs horizontal tilt so perspective horizontals do not falsely tilt plumb verticals', () => {
    const pixels = makeTiltedVerticalsWithPerspectiveHorizontals();
    const scene = buildTier0SceneModel({
      pixels,
      nativeSize: { width: 200, height: 200 },
      documentRevision: 'doc-persp',
    })!;
    expect(scene.geometry.tilt.chosenAxis).toBe('vertical');
    expect(Math.abs(scene.geometry.tilt.verticalDegrees ?? 0)).toBeLessThanOrEqual(0.5);
    expect(scene.geometry.tilt.recommendedRollDegrees).toBeNull();
    expect(scene.geometry.perspective.hasPerspectiveSlope).toBe(true);
  });

  it('caches per (documentRevision, sourceSha256) and persists Tier-1 parts across turns and follow-ups', async () => {
    const cache = new SceneModelCache(4);
    const photo = makeStudioPhoto();
    const segmentText = vi.fn<NonNullable<SceneModelTools['segmentText']>>(async (text) => {
      const alpha = new Uint8Array(photo.width * photo.height);
      if (text === 'person') {
        for (let y = 20; y < 80; y++) alpha.fill(255, y * photo.width + 10, y * photo.width + 45);
        return [{ alpha, width: photo.width, height: photo.height, score: 0.94, scoreKind: 'detector-confidence', regionId: 'r-person-0' }];
      }
      for (let y = 50; y < 70; y++) alpha.fill(255, y * photo.width + 50, y * photo.width + 75);
      return [{ alpha, width: photo.width, height: photo.height, score: 0.91, scoreKind: 'detector-confidence', regionId: 'r-handle' }];
    });
    const countGlassPanes = vi.fn<NonNullable<SceneModelTools['countGlassPanes']>>(async (): Promise<SceneGlassPaneDetection> => {
      const bankAlpha = new Uint8Array(photo.width * photo.height);
      for (let y = 45; y < 105; y++) bankAlpha.fill(255, y * photo.width + 55, y * photo.width + 105);
      return {
        paneCount: 4,
        detectedCount: 4,
        inferredCount: 0,
        bankAlpha,
        paneBoxes: [
          { x: 55, y: 45, width: 20, height: 25 },
          { x: 80, y: 45, width: 20, height: 25 },
          { x: 55, y: 75, width: 20, height: 25 },
          { x: 80, y: 75, width: 20, height: 25 },
        ],
        width: photo.width,
        height: photo.height,
      };
    });

    const s1 = getOrBuildSceneModel(cache, {
      pixels: photo.pixels,
      nativeSize: { width: photo.width, height: photo.height },
      documentRevision: 'rev-1',
      tools: { segmentText, countGlassPanes },
    })!;
    await s1.ensurePart({ kind: 'sam-text', name: 'product:handle', partKind: 'product-subpart', text: 'metal handle' });
    await s1.ensurePart({ kind: 'people-and-products', productPrompts: [] });
    await s1.ensurePart({ kind: 'glass-panes' });

    // Second turn on the same revision hits the cache and reuses Tier-1 parts without calling SAM again.
    const s2 = getOrBuildSceneModel(cache, {
      pixels: photo.pixels,
      nativeSize: { width: photo.width, height: photo.height },
      documentRevision: 'rev-1',
    })!;
    expect(s2).toBe(s1);
    await s2.ensurePart({ kind: 'sam-text', name: 'product:handle', partKind: 'product-subpart', text: 'metal handle' });
    await s2.ensurePart({ kind: 'glass-panes' });
    expect(segmentText).toHaveBeenCalledTimes(2); // 1 handle + 1 person
    expect(countGlassPanes).toHaveBeenCalledTimes(1);
    expect(s2.tierState.glassPaneCount).toBe(4);
    expect(s2.hasPart('glass-pane:bank')).toBe(true);
    expect(s2.hasPart('person:0')).toBe(true);

    // Gates query pixel ownership directly from SceneModel; people are never exempted by targetParts.
    expect(s2.partAtPixel(20, 50)?.name).toBe('person:0');
    expect(s2.partAtPixel(60, 60)?.name).toBe('glass-pane:0');
    const gate = s2.ownershipForGate({ targetParts: ['product', 'person:0'] });
    expect(gate.protectedPersonMasks.length).toBe(1);
    expect(gate.protectedProductMasks.length).toBe(0); // product is targeted

    // Part crops extract bounded preview images anchored to named parts.
    const crop = s2.extractPartCrop('product:handle');
    expect(crop).not.toBeNull();
    expect(crop!.crop).toBeDefined();
    expect(crop!.crop!.width).toBeLessThan(photo.width);

    // New document revision creates a fresh SceneModel.
    const s3 = getOrBuildSceneModel(cache, {
      pixels: photo.pixels,
      nativeSize: { width: photo.width, height: photo.height },
      documentRevision: 'rev-2',
    })!;
    expect(s3).not.toBe(s1);
    expect(s3.hasPart('product:handle')).toBe(false);
  });
});
