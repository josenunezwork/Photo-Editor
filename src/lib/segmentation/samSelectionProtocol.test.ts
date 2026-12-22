import { describe, expect, it } from 'vitest';

import { SAM_SELECTION_CHECKPOINT_SHA256, SAM_SELECTION_MAX_PROMPTS, SAM_SELECTION_MODEL_ID, SAM_SELECTION_VERSION, parseSamSelectionRequest, parseSamSelectionResponse, parseSamSelectionStatus } from './samSelectionProtocol';
import { createHash } from 'node:crypto';
import { SAM31_CHECKPOINT_SHA256, SAM31_MAX_CANDIDATES, SAM31_MAX_RESPONSE_BYTES, SAM31_MAX_TEXT_CANDIDATES, SAM31_MAX_UNION_INSTANCES, SAM31_MODEL_ID, SAM31_VERSION, parseSam31Request, parseSam31Response, parseSam31Status } from './sam31Protocol';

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

describe('sam31Protocol', () => {
  const rgba = Buffer.from([0, 0, 0, 255]);
  const source = { width: 1, height: 1, rgbaBase64: rgba.toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') };
  describe('SAM 3.1 selection protocol', () => {
    it('accepts bounded interactive and text inputs', () => {
      expect(parseSam31Request({ version: SAM31_VERSION, requestId: 'interactive', source, mode: 'interactive', prompts: { foreground: [[.5, .5]], background: [], box: null } })).toMatchObject({ mode: 'interactive' });
      expect(parseSam31Request({ version: SAM31_VERSION, requestId: 'text', source, mode: 'text', text: 'truck' })).toMatchObject({ mode: 'text', text: 'truck' });
      expect(parseSam31Request({ version: SAM31_VERSION, requestId: 'empty', source, mode: 'text', text: ' ' })).toBeNull();
    });
    it('keeps score meanings separate by mode', () => {
      const base = { version: SAM31_VERSION, requestId: 'response', sourceSha256: source.sha256, width: 1, height: 1, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', score: .5 }], detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 } };
      expect(parseSam31Response({ ...base, mode: 'interactive', masks: [{ ...base.masks[0], scoreKind: 'predicted-iou' }] })).not.toBeNull();
      expect(parseSam31Response({ ...base, mode: 'text', masks: [{ ...base.masks[0], scoreKind: 'detector-confidence' }] })).not.toBeNull();
      expect(parseSam31Response({ ...base, mode: 'text', masks: [{ ...base.masks[0], scoreKind: 'predicted-iou' }] })).toBeNull();
      expect(parseSam31Response({ ...base, mode: 'text', detectedCount: 2, hasMore: false, masks: [{ ...base.masks[0], scoreKind: 'detector-confidence' }] })).toBeNull();
    });
    it('keeps up to twelve text masks, a full-set union up to 128 instances, and four interactive ones', () => {
      expect([SAM31_MAX_TEXT_CANDIDATES, SAM31_MAX_CANDIDATES, SAM31_MAX_UNION_INSTANCES]).toEqual([12, 4, 128]);
      // Twelve full-size masks plus one full-set union mask at the pixel cap, base64, plus a 128 KiB envelope.
      expect(SAM31_MAX_RESPONSE_BYTES).toBe(13 * 5_592_408 + 131_072);
      const base = { version: SAM31_VERSION, requestId: 'many', sourceSha256: source.sha256, width: 1, height: 1, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', hasMore: false, elapsedMs: { encode: 1, decode: 1 } };
      const masks = (count: number, scoreKind: string) => Array.from({ length: count }, () => ({ alpha8Base64: '/w==', score: 0.9, scoreKind }));
      expect(parseSam31Response({ ...base, mode: 'text', masks: masks(12, 'detector-confidence'), detectedCount: 12 })?.masks).toHaveLength(12);
      expect(parseSam31Response({ ...base, mode: 'text', masks: masks(12, 'detector-confidence'), detectedCount: 15, hasMore: true })).toMatchObject({ detectedCount: 15, hasMore: true });
      expect(parseSam31Response({ ...base, mode: 'text', masks: masks(13, 'detector-confidence'), detectedCount: 13 })).toBeNull();
      expect(parseSam31Response({ ...base, mode: 'interactive', masks: masks(4, 'predicted-iou'), detectedCount: 4 })?.masks).toHaveLength(4);
      expect(parseSam31Response({ ...base, mode: 'interactive', masks: masks(5, 'predicted-iou'), detectedCount: 5 })).toBeNull();

      // Full-set acceptedUnion + acceptedBoxes for >12 instances.
      const twoPxSource = Buffer.alloc(2 * 1 * 4, 255);
      const twoPxSha = createHash('sha256').update(twoPxSource).digest('hex');
      const halfAlpha = Buffer.from([255, 0]).toString('base64');
      const acceptedBoxes = Array.from({ length: 51 }, (_, index) => ({ score: 0.9 - index * 0.001, bbox: { x: 0, y: 0, width: 1, height: 1 }, area: 1 }));
      const parsed = parseSam31Response({
        ...base,
        sourceSha256: twoPxSha,
        width: 2,
        height: 1,
        mode: 'text',
        masks: Array.from({ length: 12 }, () => ({ alpha8Base64: halfAlpha, score: 0.9, scoreKind: 'detector-confidence' })),
        detectedCount: 51,
        hasMore: true,
        acceptedUnion: { alpha8Base64: halfAlpha, instances: 51, minScore: 0.85, areaFraction: 0.5 },
        acceptedBoxes,
      });
      expect(parsed?.acceptedUnion?.instances).toBe(51);
      expect(parsed?.acceptedBoxes).toHaveLength(51);
    });
    it('accepts a text no-match but requires interactive candidates', () => {
      const base = { version: SAM31_VERSION, requestId: 'empty-response', sourceSha256: source.sha256, width: 1, height: 1, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', masks: [], detectedCount: 0, hasMore: false, elapsedMs: { encode: 1, decode: 1 } };
      expect(parseSam31Response({ ...base, mode: 'text' })).toMatchObject({ mode: 'text', masks: [] });
      expect(parseSam31Response({ ...base, mode: 'interactive' })).toBeNull();
    });
    it('requires the qualified capabilities only when ready', () => {
      expect(parseSam31Status({ version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['interactive', 'text'] })).not.toBeNull();
      expect(parseSam31Status({ version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['interactive'] })).toBeNull();
    });
  });
});
