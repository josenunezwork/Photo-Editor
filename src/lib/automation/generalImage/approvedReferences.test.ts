import { describe, expect, it } from 'vitest';
import {
  approvedReferencesOf,
  approvedReferenceTargetDimensions,
  boundGeneralImageReferenceAsset,
  boundGeneralImageReferencePixels,
  GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS,
  GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
  imageServiceSupportsApprovedReferences,
  parseGeneralImageApprovedReference,
  parseGeneralImageApprovedReferenceDigests,
  parseGeneralImageApprovedReferences,
} from './approvedReferences';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import type { GeneralImageAsset } from './types';

function solidRef(id: string, width: number, height: number, rgba: readonly [number, number, number, number]): GeneralImageAsset {
  const bytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < bytes.length; i += 4) {
    bytes[i] = rgba[0];
    bytes[i + 1] = rgba[1];
    bytes[i + 2] = rgba[2];
    bytes[i + 3] = rgba[3];
  }
  return { id, name: `${id}.png`, role: 'reference', ...encodeGeneralImagePixels(width, height, bytes)! };
}

describe('approvedReferences', () => {
  it('bounds dimensions to maxEdge and maxPixels without upscaling', () => {
    expect(approvedReferenceTargetDimensions(800, 600)).toEqual({ width: 800, height: 600 });
    expect(approvedReferenceTargetDimensions(2048, 900)).toEqual({ width: 2048, height: 900 });
    const twelveMp = approvedReferenceTargetDimensions(4000, 3000)!;
    expect(twelveMp.width).toBeLessThanOrEqual(GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxEdge);
    expect(twelveMp.height).toBeLessThanOrEqual(GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxEdge);
    expect(twelveMp.width * twelveMp.height).toBeLessThanOrEqual(GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxPixels);
    expect(twelveMp.width).toBeGreaterThan(1000);
    const wide = approvedReferenceTargetDimensions(4096, 400)!;
    expect(wide.width).toBe(2048);
    expect(wide.height).toBe(200);
  });

  it('downsamples oversized reference assets in straight-alpha RGBA without a 2D canvas', () => {
    // 2500x1000 exceeds maxEdge (2048) and maxPixels (2,000,000).
    const srcW = 2500;
    const srcH = 1000;
    const bytes = new Uint8Array(srcW * srcH * 4);
    for (let i = 0; i < bytes.length; i += 4) {
      bytes[i] = 40;
      bytes[i + 1] = 120;
      bytes[i + 2] = 200;
      bytes[i + 3] = 255;
    }
    const bounded = boundGeneralImageReferencePixels(srcW, srcH, bytes)!;
    expect(bounded.width).toBeLessThanOrEqual(GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxEdge);
    expect(bounded.height).toBeLessThanOrEqual(GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxEdge);
    expect(bounded.width * bounded.height).toBeLessThanOrEqual(GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxPixels);
    const decoded = decodeGeneralImagePixels(bounded)!;
    expect([decoded[0], decoded[1], decoded[2], decoded[3]]).toEqual([40, 120, 200, 255]);

    const small = solidRef('small-ref', 4, 4, [10, 20, 30, 255]);
    expect(boundGeneralImageReferenceAsset(small)).toBe(small);
  });

  it('fails closed unless disclosed is strictly true and role is reference', () => {
    const ref = solidRef('ref-1', 4, 4, [10, 20, 30, 255]);
    const digest = 'a'.repeat(64);
    expect(parseGeneralImageApprovedReference({
      asset: ref,
      purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
      disclosed: true,
      pixelSha256: digest,
    })).toMatchObject({ asset: { id: 'ref-1' }, disclosed: true, pixelSha256: digest });

    expect(parseGeneralImageApprovedReference({
      asset: ref,
      purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
      disclosed: false,
    })).toBeNull();
    expect(parseGeneralImageApprovedReference({
      asset: ref,
      purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
    })).toBeNull();
    expect(parseGeneralImageApprovedReference({
      asset: { ...ref, role: 'source' },
      purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
      disclosed: true,
    })).toBeNull();
    expect(parseGeneralImageApprovedReference({
      asset: ref,
      purpose: '   ',
      disclosed: true,
    })).toBeNull();
    expect(parseGeneralImageApprovedReference({
      asset: ref,
      purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
      disclosed: true,
      pixelSha256: 'not-a-digest',
    })).toBeNull();
  });

  it('parses bounded unique reference lists and verifies matching digests', () => {
    const a = { asset: solidRef('ref-a', 4, 4, [1, 2, 3, 255]), purpose: 'Match material.', disclosed: true as const, pixelSha256: 'a'.repeat(64) };
    const b = { asset: solidRef('ref-b', 4, 4, [4, 5, 6, 255]), purpose: 'Match lighting.', disclosed: true as const, pixelSha256: 'b'.repeat(64) };
    const parsed = parseGeneralImageApprovedReferences([a, b])!;
    expect(parsed).toHaveLength(2);
    expect(parseGeneralImageApprovedReferences([])).toBeNull();
    expect(parseGeneralImageApprovedReferences([a, a])).toBeNull();
    expect(parseGeneralImageApprovedReferences([a, { ...b, disclosed: false }])).toBeNull();

    expect(parseGeneralImageApprovedReferenceDigests(['a'.repeat(64), 'b'.repeat(64)], parsed)).toEqual(['a'.repeat(64), 'b'.repeat(64)]);
    expect(parseGeneralImageApprovedReferenceDigests(['a'.repeat(64), 'c'.repeat(64)], parsed)).toBeNull();
    expect(parseGeneralImageApprovedReferenceDigests(['a'.repeat(64)], parsed)).toBeNull();

    expect(approvedReferencesOf({})).toEqual([]);
    expect(approvedReferencesOf({ approvedReference: a })).toEqual([a]);
    expect(approvedReferencesOf({ approvedReferences: parsed })).toEqual(parsed);
  });

  it('identifies image services that admit approved references', () => {
    expect(imageServiceSupportsApprovedReferences({ provider: 'gemini' })).toBe(true);
    expect(imageServiceSupportsApprovedReferences({ provider: 'openai' })).toBe(false);
    expect(imageServiceSupportsApprovedReferences({ provider: 'openai', executionRevision: 'openai-image-png-v5' })).toBe(false);
    expect(imageServiceSupportsApprovedReferences({ provider: 'openai', executionRevision: 'openai-image-png-v6' })).toBe(true);
    expect(imageServiceSupportsApprovedReferences(null)).toBe(false);
  });
});
