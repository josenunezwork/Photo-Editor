import { describe, expect, it } from 'vitest';
import { bytesToBase64 } from './pixels';
import { decodeSceneSamMasks, parseGeneralImageSceneSamResult, type GeneralImageSceneSamWireMask } from './sceneSamProtocol';

describe('scene SAM protocol', () => {
  it('preserves every raw mask admission and metadata field', () => {
    const mask = {
      alpha8Base64: bytesToBase64(new Uint8Array([255, 0, 255, 0])),
      width: 2, height: 2, score: 0.85, scoreKind: 'detector-confidence',
      regionId: 'r1', unreliable: true, cleanupGuarded: true, alreadyGrown: true,
      label: 'mark', detectedCount: 2, inferredCount: 1,
    } as const satisfies Required<GeneralImageSceneSamWireMask>;
    const parsed = parseGeneralImageSceneSamResult({ kind: 'masks', masks: [mask] });
    expect(parsed).toEqual({ kind: 'masks', masks: [mask] });
    expect(decodeSceneSamMasks(parsed)?.[0]).toMatchObject({ unreliable: true, cleanupGuarded: true, alreadyGrown: true });
    expect(parseGeneralImageSceneSamResult({ kind: 'masks', masks: [{ ...mask, unreliable: false }] })).toBeNull();
  });
});

it('requires a positive empty-detection receipt for person protection', () => {
  const legacy = { kind: 'masks', masks: [] };
  expect(decodeSceneSamMasks(parseGeneralImageSceneSamResult(legacy))).toBeNull();
  expect(decodeSceneSamMasks(parseGeneralImageSceneSamResult({ ...legacy, unavailable: true }))).toBeNull();
  expect(decodeSceneSamMasks(parseGeneralImageSceneSamResult({ ...legacy, confirmedEmpty: true }))).toEqual([]);
  expect(parseGeneralImageSceneSamResult({ kind: 'masks', masks: [], unavailable: false })).toBeNull();
  expect(parseGeneralImageSceneSamResult({ ...legacy, unavailable: true, confirmedEmpty: true })).toBeNull();
});
