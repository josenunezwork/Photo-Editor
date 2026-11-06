import { describe, expect, it } from 'vitest';
import { planFit } from '../graphicsPack/render';
import { CAPS, parseConfig, parseOriginals, safeSku } from './contract';
import { checkFlatBudget } from './io';
import { compose, encode, fittedPhoto, whiteWell } from './compose';
import { main } from './main';

describe('catalog white-well composition', () => {
  it('checks the entire original well, including unused fit padding and alpha', () => {
    const image = { width: 8, height: 8, data: Buffer.alloc(8 * 8 * 4, 255) };
    const box = { x: 2, y: 2, width: 4, height: 4 };
    whiteWell(image, box);
    image.data[(5 * 8 + 5) * 4] = 254;
    expect(() => whiteWell(image, box)).toThrow('opaque-white');
    image.data.fill(255); image.data[(2 * 8 + 2) * 4 + 3] = 254;
    expect(() => whiteWell(image, box)).toThrow('opaque-white');
    expect(() => whiteWell(image, { ...box, width: 7 })).toThrow('outside');
  });
  it('preserves all outside pixels while fitting a wide transparent frame without crop', async () => {
    const source = Buffer.alloc(8 * 4 * 4, 255);
    for (let i = 0; i < source.length; i += 4) { source[i] = 35; source[i + 3] = 128; }
    const fit = planFit({ width: 8, height: 4, format: 'png' }, { id: 'well', width: 4, height: 4, background: 'white' });
    const pixels = await fittedPhoto(encode(8, 4, source), fit);
    expect(pixels).not.toBeNull();
    expect(fit.transform.scale).toBe(0.5);
    expect(fit.transform.placedBox).toEqual({ left: 0, top: 1, right: 4, bottom: 3 });
    const master = { width: 8, height: 8, data: Buffer.alloc(256, 255) };
    master.data[0] = 19;
    const result = compose(master, pixels!, { x: 2, y: 2, width: 4, height: 4 }, fit);
    expect(result.pixels[0]).toBe(19);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      if (x >= 2 && x < 6 && y >= 3 && y < 5) continue;
      const i = (y * 8 + x) * 4;
      expect(result.pixels.subarray(i, i + 4)).toEqual(master.data.subarray(i, i + 4));
    }
    expect(result.pixels[(3 * 8 + 2) * 4]).toBeGreaterThan(180);
  });
  it('holds fully transparent and all-white fitted photos; never hides upscale', async () => {
    const fit = planFit({ width: 4, height: 4, format: 'png' }, { id: 'well', width: 4, height: 4, background: 'white' });
    expect(await fittedPhoto(encode(4, 4, Buffer.alloc(64)), fit)).toBeNull();
    expect(await fittedPhoto(encode(4, 4, Buffer.alloc(64, 255)), fit)).toBeNull();
    expect(() => planFit({ width: 3, height: 3, format: 'png' }, { id: 'well', width: 4, height: 4, background: 'white' })).toThrow('upscale');
  });
  it('treats config as closed untrusted data and SKUs as opaque identifiers', async () => {
    expect(safeSku('0001-A_b')).toBe(true);
    for (const sku of ['', '../x', 'x/y', ' x', 'é', 'CON', 'x.png']) expect(safeSku(sku)).toBe(false);
    expect(() => parseConfig({ batch: '/', photos: '/', box: {}, approvedSrgbWhite: true, allowHeld: true, skuField: null, injected: true })).toThrow('schema');
    for (const args of [['run', '--allow-held'], ['verify', '--out'], ['prepare', '--out', 'x', '--out', 'y']]) {
      expect(await main(args, () => {})).toBe(1);
    }
  });
  it('gives admitted deliveries a consistent independent aggregate cap without allocating pixels', () => {
    const state = { rootIdentity: 'root', entries: Array.from({ length: 50 }, (_, i) => ({
      name: `card-${i}.png`, directory: false, size: 13_000_014, identity: `file-${i}`,
    })) };
    expect(() => checkFlatBudget(state, CAPS.evidenceBytes)).toThrow('byte-cap');
    expect(() => checkFlatBudget(state, CAPS.deliveryBytes)).not.toThrow();
    expect(() => checkFlatBudget({ ...state, entries: [...state.entries, ...state.entries] }, CAPS.deliveryBytes)).toThrow('byte-cap');
    expect(() => parseOriginals({ batch: { root: '../escape', files: [] }, photos: { root: '1:2', files: [] } })).toThrow('identity');
  });
});
