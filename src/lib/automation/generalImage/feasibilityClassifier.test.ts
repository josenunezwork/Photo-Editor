import { expect, it } from 'vitest';
import { classifyPatchFeasibility, countPatchFeasibility, type PatchFeasibilityInput } from './feasibilityClassifier';
import type { PixelRect, Raster } from './layerProgramTypes';
import { encodeGeneralImagePixels } from './pixels';
import { analyzePartSurface, buildScenePartBounds, buildTier0SceneModel } from './sceneModel';
import { createScenePartMaskHandle } from './sceneModelBuilder';
import type { ScenePart } from './sceneModelTypes';

const inkRgb = [212, 28, 54] as const;
const roi = { x: 17, y: 19, width: 61, height: 45 };

function fixture(opacity: number, kind: ScenePart['kind'] = 'label', label = 'Serial plate', seed = 0,
  box: PixelRect = { x: 28, y: 28, width: 24, height: 17 }) {
  const size = { width: 96, height: 80 };
  const source: Raster = { ...size, data: new Uint8Array(size.width * size.height * 4) };
  const clean = source.data.slice();
  const matte = new Uint8Array(roi.width * roi.height).fill(255);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const at = (y * size.width + x) * 4;
    const metal = 75 + ((Math.floor((y + seed) / 5) % 5) * 29 + Math.floor(x / 6) % 4 * 11) % 136;
    const stamp = x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height && (x + 5 * y) % 7 < 2;
    const rgb = [metal - 40 * Number(stamp), metal + 3, metal + 10];
    clean.set([...rgb, 255], at);
    const inside = x >= roi.x && x < roi.x + roi.width && y >= roi.y && y < roi.y + roi.height;
    const composition = inside ? rgb.map((value, c) => Math.round(value * (1 - opacity) + inkRgb[c]! * opacity)) : rgb;
    source.data.set([...composition, 255], at);
  }
  const scene = buildTier0SceneModel({ pixels: encodeGeneralImagePixels(size.width, size.height, source.data)!,
    nativeSize: size, documentRevision: `fixture-${seed}` })!;
  const partAlpha = new Uint8Array(size.width * size.height);
  for (let y = box.y; y < box.y + box.height; y++) partAlpha.fill(255, y * size.width + box.x, y * size.width + box.x + box.width);
  const surface = analyzePartSurface({ ...size, data: clean }, partAlpha, box);
  scene.registerPart({ name: 'witness', kind, label, tier: 1, confidence: 0.95, scoreKind: 'predicted-iou',
    coverage: box.width * box.height / partAlpha.length, bounds: buildScenePartBounds(box, size, size),
    provenance: 'tier1-sam', surface, mask: createScenePartMaskHandle({ workingAlpha: partAlpha, working: size, native: size }) });
  return { sourceLongest: 2000, patch: { source, roi, matte, sceneModel: scene } } satisfies PatchFeasibilityInput;
}

it('detects at least 90% of planted fully opaque unique text plates using the source pixels', () => {
  const counts = { reached: 0, classP: 0, classE: 0, classH: 0 };
  for (let i = 0; i < 20; i++) {
    const input = fixture(i % 2 === 0 ? 1 : 0.97, 'label', 'Manufacturer plate', i);
    const before = input.patch.source.data.slice();
    const result = classifyPatchFeasibility(input);
    countPatchFeasibility(counts, result);
    if (result.feasibilityClass === 'needs-clean-source') {
      expect(result).toMatchObject({ reasonCode: 'occluded-text-plate', metrics: { occludedFraction: 1 } });
      expect(result.metrics.transmittance).toBeLessThan(0.12);
      expect(result.metrics.inkNullspaceSnr).toBeLessThan(2.5);
    }
    expect(input.patch.source.data).toEqual(before);
  }
  expect(counts.classH / counts.reached).toBeGreaterThanOrEqual(0.9);
  console.info(`Opaque unique plates reached=${counts.reached} classP=${counts.classP} classE=${counts.classE} classH=${counts.classH}`);
});

it.each([
  ['hardware', 'Door lock', 'occluded-lock-or-keypad'],
  ['product-subpart', 'Keypad', 'occluded-lock-or-keypad'],
  ['person', 'Face', 'occluded-face'],
] as const)('recognizes grounded identity detail in %s', (kind, label, reasonCode) => {
  expect(classifyPatchFeasibility(fixture(1, kind, label))).toMatchObject({ feasibilityClass: 'needs-clean-source', reasonCode });
});

it('holds an opaque patch only when it hides over 40% of a non-repeating complex product', () => {
  const big = { x: 0, y: 0, width: 96, height: 80 };
  const smaller = { x: 11, y: 10, width: 72, height: 64 };
  function product(box: PixelRect) {
    const input = fixture(1, 'product', 'Product', 0, box);
    const part = input.patch.sceneModel.getPart('witness')!;
    input.patch.sceneModel.registerPart({ ...part, surface: { ...part.surface, kind: 'textured',
      periodicity: { score: 0, axis: 'none', periodPx: null, isPeriodic: false } } });
    return classifyPatchFeasibility(input);
  }
  expect(product(big).feasibilityClass).toBe('plausible-surface');
  expect(product(smaller)).toMatchObject({ feasibilityClass: 'needs-clean-source', reasonCode: 'occluded-complex-product' });
});

it('preserves local options for translucent ink, registered donors and fitted hardware lattices', () => {
  const partial = fixture(0.7);
  expect(classifyPatchFeasibility(partial)).toMatchObject({ feasibilityClass: 'evidence-recoverable', reasonCode: 'through-ink' });
  const known = classifyPatchFeasibility({ ...partial, patch: { ...partial.patch, ink: { rgb: inkRgb, opacity: 0.7 } } });
  expect(known.metrics.transmittance).toBeCloseTo(0.3);
  const opaque = fixture(1);
  expect(classifyPatchFeasibility({ ...opaque, patch: { ...opaque.patch, hasRegisteredSiblingDonor: true } }))
    .toMatchObject({ feasibilityClass: 'evidence-recoverable', reasonCode: 'registered-donor' });
  expect(classifyPatchFeasibility({ ...opaque, patch: { ...opaque.patch, hasValidPeriodicHardwareLattice: true } }))
    .toMatchObject({ feasibilityClass: 'evidence-recoverable', reasonCode: 'hardware-lattice' });
});

it('abstains on missing scene evidence, protected holes, touching neighbours and the artwork itself', () => {
  const opaque = fixture(1);
  expect(classifyPatchFeasibility({ ...opaque, patch: { ...opaque.patch, sceneModel: null } }).feasibilityClass).toBe('plausible-surface');
  opaque.patch.matte[(30 - roi.y) * roi.width + 29 - roi.x] = 0;
  expect(classifyPatchFeasibility(opaque).feasibilityClass).toBe('plausible-surface');
  expect(classifyPatchFeasibility(fixture(1, 'label', 'Serial plate', 1, { x: 75, y: 25, width: 12, height: 18 }))
    .feasibilityClass).toBe('plausible-surface');
  const artwork = fixture(1, 'text', 'Overlay text plate');
  const part = artwork.patch.sceneModel.getPart('witness')!;
  artwork.patch.sceneModel.registerPart({ ...part, markCore: part.mask.resolveWorkingMask() });
  expect(classifyPatchFeasibility(artwork).feasibilityClass).toBe('plausible-surface');
});

it('uses native source size and strict enlargement boundaries', () => {
  expect(classifyPatchFeasibility({ sourceLongest: 399, enlargement: 2.51 }))
    .toMatchObject({ feasibilityClass: 'needs-clean-source', reasonCode: 'source-too-small' });
  expect(classifyPatchFeasibility({ sourceLongest: 400, enlargement: 3 }).feasibilityClass).toBe('plausible-surface');
  expect(classifyPatchFeasibility({ sourceLongest: 399, enlargement: 2.5 }).feasibilityClass).toBe('plausible-surface');
});

it('bounds sampling on an ordinary 12 MP working buffer', () => {
  const source = { width: 4000, height: 3000, data: new Uint8Array(4000 * 3000 * 4).fill(255) };
  const roi = { x: 100, y: 100, width: 3800, height: 2800 };
  const matte = new Uint8Array(roi.width * roi.height).fill(255);
  for (let y = roi.y; y < roi.y + roi.height; y++) {
    for (let x = roi.x; x < roi.x + roi.width; x++) source.data.set([...inkRgb, 255], (y * source.width + x) * 4);
  }
  const request = { sourceLongest: 4000, patch: { source, matte, roi, ink: { rgb: inkRgb, opacity: 1 } } };
  expect(classifyPatchFeasibility(request).metrics).toMatchObject({ transmittance: 0, inkNullspaceSnr: 0 });
  const times = Array.from({ length: 9 }, () => {
    const start = performance.now();
    classifyPatchFeasibility(request);
    return performance.now() - start;
  }).sort((a, b) => a - b);
  expect(times[4]).toBeLessThan(25);
  console.info(`12 MP feasibility median=${times[4]!.toFixed(2)}ms max=${times.at(-1)!.toFixed(2)}ms`);
});
