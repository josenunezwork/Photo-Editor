import { describe, expect, it, vi } from 'vitest';

import {
  REGION_SUGGESTION_PREVIEW_MAX_BYTES,
  buildRegionSuggestionPreview,
  type RegionSuggestionPreviewCanvas,
} from './regionSuggestionPreview';

function png(width: number, height: number, byteLength = 24): Blob {
  const bytes = new Uint8Array(Math.max(24, byteLength));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer); view.setUint32(16, width); view.setUint32(20, height);
  return new Blob([bytes], { type: 'image/png' });
}

function canvas(result: Blob): { canvas: RegionSuggestionPreviewCanvas; clearRect: ReturnType<typeof vi.fn>; drawImage: ReturnType<typeof vi.fn> } {
  const clearRect = vi.fn(); const drawImage = vi.fn();
  return { canvas: { convertToBlob: vi.fn(async () => result), getContext: vi.fn(() => ({ clearRect, drawImage })) }, clearRect, drawImage };
}

function dependencies(width: number, height: number, result = png(width, height), sourceWidth = width, sourceHeight = height) {
  const close = vi.fn(); const rendered = canvas(result);
  return {
    close,
    createCanvas: vi.fn(() => rendered.canvas),
    createImageBitmap: vi.fn(async () => ({ close, height, width })),
    probeEncodedDimensions: vi.fn(async () => ({ height: sourceHeight, width: sourceWidth })),
    rendered,
  };
}

describe('region suggestion preview', () => {
  it.each([
    [1200, 600, 512, 256],
    [100, 1000, 51, 512],
    [320, 240, 320, 240],
  ])('bounds landscape, portrait, and no-upscale images', async (sourceWidth, sourceHeight, width, height) => {
    const seam = dependencies(width, height, png(width, height), sourceWidth, sourceHeight);
    const preview = await buildRegionSuggestionPreview(png(sourceWidth, sourceHeight), { height: sourceHeight, width: sourceWidth }, seam);
    expect(preview).toMatchObject({ byteLength: 24, height, mimeType: 'image/png', sourceHeight, sourceWidth, width });
    expect(seam.createCanvas).toHaveBeenCalledWith(height, width);
    expect(seam.rendered.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, width, height);
    expect(seam.createImageBitmap).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ imageOrientation: 'from-image', resizeHeight: height, resizeWidth: width }));
    expect(seam.close).toHaveBeenCalledOnce();
  });

  it('uses the same exact PNG bytes for the data URL the UI displays and companion sends', async () => {
    const output = png(2, 1); const seam = dependencies(2, 1, output);
    const preview = await buildRegionSuggestionPreview(png(2, 1), { height: 1, width: 2 }, seam);
    const encoded = preview.dataUrl.slice('data:image/png;base64,'.length);
    expect(preview.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(new Uint8Array(Buffer.from(encoded, 'base64'))).toEqual(new Uint8Array(await preview.blob.arrayBuffer()));
    expect(preview.blob).toBe(output);
  });

  it('fails closed on byte, output MIME, and output dimension problems while closing the bitmap', async () => {
    for (const output of [png(2, 1, REGION_SUGGESTION_PREVIEW_MAX_BYTES + 1), new Blob([new Uint8Array([1])], { type: 'image/png' }), png(3, 1)]) {
      const seam = dependencies(2, 1, output);
      await expect(buildRegionSuggestionPreview(png(2, 1), { height: 1, width: 2 }, seam)).rejects.toThrow(/byte length|PNG dimensions|MIME/);
      expect(seam.close).toHaveBeenCalledOnce();
    }
    const wrongMime = dependencies(2, 1, new Blob([new Uint8Array(await png(2, 1).arrayBuffer())], { type: 'image/jpeg' }));
    await expect(buildRegionSuggestionPreview(png(2, 1), { height: 1, width: 2 }, wrongMime)).rejects.toThrow('MIME');
    expect(wrongMime.close).toHaveBeenCalledOnce();
  });

  it('fails closed if a decoder, canvas context, or PNG encoder is unavailable and always closes decoded bitmaps', async () => {
    await expect(buildRegionSuggestionPreview(png(2, 1), { height: 1, width: 2 }, { createImageBitmap: undefined })).rejects.toThrow('decoder');
    const noCanvas = dependencies(2, 1);
    await expect(buildRegionSuggestionPreview(png(2, 1), { height: 1, width: 2 }, { createCanvas: () => null, createImageBitmap: noCanvas.createImageBitmap, probeEncodedDimensions: noCanvas.probeEncodedDimensions })).rejects.toThrow('Canvas2D');
    expect(noCanvas.close).toHaveBeenCalledOnce();
    const noContext = dependencies(2, 1); noContext.createCanvas.mockReturnValue({ getContext: () => null });
    await expect(buildRegionSuggestionPreview(png(2, 1), { height: 1, width: 2 }, noContext)).rejects.toThrow('Canvas2D');
    expect(noContext.close).toHaveBeenCalledOnce();
    const noEncoder = dependencies(2, 1); noEncoder.createCanvas.mockReturnValue({ getContext: () => ({ clearRect: vi.fn(), drawImage: vi.fn() }) });
    await expect(buildRegionSuggestionPreview(png(2, 1), { height: 1, width: 2 }, noEncoder)).rejects.toThrow('PNG encoder');
    expect(noEncoder.close).toHaveBeenCalledOnce();
  });

  it('closes a decoded bitmap when dimension validation fails', async () => {
    const close = vi.fn();
    await expect(buildRegionSuggestionPreview(png(2, 1), { height: 1, width: 2 }, {
      createImageBitmap: async () => ({ close, height: 0, width: 2 }),
      probeEncodedDimensions: async () => ({ height: 1, width: 2 }),
    })).rejects.toThrow('dimensions');
    expect(close).toHaveBeenCalledOnce();
  });

  it('uses an axis-swapped decoded-upright JPEG witness for preview sizing and rejects unrelated witnesses before decode', async () => {
    const swapped = dependencies(384, 512, png(384, 512), 4000, 3000);
    const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    const preview = await buildRegionSuggestionPreview(jpeg, { height: 4000, width: 3000 }, swapped);
    expect(preview).toMatchObject({ height: 512, sourceHeight: 4000, sourceWidth: 3000, width: 384 });
    expect(swapped.createImageBitmap).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ resizeHeight: 512, resizeWidth: 384 }));
    const mismatch = dependencies(2, 1, png(2, 1), 4000, 3000);
    await expect(buildRegionSuggestionPreview(jpeg, { height: 3999, width: 3000 }, mismatch)).rejects.toThrow('decoded-upright dimensions do not match');
    expect(mismatch.createImageBitmap).not.toHaveBeenCalled();
  });
});
