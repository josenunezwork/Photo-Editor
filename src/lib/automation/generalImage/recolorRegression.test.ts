import { describe, expect, it } from 'vitest';
import { resolveProductReviewRegion } from './productReviewRegion';
import { extractAutoHardwareMask } from './sceneModelAnalysis';
import { renderLayerSource } from './sources/layerSourceComposite';
import type { Layer, PartAtlas, ResolvedMatte, RgbCrop } from './layerProgramTypes';

const width = 128;
const height = 96;
const roi = { x: 0, y: 0, width, height };
const goal = 'Recolour the locker from charcoal to warm tan.';
const layer: Extract<Layer, { kind: 'patch' }> = {
  id: 'paint', kind: 'patch', where: { part: 'product' },
  source: { op: 'recolor-surface', params: { red: 18, green: 24, blue: 70 } },
  detail: 'none',
};
const alpha = new Uint8Array(width * height).fill(255);
const matte: ResolvedMatte = { roi, alpha, band: new Uint8Array(alpha.length), reliable: true, edge: 'bounded' };
const atlas: PartAtlas = {
  workingSize: roi, nativeSize: roi, getMask: () => alpha, isReliable: () => true,
  listParts: () => [], listPicks: () => [],
};
const crop = (): RgbCrop => {
  const data = new Uint8Array(alpha.length * 4);
  for (let i = 0; i < alpha.length; i++) data.set([66, 88, 119, 255], i * 4);
  return { ...roi, roi, data };
};

describe('named paint recolour regressions', () => {
  it('measures against the requested warm tan instead of the planner RGB', () => {
    const region = resolveProductReviewRegion(layer, atlas, crop(), matte, [], goal);
    expect(region?.target).toEqual([210, 180, 140]);
  });

  it('reaches the named-swatch solver on a matte with an authored edge', async () => {
    const image = crop();
    const scoped = alpha.slice();
    scoped.fill(0, 0, width * 8);
    const stage = { raster: image, atlas, grid: 'working' as const, frame: null, goal };
    const outcome = await renderLayerSource(layer.source, image, { ...matte, alpha: scoped }, stage,
      () => image, image, 'none');
    expect(outcome.changedPixels).toBeGreaterThan(0);
    expect(outcome.nativeReplay?.kind).toBe('recolor');
    expect(outcome.raster.data.slice(0, width * 8 * 4)).toEqual(image.data.slice(0, width * 8 * 4));
  });

  it('distinguishes closed metal and plastic fittings from a gradual paint crease', () => {
    const image = crop();
    const placed = [
      { x: 20, y: 10, w: 12, h: 12, rgb: [168, 122, 55, 255] },
      { x: 20, y: 30, w: 12, h: 12, rgb: [123, 73, 40, 255] },
      { x: 20, y: 50, w: 12, h: 12, rgb: [35, 35, 35, 255] },
      { x: 0, y: 70, w: 7, h: 15, rgb: [135, 130, 125, 255] },
    ];
    for (const { x, y, w, h, rgb } of placed) {
      for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
        image.data.set(rgb, (row * width + col) * 4);
      }
    }
    for (let y = 0; y < height; y++) for (let x = 73; x <= 107; x++) {
      const shade = 0.13 + Math.abs(x - 90) * 0.05;
      image.data.set([66 * shade, 88 * shade, 119 * shade, 255], (y * width + x) * 4);
    }
    const hardware = Reflect.apply(extractAutoHardwareMask, undefined, [image, alpha, 'material']) as Uint8Array | null;
    expect(hardware?.[48 * width + 90]).toBe(0);
    for (const { x, y, w, h } of placed) {
      expect(hardware?.[(y + h / 2 | 0) * width + (x + w / 2 | 0)]).toBe(255);
    }
  });

  it('does not protect a modest neutral bevel highlight as a separate fitting', () => {
    const image = crop();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const shade = x >= 32 && x <= 47 && y >= 30 && y <= 37 ? 171 : 138;
      image.data.set([shade, shade, shade, 255], (y * width + x) * 4);
    }
    const hardware = extractAutoHardwareMask(image, alpha, 'material');
    expect(hardware?.[34 * width + 35] ?? 0).toBe(0);
  });

  it('follows paint chroma across sharp relief and preserves contrasting or compact metal', () => {
    const image = crop();
    for (let p = 0; p < image.data.length; p += 4) image.data.set([158, 153, 148, 255], p);
    const draw = (x: number, y: number, w: number, h: number, rgb: readonly number[]) => {
      for (let row = y; row < y + h; row++) {
        for (let col = x; col < x + w; col++) image.data.set(rgb, (row * width + col) * 4);
      }
    };
    draw(24, 17, 67, 2, [103, 97, 93, 255]); // Shadowed louver.
    draw(14, 28, 2, 50, [232, 227, 222, 255]); // Highlight on painted relief.
    draw(25, 48, 11, 12, [33, 33, 33, 255]); // Compact, dark fitting.
    draw(43, 50, 58, 3, [141, 88, 37, 255]); // Contrasting metallic trim.
    draw(0, 28, 2, 50, [232, 227, 222, 255]); // Adjacent paint on one side only.
    const hardware = extractAutoHardwareMask(image, alpha, 'material');
    const sample = (x: number, y: number) => hardware?.[y * width + x] ?? 0;
    expect(sample(55, 17)).toBe(0);
    expect(sample(14, 48)).toBe(0);
    expect(sample(30, 54)).toBe(255);
    expect(sample(63, 51)).toBe(255);
    expect(sample(0, 48)).toBe(255);
  });

  it('recolours a jagged paint shadow and retains compact hardware and bright glints', () => {
    const image = crop();
    for (let p = 0; p < image.data.length; p += 4) image.data.set([128, 125, 122, 255], p);
    const jagged = [[0, 0], [0, 1], [1, 1], [2, 1], [2, 2], [2, 3], [3, 3]] as const;
    for (const [x, y] of jagged) {
      image.data.set([81, 78, 75, 255], ((y + 20) * width + x + 22) * 4);
      image.data.set([225, 225, 225, 255], ((y + 20) * width + x + 42) * 4);
    }
    for (let y = 20; y < 23; y++) for (let x = 61; x < 63; x++) {
      image.data.set([81, 78, 75, 255], (y * width + x) * 4);
    }
    const hardware = extractAutoHardwareMask(image, alpha, 'material');
    expect(hardware?.[20 * width + 22]).toBe(0);
    expect(hardware?.[20 * width + 42]).toBe(255);
    expect(hardware?.[20 * width + 61]).toBe(255);
  });
});

it('recolours a groove at preview and native Keep while preserving adjacent and protected pixels', async () => {
  const nativeSize = { width: width * 2 + 1, height: height * 2 + 1 };
  const groove = (w: number, h: number, x: number, y: number) =>
    x >= Math.floor(w / 5) && y >= Math.floor(h * 0.55) && y < Math.floor(h * 0.57);
  const fitting = (w: number, h: number, x: number, y: number) =>
    x >= Math.floor(w * 0.28) && x < Math.floor(w * 0.36)
    && y >= Math.floor(h * 0.28) && y < Math.floor(h * 0.39);
  const make = (size: typeof nativeSize) => {
    const data = new Uint8Array(size.width * size.height * 4);
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
      const rgb = groove(size.width, size.height, x, y) ? [103, 97, 93, 255]
        : fitting(size.width, size.height, x, y) ? [33, 33, 33, 255] : [158, 153, 148, 255];
      data.set(rgb, (y * size.width + x) * 4);
    }
    return { ...size, data };
  };
  const working = make(roi);
  const native = make(nativeSize);
  const ref = (id: string, w: number, h: number, x: number, y: number) => {
    if (id === 'product') return x < Math.floor(w / 2) ? 255 : 0;
    if (id === 'label') return x >= 9 && x < 15 && y >= 12 && y < 20 ? 255 : 0;
    if (id === 'exclusion') return x < Math.floor(w / 4) && groove(w, h, x, y) ? 255 : 0;
    return w === nativeSize.width && x === 80 && y === Math.floor(h * 0.55) ? 255 : 0;
  };
  const scopedAtlas: PartAtlas = {
    ...atlas, nativeSize,
    getMask(part, grid, region) {
      if (!('part' in part)) return null;
      const size = grid === 'working' ? roi : nativeSize;
      const rect = region ?? { ...size, x: 0, y: 0 };
      return Uint8Array.from({ length: rect.width * rect.height }, (_, i) => ref(part.part, size.width, size.height,
        rect.x + i % rect.width, rect.y + Math.floor(i / rect.width)));
    },
    listPartMeta: () => (['label', 'person'] as const).map(id => ({
      id, kind: id, label: id, reliable: true, coverage: 0.01,
      dominantRgb: [66, 88, 119], box: { left: 800, top: 1100, right: 1500, bottom: 1900 },
    })),
  };
  const { executeLayerProgram, createLayerRenderCache } = await import('./layerProgramRunner');
  const { buildLayerProgramOperationRaster, renderLayerProgramPublication } = await import('./layerProgramKeep');
  const { adaptResolveMatteForRunner } = await import('@/automationRuntime/generalImage/layerProgramFlow');
  const draft = await executeLayerProgram({
    program: { programId: 'recolor-protection', sourceSha256: 'a'.repeat(64),
      pre: [{ ...layer, protect: { part: 'exclusion' } }], post: [],
      queries: [], reframe: null, intent: [], attempts: [], steerEpoch: 0 },
    target: 'preview', goal, workingSource: working, atlas: scopedAtlas, cache: createLayerRenderCache(),
    resolveMatte: adaptResolveMatteForRunner(), runSource: () => { throw Error('Named recolour must reach the device solver.'); },
  });
  const steps = buildLayerProgramOperationRaster(draft).programSteps!;
  expect(draft.retainedPatches[0]?.nativeReplay?.kind).toBe('recolor');
  expect(renderLayerProgramPublication(working, steps).after.data).toEqual(draft.raster.data);
  const kept = renderLayerProgramPublication(native, steps).after;
  for (const [before, after] of [[working, draft.raster], [native, kept]]) {
    let outside = 0, protectedPixels = 0, painted = 0, groovePaint = 0;
    for (let i = 0; i < before!.width * before!.height; i++) {
      const w = before!.width, h = before!.height, x = i % w, y = Math.floor(i / w), p = i * 4;
      if ([0, 1, 2, 3].every(c => before!.data[p + c] === after!.data[p + c])) continue;
      if (!ref('product', w, h, x, y)) outside++;
      if (ref('label', w, h, x, y) || ref('person', w, h, x, y)
        || ref('exclusion', w, h, x, y) || fitting(w, h, x, y)) protectedPixels++;
      if (groove(w, h, x, y)) groovePaint++;
      painted++;
    }
    expect({ outside, protectedPixels }).toEqual({ outside: 0, protectedPixels: 0 });
    expect(painted).toBeGreaterThan(100);
    expect(groovePaint).toBeGreaterThan(10);
  }
});

it('fits a mixed edge inside the authorised mask without painting its neighbour', async () => {
  const { encodeLinear, SRGB8_TO_LINEAR } = await import('@/lib/marketplace/color');
  const im = crop(), mask = new Uint8Array(alpha.length);
  const backdrop = [230, 240, 245], paint = [60, 75, 85];
  const mix = (front: readonly number[], back: readonly number[]) => front.map((v, i) => encodeLinear(
    0.55 * SRGB8_TO_LINEAR[v]! + 0.45 * SRGB8_TO_LINEAR[back[i]!]!,
  ));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    mask[i] = x < 24 ? 0 : 255;
    im.data.set([...(x < 24 ? backdrop : x === 24 ? mix(paint, backdrop) : paint), 255], i * 4);
  }
  const stage = { raster: im, atlas, grid: 'working' as const, frame: null, goal };
  const bound = { ...matte, alpha: mask };
  const common = { red: 18, green: 24, blue: 70, protectHardware: false };
  const render = (unmixEdges: boolean) => renderLayerSource({
    op: 'recolor-surface', params: { ...common, unmixEdges },
  }, im, bound, stage, () => im, im, 'none');
  const [refined, raw] = await Promise.all([render(true), render(false)]);
  const expected = mix([210, 180, 140], backdrop);
  const p = (48 * width + 24) * 4;
  const error = (data: Uint8Array) => expected.reduce((sum, c, i) => sum + Math.abs(data[p + i]! - c), 0);
  expect(error(refined.raster.data)).toBeLessThan(error(raw.raster.data));
  expect(refined.raster.data.slice(p - 4, p)).toEqual(im.data.slice(p - 4, p));
});
