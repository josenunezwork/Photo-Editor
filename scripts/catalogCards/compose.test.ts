import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { planFit } from '../graphicsPack/render';
import { CAPS, parseConfig, parseOriginals, safeSku } from './contract';
import { checkFlatBudget } from './io';
import { compose, encode, fittedPhoto, thumbnail, whiteWell } from './compose';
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
    const source = Buffer.alloc(16 * 8 * 4, 255);
    for (let i = 0; i < source.length; i += 4) { source[i] = 35; source[i + 3] = 128; }
    const fit = planFit({ width: 16, height: 8, format: 'png' }, { id: 'well', width: 8, height: 8, background: 'white' });
    const pixels = await fittedPhoto(encode(16, 8, source), fit);
    expect(pixels).not.toBeNull();
    expect(fit.transform.scale).toBe(0.5);
    expect(fit.transform.placedBox).toEqual({ left: 0, top: 2, right: 8, bottom: 6 });
    const master = { width: 12, height: 12, data: Buffer.alloc(576, 255) };
    master.data[0] = 19;
    const result = compose(master, pixels!, { x: 2, y: 2, width: 8, height: 8 }, fit);
    expect(result.pixels[0]).toBe(19);
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
      if (x >= 2 && x < 10 && y >= 4 && y < 8) continue;
      const i = (y * 12 + x) * 4;
      expect(result.pixels.subarray(i, i + 4)).toEqual(master.data.subarray(i, i + 4));
    }
    expect(result.pixels[(4 * 12 + 2) * 4]).toBeGreaterThan(180);
  });
  it('holds fully transparent and all-white fitted photos; never hides upscale', async () => {
    const fit = planFit({ width: 4, height: 4, format: 'png' }, { id: 'well', width: 4, height: 4, background: 'white' });
    expect(await fittedPhoto(encode(4, 4, Buffer.alloc(64)), fit)).toBeNull();
    expect(await fittedPhoto(encode(4, 4, Buffer.alloc(64, 255)), fit)).toBeNull();
    expect(() => planFit({ width: 3, height: 3, format: 'png' }, { id: 'well', width: 4, height: 4, background: 'white' })).toThrow('upscale');
  });
  it('holds near-blank fitted images using measured delivery-well pixels', async () => {
    const fit = planFit({ width: 400, height: 400, format: 'png' }, { id: 'well', width: 128, height: 128, background: 'white' });
    const data = Buffer.alloc(400 * 400 * 4, 255); data[0] = 0; data[1] = 0; data[2] = 0;
    let measured = { discernible: -1, nonWhite: -1, maxDeficit: -1, total: -1 };
    expect(await fittedPhoto(encode(400, 400, data), fit, value => { measured = value; })).toBeNull();
    expect(measured.total).toBe(128 * 128); expect(measured.discernible).toBeLessThan(9);
    const native = planFit({ width: 128, height: 128, format: 'png' }, { id: 'well', width: 128, height: 128, background: 'white' });
    const one = Buffer.alloc(128 * 128 * 4, 255); one[0] = 0;
    expect(await fittedPhoto(encode(128, 128, one), native)).toBeNull();
    for (let i = 0; i < 8; i++) one[i * 4] = 0;
    expect(await fittedPhoto(encode(128, 128, one), native)).toBeNull();
    one[8 * 4] = 0;
    expect(await fittedPhoto(encode(128, 128, one), native)).not.toBeNull();
    for (let i = 0; i < one.length; i += 4) { one[i] = 253; one[i + 1] = 253; one[i + 2] = 253; }
    expect(await fittedPhoto(encode(128, 128, one), native)).toBeNull();
    for (let i = 0; i < one.length; i += 4) { one[i] = 0; one[i + 1] = 0; one[i + 2] = 0; one[i + 3] = 1; }
    expect(await fittedPhoto(encode(128, 128, one), native)).toBeNull();
  });
  it('derives bounded thumbnails from composed pixels', () => {
    const data = Buffer.alloc(640 * 320 * 4, 255);
    for (let y = 0; y < 320; y++) for (let x = 0; x < 320; x++) data[(y * 640 + x) * 4] = 0;
    const result = PNG.sync.read(thumbnail(encode(640, 320, data)));
    expect([result.width, result.height]).toEqual([320, 160]);
    expect(result.data[0]).toBe(0); expect(result.data[(319 * 4)]).toBe(255);
    const single = PNG.sync.read(thumbnail(encode(1, 1, Buffer.from([7, 13, 19, 255]))));
    expect([...single.data]).toEqual([7, 13, 19, 255]);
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
