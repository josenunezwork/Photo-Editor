import { describe, expect, it, vi } from 'vitest';
import { createPhotoshopLoader, PhotoshopSupportUnavailableError } from './photoshopLoader';
import { photoshopSupportCopy } from './photoshopCopy';

describe('Photoshop first-use loading', () => {
  it('explains an unavailable first-use codec and lets a later attempt succeed', async () => {
    const codec = await import('./photoshop');
    const offline = new TypeError('Failed to fetch dynamically imported module');
    const fetchModule = vi.fn<() => Promise<typeof codec>>()
      .mockRejectedValueOnce(offline).mockResolvedValue(codec);
    const load = createPhotoshopLoader(fetchModule);
    expect(fetchModule).not.toHaveBeenCalled();
    await expect(load()).rejects.toMatchObject({
      name: 'PhotoshopSupportUnavailableError', message: photoshopSupportCopy.unavailable, cause: offline,
    });
    await expect(load()).resolves.toBe(codec);
    expect(fetchModule).toHaveBeenCalledTimes(2);
  });

  it('does not misclassify decode failures as missing support', async () => {
    const codec = await import('./photoshop');
    const load = createPhotoshopLoader(async () => codec);
    const loaded = await load();
    expect(() => loaded.parsePhotoshopBuffer(new Uint8Array())).toThrow();
    try { loaded.parsePhotoshopBuffer(new Uint8Array()); }
    catch (error) { expect(error).not.toBeInstanceOf(PhotoshopSupportUnavailableError); }
  });
});
