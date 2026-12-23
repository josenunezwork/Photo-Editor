import type { LayerProgram } from './layerProgramTypes';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { describe, expect, it, vi } from 'vitest';
import { buildScenePickFixture } from '@/test/scenePickOverflowFixture';
import { resolveSceneGroundingAnswer } from './layerProgramGrounding';
import { operationTestPhoto } from './operationTestFixtures';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import * as sceneAnalysis from './sceneModelAnalysis';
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
  it('expires a numbered decision when the scene evicts its original part', () => {
    const source = operationTestPhoto(true);
    const { sceneModel, parts } = buildScenePickFixture(source, source, 'overflow');
    const part = parts[1]!;
    const pick = sceneModel.getPickForPart(part.name)!;
    const candidate = { pick, label: part.label, box: part.bounds.normalized };
    const question = { queryId: 'tag', noun: 'tag', picks: [{ ...candidate, pick: 2 }] };
    const choices = new Map([[2, { candidate, part }]]);
    expect(resolveSceneGroundingAnswer(sceneModel, question, choices, true, '2', undefined)).toEqual({ part: part.name });
    for (let i = 0; i < 48; i++) sceneModel.registerPart({ ...part, name: `later-${i}` });
    expect(sceneModel.getPartByPick(pick)).toBeNull();
    sceneModel.registerPart({ ...part });
    expect(sceneModel.getPickForPart(part.name)).toBeGreaterThan(pick);
    expect(resolveSceneGroundingAnswer(sceneModel, question, choices, true, '2', undefined)).toBe('expired');
  });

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

describe('SceneModel ordinary grounding and uncertain grids', () => {
  function assemblyScene(sections: readonly (readonly [number, number])[]) {
    const photo = makeStudioPhoto();
    const raster = { width: photo.width, height: photo.height, data: decodeGeneralImagePixels(photo.pixels)! };
    const native = { width: 483, height: 479, data: new Uint8Array(483 * 479 * 4) };
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        const i = (Math.floor(y * photo.height / native.height) * photo.width + Math.floor(x * photo.width / native.width)) * 4;
        native.data.set(raster.data.subarray(i, i + 4), (y * native.width + x) * 4);
      }
    }
    // A same-colour sliver touches the target on the native grid below preview resolution.
    const edge = Math.ceil(115 * native.width / photo.width);
    for (let y = 190; y < 260; y++) {
      const offset = (y * native.width + edge) * 4;
      native.data.set(native.data.subarray(offset - 4, offset), offset);
    }
    const masks = sections.map(([left, right]) => {
      const alpha = new Uint8Array(photo.width * photo.height);
      for (let y = 35; y < 122; y++) alpha.fill(255, y * photo.width + left, y * photo.width + right);
      return { alpha, width: photo.width, height: photo.height, score: 0.92, scoreKind: 'predicted-iou' as const };
    });
    const protectedAlpha = new Uint8Array(photo.width * photo.height);
    for (let y = 60; y < 80; y++) protectedAlpha.fill(255, y * photo.width + 72, y * photo.width + 88);
    const scene = buildTier0SceneModel({ pixels: photo.pixels, nativeSize: native, documentRevision: 'assembly',
      tools: { segmentText: async noun => noun === 'retainer' ? [{ ...masks[0]!, alpha: protectedAlpha }] : masks } })!;
    return { raster, native, scene };
  }

  it('says which found parts were looked for as an object, not as a mark', async () => {
    const { scene, native } = assemblyScene([[45, 115]]);
    await scene.groundPartQuery('box', { kind: 'find', noun: 'blue box', count: 'one' });
    await scene.groundPartQuery('decal', { kind: 'find', noun: 'sticker', count: 'one' });
    const atlas = scene.toPartAtlas(native);
    expect(['box', 'decal', 'product'].map(part => atlas.getPartMeta!({ part })?.objectFind)).toEqual([true, undefined, undefined]);
    expect(atlas.getPartMeta!({ part: 'decal' })).toBeTruthy();
  });

  it('keeps the finder\u2019s own answer, settled on the object\u2019s outline, beside the grown removal target', async () => {
    const { scene, native } = assemblyScene([[47, 113]]);
    const removal = { goal: 'Remove the blue box.', primaryTarget: true, removalTarget: true } as const;
    expect((await scene.groundPartQuery('box', { kind: 'find', noun: 'blue box', count: 'one' }, undefined, removal)).status).toBe('resolved');
    const atlas = scene.toPartAtlas(native), pixels = (mask: Uint8Array | null | undefined) => mask!.reduce((sum, value) => sum + (value >= 128 ? 1 : 0), 0);
    // The box runs from 45 to 115; the finder stopped two pixels short of it on both sides.
    expect(pixels(atlas.getFoundMask!({ part: 'box' }))).toBe((115 - 45) * (122 - 35));
    expect(pixels(atlas.getMask({ part: 'box' }, 'working'))).toBeGreaterThan((115 - 45) * (122 - 35));
    expect(atlas.getFoundMask!({ part: 'product' })).toBeNull();
  });

  it('drops what a finder\u2019s mask took of a neighbour at its outline, and keeps the object\u2019s own rim', () => {
    const width = 40, height = 30, data = new Uint8Array(width * height * 4).fill(255), mask = new Uint8Array(width * height);
    // A dark product up to x = 10, a red object from there to x = 30, a white floor beyond.
    for (let y = 0; y < height; y++) for (let x = 0; x < 30; x++) data.set(x < 10 ? [20, 20, 60, 255] : [200, 40, 40, 255], (y * width + x) * 4);
    for (let y = 5; y < 25; y++) mask.fill(255, y * width + 8, y * width + 30);
    const own = sceneAnalysis.settleFoundOutline(mask, { width, height, data });
    expect(Array.from({ length: width }, (_, x) => own[15 * width + x] ? x : -1).filter(x => x >= 0)).toEqual(Array.from({ length: 20 }, (_, k) => k + 10));
    // A finder that stopped short on both sides gets the object's rim, and nothing of a thin neighbour with floor behind it.
    for (let y = 0; y < height; y++) for (let x = 0; x < 6; x++) data.set([255, 255, 255, 255], (y * width + x) * 4);
    const short = mask.map((value, i) => value && i % width >= 12 && i % width < 28 ? 255 : 0);
    const settled = sceneAnalysis.settleFoundOutline(short, { width, height, data });
    expect(Array.from({ length: width }, (_, x) => settled[15 * width + x] ? x : -1).filter(x => x >= 0)).toEqual(Array.from({ length: 20 }, (_, k) => k + 10));
    // Two things of one colour that touch: the outline cannot be trusted there, so it draws back.
    const alike = sceneAnalysis.settleFoundOutline(mask, { width, height, data: new Uint8Array(data.length).fill(120) });
    expect(Array.from({ length: width }, (_, x) => alike[15 * width + x] ? x : -1).filter(x => x >= 0)).toEqual(Array.from({ length: 16 }, (_, k) => k + 11));
    // A box whose face is the floor's colour shows by its thin outline, which stays in the mask.
    const lined = new Uint8Array(data.length).fill(120);
    for (let y = 0; y < height; y++) for (const x of [9, 28]) lined.fill(30, (y * width + x) * 4, (y * width + x) * 4 + 3);
    const outlined = sceneAnalysis.settleFoundOutline(mask, { width, height, data: lined });
    expect([9, 28].map(x => outlined[15 * width + x])).toEqual([255, 255]);
  });

  it.each([[160, 4], [1024, 5]])('leaves a thin strip of a neighbour in the object\u2019s colour out of its outline (%i px wide)', (width, thin) => {
    const height = 40, data = new Uint8Array(width * height * 4).fill(255), mask = new Uint8Array(width * height);
    // A box from x = 60 to x = 90 with a seam, then a strip of the product it covers, in nearly its colour, then the floor.
    for (let y = 0; y < height; y++) for (let x = 60; x < 90 + thin; x++) data.set(x < 90 ? [200, 40, 40, 255] : [190, 48, 44, 255], (y * width + x) * 4);
    for (let y = 5; y < 35; y++) mask.fill(255, y * width + 60, y * width + 90);
    const row = (settled: Uint8Array) => Array.from({ length: width }, (_, x) => settled[20 * width + x] ? x : -1).filter(x => x >= 0);
    expect(row(sceneAnalysis.settleFoundOutline(mask, { width, height, data })).at(-1)).toBe(89);
    // A rim no wider than the reach still belongs to the object.
    const rim = mask.map((value, i) => i % width < 88 ? value : 0);
    for (let y = 0; y < height; y++) for (let x = 90; x < 90 + thin; x++) data.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 3);
    expect(row(sceneAnalysis.settleFoundOutline(rim, { width, height, data })).at(-1)).toBe(89);
  });

  it('tells a thing standing free inside an open frame from what is printed on a box or crosses it', () => {
    const width = 80, height = 60, found = new Uint8Array(width * height);
    for (let y = 10; y < 50; y++) found.fill(255, y * width + 10, y * width + 70);
    const picture = (ink: (x: number, y: number) => boolean, face = 230) => {
      const data = new Uint8Array(width * height * 4).fill(230);
      for (let y = 10; y < 50; y++) for (let x = 10; x < 70; x++) data.fill(ink(x, y) ? 60 : face, (y * width + x) * 4, (y * width + x) * 4 + 3);
      return sceneAnalysis.holdsFreeStandingThing(found, { width, height, data });
    };
    const rail = (x: number, y: number) => x < 14 || x >= 66 || y < 14 || y >= 46, thing = (x: number, y: number) => x >= 30 && x < 50 && y >= 24 && y < 38;
    expect(picture((x, y) => rail(x, y) || thing(x, y))).toBe(true);
    expect([picture(rail), picture((x, y) => rail(x, y) || thing(x, y), 150), picture((x, y) => rail(x, y) || x % 12 < 3), picture(() => false)]).toEqual([false, false, false, false]);
  });

  it('joins touching detections of one named assembly and keeps preview and native writes inside the merged matte', async () => {
    const { scene, raster, native } = assemblyScene([[45, 80], [80, 115]]);
    const merge = vi.spyOn(sceneAnalysis, 'mergeWholeProductMasks');
    const grounded = await scene.groundPartQuery('target', { kind: 'find', noun: 'blue tool cabinet unit', count: 'one' });
    expect(merge).toHaveBeenCalledOnce();
    merge.mockRestore();
    expect(grounded.status).toBe('resolved');
    expect(scene.getPartsByKind('product').map(part => part.name)).toEqual(['product']);
    expect((await scene.groundPartQuery('retainer', { kind: 'find', noun: 'retainer', count: 'one' })).status).toBe('resolved');
    const atlas = scene.toPartAtlas(native);
    const program: LayerProgram = {
      programId: 'cabinet', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [], reframe: null, post: [],
      intent: [{ id: 'paint-intent', layerId: 'paint', say: 'Paint the entire cabinet assembly.' }],
      pre: [{ id: 'paint', kind: 'patch', where: { part: 'target' }, protect: { part: 'retainer' }, detail: 'none',
        source: { fill: [200, 40, 31] } }],
    };
    const execution = await executeLayerProgram({
      atlas, program, cache: createLayerRenderCache(), target: 'preview', workingSource: raster,
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop) => ({ ...crop, data: crop.data.map((value, i) => i % 4 === 3 ? value : 200) }),
    });
    const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(execution).programSteps!).after;
    for (const [input, output] of [[raster, execution.raster], [native, kept]] as const) {
      let outsideWrites = 0;
      let protectedWrites = 0;
      let changedLeft = 0;
      let changedRight = 0;
      for (let y = 0; y < input.height; y++) {
        for (let x = 0; x < input.width; x++) {
          const i = (y * input.width + x) * 4;
          if (input.data[i] === output.data[i]) continue;
          const wx = x * raster.width / input.width;
          const wy = y * raster.height / input.height;
          if (wx < 45 || wx + raster.width / input.width > 115 || wy < 35 || wy + raster.height / input.height > 122) outsideWrites++;
          if (wx >= 72 && wx < 87 && wy >= 60 && wy < 79) protectedWrites++;
          if (wx < 70) changedLeft++;
          if (wx > 90) changedRight++;
        }
      }
      expect({ outsideWrites, protectedWrites }).toEqual({ outsideWrites: 0, protectedWrites: 0 });
      expect(changedLeft).toBeGreaterThan(0);
      expect(changedRight).toBeGreaterThan(0);
    }
  });

  it.each([
    { name: 'clear gap', noun: 'cabinet assembly', sections: [[45, 76], [84, 115]] },
    { name: 'touching detection outside the measured product', noun: 'cabinet assembly', sections: [[45, 80], [80, 115], [115, 132]] },
    { name: 'duplicate of an already whole detection', noun: 'cabinet assembly', sections: [[45, 115], [80, 115]] },
    { name: 'named subpart', noun: 'whole cabinet door', sections: [[45, 80], [80, 115]] },
  ] as const)('keeps selection ambiguous for a $name', async ({ noun, sections }) => {
    const { scene } = assemblyScene(sections);
    const merge = vi.spyOn(sceneAnalysis, 'mergeWholeProductMasks');
    const result = await scene.groundPartQuery('target', { kind: 'find', noun, count: 'one' });
    expect(merge).toHaveBeenCalledTimes(noun === 'whole cabinet door' ? 0 : 1);
    merge.mockRestore();
    expect(result.status).toBe('ambiguous');
    expect(scene.getPart('target')).toBeNull();
  });

  it.each([false, true])('grounds a tightly cropped alpha cutout only if it is isolated (detached=%s)', async detached => {
    const width = 96, height = 96;
    const data = new Uint8Array(width * height * 4);
    const halves = Array.from({ length: 2 }, () => new Uint8Array(width * height));
    for (let y = 4; y < 92; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        halves[x < 48 ? 0 : 1]![i] = 255;
        data.set([44, 98, 160, 255], i * 4);
      }
    }
    if (detached) data.set([44, 98, 160, 255], 5 * 4);
    const pixels = encodeGeneralImagePixels(width, height, data)!;
    const scene = buildTier0SceneModel({ pixels, nativeSize: pixels, documentRevision: 'cropped-alpha',
      tools: { segmentText: async () => halves.map(alpha => ({ width, height, alpha, score: 0.92, scoreKind: 'predicted-iou' })) } })!;
    expect(scene.getFrameFacts()).toBeNull();
    const merge = vi.spyOn(sceneAnalysis, 'mergeWholeProductMasks');
    const result = await scene.groundPartQuery('target', { kind: 'find', noun: 'cabinet assembly', count: 'one' });
    expect(merge).toHaveBeenCalledTimes(detached ? 0 : 1);
    merge.mockRestore();
    expect(result.status).toBe(detached ? 'ambiguous' : 'resolved');
    if (result.status === 'resolved') expect(result.parts[0]!.mask.resolveWorkingMask()[5]).toBe(0);
  });

  it.each(['product', 'badge', 'sticker', 'logo'])('finds a plain Tier-0 %s by kind', async noun => {
    const pixels = operationTestPhoto(true);
    const scene = buildTier0SceneModel({ pixels, nativeSize: pixels, documentRevision: noun })!;
    const result = await scene.groundPartQuery('target', { kind: 'find', noun, count: 'one' });
    expect(result.status).toBe('resolved');
    if (result.status === 'resolved') {
      const mask = result.parts[0]!.mask.resolveWorkingMask();
      const source = scene.getPart(noun === 'product' ? 'product' : 'corner-mark:bottom-right')!;
      expect(mask).toEqual(source.mask.resolveWorkingMask());
    }
  });

  it('uses a clear detector score lead for a plain single-part request', async () => {
    const photo = makeStudioPhoto();
    const first = new Uint8Array(photo.width * photo.height);
    const second = first.slice();
    for (let y = 40; y < 75; y++) {
      first.fill(255, y * photo.width + 40, y * photo.width + 60);
      second.fill(255, y * photo.width + 100, y * photo.width + 120);
    }
    const scene = buildTier0SceneModel({ pixels: photo.pixels, nativeSize: photo, documentRevision: 'score',
      tools: { segmentText: async () => [
        { alpha: first, width: photo.width, height: photo.height, score: 0.98, scoreKind: 'detector-confidence' },
        { alpha: second, width: photo.width, height: photo.height, score: 0.84, scoreKind: 'detector-confidence' },
      ] } })!;
    const result = await scene.groundPartQuery('lock', { kind: 'find', noun: 'lock', count: 'one' });
    expect(result.status).toBe('resolved');
    if (result.status === 'resolved') expect(result.parts[0]!.mask.resolveWorkingMask()[50 * photo.width + 45]).toBe(255);
  });

  it('accepts a box-segmented product larger than a small detector seed', async () => {
    const photo = makeStudioPhoto();
    const whole = new Uint8Array(photo.width * photo.height);
    for (let y = 35; y < 120; y++) whole.fill(255, y * photo.width + 45, y * photo.width + 115);
    const segmentBox = vi.fn<NonNullable<SceneModelTools['segmentBox']>>(async () => [
      { alpha: whole, width: photo.width, height: photo.height, score: 0.96, scoreKind: 'predicted-iou' },
    ]);
    const scene = buildTier0SceneModel({ pixels: photo.pixels, nativeSize: photo, documentRevision: 'seed',
      tools: { segmentBox } })!;
    const result = await scene.groundPartQuery('product-target', {
      kind: 'find', noun: 'product', count: 'one', near: { left: 4500, top: 4500, right: 5500, bottom: 5500 },
    });
    expect(segmentBox).toHaveBeenCalledOnce();
    expect(result.status).toBe('resolved');
  });

  it('falls through to a Tier-0 product after an unrelated detector result', async () => {
    const photo = makeStudioPhoto();
    const absent = new Uint8Array(photo.width * photo.height);
    for (let y = 0; y < 20; y++) absent.fill(255, y * photo.width, y * photo.width + 20);
    const scene = buildTier0SceneModel({ pixels: photo.pixels, nativeSize: photo, documentRevision: 'fallback',
      tools: { segmentText: async () => [{ alpha: absent, width: photo.width, height: photo.height,
        score: 0.9, scoreKind: 'predicted-iou' }] } })!;
    const result = await scene.groundPartQuery('target', { kind: 'find', noun: 'product', count: 'one',
      near: { left: 4000, top: 4000, right: 6000, bottom: 6000 } });
    expect(result.status).toBe('resolved');
    if (result.status === 'resolved') expect(result.parts[0]!.mask.resolveWorkingMask()[80 * photo.width + 80]).toBe(255);
  });
});

describe('SceneModel numbered and grouped detector candidates', () => {
  function doorScene(missing: boolean, outlier = false) {
    const photo = makeStudioPhoto({ width: 240, height: 240 });
    const masks = Array.from({ length: 9 }, (_, index) => {
      const alpha = new Uint8Array(photo.width * photo.height);
      const x = 25 + index % 3 * 65;
      const y = 25 + Math.floor(index / 3) * 65;
      for (let row = y; row < y + 45; row++) alpha.fill(255, row * photo.width + x, row * photo.width + x + 35);
      return { alpha, width: photo.width, height: photo.height, score: 0.9,
        scoreKind: 'detector-confidence' as const, label: 'door' };
    });
    if (missing) masks.splice(4, 1);
    if (outlier) {
      const alpha = new Uint8Array(photo.width * photo.height);
      for (let y = 225; y < 230; y++) alpha.fill(255, y * photo.width + 225, y * photo.width + 230);
      masks.push({ alpha, width: photo.width, height: photo.height, score: 0.9,
        scoreKind: 'detector-confidence', label: 'door' });
    }
    return buildTier0SceneModel({ pixels: photo.pixels, nativeSize: photo, documentRevision: 'doors',
      tools: { segmentText: async () => masks } })!;
  }

  it('offers detected candidates when a missing lattice cell makes a row uncertain', async () => {
    const result = await doorScene(true).groundPartQuery('row', { kind: 'find', noun: 'door', count: 'one' },
      undefined, { goal: 'Repaint the door in row 2.' });
    expect(result.status).toBe('ambiguous');
    if (result.status === 'ambiguous') expect(result.candidates.length).toBeGreaterThan(1);
  });

  it('retains the exact seed-resolved bytes when a requested cell cannot be measured', async () => {
    const query = {
      kind: 'find' as const, noun: 'door', count: 'one' as const,
      near: { left: 1042, top: 1042, right: 2500, bottom: 2917 },
    };
    const ordinary = await doorScene(true).groundPartQuery('door', query);
    const checked = await doorScene(true).groundPartQuery('door', query, undefined, { goal: 'Paint the door in row 2 column 2.' });
    expect(ordinary.status).toBe('resolved');
    expect(checked).toMatchObject({ status: 'resolved', unconfirmed: true });
    if (ordinary.status === 'resolved' && checked.status === 'resolved') {
      expect(checked.parts[0]!.mask.resolveWorkingMask()).toEqual(ordinary.parts[0]!.mask.resolveWorkingMask());
    }
  });

  it('keeps a complete lattice when a small unrelated detection is filtered out', async () => {
    const result = await doorScene(false, true).groundPartQuery('door', { kind: 'find', noun: 'door', count: 'one' },
      undefined, { goal: 'Paint the door in row 2 column 2.' });
    expect(result.status).toBe('resolved');
    if (result.status === 'resolved') expect(result.parts[0]!.mask.resolveWorkingMask()[100 * 240 + 100]).toBe(255);
  });

  it('orders the numbered lattice without indexing filtered detections', async () => {
    const result = await doorScene(false, true).groundPartQuery('door', { kind: 'find', noun: 'door', count: 'one' },
      undefined, { goal: 'Paint the third door.' });
    expect(result.status).toBe('resolved');
    if (result.status === 'resolved') expect(result.parts[0]!.mask.resolveWorkingMask()[40 * 240 + 170]).toBe(255);
  });

  it('keeps the ordinary all-match union when there are no measurable request attributes', async () => {
    const scene = doorScene(false);
    const result = await scene.groundPartQuery('doors', { kind: 'find', noun: 'door', count: 'all' },
      undefined, { goal: 'Brighten the door.' });
    expect(result.status).toBe('resolved');
    if (result.status === 'resolved') {
      const mask = result.parts[0]!.mask.resolveWorkingMask();
      expect(mask[40 * 240 + 40]).toBe(255);
      expect(mask[170 * 240 + 105]).toBe(255);
      expect(mask[170 * 240 + 170]).toBe(0);
      expect(result.unconfirmed).toBe(true);
      expect(scene.toPartAtlas().getGridCell?.(3, 3)).toBeTruthy();
    }
  });

  it('asks for a stated number among unregistered detections', async () => {
    const result = await doorScene(false).groundPartQuery('door', { kind: 'find', noun: 'door', count: 'one' },
      undefined, { goal: 'Paint door number 3.' });
    expect(result.status).toBe('ambiguous');
  });
});

it('finds a colored corner badge when its bounded mask includes white padding', async () => {
  const pixels = operationTestPhoto(true);
  const scene = buildTier0SceneModel({ pixels, nativeSize: pixels, documentRevision: 'blue badge' })!;
  const result = await scene.groundPartQuery('target', { kind: 'find', noun: 'blue badge', count: 'one' });
  expect(result.status).toBe('resolved');
  if (result.status === 'resolved') expect(result.parts[0]!.mask.resolveWorkingMask()[276 * pixels.width + 249]).toBeGreaterThan(0);
});

it('measures a coloured mark within a padded detector mask', async () => {
  const pixels = operationTestPhoto(true);
  const padded = new Uint8Array(pixels.width * pixels.height);
  for (let y = 250; y < 295; y++) padded.fill(255, y * pixels.width + 225, y * pixels.width + 318);
  const scene = buildTier0SceneModel({ pixels, nativeSize: pixels, documentRevision: 'padded-blue',
    tools: { segmentText: async () => [{ alpha: padded, width: pixels.width, height: pixels.height,
      score: 0.95, scoreKind: 'detector-confidence', label: 'badge' }] } })!;
  const result = await scene.groundPartQuery('target', { kind: 'find', noun: 'blue badge', count: 'one' });
  expect(result.status).toBe('resolved');
  if (result.status === 'resolved') expect(result.parts[0]!.provenance).toBe('tier1-sam');
});


it.each([
  { rgb: [140, 140, 140], description: 'neutral shadow', expected: 'resolved' },
  { rgb: [55, 95, 225], description: 'strong competing paint', expected: 'missing' },
] as const)('only withholds a white target for competing colour, with $description', async ({ rgb, expected }) => {
  const width = 64;
  const height = 64;
  const data = new Uint8Array(width * height * 4).fill(255);
  const alpha = new Uint8Array(width * height);
  for (let y = 12; y < 52; y++) {
    for (let x = 12; x < 52; x++) {
      const i = y * width + x;
      alpha[i] = 255;
      data.set(rgb, i * 4);
    }
  }
  const pixels = encodeGeneralImagePixels(width, height, data)!;
  const scene = buildTier0SceneModel({ pixels, nativeSize: pixels, documentRevision: 'colour',
    tools: { segmentText: async () => [{ alpha, width, height, score: 0.95, scoreKind: 'detector-confidence' }] } })!;
  const result = await scene.groundPartQuery('target', { kind: 'find', noun: 'white locker door', count: 'one' });
  expect(result.status).toBe(expected);
  if (result.status === 'resolved') {
    expect(result.unconfirmed).toBe(true);
    expect(result.parts[0]!.mask.resolveWorkingMask()).toEqual(alpha);
  } else {
    expect(scene.getPart('target')).toBeNull();
  }
});

it.each([
  { name: 'margin-mark:0', noun: 'caption', pixels: makeStudioPhoto({ marginCaption: true }).pixels, x: 78, y: 16 },
  { name: 'corner-mark:bottom-right', noun: 'sticker', pixels: operationTestPhoto(true), x: 267, y: 276 },
])('keeps high-frequency detail from restoring the removed $name through its alias', async ({ name, noun, pixels, x, y }) => {
  const size = { width: pixels.width, height: pixels.height };
  const working = { ...size, data: decodeGeneralImagePixels(pixels)! };
  const native = { width: size.width * 4, height: size.height * 4, data: new Uint8Array(working.data.length * 16) };
  for (let ny = 0; ny < native.height; ny++) {
    for (let nx = 0; nx < native.width; nx++) {
      const off = (Math.floor(ny / 4) * size.width + Math.floor(nx / 4)) * 4;
      const target = (ny * native.width + nx) * 4;
      native.data.set(working.data.subarray(off, off + 4), target);
      if (Math.abs(nx / 4 - x) < 4 && Math.abs(ny / 4 - y) < 3 && nx % 2) {
        native.data[target] = Math.min(255, native.data[target]! + 100);
        native.data[target + 1] = Math.min(255, native.data[target + 1]! + 100);
        native.data[target + 2] = Math.min(255, native.data[target + 2]! + 100);
      }
    }
  }
  const scene = buildTier0SceneModel({ pixels, nativeSize: native, documentRevision: name })!;
  expect(scene.getPart(name)).not.toBeNull();
  expect((await scene.groundPartQuery('ink', { kind: 'find', noun, count: 'one' })).status).toBe('resolved');
  const [alias] = await scene.ensurePart({
    kind: 'derive', name: 'ink-copy', partKind: 'mark', operation: 'union', sourceParts: ['ink'],
  });
  expect(alias).toBeDefined();
  const atlas = scene.toPartAtlas(native);
  for (const part of [name, 'ink', 'ink-copy']) {
    expect(atlas.getMarkCore!({ part }, 'working')?.[y * size.width + x]).toBe(255);
  }
  const program: LayerProgram = {
    programId: 'detached-detail', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [], reframe: null, post: [],
    intent: [{ id: 'intent', layerId: 'remove', say: 'Remove the mark.' }],
    pre: [{ id: 'remove', kind: 'patch', where: { part: 'ink-copy' }, detail: 'preserve-hf',
      source: { generative: { prompt: 'Remove the mark.', refs: [] } } }],
  };
  const execution = await executeLayerProgram({
    atlas, program, cache: createLayerRenderCache(), target: 'preview', workingSource: working, goal: 'Remove the mark.',
    resolveMatte: adaptResolveMatteForRunner(),
    runSource: (_source, crop) => ({ ...crop, data: crop.data.map((value, i) => i % 4 === 3 ? value : 245) }),
  });
  const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(execution).programSteps!).after.data;
  const at = (y * 4 * native.width + x * 4) * 4;
  expect(Math.abs(native.data[at]! - native.data[at + 4]!)).toBeGreaterThan(40);
  expect(kept[at]).toBe(245);
  expect(kept[at + 4]).toBe(245);
});
