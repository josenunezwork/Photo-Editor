import { describe, expect, it } from 'vitest';
import { bytesToBase64, encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageSceneSamRequest, parseGeneralImageSceneSamResult, type GeneralImageSceneSamWireMask } from './sceneSamProtocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';

describe('scene SAM protocol', () => {
  it('preserves every raw mask admission and metadata field', () => {
    const mask = {
      alpha8Base64: bytesToBase64(new Uint8Array([255, 0, 255, 0])),
      width: 2, height: 2, score: 0.85, scoreKind: 'detector-confidence',
      regionId: 'r1', unreliable: true, cleanupGuarded: true, alreadyGrown: true,
      label: 'mark', detectedCount: 2, inferredCount: 1,
    } as const satisfies Required<GeneralImageSceneSamWireMask>;
    expect(parseGeneralImageSceneSamResult({ kind: 'masks', masks: [mask] })).toEqual({ kind: 'masks', masks: [mask] });
    expect(parseGeneralImageSceneSamResult({ kind: 'masks', masks: [{ ...mask, unreliable: false }] })).toBeNull();
  });

  it('accepts a bounded text crop and rejects out-of-frame crops', () => {
    const source = encodeGeneralImagePixels(4, 4, new Uint8Array(64))!;
    const request = { version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-text', source, sourceSha256: 'a'.repeat(64), text: 'words', near: { x: 1, y: 1, width: 2, height: 2 } };
    expect(parseGeneralImageSceneSamRequest(request)).toEqual(request);
    expect(parseGeneralImageSceneSamRequest({ ...request, near: { x: 3, y: 1, width: 2, height: 2 } })).toBeNull();
  });
});

it('distinguishes a verified empty detection from an unavailable segmenter', () => {
  expect(parseGeneralImageSceneSamResult({ kind: 'masks', masks: [] })).toEqual({ kind: 'masks', masks: [] });
  expect(parseGeneralImageSceneSamResult({ kind: 'masks', masks: [], unavailable: true }))
    .toEqual({ kind: 'masks', masks: [], unavailable: true });
  expect(parseGeneralImageSceneSamResult({ kind: 'masks', masks: [], unavailable: false })).toBeNull();
});
