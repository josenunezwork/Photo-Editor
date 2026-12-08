import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import type { SceneRawSegmentMask } from './sceneModelTypes';

const width = 160, height = 120;
const rect = (x: number, y: number, w: number, h: number) => {
  const alpha = new Uint8Array(width * height);
  for (let yy = y; yy < y + h; yy++) alpha.fill(255, yy * width + x, yy * width + x + w);
  return alpha;
};
// A cable across a wooden-brown surface ending in two plugs (the live watch photo's long goal, 2026-12-07).
const cable = rect(20, 40, 100, 4);
const plugA = rect(120, 34, 16, 16);
const plugC = rect(8, 36, 12, 12);
const mask = (alpha: Uint8Array, score = 0.9): SceneRawSegmentMask => ({ alpha, width, height, score, scoreKind: 'predicted-iou' });

function scene(answers: Record<string, readonly SceneRawSegmentMask[]>, asked: string[]) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const object = cable[i] || plugA[i] || plugC[i];
    data.set(object ? [236, 236, 230, 255] : [92, 58, 34, 255], i * 4);
  }
  return buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: { width, height }, documentRevision: 'conjunct-target',
    tools: { segmentText: async noun => { asked.push(noun); return answers[noun] ?? []; } },
  })!;
}

const covered = (alpha: Uint8Array | null | undefined, target: Uint8Array) => {
  let inside = 0, total = 0;
  for (let i = 0; i < target.length; i++) if (target[i]) { total++; if ((alpha?.[i] ?? 0) >= 128) inside++; }
  return inside / total;
};

describe('a removal target named as "A and its B"', () => {
  it('grounds every named part when the detector finds nothing for the whole phrase', async () => {
    const asked: string[] = [];
    const s = scene({ 'white charging cable': [mask(cable)], plugs: [mask(plugA), mask(plugC, 0.8)] }, asked);
    const result = await s.groundPartQuery('cable', { kind: 'find', noun: 'white charging cable and its plugs', count: 'all' });
    expect(result.status).toBe('resolved');
    const alpha = s.getPart('cable')?.mask.resolveWorkingMask();
    expect(covered(alpha, cable)).toBe(1);
    expect(covered(alpha, plugA), 'the USB-A plug is part of the target').toBe(1);
    expect(covered(alpha, plugC), 'the USB-C plug is part of the target').toBe(1);
  });

  it('asks only the whole phrase when the detector already finds it', async () => {
    const asked: string[] = [];
    const whole = cable.map((value, i) => Math.max(value, plugA[i]!, plugC[i]!));
    const s = scene({ 'white charging cable and its plugs': [mask(whole)], 'white charging cable': [mask(cable)] }, asked);
    await s.groundPartQuery('cable', { kind: 'find', noun: 'white charging cable and its plugs', count: 'all' });
    expect(asked).not.toContain('white charging cable');
    expect(asked).not.toContain('plugs');
    expect(covered(s.getPart('cable')?.mask.resolveWorkingMask(), plugA)).toBe(1);
  });

  it('never asks the detector for a shadow conjunct on its own', async () => {
    const asked: string[] = [];
    const s = scene({ 'white charging cable': [mask(cable)] }, asked);
    await s.groundPartQuery('cable', { kind: 'find', noun: 'white charging cable and its shadow', count: 'all' });
    expect(asked).not.toContain('shadow');
  });

  it('asks for the object alone when the phrase with its shadow finds nothing', async () => {
    // Live 2026-12-08: the planner's noun "white USB charging cable and its shadow" matched nothing and the removal died.
    const asked: string[] = [];
    const s = scene({ 'white charging cable': [mask(cable)] }, asked);
    const result = await s.groundPartQuery('cable', { kind: 'find', noun: 'white charging cable and its shadow', count: 'one' });
    expect(result.status).toBe('resolved');
    expect(asked).toEqual(['white charging cable and its shadow', 'white charging cable']);
    expect(covered(s.getPart('cable')?.mask.resolveWorkingMask(), cable)).toBe(1);
  });

  it('asks for a plural part in the singular when the plural finds nothing', async () => {
    const asked: string[] = [];
    const s = scene({ 'white charging cable': [mask(cable)], 'USB plug': [mask(plugA), mask(plugC)] }, asked);
    await s.groundPartQuery('cable', { kind: 'find', noun: 'white charging cable and USB plugs', count: 'all' });
    expect(asked).toEqual(expect.arrayContaining(['USB plugs', 'USB plug']));
    const alpha = s.getPart('cable')?.mask.resolveWorkingMask();
    expect(covered(alpha, plugA)).toBe(1);
    expect(covered(alpha, plugC)).toBe(1);
  });
});
