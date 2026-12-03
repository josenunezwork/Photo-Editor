import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import type { ScenePart } from './sceneModelTypes';

async function cachedTextScene() {
  const width = 180, height = 120;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([160, 160, 160, 255], i * 4);
  for (let x = 42; x < 138; x += 16) {
    for (let y = 50; y < 70; y++) for (let dx = 0; dx < 10; dx++) {
      if (dx < 3 || y < 53 || y > 66) data.set([220, 30, 30, 255], (y * width + x + dx) * 4);
    }
  }
  const scene = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: { width, height },
    documentRevision: 'cached-text-kind',
  })!;
  const seed = await scene.groundPartQuery('custom-text', {
    kind: 'find', noun: 'red Custom overlay word and its gray drop shadow', count: 'one',
  });
  expect(seed.status).toBe('resolved');
  expect(scene.getPart('custom-text')?.kind).toBe('text');
  const matcher = vi.spyOn(scene as unknown as {
    matchExistingPartsForNoun(noun: string, confirmation?: boolean): readonly ScenePart[];
  }, 'matchExistingPartsForNoun');
  return { scene, matcher };
}

describe('cached text query kind', () => {
  it.each([
    'thin horizontal cabinet door seams and vertical door frame edges',
    'doors and frames', 'locks and handles', 'hinges and handles', 'labels and numbers',
    'panels and edges', 'red doors', 'red locks', 'red hinges', 'red numbers', 'red panels',
  ])('does not derive a text part for structure query %s', async noun => {
    const { scene, matcher } = await cachedTextScene();
    const result = await scene.groundPartQuery('structure', { kind: 'find', noun, count: 'one' });
    expect(matcher).toHaveBeenCalled();
    expect(result.status).toBe('missing');
    expect(scene.getPart('structure')).toBeNull();
  });

  it('keeps independently measured coloured labels separate from cached text matching', async () => {
    const { scene, matcher } = await cachedTextScene();
    const result = await scene.groundPartQuery('label', { kind: 'find', noun: 'red labels', count: 'one' });
    expect(matcher).toHaveBeenCalled();
    expect(result.status).toBe('resolved');
    expect(scene.getPart('label')?.scoreKind).toBe('classical');
    expect(scene.getPart('label')?.parentName).toBeUndefined();
  });

  it.each([
    'text', 'word', 'lettering', 'overlay', 'watermark', 'stamp', 'logo', 'sticker', 'label ink',
  ])('retains a cached text match for an explicit %s query', async mark => {
    const { scene, matcher } = await cachedTextScene();
    const result = await scene.groundPartQuery('mark', { kind: 'find', noun: `${mark} and its shadow`, count: 'one' });
    expect(matcher).toHaveBeenCalled();
    expect(result.status).toBe('resolved');
    expect(scene.getPart('mark')?.kind).toBe('text');
    expect(scene.getPart('mark')?.parentName).toBe('custom-text');
  });
});
