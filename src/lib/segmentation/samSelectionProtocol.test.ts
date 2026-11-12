import { describe, expect, it } from 'vitest';

import { SAM_SELECTION_CHECKPOINT_SHA256, SAM_SELECTION_MAX_PROMPTS, SAM_SELECTION_MODEL_ID, SAM_SELECTION_VERSION, parseSamSelectionRequest, parseSamSelectionResponse, parseSamSelectionStatus } from './samSelectionProtocol';

const rgba = 'AAAAAA==';
const digest = 'a'.repeat(64);
const request = { version: SAM_SELECTION_VERSION, requestId: 'request_1', source: { width: 1, height: 1, rgbaBase64: rgba, sha256: digest }, prompts: { foreground: [[0.5, 0.5]], background: [], box: null } };
const response = { version: SAM_SELECTION_VERSION, requestId: 'request_1', sourceSha256: digest, width: 1, height: 1, modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', score: 0.5, scoreKind: 'predicted-iou' }], elapsedMs: { encode: 1, decode: 1 } };

describe('SAM selection protocol', () => {
  it('names the model that actually runs', () => {
    expect(SAM_SELECTION_MODEL_ID).toBe('sam3.1-multiplex');
    expect(SAM_SELECTION_CHECKPOINT_SHA256).toBe('0567debeec80ba4ac6369540c6c248025283cb3ff2b92827509e57e2b3541cb6');
  });

  it('accepts bounded, exact point and source input', () => {
    expect(parseSamSelectionRequest(request)).toEqual(expect.objectContaining({ requestId: 'request_1' }));
    expect(parseSamSelectionRequest({ ...request, prompts: { foreground: [], background: [], box: [[0.1, 0.1], [0.9, 0.9]] } })).not.toBeNull();
  });

  it('rejects unknown fields, malformed bytes, empty prompts and a native mode field', () => {
    expect(parseSamSelectionRequest({ ...request, extra: true })).toBeNull();
    expect(parseSamSelectionRequest({ ...request, mode: 'interactive' })).toBeNull();
    expect(parseSamSelectionRequest({ ...request, source: { ...request.source, rgbaBase64: 'x' } })).toBeNull();
    expect(parseSamSelectionRequest({ ...request, prompts: { foreground: [], background: [], box: null } })).toBeNull();
  });

  it('caps each point list and the total at 16', () => {
    const point = [0.5, 0.5];
    const many = (length: number) => Array.from({ length }, () => point);
    expect(parseSamSelectionRequest({ ...request, prompts: { foreground: many(SAM_SELECTION_MAX_PROMPTS), background: [], box: null } })).not.toBeNull();
    expect(parseSamSelectionRequest({ ...request, prompts: { foreground: many(SAM_SELECTION_MAX_PROMPTS + 1), background: [], box: null } })).toBeNull();
    expect(parseSamSelectionRequest({ ...request, prompts: { foreground: many(1), background: many(SAM_SELECTION_MAX_PROMPTS + 1), box: null } })).toBeNull();
    expect(parseSamSelectionRequest({ ...request, prompts: { foreground: many(9), background: many(8), box: null } })).toBeNull();
  });

  it('validates only trustworthy metadata and masks', () => {
    const status = { version: SAM_SELECTION_VERSION, state: 'ready', modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: 'mps' };
    expect(parseSamSelectionStatus(status)).not.toBeNull();
    expect(parseSamSelectionStatus({ ...status, state: 'unavailable', backend: null })).not.toBeNull();
    expect(parseSamSelectionStatus({ ...status, backend: null })).toBeNull();
    expect(parseSamSelectionStatus({ ...status, capabilities: ['interactive', 'text'] })).toBeNull();
    expect(parseSamSelectionStatus({ ...status, version: 'sam2-selection-v1', modelId: 'sam2.1-hiera-small', checkpointSha256: '6d1aa6f30de5c92224f8172114de081d104bbd23dd9dc5c58996f0cad5dc4d38' })).toBeNull();
    expect(parseSamSelectionResponse(response)).toMatchObject({ masks: [{ score: 0.5, scoreKind: 'predicted-iou' }] });
    expect(parseSamSelectionResponse({ ...response, masks: [{ alpha8Base64: 'AAAA', score: 0.5, scoreKind: 'predicted-iou' }] })).toBeNull();
  });

  it('refuses native-only fields, other score kinds and the old confidence key', () => {
    expect(parseSamSelectionResponse({ ...response, mode: 'interactive', detectedCount: 1, hasMore: false })).toBeNull();
    expect(parseSamSelectionResponse({ ...response, masks: [{ alpha8Base64: '/w==', score: 0.5, scoreKind: 'detector-confidence' }] })).toBeNull();
    expect(parseSamSelectionResponse({ ...response, masks: [{ alpha8Base64: '/w==', confidence: 0.5 }] })).toBeNull();
    expect(parseSamSelectionResponse({ ...response, masks: [] })).toBeNull();
  });
});

it('parses a maximum-pixel source without a recursive regular expression', () => {
  const source = { width: 2048, height: 2048, rgbaBase64: Buffer.alloc(2048 * 2048 * 4).toString('base64'), sha256: digest };
  expect(parseSamSelectionRequest({ ...request, requestId: 'maximum', source })).not.toBeNull();
  expect(parseSamSelectionRequest({ ...request, requestId: 'thin', source: { ...source, width: 16_384, height: 256 } })).toBeNull();
});

it('refuses nonbinary mask bytes and nonfinite scores', () => {
  expect(parseSamSelectionResponse({ ...response, masks: [{ alpha8Base64: 'fw==', score: .5, scoreKind: 'predicted-iou' }] })).toBeNull();
  expect(parseSamSelectionResponse({ ...response, masks: [{ alpha8Base64: '/w==', score: NaN, scoreKind: 'predicted-iou' }] })).toBeNull();
});
