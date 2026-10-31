import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeGeneralImagePixels } from './pixels';
import { measureGeneralImageRegion } from './regionMeasurement';
import type { GeneralImageRegionResource } from './regionTypes';

const image = (bytes: number[]) => encodeGeneralImagePixels(3, 1, new Uint8Array(bytes))!;

describe('general image region measurement', () => {
  it('excludes transparent hidden RGB from luma while reflecting opacity changes', async () => {
    const before = new Uint8Array([255, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 255]);
    const alpha = new Uint8Array([255, 0, 0]);
    const source = { id: 'source', name: 'Photo', role: 'source' as const, ...image([...before]) };
    const region: GeneralImageRegionResource = { id: 'region-1', taskId: 'task-1', intentEpoch: 2, sourceAssetId: 'source', sourceSha256: await sha256Bytes(before), maskSha256: await sha256Bytes(alpha), width: 3, height: 1, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1 / 3, parentIds: ['original'], overlayPreviewId: null, provenance: 'derived', modelId: 'derived', checkpointSha256: null, score: null, scoreKind: null, alpha8Base64: btoa(String.fromCharCode(...alpha)) };
    const input = { source, region, protectionMask: null, taskId: 'task-1', intentEpoch: 2 };
    const hiddenRgb = await measureGeneralImageRegion({ ...input, candidate: image([0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 0, 255]) });
    expect(hiddenRgb).toMatchObject({ changedInsidePixels: 1, meanInsideLumaBefore: 0, meanInsideLumaAfter: 0, meanInsideLumaDelta: 0 });
    const revealed = await measureGeneralImageRegion({ ...input, candidate: image([255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]) });
    expect(revealed?.meanInsideLumaDelta).toBeCloseTo(0.2126 * 255);
  });

  it('binds exact bytes and counts changes using region and original protection support', async () => {
    const before = new Uint8Array([10, 10, 10, 255, 20, 20, 20, 255, 30, 30, 30, 255]);
    const alpha = new Uint8Array([255, 128, 0]);
    const source = { id: 'source', name: 'Photo', role: 'source' as const, ...image([...before]) };
    const candidate = image([20, 20, 20, 255, 25, 20, 20, 255, 30, 30, 30, 255]);
    const protectionMask = { id: 'mask', name: 'Allowed', role: 'mask' as const, ...image([255, 255, 255, 255, 255, 255, 255, 0, 255, 255, 255, 255]) };
    const region: GeneralImageRegionResource = { id: 'region-1', taskId: 'task-1', intentEpoch: 2, sourceAssetId: 'source', sourceSha256: await sha256Bytes(before), maskSha256: await sha256Bytes(alpha), width: 3, height: 1, version: 1, bounds: { x: 0, y: 0, width: 2, height: 1 }, coverage: 0.5, parentIds: [], overlayPreviewId: null, provenance: 'derived', modelId: 'derived', checkpointSha256: null, score: null, scoreKind: null, alpha8Base64: btoa(String.fromCharCode(...alpha)) };
    const input = { source, candidate, region, protectionMask, taskId: 'task-1', intentEpoch: 2 };
    const result = await measureGeneralImageRegion(input);
    expect(result).toMatchObject({ insidePixels: 1, outsidePixels: 2, changedInsidePixels: 1, changedOutsidePixels: 1, maxOutsideRegionDelta: 5 });
    expect(result?.meanInsideLumaDelta).toBeCloseTo(10);
    expect(result?.protectionMaskSha256).toBe(await sha256Bytes(new Uint8Array([255, 255, 255, 255, 255, 255, 255, 0, 255, 255, 255, 255])));
    expect(await measureGeneralImageRegion({ ...input, intentEpoch: 3 })).toBeNull();
    expect(await measureGeneralImageRegion({ ...input, region: { ...region, maskSha256: '0'.repeat(64) } })).toBeNull();
    expect(await measureGeneralImageRegion({ ...input, region: { ...region, sourceSha256: '0'.repeat(64) } })).toBeNull();
    expect(await measureGeneralImageRegion({ ...input, candidate: { ...candidate, width: 2 } })).toBeNull();
  });
});
