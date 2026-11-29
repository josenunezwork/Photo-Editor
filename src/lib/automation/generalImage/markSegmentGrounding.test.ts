import { describe, expect, it, vi } from 'vitest';
import { isTextLikeContrastCore, joinDetectedStrokes, markDetectorPrompts } from './markSegmentGrounding';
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
const detection = (alpha: Uint8Array, score: number, scoreKind: 'detector-confidence' | 'predicted-iou' = 'detector-confidence') =>
  ({ width, height, alpha, score, scoreKind });
const query = { kind: 'find', noun: 'red overlay text', count: 'all', near } as const;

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

  it('does not use a cached product as a missing mark just because it shares a colour word', async () => {
    const model = scene({ segmentText: async () => [] });
    const product = model.getPart('product')!;
    model.registerPart({ ...product, label: 'red product body' });
    const result = await model.groundPartQuery('tag', { kind: 'find', noun: 'red price tag', count: 'one' });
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

  it('uses a scoped visual-noun hit below the old object threshold and discards unrelated hits', async () => {
    const unrelated = rectangle(14, 10, 30, 40);
    const segmentText = vi.fn(async (prompt: string) => prompt === 'watermark'
      ? [detection(unrelated, 0.95), detection(target, 0.55)] : []);
    const segmentTextNear = vi.fn(async () => []);
    const result = await scene({ segmentText, segmentTextNear }).groundPartQuery('text', query);
    expect(result.status).toBe('resolved');
    if (result.status !== 'resolved') return;
    expect(result.parts[0]?.provenance).toBe('tier1-sam');
    expect(result.parts[0]?.markCore).toEqual(target);
    expect(result.parts[0]?.mask.resolveWorkingMask()[10 * width + 14]).toBe(0);
    expect(segmentText.mock.calls).toEqual([[query.noun, expect.any(AbortSignal)], ['watermark', expect.any(AbortSignal)]]);
    expect(segmentTextNear).not.toHaveBeenCalled();
  });

  it('recognizes a sparse contrast core of strokes but rejects a solid shape', () => {
    const strokes = Array.from({ length: 6 }, (_, i) => rectangle(50 + i * 8, 50, 4, 18));
    const core = strokes[0]!.map((_, i) => strokes.some(stroke => stroke[i]) ? 255 : 0);
    expect(isTextLikeContrastCore(core, width, height)).toBe(true);
    expect(isTextLikeContrastCore(target, width, height)).toBe(false);
    expect(isTextLikeContrastCore(new Uint8Array(core.length), width, height)).toBe(false);
  });

  it('retains a stroke the detector touches without joining a disconnected second mark', () => {
    const detected = rectangle(88, 87, 6, 26);
    const other = rectangle(125, 105, 6, 6);
    const measured = target.map((value, i) => Math.max(value, other[i]!));
    expect(joinDetectedStrokes(detected, measured, width, height)).toEqual(target);
  });

  it('ranks box alternatives after rejecting seed spill and foreground disagreement', async () => {
    const falseForeground = rectangle(72, 74, 10, 10);
    const low = rectangle(90, 90, 12, 12);
    const segmentBox = vi.fn(async () => [detection(low, 0.62, 'predicted-iou'),
      detection(rectangle(40, 40, 120, 120), 0.97, 'predicted-iou'),
      detection(falseForeground, 0.95, 'predicted-iou'),
      detection(target, 0.74, 'predicted-iou')]);
    const result = await scene({ segmentBox }).groundPartQuery('text', query);
    expect(result.status).toBe('resolved');
    if (result.status !== 'resolved') return;
    expect(result.parts[0]?.confidence).toBe(0.74);
    expect(result.parts[0]?.markCore).toEqual(target);
    expect(result.parts[0]?.mask.resolveWorkingMask()[100 * width + 87]).toBe(0);
  });

  it('tries one crop only after whole-frame detection and box seeding miss a tiny mark', async () => {
    const hint = { left: 4350, top: 4300, right: 5650, bottom: 5700 };
    const calls: string[] = [];
    const segmentText = async (prompt: string) => { calls.push(prompt); return []; };
    const segmentBox = async () => { calls.push('box'); return []; };
    const segmentTextNear = async (prompt: string) => { calls.push(`crop ${prompt}`); return [detection(target, 0.58)]; };
    const result = await scene({ segmentText, segmentBox, segmentTextNear }).groundPartQuery('text', { ...query, near: hint });
    expect(result.status).toBe('resolved');
    if (result.status !== 'resolved') return;
    expect(result.parts[0]?.confidence).toBe(0.58);
    expect(calls).toEqual([query.noun, 'watermark', 'words', 'letters', 'box', 'crop watermark']);
  });

  it('keeps sub-threshold people and products out of the delivery-gate parts', async () => {
    const model = scene({ segmentText: async () => [detection(target, 0.79)] });
    expect(await model.ensurePart({ kind: 'people-and-products' })).toEqual([]);
    expect(model.tierState.peopleChecked).toBe(false);
  });

});
