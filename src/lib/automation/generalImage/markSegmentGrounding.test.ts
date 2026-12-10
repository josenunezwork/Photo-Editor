import { describe, expect, it, vi } from 'vitest';
import { parseExtraMarkAttributes } from './groundingConfirmation';
import { markDetectorPrompts } from './markSegmentGrounding';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, pixelBoxToNormalizedBox, type SceneModelTools } from './sceneModel';
import type { ScenePartKind } from './sceneModelTypes';

const width = 200;
const height = 200;
const near = { left: 3350, top: 3500, right: 6650, bottom: 6500 };
function rectangle(x: number, y: number, w: number, h: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let row = y; row < y + h; row++) alpha.fill(255, row * width + x, row * width + x + w);
  return alpha;
}

const target = rectangle(88, 87, 24, 26);
const lower = rectangle(88, 147, 24, 26);
const detection = (alpha: Uint8Array, score: number) =>
  ({ width, height, alpha, score, scoreKind: 'detector-confidence' as const });

function scene(tools: SceneModelTools = {}, ink: readonly number[] = [225, 12, 12, 255]) {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < target.length; i++) {
    rgba.set(target[i] ? ink : [78, 82, 85, 255], i * 4);
  }
  return buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, rgba)!,
    nativeSize: { width, height },
    documentRevision: 'mark-grounding',
    tools,
  })!;
}

function findMark(model: ReturnType<typeof scene>, noun: string, count: 'one' | 'all' = 'one') {
  return model.groundPartQuery('stamp', { kind: 'find', noun, count }, undefined, { goal: `Remove the ${noun}.` });
}

describe.each([
  [null, 'custom'],
  ['floor', 'custom'],
  ['wall', 'custom'],
  ['backdrop', 'custom'],
  ...(['custom', 'text', 'product', 'product-subpart', 'hardware', 'label', 'logo', 'person', 'glass-pane', 'occluder'] as const)
    .map(kind => [kind, 'product-subpart'] as const),
] satisfies readonly (readonly [ScenePartKind | null, ScenePartKind])[])('finds scoped within %s', (parentKind, expectedKind) => {
  it.each([
    { site: 'attribute confirmation', noun: 'top handle', masks: [lower, target], prompt: 'handle', box: false },
    { site: 'near disambiguation', noun: 'scuff', masks: [rectangle(32, 32, 140, 140)], prompt: 'scuff', box: true },
    { site: 'primary text match', noun: 'scuff', masks: [target], prompt: 'scuff', box: false },
    { site: 'text instances', noun: 'scuff', masks: [target, lower], prompt: 'scuff', box: false, all: true },
    { site: 'box fallback after a text miss', noun: 'scuff', masks: [], prompt: 'scuff', box: true },
  ])('preserves the correct part kind through $site', async ({ noun, masks, prompt, box, all }) => {
    const segmentText = vi.fn(async (text: string) => {
      if (text === 'fixture boundary') return [detection(rectangle(10, 10, 180, 180), 0.98)];
      return text === prompt ? masks.map(mask => detection(mask, 0.93)) : [];
    });
    const segmentBox = vi.fn(async () => [detection(target, 0.91)]);
    const model = scene({ segmentText, segmentBox });
    if (parentKind) {
      const parent = await model.groundPartQuery('test-parent', { kind: 'find', noun: 'fixture boundary', count: 'one' });
      expect(parent.status).toBe('resolved');
      model.registerPart({ ...model.getPart('test-parent')!, label: 'Parent', kind: parentKind });
    }
    const result = await model.groundPartQuery('scuff', {
      kind: 'find', noun, count: all ? 'all' : 'one',
      ...(parentKind ? { within: { part: 'test-parent' } } : {}),
      ...(box ? { near } : {}),
    }, undefined, { goal: `Remove the ${noun}.` });
    expect(result.status).toBe('resolved');
    if (noun === 'top handle') expect(result).not.toHaveProperty('unconfirmed', true);
    expect(segmentText).toHaveBeenCalledWith(prompt, expect.any(AbortSignal));
    expect(segmentBox).toHaveBeenCalledTimes(box ? 1 : 0);
    expect(model.getPart('scuff')?.mask.resolveWorkingMask())
      .toEqual(all ? target.map((value, index) => value || lower[index]!) : target);
    const ids = all ? ['scuff', 'scuff:0', 'scuff:1'] : ['scuff'];
    expect(ids.map(id => model.getPart(id)?.kind)).toEqual(ids.map(() => expectedKind));
  });
});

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

  it('grounds an alternate prompt only after measuring the requested position against a peer', async () => {
    const model = scene({ segmentText: async prompt => prompt === 'words'
      ? [detection(lower, 0.97), detection(target, 0.8)] : [] });
    const result = await findMark(model, 'top watermark');
    expect(result.status).toBe('resolved');
    expect(model.getPart('stamp')?.mask.resolveWorkingMask()).toEqual(target);
    expect(model.getPart('stamp')?.confidence).toBe(0.8);
    expect(model.listParts().some(part => part.name.startsWith('stamp:cand:'))).toBe(false);
  });

  it.each([
    ['a single peer', [detection(target, 0.93)]],
    ['a sub-threshold peer', [detection(lower, 0.97), detection(target, 0.79)]],
    ['a guarded peer', [detection(lower, 0.97), { ...detection(target, 0.95), cleanupGuarded: true as const }]],
  ])('leaves the ordinary scene unchanged with %s', async (_label, masks) => {
    const model = scene({ segmentText: async prompt => prompt === 'words' ? masks : [] });
    const before = model.toCompactDescription();
    expect((await findMark(model, 'top watermark')).status).toBe('missing');
    expect(model.toCompactDescription()).toEqual(before);
  });

  it('requires two confirmed eligible masks when the request names two marks', async () => {
    for (const score of [0.79, 0.8]) {
      const model = scene({ segmentText: async prompt => prompt === 'words'
        ? [detection(lower, 0.97), detection(target, score)] : [] });
      const result = await findMark(model, 'two watermarks', 'all');
      expect(result.status).toBe(score < 0.8 ? 'missing' : 'resolved');
      if (result.status === 'resolved') {
        expect(model.getPart('stamp')?.mask.resolveWorkingMask()).toEqual(target.map((value, i) => value || lower[i]!));
      }
    }
  });

  it('declines a tie between two marks for a singular goal even when the query asks for all', async () => {
    const equallyHigh = rectangle(30, 87, 24, 26);
    const model = scene({ segmentText: async prompt => prompt === 'words'
      ? [detection(lower, 0.97), detection(target, 0.95), detection(equallyHigh, 0.92)] : [] });
    expect((await findMark(model, 'top watermark', 'all')).status).toBe('missing');
  });

  it.each([
    ['matches', [245, 245, 245, 255], 'resolved'],
    ['opposes', [20, 65, 220, 255], 'missing'],
    ['is inconclusive about', [155, 155, 155, 255], 'missing'],
  ] as const)('requires a mask whose measured colour %s the requested ink', async (_evidence, ink, status) => {
    const model = scene({ segmentText: async prompt => prompt === 'words' ? [detection(target, 0.93)] : [] }, ink);
    expect((await findMark(model, 'white watermark')).status).toBe(status);
  });

  it('measures colour on the pixels the alternate mark can write', async () => {
    const data = new Uint8Array(width * height * 4);
    const outsideInk = rectangle(30, 40, 70, 80);
    for (let i = 0; i < outsideInk.length; i++) {
      data.set(outsideInk[i] ? [245, 245, 245, 255] : [20, 60, 215, 255], i * 4);
    }
    const size = { width, height };
    const model = buildTier0SceneModel({
      pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: size,
      documentRevision: 'scoped-mark-evidence',
      tools: { segmentText: async prompt => prompt === 'words' ? [detection(rectangle(40, 55, 80, 40), 0.93)] : [] },
    })!;
    const before = model.toCompactDescription();
    const box = pixelBoxToNormalizedBox({ x: 105, y: 60, width: 20, height: 20 }, size);
    expect((await model.groundPartQuery('stamp', { kind: 'find', noun: 'white watermark', count: 'one', near: box },
      undefined, { goal: 'Remove the white watermark.' })).status).toBe('missing');
    expect(model.toCompactDescription()).toEqual(before);
  });

  it('keeps an alternate mark off a protected face', async () => {
    const model = scene({ segmentText: async prompt => {
      if (prompt === 'human face') return [detection(target, 0.75)];
      return prompt === 'words' ? [detection(lower, 0.97), detection(target, 0.93)] : [];
    } });
    expect((await model.groundPartQuery('people', { kind: 'auto-people' })).status).toBe('resolved');
    expect((await findMark(model, 'top watermark')).status).toBe('missing');
  });

  it.each([null, [detection(target, 0.75)]] as const)('declines when protection has not established a clear target', async face => {
    const model = scene({ segmentText: async prompt => {
      if (prompt === 'human face') return face;
      return prompt === 'words' ? [detection(lower, 0.97), detection(target, 0.93)] : [];
    } });
    const before = model.toCompactDescription();
    expect((await findMark(model, 'top watermark')).status).toBe('missing');
    expect(model.toCompactDescription()).toEqual(before);
  });

  it.each([
    'red diagonal watermark', 'red promotional watermark', 'red promo', 'red corner sticker', 'red round badge',
    'red seal', 'red red watermark', 'top left watermark', 'dark watermark',
  ])('defers %s to the ordinary path when every modifier cannot be confirmed', noun => {
    expect(parseExtraMarkAttributes({ noun, goal: `Remove the ${noun}.` })).toBeNull();
  });

  it('declines alternate prompts when the goal adds an unconfirmed modifier', () => {
    expect(parseExtraMarkAttributes({ noun: 'top watermark', goal: 'Remove the top red watermark.' })).toBeNull();
    expect(parseExtraMarkAttributes({ noun: 'watermark', goal: 'Remove the top watermark.' })).toMatchObject({ vertical: -1 });
  });

  it('keeps the requested mark subtype when checking an alternate prompt', () => {
    expect(parseExtraMarkAttributes({ noun: 'two printed numbers', goal: 'Remove the two engraved numbers.' })).toBeNull();
    expect(parseExtraMarkAttributes({ noun: 'white promotional text', goal: 'Remove the white overlay text.' })).toBeNull();
  });

  it.each([undefined, 'Remove the watermark.'])('declines model-authored modifiers without a matching user goal (%s)', async goal => {
    const segmentText = vi.fn(async prompt => prompt === 'words' ? [detection(lower, 0.97), detection(target, 0.93)] : []);
    const model = scene({ segmentText });
    expect((await model.groundPartQuery('stamp', { kind: 'find', noun: 'top watermark', count: 'one' }, undefined,
      { intent: 'Remove the top watermark.', goal })).status).toBe('missing');
    expect(segmentText.mock.calls).toEqual([['top watermark', expect.any(AbortSignal)]]);
  });

  it('declines alternate evidence when a separate permission mask limits the actual edit', async () => {
    const model = scene({ segmentText: async prompt => prompt === 'words'
      ? [detection(lower, 0.97), detection(target, 0.93)] : [] });
    const result = await model.groundPartQuery('stamp', { kind: 'find', noun: 'top watermark', count: 'one' }, undefined,
      { goal: 'Remove the top watermark.', hasExternalWriteScope: true });
    expect(result.status).toBe('missing');
  });

  it('keeps sub-threshold people and products out of the delivery-gate parts', async () => {
    const model = scene({ segmentText: async () => [{ width, height, alpha: target, score: 0.79, scoreKind: 'detector-confidence' }] });
    expect(await model.ensurePart({ kind: 'people-and-products' })).toEqual([]);
    expect(model.tierState.peopleChecked).toBe(false);
  });

});
