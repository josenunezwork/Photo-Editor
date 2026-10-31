import { describe, expect, it } from 'vitest';

import { SAM2_CHECKPOINT_SHA256, SAM2_MODEL_ID, SAM2_VERSION, parseSam2Request, parseSam2Response, parseSam2Status } from './sam2Protocol';

const rgba = 'AAAAAA==';
const digest = 'a'.repeat(64);

describe('SAM 2 selection protocol', () => {
  it('accepts bounded, exact point and source input', () => {
    expect(parseSam2Request({ version: SAM2_VERSION, requestId: 'request_1', source: { width: 1, height: 1, rgbaBase64: rgba, sha256: digest }, prompts: { foreground: [[0.5, 0.5]], background: [], box: null } })).toEqual(expect.objectContaining({ requestId: 'request_1' }));
  });

  it('rejects unknown fields, malformed bytes, and empty prompts', () => {
    const request = { version: SAM2_VERSION, requestId: 'request_1', source: { width: 1, height: 1, rgbaBase64: rgba, sha256: digest }, prompts: { foreground: [[0.5, 0.5]], background: [], box: null } };
    expect(parseSam2Request({ ...request, extra: true })).toBeNull();
    expect(parseSam2Request({ ...request, source: { ...request.source, rgbaBase64: 'x' } })).toBeNull();
    expect(parseSam2Request({ ...request, prompts: { foreground: [], background: [], box: null } })).toBeNull();
  });

  it('validates only trustworthy metadata and masks', () => {
    expect(parseSam2Status({ version: SAM2_VERSION, state: 'ready', modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps' })).not.toBeNull();
    expect(parseSam2Status({ version: SAM2_VERSION, state: 'ready', modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: null })).toBeNull();
    expect(parseSam2Response({ version: SAM2_VERSION, requestId: 'request_1', sourceSha256: digest, width: 1, height: 1, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: 'AA==', confidence: 0.5 }], elapsedMs: { encode: 1, decode: 1 } })).not.toBeNull();
    expect(parseSam2Response({ version: SAM2_VERSION, requestId: 'request_1', sourceSha256: digest, width: 1, height: 1, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: 'AAAA', confidence: 0.5 }], elapsedMs: { encode: 1, decode: 1 } })).toBeNull();
  });
});

it('parses a maximum-pixel source without a recursive regular expression', () => {
  const source = { width: 2048, height: 2048, rgbaBase64: Buffer.alloc(2048 * 2048 * 4).toString('base64'), sha256: digest };
  expect(parseSam2Request({ version: SAM2_VERSION, requestId: 'maximum', source, prompts: { foreground: [[.5, .5]], background: [], box: null } })).not.toBeNull();
  expect(parseSam2Request({ version: SAM2_VERSION, requestId: 'thin', source: { ...source, width: 16_384, height: 256 }, prompts: { foreground: [[.5, .5]], background: [], box: null } })).toBeNull();
});
it('refuses nonbinary mask bytes and nonfinite confidence', () => {
  const base = { version: SAM2_VERSION, requestId: 'mask', sourceSha256: digest, width: 1, height: 1, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps', elapsedMs: { encode: 1, decode: 1 } };
  expect(parseSam2Response({ ...base, masks: [{ alpha8Base64: 'fw==', confidence: .5 }] })).toBeNull();
  expect(parseSam2Response({ ...base, masks: [{ alpha8Base64: '/w==', confidence: NaN }] })).toBeNull();
});
