import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { reviewCropPreview } from '@/automationRuntime/generalImage/generalImageProgramTask';
import {
  GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE, rankCropsWithOptions, renderAmplifiedDifference, type ReviewCropPair,
} from '@/lib/automation/generalImage/criticCoverageKernel';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { projectAgyRequest } from './agyCliProtocol';
import { AGY_PREVIEW_JPEG_MIN_PNG_BYTES } from './agyPreviewJpeg';
import { decodePngDataUrlSync } from './overviewSheet';

// Synthetic pixels only. The three-panel review crop (BEFORE | AFTER | 4x DIFF) must reach the critic lossless and at
// native 1:1: the faint fringe the difference panel exists to show does not survive resampling or JPEG.

function noisy(width: number, height: number, seed: number): Raster {
  let s = seed >>> 0;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const v = 60 + (s >>> 24) % 140;
    data[i * 4] = v; data[i * 4 + 1] = (v * 7) % 200; data[i * 4 + 2] = (v * 3) % 220; data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

const request = (previews: GeneralImageModelRequest['previews']): GeneralImageModelRequest => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId: 't', intentEpoch: 0, role: 'critic', routingPolicyId: 'a'.repeat(64),
  routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: false, goal: 'Remove the sticker',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 512, height: 512 }], journal: [], previews, feedback: '',
  shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8,
  imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Remove the sticker.', status: 'open' }], step: 1,
});

describe('three-panel difference crop on the agy wire', () => {
  it('a 512 px noisy crop with the difference panel goes out as PNG with every panel at native 1:1', () => {
    const before = noisy(512, 512, 1);
    const after = noisy(512, 512, 2);
    // A whole-frame witness hotspot makes the top crop 512 x 512, the widest a ranked crop can be.
    const crops = rankCropsWithOptions(before, after, [], 4, { amplifiedDifference: true, hotspots: [{ box: { x: 0, y: 0, width: 512, height: 512 } }] });
    const pair = crops.find(crop => crop.difference) as ReviewCropPair;
    expect(pair).toBeDefined();
    console.log(`difference crop ${pair.id} ${pair.roi.width}x${pair.roi.height} (max ${GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH})`);
    expect([pair.roi.width, pair.roi.height]).toEqual([GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH, 512]);
    expect(pair.before.width).toBe(pair.roi.width);

    const preview = reviewCropPreview(pair, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE);
    expect(preview.width).toBe(pair.roi.width * 3);
    expect(preview.height).toBe(pair.roi.height);
    expect(preview.dataUrl.length * 3 / 4).toBeGreaterThan(AGY_PREVIEW_JPEG_MIN_PNG_BYTES);

    const projected = projectAgyRequest(request([preview]));
    const images = projected.promptBlocks.filter(block => block.type === 'image') as { mimeType: string; data: string }[];
    expect(images.map(image => image.mimeType)).toEqual(['image/png']);
    // Each panel on the wire is the crop's own native pixels, unresampled.
    const decoded = decodePngDataUrlSync(`data:image/png;base64,${images[0]!.data}`)!;
    expect([decoded.width, decoded.height]).toEqual([pair.roi.width * 3, pair.roi.height]);
    const panels = [pair.before, pair.after, pair.difference!];
    let checked = 0;
    for (const [column, panel] of panels.entries()) {
      for (let y = 0; y < panel.height; y++) {
        const strip = decoded.data.subarray((y * decoded.width + column * panel.width) * 4, (y * decoded.width + (column + 1) * panel.width) * 4);
        expect(Buffer.from(strip).equals(Buffer.from(panel.data.subarray(y * panel.width * 4, (y + 1) * panel.width * 4)))).toBe(true);
        checked++;
      }
    }
    console.log(`native panel rows checked ${checked}`);
  });

  it('main\'s shape (the uncut 512 px crop keeping id crop-1) went out degraded as JPEG; it now stays PNG with 341 px panels', () => {
    const before = noisy(512, 512, 1);
    const after = noisy(512, 512, 2);
    const [pair] = rankCropsWithOptions(before, after, [], 4, { hotspots: [{ box: { x: 0, y: 0, width: 512, height: 512 } }] });
    expect([pair!.id, pair!.roi.width]).toEqual(['crop-1', 512]);
    const preview = reviewCropPreview({ ...pair!, difference: renderAmplifiedDifference(pair!.before, pair!.after) } as ReviewCropPair, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE);
    console.log(`main shape strip ${preview.width}x${preview.height}`);
    expect(preview.width / 3).toBeCloseTo(341, 0);
    const images = projectAgyRequest(request([preview])).promptBlocks.filter(block => block.type === 'image') as { mimeType: string }[];
    expect(images.map(image => image.mimeType)).toEqual(['image/png']);
  });
});
