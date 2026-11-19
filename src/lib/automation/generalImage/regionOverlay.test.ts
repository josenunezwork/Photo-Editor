import { describe, expect, it } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageRegionResource } from './regionProtocol';
import { renderRegionOverlayPixels } from './regionOverlay';
import type { GeneralImageRegionResource } from './regionTypes';
import type { GeneralImageAsset } from './types';

function encodeAlpha8(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

describe('region provenance and detected-vs-inferred overlay rendering', () => {
  it('draws inferred cells distinctly in amber and detected cells in blue, and preserves provenance through regionProtocol', () => {
    const width = 20;
    const height = 10;
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      rgba.set([100, 100, 100, 255], i * 4);
    }
    const source: GeneralImageAsset = {
      id: 'source',
      name: 'photo.png',
      role: 'source',
      ...encodeGeneralImagePixels(width, height, rgba)!,
    };

    const alpha = new Uint8Array(width * height);
    // Detected cell: x=2..7, y=2..7
    for (let y = 2; y < 7; y += 1) for (let x = 2; x < 7; x += 1) alpha[y * width + x] = 255;
    // Inferred cell: x=12..17, y=2..7
    for (let y = 2; y < 7; y += 1) for (let x = 12; x < 17; x += 1) alpha[y * width + x] = 255;

    const region: GeneralImageRegionResource = {
      id: 'region_1_1',
      taskId: 'task-1',
      intentEpoch: 0,
      sourceAssetId: 'source',
      sourceSha256: 'a'.repeat(64),
      maskSha256: 'b'.repeat(64),
      width,
      height,
      provenance: 'model',
      modelId: 'sam3.1-native',
      checkpointSha256: 'c'.repeat(64),
      version: 1,
      bounds: { x: 2, y: 2, width: 15, height: 5 },
      coverage: 0.25,
      score: 0.9,
      scoreKind: 'detector-confidence',
      detectionUnion: {
        basis: 'all-instances',
        instances: 2,
        detectedCount: 1,
        inferredCount: 1,
        inferredRects: [{ x: 12, y: 2, width: 5, height: 5 }],
      },
      parentIds: [],
      overlayPreviewId: 'region_1_1',
      alpha8Base64: encodeAlpha8(alpha),
    };

    // Round-trip through strict protocol parser preserves provenance.
    const parsed = parseGeneralImageRegionResource(JSON.parse(JSON.stringify(region)));
    expect(parsed?.provenance).toBe('model');
    if (parsed?.provenance === 'model') {
      expect(parsed.detectionUnion).toEqual({
        basis: 'all-instances',
        instances: 2,
        detectedCount: 1,
        inferredCount: 1,
        inferredRects: [{ x: 12, y: 2, width: 5, height: 5 }],
      });
    }

    const overlay = renderRegionOverlayPixels(source, region)!;
    expect(overlay).not.toBeNull();
    const out = decodeGeneralImagePixels(overlay)!;

    // Unmasked pixel stays unchanged grey [100, 100, 100].
    const bgOff = (0 * width + 0) * 4;
    expect([out[bgOff], out[bgOff + 1], out[bgOff + 2]]).toEqual([100, 100, 100]);

    // Detected cell interior (4, 4) is blue-tinted (B > R).
    const detOff = (4 * width + 4) * 4;
    expect(out[detOff + 2]!).toBeGreaterThan(out[detOff]! + 50);

    // Inferred cell interior (14, 4) is amber-tinted (R > B), visibly distinct from detected blue.
    const infOff = (4 * width + 14) * 4;
    expect(out[infOff]!).toBeGreaterThan(out[infOff + 2]! + 50);
  });

  it('rejects malformed provenance where detectedCount + inferredCount !== instances or inferredRects length mismatches', () => {
    const base = {
      id: 'region_1_1',
      taskId: 'task-1',
      intentEpoch: 0,
      sourceAssetId: 'source',
      sourceSha256: 'a'.repeat(64),
      maskSha256: 'b'.repeat(64),
      width: 10,
      height: 10,
      provenance: 'model',
      modelId: 'sam3.1-native',
      checkpointSha256: 'c'.repeat(64),
      version: 1,
      bounds: { x: 0, y: 0, width: 10, height: 10 },
      coverage: 0.5,
      score: 0.9,
      scoreKind: 'detector-confidence',
      parentIds: [],
      overlayPreviewId: null,
      alpha8Base64: encodeAlpha8(new Uint8Array(100)),
    };

    expect(parseGeneralImageRegionResource({
      ...base,
      detectionUnion: { basis: 'all-instances', instances: 5, detectedCount: 3, inferredCount: 1, inferredRects: [{ x: 0, y: 0, width: 2, height: 2 }] },
    })).toBeNull();

    expect(parseGeneralImageRegionResource({
      ...base,
      detectionUnion: { basis: 'all-instances', instances: 5, detectedCount: 4, inferredCount: 1 },
    })).toBeNull();
  });
});
