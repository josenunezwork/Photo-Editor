// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import { BRAND_KITS_STORAGE_KEY, loadBrandKitColors } from './brandKitColors';
import { saveBrandKit } from './brandKitStore';

const lookText = JSON.stringify({ schema: 'general-image-method-v6' });

afterEach(() => { localStorage.removeItem(BRAND_KITS_STORAGE_KEY); });

describe('loadBrandKitColors', () => {
  it('lists each kit color once, the newest kit first', async () => {
    expect(await loadBrandKitColors()).toEqual([]);
    expect(saveBrandKit({ name: 'Older', swatches: ['#112233', '#ffffff'], lookName: 'Look', lookText }, localStorage, 1).status).toBe('saved');
    expect(saveBrandKit({ name: 'Newer', swatches: ['#ffffff', '#445566'], lookName: 'Look', lookText }, localStorage, 2).status).toBe('saved');
    expect(await loadBrandKitColors()).toEqual([
      { hex: '#ffffff', kit: 'Newer' },
      { hex: '#445566', kit: 'Newer' },
      { hex: '#112233', kit: 'Older' },
    ]);
  });

  it('is empty when the stored kits cannot be read', async () => {
    localStorage.setItem(BRAND_KITS_STORAGE_KEY, '{');
    expect(await loadBrandKitColors()).toEqual([]);
  });
});
