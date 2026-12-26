import { describe, expect, it } from 'vitest';

import {
  buildAddLightPlan,
  createInitialLamp,
} from '@/lib/light/addLightPlan';
import {
  analyzePhotoForLight,
  computeLampMasks,
  computeLampMasksAsync,
  lampExposureStops,
  LightFieldCancelledError,
} from '@/lib/light/lightField';
import {
  addedLightEditLocks,
  addedLightEditRefusalReason,
  findAddedLightGroup,
} from '@/lib/shell/addLightState';
import { assembleGimpshopProject, createGimpshopArchive, readGimpshopManifest } from '@/lib/project/gimpshop';
import { limitedUnzipSync } from '@/lib/platform/archiveLimits';
import { MANIFEST_PATH } from '@/lib/project/projectArchiveLayout';
import { createAddedLightContent, parseAddedLight, type AddedLightLamp } from '@/model/AddedLight';
import { createBlankDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';

function srgbToLin(byte: number): number {
  const s = byte / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

describe('Add Light photographic physics & persistence', () => {
  it('keeps blacks anchored, prevents highlight blowout even with 3 overlapping lamps, and preserves color ratios', () => {
    const w = 128;
    const h = 64;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const off = (y * w + x) * 4;
        // Row 0..31: neutral tone ramp 0..255; Row 32..63: saturated crimson ramp.
        const v = Math.round((x / (w - 1)) * 255);
        if (y < 32) {
          rgba[off] = v;
          rgba[off + 1] = v;
          rgba[off + 2] = v;
        } else {
          rgba[off] = v;
          rgba[off + 1] = Math.round(v * 0.12);
          rgba[off + 2] = Math.round(v * 0.12);
        }
        rgba[off + 3] = 255;
      }
    }

    const analysis = analyzePhotoForLight(rgba, w, h);
    const lamps: AddedLightLamp[] = [
      { id: 'l1', x: 0.5, y: 0.5, strength: 100, size: 70, warmth: 0, softness: 65 },
      { id: 'l2', x: 0.5, y: 0.5, strength: 100, size: 70, warmth: 0, softness: 65 },
      { id: 'l3', x: 0.5, y: 0.5, strength: 100, size: 70, warmth: 0, softness: 65 },
    ];
    const { alpha8ByLampId } = computeLampMasks({
      analysis,
      lamps,
      targetWidth: w,
      targetHeight: h,
      sourceRgba: rgba,
    });

    // Simulate exact linear-light sequential compositing across all 3 lamps on the neutral ramp (y = 16).
    const outNeutral: number[] = [];
    for (let x = 0; x < w; x += 1) {
      let lin = srgbToLin(rgba[(16 * w + x) * 4]!);
      for (const lamp of lamps) {
        const mask = alpha8ByLampId.get(lamp.id)![16 * w + x]! / 255;
        const gain = 2 ** lampExposureStops(lamp.strength);
        lin = lin * (1 - mask) + lin * gain * mask;
      }
      outNeutral.push(lin);
    }

    // Pure black stays pure black (zero gray veil).
    expect(outNeutral[0]).toBe(0);
    // Dark shadow lifts significantly.
    expect(outNeutral[32]!).toBeGreaterThan(srgbToLin(rgba[(16 * w + 32) * 4]!) * 2.0);
    // Bright highlights never clip above 1.0 and stay monotonically non-decreasing (allowing 1 LSB dither tolerance).
    expect(outNeutral[w - 2]!).toBeLessThanOrEqual(1.0);
    expect(outNeutral[w - 1]!).toBeLessThanOrEqual(1.005);
    for (let x = 2; x < w; x += 1) {
      expect(outNeutral[x]!).toBeGreaterThanOrEqual(outNeutral[x - 2]! - 0.015);
    }

    // Saturated crimson pixel at x=96, y=48 keeps exact linear R/G ratio and never clips R above 1.0.
    const idx = 48 * w + 96;
    let r = srgbToLin(rgba[idx * 4]!);
    let g = srgbToLin(rgba[idx * 4 + 1]!);
    const ratioBefore = r / Math.max(g, 1e-6);
    for (const lamp of lamps) {
      const mask = alpha8ByLampId.get(lamp.id)![idx]! / 255;
      const gain = 2 ** lampExposureStops(lamp.strength);
      r = r * (1 - mask) + r * gain * mask;
      g = g * (1 - mask) + g * gain * mask;
    }
    expect(r).toBeLessThanOrEqual(1.005);
    expect(r / Math.max(g, 1e-6)).toBeCloseTo(ratioBefore, 3);
  });

  it('gives lamp-facing shaded surfaces more light than turned-away surfaces, and leaves flat areas neutral', async () => {
    const w = 160;
    const h = 160;
    const sphere = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const dx = (x - 80) / 48;
        const dy = (y - 80) / 48;
        const r2 = dx * dx + dy * dy;
        const lum = r2 < 1 ? 0.25 + 0.50 * Math.sqrt(1 - r2) : 0.25;
        const v = Math.round(lum * 255);
        const off = (y * w + x) * 4;
        sphere[off] = v;
        sphere[off + 1] = v;
        sphere[off + 2] = v;
        sphere[off + 3] = 255;
      }
    }

    const analysis = analyzePhotoForLight(sphere, w, h);
    const rightSlopeX = Math.floor(analysis.width * 0.65);
    const leftSlopeX = Math.floor(analysis.width * 0.35);
    const midY = Math.floor(analysis.height * 0.5);
    expect(analysis.reliefX[midY * analysis.width + rightSlopeX]!).toBeGreaterThan(0.15);
    expect(analysis.reliefX[midY * analysis.width + leftSlopeX]!).toBeLessThan(-0.15);

    // Cooperative async path produces byte-identical masks and respects cooperative cancellation.
    const lamp = createInitialLamp({ x: 0.72, y: 0.45 }, 'lamp-async');
    const syncMasks = computeLampMasks({ analysis, lamps: [lamp], targetWidth: w, targetHeight: h, sourceRgba: sphere });
    const asyncMasks = await computeLampMasksAsync({
      analysis,
      lamps: [lamp],
      targetWidth: w,
      targetHeight: h,
      sourceRgba: sphere,
      yieldSlice: () => Promise.resolve(),
    });
    expect(asyncMasks.alpha8ByLampId.get(lamp.id)).toEqual(syncMasks.alpha8ByLampId.get(lamp.id));
    await expect(computeLampMasksAsync({
      analysis,
      lamps: [lamp],
      targetWidth: w,
      targetHeight: h,
      sourceRgba: sphere,
      isCancelled: () => true,
      yieldSlice: () => Promise.resolve(),
    })).rejects.toBeInstanceOf(LightFieldCancelledError);

    // On a flat uniform wall, relief must stay zero (unsure -> leave it out).
    const flat = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < flat.length; i += 4) {
      flat[i] = 128;
      flat[i + 1] = 128;
      flat[i + 2] = 128;
      flat[i + 3] = 255;
    }
    const flatAnalysis = analyzePhotoForLight(flat, w, h);
    let maxAbsRelief = 0;
    for (let i = 0; i < flatAnalysis.reliefX.length; i += 1) {
      maxAbsRelief = Math.max(maxAbsRelief, Math.abs(flatAnalysis.reliefX[i]!), Math.abs(flatAnalysis.reliefY[i]!));
    }
    expect(maxAbsRelief).toBeLessThan(1e-4);
  });

  it('persists editable lamps in .gimpshop archives without breaking older files, enforces locks, restores hidden group visibility, and preserves non-lamp children', async () => {
    const doc = createBlankDocument(32, 24, 'Lamp Test');
    const topLayer = createRasterLayer({ id: 'top-photo', name: 'Top', width: 32, height: 24 });
    const baseDoc = { ...doc, layers: [...doc.layers, topLayer], activeLayerId: doc.layers[0]!.id };

    const lamp1 = createInitialLamp({ x: 0.3, y: 0.4 }, 'lamp-1');
    const lamp2: AddedLightLamp = { id: 'lamp-2', x: 0.72, y: 0.61, strength: 60, size: 48, warmth: -25, softness: 80 };
    const masks = new Map<string, Uint8Array>([
      [lamp1.id, new Uint8Array(32 * 24).fill(120)],
      [lamp2.id, new Uint8Array(32 * 24).fill(90)],
    ]);

    const firstPlan = buildAddLightPlan({
      document: baseDoc,
      lamps: [lamp1, lamp2],
      alpha8ByLampId: masks,
      maskWidth: 32,
      maskHeight: 24,
    });

    const foundFromGroup = findAddedLightGroup(firstPlan.after, firstPlan.groupId);
    const foundFromChild = findAddedLightGroup(firstPlan.after, firstPlan.masks[0]!.layerId);
    expect(foundFromGroup?.id).toBe(firstPlan.groupId);
    expect(foundFromChild?.id).toBe(firstPlan.groupId);
    expect(foundFromGroup?.addedLight?.lamps).toHaveLength(2);

    // Round-trip through .gimpshop archive.
    const blankRgba = new Uint8Array(32 * 24 * 4).fill(255);
    const archive = await createGimpshopArchive({
      document: firstPlan.after,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: 32, height: 24, data: blankRgba }),
      readMaskPixels: () => ({ width: 32, height: 24, data: blankRgba }),
      encodePixels: async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    });
    const unzipped = limitedUnzipSync(archive, 'test');
    const manifest = readGimpshopManifest(unzipped[MANIFEST_PATH]);
    const parsed = await assembleGimpshopProject(manifest, unzipped);
    const reopenedGroup = parsed.document.layers.find((layer) => layer.id === firstPlan.groupId);
    expect(reopenedGroup?.addedLight).toEqual(createAddedLightContent([lamp1, lamp2]));

    // Older files without `addedLight` parse with `addedLight === undefined`.
    const plainGroup = createGroupLayer({ id: 'old-group', name: 'Old Group', width: 32, height: 24 });
    const legacyDoc = { ...doc, layers: [...doc.layers, plainGroup] };
    const legacyArchive = await createGimpshopArchive({
      document: legacyDoc,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: 32, height: 24, data: blankRgba }),
      readMaskPixels: () => ({ width: 32, height: 24, data: blankRgba }),
      encodePixels: async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    });
    const legacyUnzipped = limitedUnzipSync(legacyArchive, 'legacy');
    const legacyParsed = await assembleGimpshopProject(readGimpshopManifest(legacyUnzipped[MANIFEST_PATH]), legacyUnzipped);
    expect(legacyParsed.document.layers.find((l) => l.id === 'old-group')?.addedLight).toBeUndefined();
    expect(parseAddedLight({ version: 99, lamps: [] })).toBeUndefined();

    // Locks on the group itself, a locked parent group, or a locked lamp child refuse Edit Light.
    const lockedGroupDoc = {
      ...firstPlan.after,
      layers: firstPlan.after.layers.map((l) => (l.id === firstPlan.groupId ? { ...l, locked: true } : l)),
    };
    const lockedGroup = lockedGroupDoc.layers.find((l) => l.id === firstPlan.groupId)!;
    expect(addedLightEditLocks(lockedGroupDoc, lockedGroup).map((l) => l.id)).toEqual([firstPlan.groupId]);
    expect(addedLightEditRefusalReason(lockedGroupDoc, lockedGroup)).toContain('locked');

    const lockedChildId = firstPlan.masks[0]!.layerId;
    const lockedChildDoc = {
      ...firstPlan.after,
      layers: firstPlan.after.layers.map((l) => (l.id === lockedChildId ? { ...l, locked: true } : l)),
    };
    expect(addedLightEditLocks(lockedChildDoc, foundFromGroup!).map((l) => l.id)).toEqual([lockedChildId]);
    expect(addedLightEditRefusalReason(lockedChildDoc, foundFromGroup!)).toContain('locked');

    // Hidden ancestor group refuses Edit Light, while hiding the Add Light group itself stays editable and turns visible on re-edit.
    const hiddenParent = createGroupLayer({ id: 'outer-hidden', name: 'Outer', width: 32, height: 24, visible: false });
    const nestedHiddenDoc = {
      ...firstPlan.after,
      layers: [
        hiddenParent,
        ...firstPlan.after.layers.map((l) => (l.id === firstPlan.groupId ? { ...l, parentId: hiddenParent.id } : l)),
      ],
    };
    expect(addedLightEditRefusalReason(nestedHiddenDoc, nestedHiddenDoc.layers.find((l) => l.id === firstPlan.groupId)!)).toContain('Outer');

    const customRasterChild = createRasterLayer({
      id: 'user-raster-inside',
      name: 'Notes',
      width: 32,
      height: 24,
      parentId: firstPlan.groupId,
    });
    const hiddenSelfDoc = {
      ...firstPlan.after,
      layers: [
        ...firstPlan.after.layers.map((l) => (l.id === firstPlan.groupId ? { ...l, visible: false } : l)),
        customRasterChild,
      ],
    };
    expect(addedLightEditRefusalReason(hiddenSelfDoc, hiddenSelfDoc.layers.find((l) => l.id === firstPlan.groupId)!)).toBeUndefined();

    // Re-editing restores visibility on the hidden group, updates lamps, and keeps the user's raster child intact.
    const movedLamp: AddedLightLamp = { ...lamp1, x: 0.62, y: 0.35, strength: 55, warmth: 30 };
    const editPlan = buildAddLightPlan({
      document: hiddenSelfDoc,
      lamps: [movedLamp],
      alpha8ByLampId: new Map([[movedLamp.id, new Uint8Array(32 * 24).fill(100)]]),
      maskWidth: 32,
      maskHeight: 24,
      existingGroupId: firstPlan.groupId,
    });
    expect(editPlan.groupId).toBe(firstPlan.groupId);
    const editedGroup = editPlan.after.layers.find((layer) => layer.id === firstPlan.groupId);
    expect(editedGroup?.visible).toBe(true);
    expect(editedGroup?.addedLight?.lamps).toEqual([movedLamp]);
    expect(editPlan.after.layers.filter((l) => l.parentId === firstPlan.groupId && l.type === 'adjustment')).toHaveLength(1);
    expect(editPlan.after.layers.some((l) => l.id === customRasterChild.id && l.parentId === firstPlan.groupId)).toBe(true);
  });
});
