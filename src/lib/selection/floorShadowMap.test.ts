import { beforeEach, describe, expect, it, vi } from 'vitest';
import { planDocumentGeometryResources, transformDocumentGeometryResourceBundle } from '@/engine/documentGeometryResources';
import { RAW_TEXTURE_SNAPSHOT_ORIGIN, RAW_TEXTURE_SNAPSHOT_VERSION } from '@/engine/gl/rawTextureSnapshot';
import { materializeDocumentGeometryPlan, planDocumentGeometry, type DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { floorShadowParams, moveFloorShadow, readFloorShadow, type FloorShadowGrid } from './floorShadowMap';

const WIDTH = 640, HEIGHT = 420;
/** A shadow off centre both ways and lopsided itself, so that a map turned, mirrored or transposed the wrong way misses it. */
const shadow = Uint8Array.from({ length: WIDTH * HEIGHT }, (_, i) => {
  const lobe = (x: number, y: number, rx: number, ry: number) => Math.exp(-((((i % WIDTH) - x) / rx) ** 2 + ((Math.floor(i / WIDTH) - y) / ry) ** 2));
  const value = Math.max(200 * lobe(430, 310, 60, 22), 140 * lobe(540, 340, 16, 9));
  return value < 3 ? 0 : Math.round(value);
});
const map = floorShadowParams(WIDTH, HEIGHT, shadow)!;
const fill = (params: AdjustmentNode['params']): AdjustmentNode => ({ id: 'fill', type: 'color-fill', enabled: true, params: { color: '#ffffff', opacity: 1, subjectSafeMask: true, ...params } });

/** What the fill reads from its map at a point of the document, 0 to 1 from its top left. */
function strengthAt({ width, height, strength, place: [a, b, c, d, e, f] }: FloorShadowGrid, u: number, v: number): number {
  const x = Math.max(0, Math.min(width - 1, (a! * u + b! * v + c!) * width - 0.5)), y = Math.max(0, Math.min(height - 1, (d! * u + e! * v + f!) * height - 0.5));
  const left = Math.min(width - 2, Math.floor(x)), top = Math.min(height - 2, Math.floor(y)), fx = x - left, fy = y - top, i = top * width + left;
  return (strength[i]! * (1 - fx) + strength[i + 1]! * fx) * (1 - fy) + (strength[i + width]! * (1 - fx) + strength[i + width + 1]! * fx) * fy;
}

/** Whether the map says shadow wherever `mask` does, and nothing well clear of it. */
function expectOnShadow(params: AdjustmentNode['params'], mask: ArrayLike<number>, width: number, height: number): void {
  const grid = readFloorShadow(params)!;
  let short = 0, stray = 0, shaded = 0;
  for (let y = 0; y < height; y += 3) for (let x = 0; x < width; x += 3) {
    const value = mask[y * width + x]!, told = strengthAt(grid, (x + 0.5) / width, (y + 0.5) / height);
    if (value > 0) { shaded += 1; if (told < value - 3) short += 1; }
    const clear = [-0.04, 0, 0.04].every(dy => [-0.04, 0, 0.04].every(dx => !((mask[Math.round(y + dy * height) * width + Math.max(0, Math.min(width - 1, Math.round(x + dx * width)))] ?? 0) > 0)));
    if (clear && told > 0) stray += 1;
  }
  expect(shaded).toBeGreaterThan(50);
  expect([short, stray]).toEqual([0, 0]);
}

describe('the map of a floor shadow', () => {
  it('is never weaker than the shadow, nothing well clear of it, and small', () => {
    expectOnShadow(map, shadow, WIDTH, HEIGHT);
    expect(map.floorShadow.length).toBeLessThan(6000);
    expect(floorShadowParams(WIDTH, HEIGHT, new Uint8Array(WIDTH * HEIGHT))).toBeNull();
  });

  it('covers a shadow that reaches the edge of a long, thin photo', () => {
    const edge = Uint8Array.from({ length: 2400 * 90 }, (_, i) => i % 2400 > 2300 && i >= 2400 * 80 ? 90 : 0);
    expect(strengthAt(readFloorShadow(floorShadowParams(2400, 90, edge)!)!, 0.999, 0.99)).toBeGreaterThan(85);
  });

  it.each([
    ['no map', {}], ['a map without its place', { floorShadow: map.floorShadow }], ['a short place', { ...map, floorShadowPlace: [1, 0, 0] }],
    ['a place that is not a number', { ...map, floorShadowPlace: [1, 0, 0, 0, NaN, 0] }], ['the wrong size', { ...map, floorShadow: map.floorShadow.replace(/^\d+/, '7') }],
    ['no size', { ...map, floorShadow: map.floorShadow.split(':')[1]! }], ['a size beyond any map', { ...map, floorShadow: `999x999:${'A'.repeat(1330668)}` }],
    ['cut data', { ...map, floorShadow: map.floorShadow.slice(0, -4) }], ['data that is not base64', { ...map, floorShadow: `${map.floorShadow.slice(0, -4)}*!*!` }], ['the wrong kind', { ...map, floorShadow: true }],
  ] as [string, AdjustmentNode['params']][])('is not read from %s', (_, params) => { expect(readFloorShadow(params)).toBeNull(); });

  it('leaves effects without a map as the very same list', () => {
    const effects = [fill({})];
    expect(moveFloorShadow(effects, point => ({ x: point.x + 4, y: point.y }), { w: 10, h: 10 }, { w: 14, h: 10 })).toBe(effects);
  });
});

describe('a fill whose document changes shape', () => {
  beforeEach(() => useEditorStore.getState().setDocument(null));

  const kept = (params: AdjustmentNode['params']): Document => createDocument({ id: 'kept', name: 'Kept', width: WIDTH, height: HEIGHT, activeLayerId: 'fill-layer', layers: [
    createRasterLayer({ id: 'photo', name: 'Photo', width: WIDTH, height: HEIGHT }),
    { ...createAdjustmentLayer({ id: 'fill-layer', name: 'Fill', width: WIDTH, height: HEIGHT, effects: [fill(params)] }), hasMask: true },
  ] });
  const paramsOf = (document: Document | null) => document!.layers[1]!.effects[0]!.params;

  /** The mask as the app itself moves it: one value a pixel, first row at the top. */
  function movedMask(plan: Extract<ReturnType<typeof planDocumentGeometry>, { kind: 'planned' }>): { mask: Uint8Array; width: number; height: number } {
    const work = planDocumentGeometryResources(plan), bare = { version: RAW_TEXTURE_SNAPSHOT_VERSION, width: WIDTH, height: HEIGHT, origin: RAW_TEXTURE_SNAPSHOT_ORIGIN };
    const colour = () => ({ ...bare, role: 'resource-color' as const, storage: 'rgba16f-float32' as const, data: new Float32Array(WIDTH * HEIGHT * 4) });
    const stored = () => {
      const data = new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
      for (let i = 0; i < shadow.length; i += 1) data.fill(shadow[i]!, ((HEIGHT - 1 - Math.floor(i / WIDTH)) * WIDTH + i % WIDTH) * 4, ((HEIGHT - 1 - Math.floor(i / WIDTH)) * WIDTH + i % WIDTH) * 4 + 3);
      return { ...bare, role: 'resource-mask' as const, storage: 'rgba8' as const, data };
    };
    const entries = work.beforePlan.map(entry => ({ layerId: entry.layerId, source: entry.source ? colour() : null, mask: entry.mask ? stored() : null }));
    const byteLength = entries.reduce((sum, entry) => sum + (entry.source?.data.byteLength ?? 0) + (entry.mask?.data.byteLength ?? 0), 0);
    const { width, height, data } = transformDocumentGeometryResourceBundle(work, { entries, byteLength }, 2 ** 29).entries.find(entry => entry.layerId === 'fill-layer')!.mask!;
    return { width, height, mask: Uint8Array.from({ length: width * height }, (_, i) => data[((height - 1 - Math.floor(i / width)) * width + i % width) * 4]!) };
  }

  it.each([
    { kind: 'crop', x: 210, y: 120, width: 380, height: 280 },
    { kind: 'crop', x: 290, y: 130, width: 280, height: 280, outputSquarePixels: 500 },
    { kind: 'rotate-90-cw' }, { kind: 'rotate-90-ccw' }, { kind: 'rotate-180' }, { kind: 'flip-horizontal' }, { kind: 'flip-vertical' },
    { kind: 'scale-image', width: 320, height: 210 }, { kind: 'scale-image', width: 500, height: 700 },
    { kind: 'resize-canvas', width: 900, height: 500, anchor: 'top-left' }, { kind: 'resize-canvas', width: 600, height: 520, anchor: 'bottom-right' },
  ] as DocumentGeometryOperation[])('keeps its map on its mask, and back through Undo and Redo: $kind $width $height $outputSquarePixels', operation => {
    const store = useEditorStore.getState;
    store().setDocument(kept(map));
    const before = store().document!, plan = planDocumentGeometry(before, operation);
    if (plan.kind !== 'planned') throw new Error('Expected a geometry plan');
    const after = materializeDocumentGeometryPlan(plan, before)!, token = store().acquireDocumentIsolation(before.id, { mode: 'strict' });
    store().commitCompletedDocumentResourceCommand('Geometry', before, after, vi.fn(), vi.fn(), undefined, 0, { isolationToken: token, fitViewportOnSizeChange: true });
    const published = store().document;
    store().releaseDocumentIsolation(token, () => store().document === published);
    const moved = movedMask(plan);
    expectOnShadow(paramsOf(store().document), moved.mask, moved.width, moved.height);
    const changed = structuredClone(paramsOf(store().document));
    store().undo();
    expect(paramsOf(store().document)).toEqual(fill(map).params);
    expectOnShadow(paramsOf(store().document), shadow, WIDTH, HEIGHT);
    store().redo();
    expect(paramsOf(store().document)).toEqual(changed);
  });

  it('stays on its shadow through one change after another', () => {
    let document = kept(map);
    for (const operation of [{ kind: 'rotate-90-cw' }, { kind: 'crop', x: 20, y: 200, width: 300, height: 420 }, { kind: 'scale-image', width: 450, height: 420 }, { kind: 'flip-vertical' }, { kind: 'scale-image', width: 300, height: 420 }] as DocumentGeometryOperation[]) {
      const plan = planDocumentGeometry(document, operation);
      if (plan.kind !== 'planned') throw new Error('Expected a geometry plan');
      document = plan.after;
    }
    // The darkest point, (430, 310), turned to (110, 430), cut to (90, 230), and flipped to (90, 190).
    expect(strengthAt(readFloorShadow(paramsOf(document))!, 90.5 / 300, 190.5 / 420)).toBeGreaterThan(195);
    expect(strengthAt(readFloorShadow(paramsOf(document))!, 90.5 / 300, 230.5 / 420)).toBeLessThan(195);
  });

  it('adds nothing to a fill that has no map', () => {
    const before = kept({}), plan = planDocumentGeometry(before, { kind: 'rotate-90-cw' });
    if (plan.kind !== 'planned') throw new Error('Expected a geometry plan');
    expect(plan.after.layers[1]!.effects).toBe(before.layers[1]!.effects);
  });
});
