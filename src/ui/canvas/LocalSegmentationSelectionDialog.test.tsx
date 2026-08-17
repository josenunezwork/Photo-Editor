import { describe, expect, it } from 'vitest';

import {
  createAspectFitPreprocess,
  createLocalSegmentationCandidate,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import { localSegmentationSelectionCoverage } from './LocalSegmentationSelectionDialog';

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
  it('uses a reviewed Subject candidate as ordinary selection coverage', async () => {
    const candidate = await createLocalSegmentationCandidate({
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
    const candidate = await createLocalSegmentationCandidate({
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
