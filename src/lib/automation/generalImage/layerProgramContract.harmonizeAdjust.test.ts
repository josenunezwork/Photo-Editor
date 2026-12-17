import { describe, expect, it } from 'vitest';
import { srgb8ToLab } from '@/lib/marketplace/color';
import {
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  layerProgramOfferedOperations,
  LAYER_PROGRAM_ADJUST_OPS,
  parseLayer,
  parseLayerProgram,
  parseSource,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import type { Layer, LayerProgram, Raster } from './layerProgramTypes';

const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 }, working: { width: 1000, height: 800 }, backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 }, tilt: null, corners: [], logoReference: false, upscale: false,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Pasted box', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true },
    { id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
  ],
};
const plan: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };

/** Every adjust op name the schema admits: string enums that list or sit beside the exposure op. */
function adjustSchemaOps(compact: boolean): string[] {
  const ops = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    const record = node as Record<string, unknown>;
    const anyOf = record.anyOf;
    if (Array.isArray(anyOf)) {
      const types = anyOf.map(item => ((item as { properties?: { type?: { enum?: unknown[] } } }).properties?.type?.enum ?? [])[0]);
      if (types.includes('exposure')) for (const type of types) ops.add(String(type));
    }
    const enumValues = (record.properties as { type?: { enum?: unknown[] } } | undefined)?.type?.enum;
    if (Array.isArray(enumValues) && enumValues.includes('exposure')) for (const value of enumValues) ops.add(String(value));
    Object.values(record).forEach(walk);
  };
  walk(generalImageLayerProgramSchema(plan, false, compact));
  expect(ops.has('exposure')).toBe(true);
  return [...ops];
}

const adjust = (type: string, params: Record<string, unknown>): unknown =>
  ({ id: `a-${type}`, kind: 'adjust', where: { part: 'whole-photo' }, node: { type, params } });

/** One row per colour: 4 px of each, opaque. */
function swatches(colours: readonly (readonly [number, number, number])[]): Raster {
  const width = 4 * colours.length, height = 2;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...colours[Math.floor(x / 4)]!, 255], (y * width + x) * 4);
  return { width, height, data };
}
const at = (raster: Raster, index: number) => Array.from(raster.data.subarray(index * 16, index * 16 + 3));
function render(layer: Layer, raster: Raster): Raster {
  if (layer.kind !== 'adjust') throw new Error('not an adjust layer');
  return applyAdjustmentNodeToRaster(raster, { x: 0, y: 0, width: raster.width, height: raster.height }, null, layer.node);
}

describe('workhorse adjust ops with flat planner scalars', () => {
  it('compiles levels into the editor levels map and lifts a dull sweep', () => {
    const layer = parseLayer(adjust('levels', { blackPoint: null, midtone: null, whitePoint: 0.85 }))!;
    expect(layer).not.toBeNull();
    const node = layer.kind === 'adjust' ? layer.node : null;
    expect((node!.params.levels as { value: { highInput: number } }).value.highInput).toBe(0.85);
    const out = render(layer, swatches([[215, 215, 215], [20, 20, 20]]));
    expect(at(out, 0)[0]).toBeGreaterThanOrEqual(250);
    expect(at(out, 1)[0]).toBeLessThanOrEqual(24);
    // midtone > 1 brightens the midtones, as the planner guidance says.
    const mid = render(parseLayer(adjust('levels', { midtone: 1.6 }))!, swatches([[128, 128, 128]]));
    expect(at(mid, 0)[0]).toBeGreaterThan(140);
  });

  it('compiles hue-saturation onto one range and leaves other hues alone', () => {
    const layer = parseLayer(adjust('hue-saturation', { range: 'yellows', hue: null, saturation: -0.8, lightness: null }))!;
    const node = layer.kind === 'adjust' ? layer.node : null;
    expect(node!.params.saturation).toEqual([0, 0, -0.8, 0, 0, 0, 0]);
    const before = swatches([[220, 200, 40], [40, 80, 220]]);
    const out = render(layer, before);
    const chroma = (rgb: number[]) => { const lab = srgb8ToLab(rgb[0]!, rgb[1]!, rgb[2]!); return Math.hypot(lab.a, lab.b); };
    expect(chroma(at(out, 0))).toBeLessThan(chroma(at(before, 0)) * 0.5);
    expect(at(out, 1)).toEqual(at(before, 1));
    // No range means the master range.
    const all = parseLayer(adjust('hue-saturation', { saturation: -0.5 }))!;
    expect(all.kind === 'adjust' && all.node.params.saturation).toEqual([-0.5, 0, 0, 0, 0, 0, 0]);
  });

  it('compiles color-balance temperature and tint per tonal zone', () => {
    const layer = parseLayer(adjust('color-balance', { shadowsTemp: -0.4, shadowsTint: 0.2 }))!;
    const node = layer.kind === 'adjust' ? layer.node : null;
    expect(node!.params).toEqual({ cyanRed: [-0.4, 0, 0], magentaGreen: [-0.2, 0, 0], yellowBlue: [0.4, 0, 0], preserveLuminosity: true });
    const before = swatches([[50, 50, 50], [250, 250, 250]]);
    const out = render(layer, before);
    const [r, , b] = at(out, 0);
    expect(b! - r!).toBeGreaterThan(8); // shadows cooled
    expect(at(out, 1)).toEqual(at(before, 1)); // highlights untouched
  });

  it('re-parses a compiled program to the same nodes, so saved and echoed programs stay valid', () => {
    const program: LayerProgram = parseLayerProgram({
      programId: 'p', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [],
      pre: [
        adjust('levels', { blackPoint: 0.05, midtone: 1.2, whitePoint: 0.9 }),
        adjust('hue-saturation', { range: 'blues', hue: 0.1, saturation: 0.2, lightness: -0.1 }),
        adjust('color-balance', { midtonesTemp: 0.3, highlightsTint: -0.2 }),
      ],
    })!;
    expect(program).not.toBeNull();
    const again = parseLayerProgram(JSON.parse(JSON.stringify(program)));
    expect(again).toEqual(program);
    // A compiled node with a malformed array is refused rather than read as defaults.
    expect(parseLayer(adjust('hue-saturation', { hue: [0, 0], saturation: [0, 0, 0, 0, 0, 0, 0], lightness: [0, 0, 0, 0, 0, 0, 0] }))).toBeNull();
    expect(parseLayer(adjust('levels', { blackPoint: 0.6 }))).toBeNull();
    expect(parseLayer(adjust('hue-saturation', { range: 'oranges' }))).toBeNull();
  });

  it('drops the artistic ops from the schema while saved programs that use them still parse', () => {
    for (const op of ['sepia', 'posterize', 'threshold', 'invert-perceptual']) {
      expect(LAYER_PROGRAM_ADJUST_OPS as readonly string[]).not.toContain(op);
      for (const compact of [false, true]) {
        expect(adjustSchemaOps(compact)).not.toContain(op);
      }
    }
    expect(parseLayer(adjust('posterize', { levels: 6 }))).not.toBeNull();
    expect(parseLayer(adjust('invert-perceptual', {}))).not.toBeNull();
    for (const op of ['levels', 'hue-saturation', 'color-balance']) {
      for (const compact of [false, true]) expect(adjustSchemaOps(compact)).toContain(op);
    }
  });
});

describe('op:harmonize-appearance on the LayerProgram wire', () => {
  const harmonize = (params: unknown) => parseSource({ op: 'harmonize-appearance', params });

  it('parses its mode and strength and refuses anything else', () => {
    expect(harmonize({ mode: 'wb-and-tone', strength: 0.75 })).toEqual({ op: 'harmonize-appearance', params: { mode: 'wb-and-tone', strength: 0.75 } });
    expect(harmonize({ mode: 'directional-relight', strength: 1 })).not.toBeNull();
    expect(harmonize({ mode: 'patch-match', strength: 0.75 })).toBeNull();
    expect(harmonize({ mode: 'wb-and-tone', strength: 0 })).toBeNull();
    expect(harmonize({ mode: 'wb-and-tone', strength: 1.5 })).toBeNull();
    expect(harmonize({ mode: 'wb-and-tone' })).toBeNull();
  });

  it('is offered only when the turn asks for it and is never written over the whole photo', () => {
    const offered = (harmonizeOffer?: boolean) =>
      layerProgramOfferedOperations(plan, { compression: false, glare: false, ...(harmonizeOffer === undefined ? {} : { harmonize: harmonizeOffer }) });
    expect(offered()).not.toContain('harmonize-appearance');
    expect(offered(false)).not.toContain('harmonize-appearance');
    expect(offered(true)).toContain('harmonize-appearance');
    expect(offered(true)).not.toContain('adjust-tone-colour');
    const reply = (where: unknown) => ({
      kind: 'layer-program-plan', intent: [{ id: 'i', say: 'Match the pasted box to the room light.', layerId: 'h' }], queries: [],
      pre: [{ id: 'h', kind: 'patch', where, source: { op: 'harmonize-appearance', params: { mode: 'wb-and-tone', strength: 0.75 } }, detail: 'none' }],
      reframe: null, post: [], summary: 'Match the pasted box to the room light.',
    });
    expect(generalImageLayerProgramReplyAllowed(reply({ pick: 1 }), plan, false)).toBe(true);
    expect(generalImageLayerProgramReplyAllowed(reply({ part: 'whole-photo' }), plan, false)).toBe(false);
    // whole-photo itself is a known part: the same layer as a glare repair is admitted.
    const glare = reply({ part: 'whole-photo' });
    const glareReply = { ...glare, pre: [{ ...glare.pre[0]!, source: { op: 'repair-glare', params: {} } }] };
    expect(generalImageLayerProgramReplyAllowed(glareReply, plan, false)).toBe(true);
  });
});
