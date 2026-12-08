import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { projectAgyRequest } from './agyCliProtocol';
import { AGY_PREVIEW_JPEG_MIN_PNG_BYTES } from './agyPreviewJpeg';

function noisyPhoto(width: number, height: number, alpha = 255): string {
  const data = new Uint8Array(width * height * 4);
  let seed = 12345;
  for (let i = 0; i < width * height; i += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const base = 90 + 80 * Math.sin((i % width) / 37) * Math.cos(Math.floor(i / width) / 29);
    data[i * 4] = base + (seed & 7);
    data[i * 4 + 1] = base * 0.8 + ((seed >> 3) & 7);
    data[i * 4 + 2] = base * 0.6 + ((seed >> 6) & 7);
    data[i * 4 + 3] = alpha;
  }
  return `data:image/png;base64,${Buffer.from(encodeRgba8Png({ width, height, data })).toString('base64')}`;
}
function flat(width: number, height: number): string {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) { data[i * 4] = i % 7 < 3 ? 255 : 0; data[i * 4 + 3] = 255; }
  return `data:image/png;base64,${Buffer.from(encodeRgba8Png({ width, height, data })).toString('base64')}`;
}

const base: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 't', intentEpoch: 0, role: 'planner', routingPolicyId: 'a'.repeat(64),
  routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true, goal: 'Remove the sticker',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 320, height: 240 }], journal: [], previews: [], feedback: '',
  shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8,
  imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Remove the sticker.', status: 'open' }], step: 1,
};
const withPreviews = (previews: GeneralImageModelRequest['previews']): GeneralImageModelRequest => ({ ...base, shareEvidence: true, previews });
const preview = (assetId: string, role: 'source' | 'candidate' | 'region', dataUrl: string, w = 320, h = 240) =>
  ({ assetId, role, dataUrl, width: w, height: h });

describe('agy wire previews', () => {
  it('sends an opaque photographic overview as JPEG under the PNG size', () => {
    const png = noisyPhoto(320, 240);
    const projected = projectAgyRequest(withPreviews([preview('source', 'source', png)]));
    const image = projected.promptBlocks.find(block => block.type === 'image');
    expect(Buffer.byteLength(png)).toBeGreaterThan(AGY_PREVIEW_JPEG_MIN_PNG_BYTES);
    expect(image).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
    const bytes = Buffer.from((image as { data: string }).data, 'base64');
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    expect(bytes.length).toBeLessThan(Buffer.byteLength(png) * 0.7);
    expect(projected.previews[0]!.mimeType).toBe('image/jpeg');
  });

  it('keeps annotated photo renders (numbered parts, coverage, difference) as PNG', () => {
    const png = noisyPhoto(320, 240);
    const projected = projectAgyRequest(withPreviews([
      preview('scene-numbered-parts', 'source', png), preview('coverage-1', 'candidate', png), preview('candidate-difference', 'candidate', png),
    ]));
    for (const image of projected.promptBlocks.filter(block => block.type === 'image')) expect(image).toMatchObject({ mimeType: 'image/png' });
    expect(projected.imageCount).toBe(3);
  });

  it('sends the repair turn\'s candidate-draft overview as JPEG and keeps its finding strip and zoom crops PNG', () => {
    const png = noisyPhoto(320, 240);
    const projected = projectAgyRequest(withPreviews([
      preview('candidate-draft', 'candidate', png),
      preview('repair-finding-before-after-diff4x', 'candidate', png),
      preview('candidate-draft-zoom-1', 'candidate', png),
      preview('scene-overlay', 'candidate', png),
    ]));
    const images = projected.promptBlocks.filter(block => block.type === 'image');
    expect(images.map(image => (image as { mimeType: string }).mimeType)).toEqual(['image/jpeg', 'image/png', 'image/png', 'image/png']);
  });

  it('keeps alpha overlays, flat annotations and small previews as PNG', () => {
    const alpha = noisyPhoto(320, 240, 200);
    const flatPng = flat(320, 240);
    const tiny = noisyPhoto(8, 8);
    const projected = projectAgyRequest(withPreviews([
      preview('region-1', 'region', alpha), preview('source', 'source', flatPng), preview('candidate', 'candidate', tiny, 8, 8),
    ]));
    const images = projected.promptBlocks.filter(block => block.type === 'image');
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image).toMatchObject({ mimeType: 'image/png' });
  });
});
