import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, type SceneModelTools } from './sceneModel';

const width = 200;
const height = 200;
const near = { left: 3350, top: 3500, right: 6650, bottom: 6500 };
const target = new Uint8Array(width * height);
for (let y = 87; y < 113; y++) target.fill(255, y * width + 88, y * width + 112);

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
    const result = await scene(tools).groundPartQuery('logo', { kind: 'find', noun: 'red logos', count: 'all' });
    expect(result.status).toBe('missing');
  });

  it('does not turn contrast on a product part into a mark', async () => {
    const result = await scene().groundPartQuery('seals', { kind: 'find', noun: 'door seals', count: 'all', near });
    expect(result.status).toBe('missing');
  });
});
