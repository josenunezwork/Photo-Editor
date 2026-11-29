import { describe, expect, it, vi } from 'vitest';
import { markDetectorPrompts } from './markSegmentGrounding';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, type SceneModelTools } from './sceneModel';

const width = 200;
const height = 200;
const near = { left: 3350, top: 3500, right: 6650, bottom: 6500 };
function rectangle(x: number, y: number, w: number, h: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let row = y; row < y + h; row++) alpha.fill(255, row * width + x, row * width + x + w);
  return alpha;
}

const target = rectangle(88, 87, 24, 26);
function scene(tools: SceneModelTools = {}) {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < target.length; i++) {
    rgba.set(target[i] ? [225, 12, 12, 255] : [78, 82, 85, 255], i * 4);
  }
  return buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, rgba)!,
    nativeSize: { width, height },
    documentRevision: 'mark-grounding',
    tools,
  })!;
}

describe('mark segmentation grounding', () => {
  it.each([{}, { segmentText: async () => [] }])('leaves an unscoped printed logo alone after a detector miss (%j)', async tools => {
    const result = await scene(tools).groundPartQuery('logo', { kind: 'find', noun: 'watermark', count: 'all' });
    expect(result.status).toBe('missing');
  });

  it('does not substitute mark nouns for an explicitly requested product part', async () => {
    const segmentText = vi.fn(async () => []);
    const result = await scene({ segmentText }).groundPartQuery('seals', { kind: 'find', noun: 'door seals', count: 'all', near });
    expect(result.status).toBe('resolved');
    expect(segmentText.mock.calls).toEqual([['door seals', expect.any(AbortSignal)]]);
  });
  it('keeps object numbering distinct from an engraved mark', () => {
    expect(markDetectorPrompts('door number 3', true)).toEqual(['door number 3']);
    expect(markDetectorPrompts('engraved door number 3', true)[0]).toBe('number');
  });

  it('keeps sub-threshold people and products out of the delivery-gate parts', async () => {
    const model = scene({ segmentText: async () => [{ width, height, alpha: target, score: 0.79, scoreKind: 'detector-confidence' }] });
    expect(await model.ensurePart({ kind: 'people-and-products' })).toEqual([]);
    expect(model.tierState.peopleChecked).toBe(false);
  });

});
