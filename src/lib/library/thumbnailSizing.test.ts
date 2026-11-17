import { describe, expect, it, vi } from 'vitest';

import { MAX_LIBRARY_THUMBNAIL_BYTES } from './libraryDb';
import {
  captureFittingLibraryThumbnail,
  firstFittingLibraryThumbnail,
  isBoundedLocalLibraryThumbnail,
  libraryThumbnailByteLength,
} from './thumbnailSizing';

describe('library thumbnail sizing', () => {
  it('retries a detailed preview at smaller bounded edges', () => {
    const render = vi.fn((edge: number) => (edge === 128 ? 'data:image/png;base64,fit' : 'x'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES + 1)));

    expect(firstFittingLibraryThumbnail(render)).toBe('data:image/png;base64,fit');
    expect(render.mock.calls.map(([edge]) => edge)).toEqual([256, 192, 160, 128]);
  });

  it('uses UTF-8 bytes, not JavaScript string length, for the hard cap', () => {
    const overBudget = 'é'.repeat(Math.ceil((MAX_LIBRARY_THUMBNAIL_BYTES + 1) / 2));
    expect(overBudget.length).toBeLessThanOrEqual(MAX_LIBRARY_THUMBNAIL_BYTES);
    expect(firstFittingLibraryThumbnail(() => overBudget)).toBeNull();

    expect(libraryThumbnailByteLength(overBudget)).toBeGreaterThan(MAX_LIBRARY_THUMBNAIL_BYTES);
  });

  it('accepts only bounded local PNG, JPEG, or WebP base64 data URLs for image sources', () => {
    expect(isBoundedLocalLibraryThumbnail('data:image/png;base64,AA==')).toBe(true);
    expect(isBoundedLocalLibraryThumbnail('data:image/jpeg;base64,AA==')).toBe(true);
    expect(isBoundedLocalLibraryThumbnail('data:image/webp;base64,AA==')).toBe(true);
    expect(isBoundedLocalLibraryThumbnail('https://example.test/thumbnail.png')).toBe(false);
    expect(isBoundedLocalLibraryThumbnail('blob:https://example.test/thumbnail')).toBe(false);
    expect(isBoundedLocalLibraryThumbnail('file:///private/thumbnail.png')).toBe(false);
    expect(isBoundedLocalLibraryThumbnail('data:text/plain;base64,AA==')).toBe(false);
    expect(isBoundedLocalLibraryThumbnail('data:image/svg+xml;base64,AA==')).toBe(false);
    expect(isBoundedLocalLibraryThumbnail(`data:image/png;base64,${'A'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES)}`)).toBe(false);
  });

  it('keeps a bounded compositor capture without requesting another image', async () => {
    const capture = vi.fn().mockResolvedValue('data:image/png;base64,bounded');

    await expect(captureFittingLibraryThumbnail(capture)).resolves.toBe('data:image/png;base64,bounded');
    expect(capture).toHaveBeenCalledOnce();
  });

  // Regression guard for the shipped `connect-src 'self'` policy: fetching our own
  // `data:` URL is refused in every built artifact, and the caller swallows the
  // rejection, so the downsizing path must never reach the network stack.
  it('decodes an over-budget capture without calling fetch', async () => {
    const payload = 'A'.repeat(Math.ceil((MAX_LIBRARY_THUMBNAIL_BYTES + 4) / 4) * 4);
    const fetchSpy = vi.fn(() => Promise.reject(new Error('fetch must not be used')));
    const decoded: Blob[] = [];
    vi.stubGlobal('document', {});
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('createImageBitmap', (blob: Blob) => { decoded.push(blob); return Promise.reject(new Error('stop after decode')); });

    try {
      await expect(captureFittingLibraryThumbnail(() => Promise.resolve(`data:image/png;base64,${payload}`))).resolves.toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(decoded).toHaveLength(1);
      expect(decoded[0]?.type).toBe('image/png');
      expect(decoded[0]?.size).toBe((payload.length / 4) * 3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('returns null for a capture that is not a base64 data URL', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('fetch must not be used')));
    vi.stubGlobal('document', {});
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('must not be reached')));

    try {
      await expect(captureFittingLibraryThumbnail(() => Promise.resolve('x'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES + 1)))).resolves.toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('retains the captured dimensions in WebP when a detailed PNG exceeds the metadata cap', async () => {
    const payload = 'A'.repeat(Math.ceil((MAX_LIBRARY_THUMBNAIL_BYTES + 4) / 4) * 4);
    const drawnSizes: Array<{ w: number; h: number }> = [];
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', async () => ({ width: 192, height: 128, close }));
    vi.stubGlobal('document', {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage: () => drawnSizes.push({ w: canvas.width, h: canvas.height }) }),
          toDataURL: (type: string) => (type === 'image/webp' ? 'data:image/webp;base64,UklGRg==' : `data:image/png;base64,${payload}`),
        };
        return canvas;
      },
    });
    try {
      await expect(captureFittingLibraryThumbnail(() => Promise.resolve(`data:image/png;base64,${payload}`))).resolves.toBe('data:image/webp;base64,UklGRg==');
      expect(drawnSizes).toEqual([{ w: 192, h: 128 }]);
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
