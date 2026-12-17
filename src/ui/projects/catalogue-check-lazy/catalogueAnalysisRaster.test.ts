import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/image/fastHeaderProbe', () => ({ probeImageMetadataDimensionsFast: vi.fn() }));
import { probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { catalogueRasterSize, runCatalogueRequest } from './catalogueWorkerRequests';
import { defaultCataloguePoolSize } from './catalogueAnalysis';

afterEach(() => vi.unstubAllGlobals());

it('sizes the analysis raster from the probed size without enlarging', () => {
  expect(catalogueRasterSize({ width: 6000, height: 4000 })).toEqual({ width: 320, height: 213 });
  expect(catalogueRasterSize({ width: 4000, height: 6000 })).toEqual({ width: 213, height: 320 });
  expect(catalogueRasterSize({ width: 200, height: 100 })).toEqual({ width: 200, height: 100 });
});

it('decodes a linked file at analysis size, never at full resolution, and reports the probed source size', async () => {
  // A portrait photo stored landscape: the probe already applies the orientation swap.
  vi.mocked(probeImageMetadataDimensionsFast).mockResolvedValue({ width: 4000, height: 6000 });
  const create = vi.fn(async () => ({ width: 213, height: 320, close: vi.fn() }));
  vi.stubGlobal('createImageBitmap', create);
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return { drawImage: vi.fn(), getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) }) }; }
  });
  const result = await runCatalogueRequest({ kind: 'file', file: new File([new Uint8Array(4)], 'a.jpg') });
  expect(create).toHaveBeenCalledOnce();
  expect(create.mock.calls[0]).toEqual([expect.any(File), { resizeWidth: 213, resizeHeight: 320, resizeQuality: 'high' }]);
  expect(result).toMatchObject({ width: 4000, height: 6000 });
});

it('uses up to 12 workers, at least 2', () => {
  for (const [cores, expected] of [[1, 2], [4, 2], [16, 8], [30, 12], [64, 12]] as const) {
    vi.stubGlobal('navigator', { hardwareConcurrency: cores });
    expect(defaultCataloguePoolSize()).toBe(expected);
  }
});
