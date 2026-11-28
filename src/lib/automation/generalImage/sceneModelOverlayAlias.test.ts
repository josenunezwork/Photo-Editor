import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import type { SceneModelTools } from './sceneModelTypes';

const width = 200;
const height = 200;

function maskRect(x: number, y: number, w: number, h: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let row = y; row < y + h; row++) mask.fill(255, row * width + x, row * width + x + w);
  return mask;
}

const top = maskRect(20, 30, 30, 10);
const bottom = maskRect(20, 140, 30, 10);
const raw = (alpha: Uint8Array, score = 0.95) => ({ width, height, alpha, score, scoreKind: 'detector-confidence' as const });

function scene(tools: SceneModelTools = {}) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(top[i] ? [220, 20, 20, 255] : [245, 245, 245, 255], i * 4);
  return buildTier0SceneModel({ pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: { width, height }, documentRevision: 'overlay-alias', tools })!;
}

const query = { kind: 'overlay-text', texts: ['red overlay text'] } as const;

describe('overlay alias rebinding', () => {
  it.each(['unavailable', 'miss', 'low-score'] as const)('uses coloured strokes when segmentation is %s', async mode => {
    const tools: SceneModelTools = mode === 'unavailable' ? {} : {
      segmentText: async () => mode === 'miss' ? [] : [raw(top, 0.01)],
    };
    const [part] = await scene(tools).ensurePart(query);
    expect(part?.mask.resolveWorkingMask().some(Boolean)).toBe(true);
  });

  it('selects the segmented caption intersecting the current permission', async () => {
    const model = scene({ segmentText: async () => [raw(top), raw(bottom, 0.9)] });
    const [part] = await model.ensurePart({ ...query, permissionMask: bottom });
    expect(part?.mask.resolveWorkingMask()[145 * width + 25]).toBe(255);
  });

  it('removes dependent masks and dangling picks when the alias is rebound empty', async () => {
    let masks = [raw(top)];
    const model = scene({ segmentText: async () => masks });
    await model.ensurePart({ ...query, permissionMask: top });
    const derived = { kind: 'derive', name: 'alias-ring', partKind: 'custom', operation: 'ring', sourceParts: ['text:overlay'], radiusPx: 2 } as const;
    expect(await model.ensurePart(derived)).toHaveLength(1);
    const transitive = { kind: 'derive', name: 'second-ring', partKind: 'custom', operation: 'ring', sourceParts: ['alias-ring'], radiusPx: 2 } as const;
    expect(await model.ensurePart(transitive)).toHaveLength(1);
    masks = [];
    expect((await model.groundPartQuery('caption-copy', { kind: 'find', noun: 'caption', count: 'one' })).status).toBe('resolved');
    const picks = model.toPartAtlas().listPicks();
    await model.ensurePart({ kind: 'overlay-text', texts: ['caption'] });
    expect(await model.ensurePart(derived)).toHaveLength(0);
    expect(await model.ensurePart(transitive)).toHaveLength(0);
    expect(model.getPart('caption-copy')).toBeNull();
    const atlas = model.toPartAtlas();
    expect(atlas.listPicks().every(pick => atlas.getMask({ pick }, 'working') !== null)).toBe(true);
    expect(atlas.listPicks().length).toBeLessThan(picks.length);
  });

  it('invalidates old dependents when a new non-empty selection replaces the alias', async () => {
    const model = scene({ segmentText: async () => [raw(top), raw(bottom, 0.9)] });
    await model.ensurePart({ ...query, permissionMask: top });
    const aliasPick = model.getPickForPart('text:overlay');
    const derived = { kind: 'derive', name: 'alias-ring', partKind: 'custom', operation: 'ring', sourceParts: ['text:overlay'], radiusPx: 2 } as const;
    await model.ensurePart(derived);
    await model.ensurePart({ ...query, permissionMask: bottom });
    expect(model.getPickForPart('text:overlay')).toBe(aliasPick);
    const [rebound] = await model.ensurePart(derived);
    expect(rebound?.mask.resolveWorkingMask()[28 * width + 25]).toBe(0);
    expect(rebound?.mask.resolveWorkingMask()[138 * width + 25]).toBe(255);
  });

  it('does not let an already-aborted query supersede a pending rebind', async () => {
    let resolvePending!: (value: ReturnType<typeof raw>[]) => void;
    let calls = 0;
    const model = scene({ segmentText: async (_text, signal) => {
      if (signal.aborted) throw new Error('aborted');
      calls++;
      if (calls === 1) return [raw(top)];
      if (calls === 2) return new Promise(resolve => { resolvePending = resolve; });
      return [];
    } });
    await model.ensurePart({ ...query, permissionMask: top });
    const pending = model.ensurePart({ kind: 'overlay-text', texts: ['caption'] });
    const controller = new AbortController();
    controller.abort();
    await expect(model.ensurePart(query, controller.signal)).rejects.toThrow();
    resolvePending([]);
    await pending;
    expect(model.getPart('text:overlay')).toBeNull();
  });
  it('applies the latest completed rebind when a newer request is cancelled in flight', async () => {
    const pending: ((value: ReturnType<typeof raw>[]) => void)[] = [];
    const model = scene({ segmentText: async () => new Promise(resolve => pending.push(resolve)) });
    const older = model.ensurePart({ ...query, permissionMask: top });
    const controller = new AbortController();
    const newer = model.ensurePart({ ...query, permissionMask: bottom }, controller.signal);
    controller.abort();
    pending[1]!([raw(bottom)]);
    await expect(newer).rejects.toThrow();
    pending[0]!([raw(top)]);
    expect(await older).toHaveLength(1);
  });

});

it('retains the segmenter-confirmed part of translucent ink on differently coloured surfaces', async () => {
  const size = { width: 240, height: 180 };
  const data = new Uint8Array(size.width * size.height * 4);
  const mask = new Uint8Array(size.width * size.height);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const background = x < 105 ? [250, 250, 250] : [30, 145, 130];
      const marked = y >= 60 && y < 110 && x >= 55 && x < 175;
      const i = y * size.width + x;
      data.set([...background.map((value, channel) =>
        marked ? Math.round(value * 0.6 + [200, 30, 37][channel]! * 0.4) : value), 255], i * 4);
      if (marked) mask[i] = 255;
    }
  }
  const model = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(size.width, size.height, data)!, nativeSize: size,
    documentRevision: 'cross-surface',
    tools: { segmentText: async () => [{ ...size, alpha: mask, score: 0.95, scoreKind: 'predicted-iou' }] },
  })!;
  const [overlay] = await model.ensurePart(query);
  const matte = overlay?.mask.resolveWorkingMask();
  expect(mask.filter((value, i) => value && !matte?.[i])).toHaveLength(0);
});
