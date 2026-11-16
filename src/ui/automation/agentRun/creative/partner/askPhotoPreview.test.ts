import { afterEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { createAskPhotoPreviewUrl, sampleAskPhotoPreviewPixels, sampleAskPhotoPreviewPixelsAsync } from './askPhotoPreview';

describe('askPhotoPreview bounded sampling', () => {
  afterEach(() => {
    useEditorStore.getState().setResourceBridge(null);
  });

  it('prefers async PBO captureCompositeSampleAsync over synchronous readback when offered by resourceBridge', async () => {
    const reduced = { width: 480, height: 320, data: new Uint8Array(480 * 320 * 4).fill(180) };
    const captureCompositeSampleAsync = vi.fn(async () => reduced);
    const captureCompositeSample = vi.fn(() => {
      throw new Error('synchronous captureCompositeSample must not run when captureCompositeSampleAsync is available');
    });
    const fallback = vi.fn(() => null);
    const abort = new AbortController();

    useEditorStore.getState().setResourceBridge({
      captureCompositeSample,
      captureCompositeSampleAsync,
    } as unknown as LayerResourceBridge);

    await expect(sampleAskPhotoPreviewPixelsAsync(fallback, 480, abort.signal)).resolves.toBe(reduced);
    expect(captureCompositeSampleAsync).toHaveBeenCalledWith(480, abort.signal);
    expect(captureCompositeSample).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  it('uses GPU-downscaled captureCompositeSample instead of full-resolution sampleMergedPixels when the bridge is attached', () => {
    const reduced = { width: 480, height: 360, data: new Uint8Array(480 * 360 * 4).fill(200) };
    const captureCompositeSample = vi.fn(() => reduced);
    const fullReadback = vi.fn(() => {
      throw new Error('full-resolution sampleMergedPixels must not run when resourceBridge is available');
    });

    useEditorStore.getState().setResourceBridge({
      captureCompositeSample,
    } as unknown as LayerResourceBridge);

    expect(sampleAskPhotoPreviewPixels(fullReadback, 480)).toBe(reduced);
    expect(captureCompositeSample).toHaveBeenCalledWith(480);
    expect(fullReadback).not.toHaveBeenCalled();
  });

  it('falls back to sampleMergedPixels when no resourceBridge is attached', () => {
    const fallbackPixels = { width: 8, height: 6, data: new Uint8Array(8 * 6 * 4).fill(128) };
    const fallback = vi.fn(() => fallbackPixels);

    expect(sampleAskPhotoPreviewPixels(fallback, 480)).toBe(fallbackPixels);
    expect(fallback).toHaveBeenCalledOnce();
    expect(createAskPhotoPreviewUrl(null, 480)).toBeNull();
  });
});
