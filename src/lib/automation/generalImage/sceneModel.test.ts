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
  marginCaption?: boolean;
  interiorHole?: boolean;
  hardware?: boolean;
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
  if (options.interiorHole) {
    // Enclosed white cutout hole inside the product silhouette.
    for (let y = py0 + 18; y < py0 + 34; y++) {
      for (let x = px0 + 22; x < px0 + 42; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = bg[0];
        data[idx + 1] = bg[1];
        data[idx + 2] = bg[2];
        data[idx + 3] = 255;
      }
    }
  }
  if (options.hardware) {
    // Neutral bright silver handle fitting inside the coloured product.
    for (let y = py0 + 38; y < py0 + 52; y++) {
      for (let x = px0 + 26; x < px0 + 40; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = 196;
        data[idx + 1] = 196;
        data[idx + 2] = 198;
        data[idx + 3] = 255;
      }
    }
  }
  if (options.castShadow) {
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
  if (options.marginCaption) {
    // Centered dark caption in the top studio margin, clear of the outer border band and product.
    for (let y = 12; y < 20; y++) {
      for (let x = 62; x < 98; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = 24;
        data[idx + 1] = 24;
        data[idx + 2] = 24;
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

describe('SceneModel (Tier-0 numbering, PartAtlas, PartQuery grounding, cache, and description)', () => {
  it('builds numbered Tier-0 parts, holes, margin marks, relations, and lazy native ROI masks', () => {
    const cornerPixels = operationTestPhoto(true);
    const cornerScene = buildTier0SceneModel({
      pixels: cornerPixels,
      nativeSize: { width: cornerPixels.width * 4, height: cornerPixels.height * 4 },
      documentRevision: 'doc-rev-corner',
    })!;
    expect(cornerScene.version).toBe(SCENE_MODEL_VERSION);
    expect(cornerScene.tierState.tier0Complete).toBe(true);
    expect(cornerScene.geometry.backdrop).toBe('plain');
    expect(cornerScene.getPartByPick(1)?.name).toBe('product');
    expect(cornerScene.getPartByPick(2)?.name).toBe('backdrop');
    expect(cornerScene.getPickForPart('product')).toBe(1);
    expect(cornerScene.hasPart('corner-mark:bottom-right')).toBe(true);
    expect(cornerScene.getCornerRepair('bottom-right')).not.toBeNull();
    expect(cornerScene.getFrameFacts()).not.toBeNull();
    expect(cornerScene.listRelations('corner-mark:bottom-right').length).toBeGreaterThan(0);

    // Lazy native ROI mask resolution scales cleanly to native grid without upfront 12MP allocation.
    const product = cornerScene.getPart('product')!;
    expect(product.mask.retainedBytes).toBe(cornerPixels.width * cornerPixels.height);
    const nb = product.bounds.native;
    const roiMask = cornerScene.resolvePartMask({ pick: 1 }, cornerScene.geometry.native, {
      x: nb.x + Math.floor(nb.width / 4),
      y: nb.y + Math.floor(nb.height / 4),
      width: 64,
      height: 64,
    });
    expect(roiMask).not.toBeNull();
    expect(roiMask!.length).toBe(64 * 64);
    expect(roiMask!.some(v => v >= 200)).toBe(true);

    // Compact description includes stable 1-based pick numbers and round-trips through strict parser.
    const desc = cornerScene.toCompactDescription();
    expect(desc.parts[0]?.pick).toBe(1);
    const parsed = parseSceneModelDescription(JSON.parse(JSON.stringify(desc)));
    expect(parsed).toEqual(desc);
    const summary = formatSceneModelSummary(desc);
    expect(summary).toContain('#1 product [product]');
    expect(summary).toContain('corner-mark:bottom-right [logo]');

    // Tier-0 detects interior holes and detached studio-margin captions.
    const richPhoto = makeStudioPhoto({ interiorHole: true, marginCaption: true });
    const richScene = buildTier0SceneModel({
      pixels: richPhoto.pixels,
      nativeSize: { width: richPhoto.width, height: richPhoto.height },
      documentRevision: 'doc-rich',
    })!;
    expect(richScene.hasPart('holes:product')).toBe(true);
    expect(richScene.hasPart('margin-mark:0')).toBe(true);
  });

  it('grounds PartQuery kinds (auto-hardware, interior-holes, mark-stroke without box rasterisation, find + within)', async () => {
    const photo = makeStudioPhoto({ interiorHole: true, hardware: true, marginCaption: true });
    const scene = buildTier0SceneModel({
      pixels: photo.pixels,
      nativeSize: { width: photo.width, height: photo.height },
      documentRevision: 'doc-ground',
    })!;

    const hw = await scene.groundPartQuery('hw_fit', { kind: 'auto-hardware', inside: { pick: 1 } });
    expect(hw.status).toBe('resolved');
    if (hw.status === 'resolved') {
      const m = hw.parts[0]!.mask.resolveWorkingMask();
      expect(m[(Math.round(photo.height * 0.22) + 44) * photo.width + Math.round(photo.width * 0.28) + 32]).toBe(255);
    }

    const holes = await scene.groundPartQuery('cutout_holes', { kind: 'interior-holes', inside: { pick: 1 } });
    expect(holes.status).toBe('resolved');

    // mark-stroke seeded on an empty flat backdrop returns missing — NEVER rasterises a rectangle.
    const emptyMark = await scene.groundPartQuery('no_mark', {
      kind: 'mark-stroke',
      near: { left: 200, top: 8000, right: 1400, bottom: 9400 },
    });
    expect(emptyMark.status).toBe('missing');

    // mark-stroke seeded around the real margin caption extracts the tight caption pixels.
    const realMark = await scene.groundPartQuery('top_caption', {
      kind: 'mark-stroke',
      near: { left: 3200, top: 450, right: 6800, bottom: 1650 },
    });
    expect(realMark.status).toBe('resolved');
    if (realMark.status === 'resolved') {
      const m = realMark.parts[0]!.mask.resolveWorkingMask();
      expect(m[16 * photo.width + 80]).toBe(255);
      // Corner of the seed box outside the caption stays 0 (not a rasterised rectangle).
      expect(m[8 * photo.width + 54]).toBe(0);
    }

    // derive supports ring and holes-of.
    const ringParts = await scene.ensurePart({
      kind: 'derive',
      name: 'product_ring',
      partKind: 'custom',
      operation: 'ring',
      sourceParts: ['product'],
      radiusPx: 3,
    });
    expect(ringParts).toHaveLength(1);
    const holesDerived = await scene.ensurePart({
      kind: 'derive',
      name: 'product_holes',
      partKind: 'interior-hole',
      operation: 'holes-of',
      sourceParts: ['product'],
    });
    expect(holesDerived).toHaveLength(1);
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
    await s1.groundPartQuery('people_guard', { kind: 'auto-people' });
    await s1.ensurePart({ kind: 'glass-panes' });

    const s2 = getOrBuildSceneModel(cache, {
      pixels: photo.pixels,
      nativeSize: { width: photo.width, height: photo.height },
      documentRevision: 'rev-1',
    })!;
    expect(s2).toBe(s1);
    await s2.ensurePart({ kind: 'sam-text', name: 'product:handle', partKind: 'product-subpart', text: 'metal handle' });
    await s2.ensurePart({ kind: 'glass-panes' });
    expect(segmentText).toHaveBeenCalledTimes(2);
    expect(countGlassPanes).toHaveBeenCalledTimes(1);
    expect(s2.tierState.glassPaneCount).toBe(4);
    expect(s2.hasPart('glass-pane:bank')).toBe(true);
    expect(s2.hasPart('person:0')).toBe(true);
    expect(s2.hasPart('people_guard')).toBe(true);
    expect(s2.partAtPixel(20, 50)?.name).toBe('person:0');

    // PartAtlas exposes every numbered pick and named part.
    const atlas = s2.toPartAtlas();
    expect(atlas.listPicks().length).toBeGreaterThanOrEqual(4);
    expect(atlas.listParts()).toContain('people_guard');
    expect(atlas.isReliable({ part: 'people_guard' })).toBe(true);

    // Part crops extract bounded preview images anchored to named parts.
    const crop = s2.extractPartCrop('product:handle');
    expect(crop).not.toBeNull();
    expect(crop!.crop).toBeDefined();
    expect(crop!.crop!.width).toBeLessThan(photo.width);

    const s3 = getOrBuildSceneModel(cache, {
      pixels: photo.pixels,
      nativeSize: { width: photo.width, height: photo.height },
      documentRevision: 'rev-2',
    })!;
    expect(s3).not.toBe(s1);
    expect(s3.hasPart('product:handle')).toBe(false);
  });

  it('disambiguates ambiguous find+near queries via segmentBox before falling back to ambiguous', async () => {
    const photo = makeStudioPhoto();
    const maskLeft = new Uint8Array(photo.width * photo.height);
    const maskRight = new Uint8Array(photo.width * photo.height);
    for (let y = 40; y < 90; y++) {
      maskLeft.fill(255, y * photo.width + 20, y * photo.width + 60);
      maskRight.fill(255, y * photo.width + 100, y * photo.width + 140);
    }
    const segmentText = vi.fn<NonNullable<SceneModelTools['segmentText']>>(async () => [
      { alpha: maskLeft, width: photo.width, height: photo.height, score: 0.91, scoreKind: 'detector-confidence', regionId: 'r-left' },
      { alpha: maskRight, width: photo.width, height: photo.height, score: 0.90, scoreKind: 'detector-confidence', regionId: 'r-right' },
    ]);
    const segmentBox = vi.fn<NonNullable<SceneModelTools['segmentBox']>>(async () => [{
      alpha: maskRight,
      width: photo.width,
      height: photo.height,
      score: 0.95,
      scoreKind: 'predicted-iou',
      regionId: 'r-box-right',
    }]);

    const scene = buildTier0SceneModel({
      pixels: photo.pixels,
      nativeSize: { width: photo.width, height: photo.height },
      documentRevision: 'doc-near-box',
      tools: { segmentText, segmentBox },
    })!;

    // Box overlaps both candidates loosely (or straddles near boundary), triggering segmentBox disambiguation.
    const grounded = await scene.groundPartQuery('target_door', {
      kind: 'find',
      noun: 'locker door',
      count: 'one',
      near: { left: 1000, top: 2000, right: 9000, bottom: 6000 },
    });
    expect(segmentBox).toHaveBeenCalledOnce();
    expect(grounded.status).toBe('resolved');
    if (grounded.status === 'resolved') {
      const m = grounded.parts[0]!.mask.resolveWorkingMask();
      expect(m[60 * photo.width + 120]).toBe(255);
      expect(m[60 * photo.width + 35]).toBe(0);
    }

    // Coarse text mask that spills far beyond near box also refines via segmentBox.
    const fullSpill = new Uint8Array(photo.width * photo.height).fill(255);
    const segmentTextCoarse = vi.fn<NonNullable<SceneModelTools['segmentText']>>(async () => [
      { alpha: fullSpill, width: photo.width, height: photo.height, score: 0.85, scoreKind: 'detector-confidence', regionId: 'r-spill' },
    ]);
    const segmentBoxTight = vi.fn<NonNullable<SceneModelTools['segmentBox']>>(async () => [{
      alpha: maskLeft,
      width: photo.width,
      height: photo.height,
      score: 0.94,
      scoreKind: 'predicted-iou',
      regionId: 'r-tight-left',
    }]);
    const scene2 = buildTier0SceneModel({
      pixels: photo.pixels,
      nativeSize: { width: photo.width, height: photo.height },
      documentRevision: 'doc-near-spill',
      tools: { segmentText: segmentTextCoarse, segmentBox: segmentBoxTight },
    })!;
    const refined = await scene2.groundPartQuery('tight_part', {
      kind: 'find',
      noun: 'handle',
      count: 'one',
      near: { left: 1200, top: 2400, right: 3800, bottom: 5600 },
    });
    expect(segmentBoxTight).toHaveBeenCalledOnce();
    expect(refined.status).toBe('resolved');
    if (refined.status === 'resolved') {
      const m = refined.parts[0]!.mask.resolveWorkingMask();
      expect(m[60 * photo.width + 35]).toBe(255);
      expect(m[10 * photo.width + 10]).toBe(0);
    }
  });
});
