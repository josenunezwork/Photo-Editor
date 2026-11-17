// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { loadOriginalVersionPreview, loadOriginalVersionRegion } from './originalVersionPreview';
import type { VersionReviewSource } from './versionReviewModel';

vi.mock('@/lib/image/fastHeaderProbe', () => ({ probeImageDimensionsFast: vi.fn(async () => ({ width: 8495, height: 5663 })) }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('reads one linked File per visit for fitted preview and bounded native detail without storing or editing the original', async () => {
  const file = new File(['photo'], 'photo.jpg');
  const getFile = vi.fn(async () => file);
  const close = vi.fn();
  const createBitmap = vi.fn(async (_file: File, cropOrOptions: number | ImageBitmapOptions, _y?: number, w?: number, h?: number) => ({
    width: typeof cropOrOptions === 'number' ? w! : cropOrOptions.resizeWidth!,
    height: typeof cropOrOptions === 'number' ? h! : cropOrOptions.resizeHeight!, close,
  }));
  vi.stubGlobal('createImageBitmap', createBitmap);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(),
    getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
  } as unknown as CanvasRenderingContext2D);
  const source: VersionReviewSource = { tileDocumentId: '', title: 'Photo', originalHandle: { getFile } as unknown as FileSystemFileHandle };
  expect(await loadOriginalVersionPreview(source)).toMatchObject({ sourceWidth: 8495, sourceHeight: 5663, pixels: { width: 1024, height: 683 } });
  expect(createBitmap).toHaveBeenCalledWith(file, { resizeWidth: 1024, resizeHeight: 683, resizeQuality: 'high' });
  expect(await loadOriginalVersionRegion(source, { width: 8495, height: 5663 }, { x: -50, y: 5500, width: 2000, height: 2000 }))
    .toMatchObject({ x: 0, y: 4063, pixels: { width: 1600, height: 1600 } });
  expect(getFile).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledTimes(2);
  expect(probeImageDimensionsFast).toHaveBeenCalledWith(file);
});

it('does not request permission or read a linked file when access is no longer granted', async () => {
  const getFile = vi.fn(), requestPermission = vi.fn();
  const source: VersionReviewSource = { tileDocumentId: '', title: 'Photo', originalHandle: {
    queryPermission: vi.fn(async () => 'prompt'), getFile, requestPermission,
  } as unknown as FileSystemFileHandle };
  expect(await loadOriginalVersionPreview(source)).toBeNull();
  expect(getFile).not.toHaveBeenCalled();
  expect(requestPermission).not.toHaveBeenCalled();
});
