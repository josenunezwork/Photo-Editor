import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, parseSam31Request, parseSam31Response, parseSam31Status } from './sam31Protocol';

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
