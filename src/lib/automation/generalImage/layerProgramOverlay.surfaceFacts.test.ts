import { describe, expect, it } from 'vitest';
import { buildWirePartsFromSceneModel, wirePartSurfaceFacts } from './layerProgramOverlay';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import type { SceneSurfaceDescriptor } from './sceneModelTypes';

// tl4-surfacestats: each wire part carries the scene model's own measured luma / rgb (and periodic / reflective only when
// set), so the planner can set tone deltas from numbers instead of guessing.

/** A bright plain backdrop (~220) with a dark product (~55 mean) of 4 px vertical slats (35 / 75 alternating every 4 px). */
function darkSlatsOnBrightBackdrop(width = 160, height = 160): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const inside = x >= 40 && x < 120 && y >= 30 && y < 130;
      const v = inside ? (Math.floor(x / 4) % 2 === 0 ? 35 : 75) : 220;
      data[o] = inside ? v + 4 : v; data[o + 1] = v; data[o + 2] = inside ? v - 4 : v; data[o + 3] = 255;
    }
  }
  return data;
}

describe('wire part surface facts', () => {
  it('serialises luma, rgb and periodic for a dark slatted product and luma/rgb only for a bright plain backdrop', () => {
    const width = 160;
    const height = 160;
    const pixels = encodeGeneralImagePixels(width, height, darkSlatsOnBrightBackdrop(width, height))!;
    const sceneModel = buildTier0SceneModel({ pixels, nativeSize: { width, height }, documentRevision: 'surface-facts' })!;
    const wire = buildWirePartsFromSceneModel(sceneModel);
    let compared = 0;
    for (const part of wire) {
      const scenePart = sceneModel.getPartByPick(part.pick!)!;
      const surface = scenePart.surface;
      console.info(`[surface-facts] ${part.id} kind=${part.kind} surface=${surface.kind} meanLuma=${surface.meanLuma} rgb=${surface.dominantRgb.join(',')} periodic=${surface.periodicity.isPeriodic} wire=${JSON.stringify({ luma: part.luma, rgb: part.rgb, periodic: part.periodic, reflective: part.reflective })}`);
      expect(part.luma).toBe(Math.round(surface.meanLuma));
      expect(part.rgb).toEqual(surface.dominantRgb);
      expect(part.periodic === true).toBe(surface.periodicity.isPeriodic);
      expect(part.reflective === true).toBe(surface.reflectivity.isReflective);
      if (part.periodic === undefined) expect(Object.hasOwn(part, 'periodic')).toBe(false);
      if (part.reflective === undefined) expect(Object.hasOwn(part, 'reflective')).toBe(false);
      compared += 1;
    }
    expect(compared).toBeGreaterThanOrEqual(2);
    const product = wire.find(part => part.kind === 'product')!;
    const backdrop = wire.find(part => part.kind === 'backdrop')!;
    expect(product.luma).toBeGreaterThanOrEqual(45);
    expect(product.luma).toBeLessThanOrEqual(65);
    expect(product.periodic).toBe(true);
    expect(backdrop.luma).toBeGreaterThanOrEqual(212);
    expect(backdrop.luma).toBeLessThanOrEqual(228);
    expect(Object.hasOwn(backdrop, 'periodic')).toBe(false);
    expect(Object.hasOwn(backdrop, 'reflective')).toBe(false);
  });

  it('gives printed and see-through parts, and transparent surfaces, no facts', () => {
    const surface: SceneSurfaceDescriptor = {
      kind: 'periodic', flatness: 0.2, textureEnergy: 0.4,
      periodicity: { score: 0.9, axis: 'horizontal', periodPx: 8, isPeriodic: true },
      reflectivity: { score: 0.5, specularFraction: 0.05, isReflective: true },
      dominantRgb: [60.4, 50.6, 40], meanLuma: 54.5, chromaMean: 10, isNeutral: true,
    };
    expect(wirePartSurfaceFacts('product', surface)).toEqual({ luma: 55, rgb: [60, 51, 40], periodic: true, reflective: true });
    for (const kind of ['text', 'mark', 'label', 'logo', 'interior-hole', 'glass-pane']) expect(wirePartSurfaceFacts(kind, surface)).toEqual({});
    expect(wirePartSurfaceFacts('product', { ...surface, kind: 'transparent' })).toEqual({});
    expect(Object.keys(wirePartSurfaceFacts('backdrop', {
      ...surface, kind: 'flat',
      periodicity: { ...surface.periodicity, isPeriodic: false }, reflectivity: { ...surface.reflectivity, isReflective: false },
    }))).toEqual(['luma', 'rgb']);
  });
});
