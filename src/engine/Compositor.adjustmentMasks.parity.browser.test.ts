import { startModuleBrowser } from '@/test/moduleBrowser';
import { type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const cases = ['whole-stack', 'endpoints', 'overlapping-order', 'global-changes', 'transparent-alpha',
  'absent-versus-zero', 'mask-state', 'asymmetric-mask-grid', 'selection', 'selection-independent', 'clipping', 'blend-if', 'existing-group'] as const;
type Case = typeof cases[number];

/** Native final-stack mixing qualification, not Creative Partner admission or spatial protection proof. */
async function runFixture(page: Page, fallback: boolean, scenario: Case) {
  return page.evaluate(async input => {
    const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
    const blend = await (0, eval)('import("/src/engine/blendReference.ts")') as typeof import('./blendReference');
    const selections = await (0, eval)('import("/src/model/Selection.ts")') as typeof import('@/model/Selection');
    const areas = await (0, eval)('import("/src/model/AdjustmentArea.ts")') as typeof import('@/model/AdjustmentArea');
    type Layer = import('@/model/Layer').Layer;
    type Effect = import('@/model/AdjustmentNode').AdjustmentNode;
    const width = 9, height = 5, count = width * height;
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    document.body.appendChild(canvas);
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    const extension = gl.getExtension.bind(gl);
    if (input.fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
    const renderer = new engine.Compositor(canvas);
    let checkedChannels = 0, exactChannels = 0, maxStorageSteps = 0;
    const assert = (condition: boolean, reason: string) => { if (!condition) throw new Error(reason); };
    const equal = (actual: number[], expected: number[], label: string) => {
      assert(actual.length === expected.length, `${label}: dimensions`);
      actual.forEach((value, index) => assert(value === expected[index], `${label}: channel ${index}: ${value} != ${expected[index]}`));
      exactChannels += actual.length;
    };
    const different = (left: number[], right: number[], label: string) => {
      assert(left.some((value, index) => Math.abs(value - right[index]) > (input.fallback ? 2 / 255 : 0.004)), `${label}: fixture must distinguish results`);
    };
    const read = (entries: Layer[], selection: import('@/model/Selection').Selection | null = null) => {
      const model = docs.createDocument({ id: 'masked-native', name: 'Masked adjustment native qualification', width, height, layers: entries });
      model.selection = selection;
      renderer.invalidate();
      const snapshot = renderer.captureCreativeNativeSnapshot(model);
      if (!snapshot) throw new Error('Native snapshot unavailable');
      assert(snapshot.storage === (input.fallback ? 'rgba8' : 'rgba16f-float32'), 'Actual native storage backend');
      return Array.from(snapshot.data, value => input.fallback ? value / 255 : value);
    };
    const exposure = (id: string, value: number, blackLevel = 0): Effect => ({ id, type: 'exposure', params: { exposure: value, blackLevel }, enabled: true });
    const temperature = (id: string, value: number): Effect => ({ id, type: 'color-temperature', params: { temperature: value, tint: 0.04 }, enabled: true });
    const stack = [exposure('local-exposure', 0.8, 0.035), temperature('local-temperature', -0.36)];
    const raster = layers.createRasterLayer({ id: 'source', name: 'Original pixels', width, height });
    const pixels = Uint8Array.from({ length: count * 4 }, (_, index) => index % 4 === 3
      ? (input.scenario === 'transparent-alpha' ? [0, 1, 32, 127, 254, 255][Math.floor(index / 4) % 6] : 255)
      : 19 + (index * 37) % 215);
    renderer.uploadPixelsToLayer(raster.id, width, height, pixels);
    const patterns = [
      Array.from({ length: count }, (_, index) => [0, 1, 32 / 255, 96 / 255, 192 / 255, 1, 0][(index * 3 + Math.floor(index / width)) % 7]),
      Array.from({ length: count }, (_, index) => [128 / 255, 0, 1, 64 / 255, 224 / 255][(index + Math.floor(index / width)) % 5]),
      Array.from({ length: count }, (_, index) => [1, 160 / 255, 48 / 255, 0, 208 / 255, 80 / 255][(index * 5) % 6]),
    ];
    const adjustment = (id: string, effects = stack, mask: number[] | null = patterns[0], opacity = 1): Layer => {
      const layer = layers.createAdjustmentLayer({ id, name: id, width, height, effects: structuredClone(effects), opacity });
      if (mask) {
        layer.hasMask = true;
        renderer.createMask(layer, 1);
        renderer.resources.uploadMaskData(id, width, height, Float32Array.from(mask));
      }
      return layer;
    };
    /** The same layer with its adjustments made inside `selection`. */
    const inArea = (layer: Layer, selection: import('@/model/Selection').Selection): Layer => {
      const stamped = areas.stampAdjustmentAreas({ layers: [layer], width, height, selection }, layer, layer.effects);
      if (!stamped.ok) throw new Error(stamped.message);
      return { ...layer, effects: stamped.nodes };
    };
    // The oracle reads the native *unmasked completed stack*, then mixes its channels on the CPU.
    // Fractional samples allow one destination storage step (half-float ULP or RGBA8 LSB), covering
    // storage rounding and GLSL/JS arithmetic only. Exactly 0/1 coverage must be bit-identical.
    const checkMix = (actual: number[], base: number[], adjusted: number[], coverage: number[], label: string) => {
      for (let index = 0; index < actual.length; index++) {
        const weight = coverage[Math.floor(index / 4)];
        const expected = weight === 0 ? base[index] : weight === 1 ? adjusted[index]
          : base[index] * (1 - weight) + adjusted[index] * weight;
        if (weight === 0 || weight === 1) {
          assert(actual[index] === expected, `${label}: exact endpoint ${index}: ${actual[index]} != ${expected}`);
          exactChannels++;
        } else {
          const magnitude = Math.max(Math.abs(expected), Math.abs(actual[index]));
          const step = input.fallback ? 1 / 255 : 2 ** Math.max(-24, Math.floor(Math.log2(magnitude || 2 ** -24)) - 10);
          const steps = Math.abs(actual[index] - expected) / step;
          maxStorageSteps = Math.max(maxStorageSteps, steps);
          assert(Number.isFinite(steps) && steps <= 1.001, `${label}: channel ${index}: ${actual[index]} != ${expected}, ${steps} storage steps`);
        }
        checkedChannels++;
      }
    };
    const checkLayer = (prefix: Layer[], layer: Layer, coverage = patterns[0]) => {
      const base = read(prefix);
      const full = read([...prefix, { ...layer, hasMask: false, opacity: 1 }]);
      const actual = read([...prefix, layer]);
      checkMix(actual, base, full, coverage.map(value => value * layer.opacity), layer.id);
      return actual;
    };
    try {
      assert(renderer.deepColorReadbackSupported() === !input.fallback, 'Actual framebuffer precision');
      if (input.scenario === 'whole-stack') {
        const layer = adjustment('two-effect-region', [...stack, { ...temperature('disabled', 0.9), enabled: false }], patterns[0], 0.73);
        layer.effects[0].opacity = 0.61;
        const actual = checkLayer([raster], layer);
        // Splitting the effects into individually masked layers is the incorrect per-effect interpretation.
        const wrong = layer.effects.filter(effect => effect.enabled).map((effect, index) => adjustment(`wrong-${index}`, [effect], patterns[0], 0.73));
        different(actual, read([raster, ...wrong]), 'Mask once after whole stack');
      } else if (input.scenario === 'endpoints') {
        const base = read([raster]);
        const layer = adjustment('endpoints');
        const full = read([raster, { ...layer, hasMask: false }]);
        for (const value of [0, 1]) {
          renderer.resources.uploadMaskData(layer.id, width, height, new Float32Array(count).fill(value));
          equal(read([raster, layer]), value === 0 ? base : full, `All-${value} native endpoint`);
        }
        layer.opacity = 0;
        equal(read([raster, layer]), base, 'Zero layer opacity');
      } else if (input.scenario === 'overlapping-order' || input.scenario === 'global-changes') {
        const local = [adjustment('region-a', stack, patterns[0]),
          adjustment('region-b', [temperature('warm', 0.65), exposure('darken', -0.45)], patterns[1]),
          adjustment('region-c', [exposure('lighten', 0.35, 0.08), temperature('cool', -0.2)], patterns[2])];
        const global = adjustment('global', [exposure('global-exposure', 0.25)], null);
        const forward: Layer[] = [raster, global];
        for (let index = 0; index < local.length; index++) { checkLayer(forward, local[index], patterns[index]); forward.push(local[index]); }
        const first = read(forward);
        if (input.scenario === 'overlapping-order') {
          different(first, read([raster, global, ...local.slice().reverse()]), 'Overlapping region order must not commute');
        } else {
          global.effects = [exposure('global-exposure', -0.6)];
          const changed: Layer[] = [raster, global];
          for (let index = 0; index < local.length; index++) { checkLayer(changed, local[index], patterns[index]); changed.push(local[index]); }
          different(first, read(changed), 'Global change must reach every later local stack');
        }
      } else if (input.scenario === 'transparent-alpha') {
        const base = read([raster]);
        const actual = checkLayer([raster], adjustment('alpha-preserving', stack));
        equal(actual.filter((_, index) => index % 4 === 3), base.filter((_, index) => index % 4 === 3), 'Exposure/temperature preserve native alpha');
        assert(base.some((value, index) => index % 4 === 3 && value > 0 && value < 1), 'Fractional alpha fixture');
      } else if (input.scenario === 'absent-versus-zero') {
        const hdr = adjustment('hdr-prefix', [exposure('hdr', 1.5, 0.2)], null);
        const prefix = [raster, hdr];
        const base = read(prefix);
        if (!input.fallback) {
          assert(base.some((value, index) => index % 4 !== 3 && value < 0), 'Negative native source present');
          assert(base.some((value, index) => index % 4 !== 3 && value > 1), 'HDR native source present');
        }
        const zero = adjustment('explicit-zero', [{ ...temperature('zero', 0), params: { temperature: 0, tint: 0 } }]);
        const full = read([...prefix, { ...zero, hasMask: false }]);
        if (!input.fallback) different(base, full, 'Explicit zero clamps native HDR unlike absent operation');
        checkLayer(prefix, zero);
        renderer.resources.uploadMaskData(zero.id, width, height, new Float32Array(count));
        equal(read([...prefix, zero]), base, 'Zero mask preserves negative/HDR channels exactly');
        renderer.resources.uploadMaskData(zero.id, width, height, new Float32Array(count).fill(1));
        equal(read([...prefix, zero]), full, 'Full mask retains explicit-zero semantics exactly');
        equal(read([...prefix, { ...zero, effects: [] }]), base, 'Absent stack remains absent');
      } else if (input.scenario === 'mask-state') {
        const masked = adjustment('stateful');
        const full = read([raster, { ...masked, hasMask: false }]);
        different(checkLayer([raster], masked), full, 'Enabled mask changes native output');
        equal(read([raster, { ...masked, maskEnabled: false }]), full, 'Disabled mask resets sampler flag');
        checkLayer([raster], masked);
        equal(read([raster, { ...masked, hasMask: false }]), full, 'Absent model mask resets sampler flag');
        checkLayer([raster], masked);
        renderer.resources.setMask(masked.id, undefined);
        equal(read([raster, masked]), full, 'Missing mask resource follows ordinary native unmasked fallback');
      } else if (input.scenario === 'asymmetric-mask-grid') {
        const layer = adjustment('document-space-mask');
        const grid = [0, 64 / 255, 1, 192 / 255, 32 / 255, 128 / 255];
        renderer.resources.uploadMaskData(layer.id, 3, 2, Float32Array.from(grid));
        // Reused resources can arrive with a transformed draw's linear filter. Resetting it
        // must precede sampler binding or Texture.setFilter can overwrite the backdrop unit.
        renderer.resources.getMask(layer.id)!.setFilter(gl.LINEAR);
        const sampled = Array.from({ length: count }, (_, index) => {
          const x = index % width, y = Math.floor(index / width);
          return grid[Math.floor((y + 0.5) * 2 / height) * 3 + Math.floor((x + 0.5) * 3 / width)];
        });
        checkLayer([raster], layer, sampled);
      } else if (input.scenario === 'selection') {
        const selected = selections.createSelectionFromMask(width, height, Float32Array.from(patterns[1]));
        const alternate = selections.createSelectionFromMask(width, height, Float32Array.from(patterns[2]));
        const whole = adjustment('area-and-layer-mask');
        const layer = inArea(whole, selected);
        const actual = checkLayer([raster], layer);
        different(actual, read([raster, whole]), 'The area an adjustment was made in still limits the native effect stack');
        // Whatever is selected now changes no pixel.
        for (const live of [selected, alternate]) equal(read([raster, layer], live), actual, 'The live selection leaves a recorded area alone');
        // Each effect is mixed by the area with what lay under that effect.
        const base = read([raster]);
        for (const effect of stack) {
          const one = adjustment(`one-${effect.type}`, [effect], null);
          checkMix(read([raster, inArea(one, selected)]), base, read([raster, one]), patterns[1], `Area of one ${effect.type}`);
        }
        // An area clips each effect. It is not silently repurposed as the final layer mask.
        different(read([raster, { ...layer, hasMask: false }]), read([raster, adjustment('incorrect-final-area', stack, patterns[1])]), 'Area remains per-effect');
      } else if (input.scenario === 'selection-independent') {
        const selected = selections.createSelectionFromMask(width, height, Float32Array.from(patterns[1], value => value >= 0.5 ? 1 : 0));
        const alternate = selections.createSelectionFromMask(width, height, Float32Array.from(selected.data, value => 1 - value));
        const before = Array.from(selected.data);
        const covers = [
          Array.from(selected.data, value => 1 - value),
          Array.from(selected.data, (value, index) => value * patterns[0][index]),
          new Array<number>(count).fill(1),
        ];
        for (const [index, coverage] of covers.entries()) {
          const layer = adjustment(`independent-${index}`, stack, coverage);
          layer.adjustmentSelection = 'ignore';
          const withoutSelection = read([raster, layer]);
          equal(read([raster, layer], selected), withoutSelection, 'Independent masked adjustment ignores current selection');
          equal(read([raster, layer], alternate), withoutSelection, 'Independent masked adjustment survives selection change');
          different(withoutSelection, read([raster]), 'Independent mask retains visible effect');
          const unmarked = { ...layer, adjustmentSelection: undefined };
          for (const live of [selected, alternate]) equal(read([raster, unmarked], live), withoutSelection, 'An unmarked adjustment ignores the live selection too');
          // The mask is the exact opposite of the area here, so together they leave nothing to change.
          if (index === 0) equal(read([raster, inArea(unmarked, selected)]), read([raster]), 'An area opposite to the mask changes no pixel');
        }
        equal(Array.from(selected.data), before, 'Source document selection is unchanged');
      } else if (input.scenario === 'clipping') {
        const upper = layers.createRasterLayer({ id: 'clip-base', name: 'Clipping base', width, height, opacity: 0.67 });
        renderer.uploadPixelsToLayer(upper.id, width, height, Uint8Array.from(pixels, (value, index) => index % 4 === 3 ? [0, 64, 192, 255][Math.floor(index / 4) % 4] : value));
        const binary = patterns[0].map(value => value >= 0.5 ? 1 : 0);
        const layer = adjustment('clipped-adjustment', stack, binary);
        layer.clipToBelow = true; layer.adjustmentScope = 'clipping-base';
        const base = read([raster, upper]);
        const full = read([raster, upper, { ...layer, hasMask: false }]);
        checkMix(read([raster, upper, layer]), base, full, binary, 'Clipping base coverage remains independent');
        different(full, base, 'Clipped adjustment has visible coverage');
      } else if (input.scenario === 'blend-if') {
        const layer = adjustment('blend-if-mask', stack, patterns[0], 0.81);
        const thisStops = [0, 30 / 255, 190 / 255, 1] as const, underStops = [0, 40 / 255, 210 / 255, 1] as const;
        layer.blendIf = { channel: 'red', thisLayer: { blackFull: 0, blackFade: 30, whiteFade: 190, whiteFull: 255 },
          underlying: { blackFull: 0, blackFade: 40, whiteFade: 210, whiteFull: 255 } };
        const base = read([raster]);
        const adjusted = read([raster, { ...layer, hasMask: false, blendIf: undefined, opacity: 1 }]);
        const coverage = patterns[0].map((mask, index) => mask * layer.opacity * blend.blendIfFactorReference(1, thisStops, underStops,
          [base[index * 4], base[index * 4 + 1], base[index * 4 + 2]],
          [adjusted[index * 4], adjusted[index * 4 + 1], adjusted[index * 4 + 2]]));
        checkMix(read([raster, layer]), base, adjusted, coverage, 'Mask multiplied with native Blend If and opacity');
      } else {
        const group = layers.createGroupLayer({ id: 'original-group', name: 'Original group', width, height, blendMode: 'normal', opacity: 0.82 });
        group.effects = [exposure('group-exposure', 0.3)];
        raster.parentId = group.id;
        raster.effects = [{ ...temperature('existing-disabled', 0.7), enabled: false }, exposure('existing', -0.2)];
        const original = JSON.stringify([group, raster]);
        const layer = adjustment('over-existing-group');
        checkLayer([group, raster], layer);
        assert(JSON.stringify([group, raster]) === original, 'Existing group and unowned effects preserved');
      }
      assert(gl.getError() === gl.NO_ERROR, 'No native GL error');
      return { float: renderer.deepColorReadbackSupported(), checkedChannels, exactChannels, maxStorageSteps };
    } finally { renderer.dispose(); canvas.remove(); }
  }, { fallback, scenario });
}

describe('Compositor native adjustment layer masks', () => {
  let browser: Browser;
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    browser = host.browser;
  }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);
  for (const fallback of [false, true]) for (const scenario of cases) {
    it(`${scenario} in actual ${fallback ? 'RGBA8' : 'RGBA16F'} storage`, async () => {
      const page = await browser.newPage();
      try {
        await page.goto(host.url);
        const result = await runFixture(page, fallback, scenario);
        expect(result.float).toBe(!fallback);
        expect(result.checkedChannels + result.exactChannels).toBeGreaterThan(0);
        expect(result.maxStorageSteps).toBeLessThanOrEqual(1.001);
      } finally { await page.close(); }
    }, 60_000);
  }
});
