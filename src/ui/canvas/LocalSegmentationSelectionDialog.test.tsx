import { describe, expect, it } from 'vitest';

import {
  createAspectFitPreprocess,
  createLocalSegmentationSelectionCandidate,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import { localSegmentationPreviewPixel, localSegmentationSelectionCoverage } from './segmentation-lazy/LocalSegmentationSelectionDialog';

function binding(): LocalSegmentationSourceBinding {
  return {
    source: {},
    document: {},
    documentId: 'document-1',
    revision: 1,
    generation: 1,
    sourceDigest: 'a'.repeat(64),
    width: 3,
    height: 1,
  };
}

function logitsForLeftSubject(): Float32Array {
  const logits = new Float32Array(256 * 256 * 6);
  for (let index = 0; index < 256 * 256; index += 1) {
    logits[index * 6] = 8;
    if (index % 256 < 85) logits[index * 6 + 1] = 12;
  }
  return logits;
}

describe('localSegmentationSelectionCoverage', () => {
  it('anchors transparent checkerboard backing to preview coordinates before tinting', () => {
    const transparentBlue = Uint8Array.of(0, 0, 255, 0);
    expect(localSegmentationPreviewPixel(transparentBlue, 0, false, 0, 0)).toEqual([70, 70, 70, 255]);
    // The same source sample crosses a preview-space 8 px cell boundary.
    expect(localSegmentationPreviewPixel(transparentBlue, 0, false, 8, 0)).toEqual([44, 44, 44, 255]);
    expect(localSegmentationPreviewPixel(transparentBlue, 0, true, 8, 0)).toEqual([53, 97, 169, 255]);
  });
  it('keeps selection-only Subject, Background, and Sky candidates when coverage exceeds treatment limits', async () => {
    const fullSubject = logitsForLeftSubject();
    for (let index = 0; index < 256 * 256; index += 1) fullSubject[index * 6 + 1] = 12;
    const subject = await createLocalSegmentationSelectionCandidate({ binding: binding(), kind: 'subject', threshold: .55, backend: 'wasm', preprocess: createAspectFitPreprocess(3, 1), logits: fullSubject, rgba: new Uint8Array(12).fill(255) });
    const background = await createLocalSegmentationSelectionCandidate({ binding: binding(), kind: 'background', threshold: .55, backend: 'wasm', preprocess: createAspectFitPreprocess(3, 1), logits: logitsForLeftSubject(), rgba: new Uint8Array(12).fill(255) });
    const skyLogits = new Float32Array(256 * 256 * 6); for (let index = 0; index < 256 * 256; index += 1) skyLogits[index * 6] = 12;
    const sky = await createLocalSegmentationSelectionCandidate({ binding: binding(), kind: 'sky-estimate', threshold: .55, backend: 'wasm', preprocess: createAspectFitPreprocess(3, 1), logits: skyLogits, rgba: Uint8Array.of(100, 130, 220, 0, 100, 130, 220, 0, 100, 130, 220, 0) });
    expect(localSegmentationSelectionCoverage(subject)).toEqual(new Uint8Array([255, 255, 255]));
    expect(localSegmentationSelectionCoverage(background)).toEqual(new Uint8Array([0, 255, 255]));
    expect(localSegmentationSelectionCoverage(sky)).toEqual(new Uint8Array([255, 255, 255]));
  });
  it('uses a reviewed Subject candidate as ordinary selection coverage', async () => {
    const candidate = await createLocalSegmentationSelectionCandidate({
      binding: binding(),
      kind: 'subject',
      threshold: 0.55,
      backend: 'wasm',
      preprocess: createAspectFitPreprocess(3, 1),
      logits: logitsForLeftSubject(),
      rgba: new Uint8Array(12).fill(255),
    });

    expect(localSegmentationSelectionCoverage(candidate)).toEqual(new Uint8Array([255, 0, 0]));
  });

  it('inverts the stored subject coverage only for an explicit Background candidate', async () => {
    const candidate = await createLocalSegmentationSelectionCandidate({
      binding: binding(),
      kind: 'background',
      threshold: 0.55,
      backend: 'wasm',
      preprocess: createAspectFitPreprocess(3, 1),
      logits: logitsForLeftSubject(),
      rgba: new Uint8Array(12).fill(255),
    });

    expect(localSegmentationSelectionCoverage(candidate)).toEqual(new Uint8Array([0, 255, 255]));
  });
});
