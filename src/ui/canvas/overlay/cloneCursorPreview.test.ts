// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { CloneCursorPreview } from './cloneCursorPreview';

afterEach(() => vi.restoreAllMocks());

it('draws a clipped source swatch at the actual cursor diameter and caches readbacks', () => {
  const putImageData = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  const context = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), clip: vi.fn(), drawImage: vi.fn(), globalAlpha: 1 } as unknown as CanvasRenderingContext2D;
  const read = vi.fn(() => ({ width: 2, height: 2, data: new Uint8Array(16).fill(255) }));
  const preview = new CloneCursorPreview();
  preview.draw(context, 'source-a', read, 100, 80, 30);
  preview.draw(context, 'source-a', read, 120, 90, 30);
  expect(read).toHaveBeenCalledOnce();
  expect(putImageData).toHaveBeenCalledOnce();
  expect(context.arc).toHaveBeenLastCalledWith(120, 90, 30, 0, Math.PI * 2);
  expect(context.drawImage).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement), 90, 60, 60, 60);
  preview.draw(context, 'source-b', read, 120, 90, 30);
  expect(read).toHaveBeenCalledTimes(2);
  vi.unstubAllGlobals();
});
