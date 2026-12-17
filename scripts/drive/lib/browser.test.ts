import { describe, expect, it } from 'vitest';

import { cachesToDelete, chromiumArgs, seedFileFrom } from './browser';

describe('app:drive browser helpers', () => {
  it('deletes every cache in a reused profile except the local model cache', () => {
    expect(cachesToDelete(['gimpshop-shell:v41', 'gimpshop-local-models-v1', 'workbox-precache', 'gimpshop-local-models-v2'])).toEqual(['gimpshop-shell:v41', 'workbox-precache']);
    expect(cachesToDelete([])).toEqual([]);
  });

  it('forces the device scale on the command line, not only in the context', () => {
    const args = chromiumArgs({ width: 1440, height: 900, scale: 2 });
    expect(args).toContain('--force-device-scale-factor=2');
    expect(args).toContain('--window-size=1440,990');
  });

  it('passes seed bytes as base64 with the type from the name', () => {
    expect(seedFileFrom('a.png', new Uint8Array([1, 2, 3]))).toEqual({ name: 'a.png', type: 'image/png', bytes: 'AQID' });
    expect(seedFileFrom('b.JPG', new Uint8Array([0])).type).toBe('image/jpeg');
    expect(seedFileFrom('c.webp', new Uint8Array([0])).type).toBe('image/webp');
  });
});
