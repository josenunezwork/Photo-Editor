import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { qualifyEncodedProductImage } from '@/lib/marketplace/qualification';
import { decodeSource } from '../graphicsPack/decode';
import { encodeOutput, redecode } from '../marketplaceBatch/exportImage';
import { markPhoto } from '../studioAssets/pixels/mark';
import { presentationMarkReference, renderPresentationMark } from './presentationMarkProgram';
import { runPresentationFrame } from './presentationFrameProgram';

it('renders a native mark with the existing linear-light placement for every corner and opacity', async () => {
  const photo = await decodeSource(await readFile('scripts/catalogue/fixtures/inputs/SKU-005__01.png'));
  const image = { width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) };
  for (let y = 0; y < image.height; y++) {
    image.data.set(photo.data.subarray(y * photo.width * 4, (y * photo.width + image.width) * 4), y * image.width * 4);
  }
  const mark = await decodeSource(await readFile('scripts/catalogue/fixtures/shop-mark.png'));
  for (const anchor of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
    for (const opacity of [25, 75, 100]) {
      const options = { anchor, inset: 12, opacity };
      const expected = markPhoto(image, mark, options);
      const digest = '0'.repeat(64);
      const framed = await runPresentationFrame({
        source: image, sourceSha256: '1'.repeat(64), subject: new Uint8Array(image.width * image.height).fill(255),
        width: image.width, height: image.height, margin: 0, background: [255, 255, 255],
        shadow: 'remove', toneSync: 'preserve', mark: { sha256: digest, options, outputs: [{ name: 'shop', width: image.width, height: image.height }] },
        render(source) { return { raster: source, evidence: true }; },
      });
      expect(framed.continuation.program.post).toHaveLength(1);
      const { unmarked, nativeSupport, ...actual } = await renderPresentationMark(image, mark, options, digest, framed.continuation, 'shop');
      expect(actual).toEqual(expected);
      expect(unmarked).toEqual(image.data);
      expect(nativeSupport.pixels).toBeGreaterThanOrEqual(actual.visibleChangedPixels);
      await expect(renderPresentationMark(image, mark, options, '2'.repeat(64), framed.continuation, 'shop')).rejects.toThrow('planned binding');
      await expect(renderPresentationMark(image, mark, options, digest, framed.continuation, 'other')).rejects.toThrow('planned binding');
    }
  }
});

it('verifies a hollow JPEG mark, its ringing and the adjacent product using production raster and codec settings', async () => {
  const width = 401, height = 403;
  const image = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
  const canvasAlpha = new Float32Array(width * height);
  for (let y = 80; y < 320; y++) {
    for (let x = 104; x < 304; x++) {
      image.data.set([177, 26, 68, 255], (y * width + x) * 4);
      canvasAlpha[y * width + x] = 1;
    }
  }
  const mark = { width: 112, height: 77, data: new Uint8Array(112 * 77 * 4) };
  for (let y = 0; y < mark.height; y++) {
    for (let x = 0; x < mark.width; x++) {
      const edge = Math.min(x, y, mark.width - x - 1, mark.height - y - 1);
      const opacity = edge === 0 && y !== mark.height - 1 ? 96 : edge <= 2 ? 255 : 0;
      mark.data.set([177, 26, 68, opacity], (y * mark.width + x) * 4);
    }
  }
  const options = { anchor: 'top-left', inset: 3, opacity: 100 } as const;
  const digest = 'a'.repeat(64);
  const framed = await runPresentationFrame({
    source: image, sourceSha256: 'b'.repeat(64), subject: Uint8Array.from(canvasAlpha, v => v * 255),
    width, height, margin: 0.2, background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve',
    mark: { sha256: digest, options, outputs: [{ name: 'shop', width, height }] },
    render(source) { return { raster: source, evidence: true }; },
  });
  const source = image.data.slice();
  const rendered = await renderPresentationMark(image, mark, options, digest, framed.continuation, 'shop', canvasAlpha);
  expect(image.data).toEqual(source);
  expect(rendered.nativeSupport).toEqual({ bounds: { x: 3, y: 3, width: 112, height: 77 }, pixels: 1_098 });
  let exteriorChanges = 0, protectedChanges = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x, p = i * 4;
      const mx = x - 3, my = y - 3;
      const artAlpha = mx >= 0 && mx < mark.width && my >= 0 && my < mark.height ? mark.data[(my * mark.width + mx) * 4 + 3] : 0;
      const changed = [0, 1, 2, 3].some(channel => rendered.image.data[p + channel] !== image.data[p + channel]);
      exteriorChanges += Number(changed && !artAlpha);
      protectedChanges += Number(changed && canvasAlpha[i]! > 0);
    }
  }
  expect({ exteriorChanges, protectedChanges }).toEqual({ exteriorChanges: 0, protectedChanges: 0 });
  const overlappingProtection = canvasAlpha.slice();
  overlappingProtection[4 * width + 4] = 1;
  await expect(renderPresentationMark(image, mark, options, digest, framed.continuation, 'shop', overlappingProtection))
    .rejects.toThrow('protected product pixels');

  for (const quality of [70, 95, 100]) {
    const reference = presentationMarkReference(rendered, 'jpeg', quality);
    expect(reference.region).toEqual({ x: 0, y: 0, width: 128, height: 88 });
    const qualify = (pixels: Uint8Array, withMark: boolean) => {
      const encoded = encodeOutput(pixels, width, height, 'jpeg', quality);
      return qualifyEncodedProductImage({
        encodedBytes: encoded.bytes, expectedFormat: 'jpeg', decoded: redecode(encoded), expectedSize: { width, height },
        backgroundRgb: [255, 255, 255], targetFill: 0.6, canvasAlpha, segmentationStatus: 'ok', sourceBorderContact: 0,
        ...(withMark ? { markReference: reference } : {}),
      });
    };
    const verified = qualify(rendered.image.data, true), plain = qualify(source, false);
    expect(verified.reasons).toEqual([]);
    expect(verified.metrics).toEqual(plain.metrics);
    const check = verified.checks.find(entry => entry.check === 'mark');
    expect(check).toMatchObject({ passed: true, value: 0 });
    const encodedSupport = Number(check?.detail.match(/encoded=(\d+)/u)?.[1]);
    expect(encodedSupport).toBeGreaterThan(0);
    if (quality === 70) expect(encodedSupport).toBeGreaterThan(rendered.nativeSupport.pixels);

    for (const point of [{ x: 29, y: 10 }, { x: 115, y: 20 }, { x: 106, y: 80 }]) {
      const damaged = rendered.image.data.slice();
      damaged.set([20, 110, 60, 255], (point.y * width + point.x) * 4);
      const result = qualify(damaged, true);
      expect(result.verdict).toBe('held');
      expect(result.checks.find(entry => entry.check === 'mark')).toMatchObject({ passed: false, value: expect.any(Number) });
    }
  }
});
