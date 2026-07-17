import { afterEach, describe, expect, it, vi } from 'vitest';

import { exportExtension, exportMimeType, saveTextFile } from './encode';

describe('exportMimeType', () => {
  it('maps each export format to its canvas MIME type', () => {
    expect(exportMimeType('png')).toBe('image/png');
    expect(exportMimeType('jpeg')).toBe('image/jpeg');
    expect(exportMimeType('webp')).toBe('image/webp');
    expect(exportMimeType('avif')).toBe('image/avif');
    expect(exportMimeType('tiff')).toBe('image/tiff');
  });
});

describe('exportExtension', () => {
  it('uses the short jpg extension for JPEG and the format name otherwise', () => {
    expect(exportExtension('png')).toBe('png');
    expect(exportExtension('jpeg')).toBe('jpg');
    expect(exportExtension('webp')).toBe('webp');
    expect(exportExtension('avif')).toBe('avif');
    expect(exportExtension('tiff')).toBe('tif');
  });
});

describe('saveTextFile', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('downloads text through the hardened blob path with a deferred (not synchronous) revoke', async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:text-file');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const anchor = { click: vi.fn(), remove: vi.fn(), href: '', download: '', rel: '' };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { append: vi.fn() },
    });
    vi.stubGlobal('window', {
      setTimeout: (...args: Parameters<typeof globalThis.setTimeout>) => globalThis.setTimeout(...args),
      addEventListener: vi.fn(),
    });

    saveTextFile('notes.txt', 'hello world', 'application/json;charset=utf-8');

    expect(createObjectURL).toHaveBeenCalledOnce();
    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe('application/json;charset=utf-8');
    expect(await blob.text()).toBe('hello world');
    expect(anchor.download).toBe('notes.txt');
    expect(anchor.click).toHaveBeenCalledOnce();
    // Hardened behavior: the URL is not revoked synchronously (the Safari footgun) —
    // revocation is deferred to a timer so the download can commit first.
    expect(revokeObjectURL).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:text-file');
  });

  it('defaults to a UTF-8 plain-text MIME type when none is given', () => {
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:default');
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: vi.fn() });
    const anchor = { click: vi.fn(), remove: vi.fn(), href: '', download: '', rel: '' };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { append: vi.fn() },
    });
    vi.stubGlobal('window', {
      setTimeout: (...args: Parameters<typeof globalThis.setTimeout>) => globalThis.setTimeout(...args),
      addEventListener: vi.fn(),
    });

    saveTextFile('plain.txt', 'body');

    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe('text/plain;charset=utf-8');
  });
});
