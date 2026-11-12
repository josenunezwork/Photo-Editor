import { describe, expect, it } from 'vitest';

import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, parseSam31Request, type Sam31Response, type Sam31Status } from '@/lib/segmentation/sam31Protocol';
import { SAM_SELECTION_VERSION, parseSamSelectionStatus, type SamSelectionRequest } from '@/lib/segmentation/samSelectionProtocol';

import { sam31ToSamSelection, samSelectionStatus, samSelectionToSam31 } from './samSelectionAdapter';

const source = { width: 1, height: 1, rgbaBase64: 'AAAA/w==', sha256: 'a'.repeat(64) };
const request: SamSelectionRequest = { version: SAM_SELECTION_VERSION, requestId: 'select_1', source, prompts: { foreground: [[0.5, 0.5]], background: [[0.1, 0.1]], box: [[0, 0], [1, 1]] } };
const native: Sam31Response = { version: SAM31_VERSION, requestId: 'select_1', sourceSha256: source.sha256, width: 1, height: 1, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'interactive', masks: [{ alpha8Base64: '/w==', score: 0.75, scoreKind: 'predicted-iou' }], detectedCount: 1, hasMore: false, elapsedMs: { encode: 3, decode: 1 } };
const ready: Sam31Status = { version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['interactive', 'text'] };

describe('SAM selection adapter', () => {
  it('sends a selection request as a valid SAM 3.1 interactive request with the same prompts', () => {
    const translated = samSelectionToSam31(request);
    expect(translated).toEqual({ version: SAM31_VERSION, requestId: 'select_1', source, mode: 'interactive', prompts: request.prompts });
    expect(parseSam31Request(translated)).toEqual(translated);
  });

  it('returns the real model identity and score kind and drops native-only fields', () => {
    const translated = sam31ToSamSelection(request, native);
    expect(translated).toEqual({ version: SAM_SELECTION_VERSION, requestId: 'select_1', sourceSha256: source.sha256, width: 1, height: 1, modelId: 'sam3.1-multiplex', checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', score: 0.75, scoreKind: 'predicted-iou' }], elapsedMs: { encode: 3, decode: 1 } });
    expect(Object.keys(translated!)).not.toContain('mode');
    expect(Object.keys(translated!)).not.toContain('detectedCount');
    expect(Object.keys(translated!)).not.toContain('hasMore');
  });

  it('refuses a text answer or an answer bound to another request', () => {
    expect(sam31ToSamSelection(request, { ...native, mode: 'text', masks: [{ alpha8Base64: '/w==', score: 0.9, scoreKind: 'detector-confidence' }] })).toBeNull();
    expect(sam31ToSamSelection(request, { ...native, mode: 'text' })).toBeNull();
    expect(sam31ToSamSelection(request, { ...native, requestId: 'other' })).toBeNull();
    expect(sam31ToSamSelection(request, { ...native, sourceSha256: 'b'.repeat(64) })).toBeNull();
    expect(sam31ToSamSelection(request, { ...native, masks: [] })).toBeNull();
  });

  it('reports a ready runner as ready and anything else as the unavailable SAM 3.1 identity', () => {
    expect(samSelectionStatus(ready)).toEqual({ version: SAM_SELECTION_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' });
    for (const status of [null, { ...ready, state: 'unavailable' as const, backend: null }]) {
      const reported = samSelectionStatus(status);
      expect(reported).toEqual({ version: SAM_SELECTION_VERSION, state: 'unavailable', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: null });
      expect(parseSamSelectionStatus(reported)).toEqual(reported);
    }
    expect(parseSamSelectionStatus(samSelectionStatus(ready))).not.toBeNull();
  });
});
