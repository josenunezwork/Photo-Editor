import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { resampleRgbaCatmullRom } from '@/lib/automation/generalImage/detailTransfer';
import { qualifyEncodedProductImage } from '@/lib/marketplace/qualification';
import { resampleComposite } from '@/lib/marketplace/resample';
import { decodeSource } from '../graphicsPack/decode';
import { planFit } from '../graphicsPack/render';
import { encodeOutput, redecode } from '../marketplaceBatch/exportImage';
import { crop } from '../studioAssets/images';
import { markPhoto } from '../studioAssets/pixels/mark';
import spillFixture from './fixtures/encoded-logo-spill.json';
import { encodedLogoSpill } from './fixtures/encodedLogoSpill';
import { hash } from './identity';
import { checkPresentationMarkInkClearance, presentationMarkReference, renderPresentationMark } from './presentationMarkProgram';
import {
  bindPresentationMark,
  packedMarkOverlapsSubject,
  packedMarkProductAt,
  presentationMarkClearance,
  presentationMarkOverlapsSubject,
  runPresentationFrame,
  planPresentationCropVariants,
  type PresentationCropDecision,
} from './presentationFrameProgram';
import { frameSubjectOnBackground, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { checkMarketplaceImage, MARKETPLACE_PROFILES } from '@/lib/marketplace';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { describe } from 'vitest';

it.each([
  { format: 'jpeg', quality: 70, isolated: false, anchor: 'top-left' },
  { format: 'jpeg', quality: 95, isolated: false, anchor: 'top-left' },
  { format: 'jpeg', quality: 100, isolated: false, anchor: 'top-left' },
  { format: 'jpeg', quality: 95, isolated: true, anchor: 'top-left' },
  { format: 'jpeg', quality: 95, isolated: false, anchor: 'top-right' },
  { format: 'png', quality: 95, isolated: false, anchor: 'top-left' },
] as const)('measures decoded spill at $format $quality, isolated=$isolated, $anchor', async ({ format, quality, isolated, anchor }) => {
  const { image, canvasAlpha, mark, digest, output, options } = encodedLogoSpill(isolated, anchor);
  const { width, height } = output;
  const { continuation } = await runPresentationFrame({
    source: image, sourceSha256: hash(image.data), subject: Uint8Array.from(canvasAlpha, v => Math.round(v * 255)),
    ...output, margin: 0.2, background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve',
    mark: { sha256: digest, options, outputs: [output] },
    render: source => ({ raster: source, evidence: true }),
  });
  const rendered = await renderPresentationMark(image, mark, options, digest, continuation, output.name, canvasAlpha);
  const encoded = encodeOutput(rendered.image.data, width, height, format, quality);
  const before = redecode(encodeOutput(image.data, width, height, format, quality));
  const after = redecode(encoded);
  let nativeWrites = 0, decodedWrites = 0, maxDelta = 0;
  for (let i = 0; i < canvasAlpha.length; i++) {
    if (!canvasAlpha[i]) continue;
    const pixel = i * 4;
    const changed = (a: Uint8Array, b: Uint8Array) => [0, 1, 2, 3].some(c => a[pixel + c] !== b[pixel + c]);
    nativeWrites += Number(changed(image.data, rendered.image.data));
    decodedWrites += Number(changed(before.rgba, after.rgba));
    for (let c = 0; c < 4; c++) maxDelta = Math.max(maxDelta, Math.abs(before.rgba[pixel + c]! - after.rgba[pixel + c]!));
  }
  expect(nativeWrites).toBe(0);
  const spill = format === 'jpeg' && !isolated;
  if (spill) expect(decodedWrites).toBeGreaterThan(0);
  else expect(decodedWrites).toBe(0);
  const markReference = presentationMarkReference(rendered, encoded)!;
  const { region } = markReference;
  if (anchor === 'top-right') expect(region.x + region.width).toBe(width);
  expect(hash(markReference.unmarked)).toBe(hash(crop({ width, height, data: before.rgba }, region).data));
  expect(hash(markReference.marked)).toBe(hash(crop({ width, height, data: after.rgba }, region).data));
  const input = {
    encodedBytes: encoded.bytes, expectedFormat: format, decoded: after, expectedSize: output,
    backgroundRgb: [255, 255, 255], targetFill: 0.6, canvasAlpha, segmentationStatus: 'ok', sourceBorderContact: 0,
    markReference,
  } as const;
  const result = qualifyEncodedProductImage(input);
  expect(result.checks.find(entry => entry.check === 'mark')).toMatchObject({ passed: true, value: 0 });
  expect(result.verdict).toBe(spill ? 'held' : 'pass');
  const product = result.checks.find(entry => entry.check === 'mark-product');
  if (format === 'png') expect(product).toBeUndefined();
  else expect(product).toMatchObject({ passed: !spill, value: decodedWrites });
  if (spill) expect(product?.detail).toContain(`maximum channel delta ${maxDelta}`);
  if (format === 'jpeg' && quality === 95 && !isolated && anchor === 'top-left') {
    expect({
      encoder: encoded.encoder,
      canvas: { width, height, rgbaSha256: hash(image.data), canvasAlphaF32LeSha256: hash(new Uint8Array(canvasAlpha.buffer)) },
      artworkSha256: digest, region,
      cropRgbaSha256: { before: hash(markReference.unmarked), after: hash(markReference.marked) },
      outputSha256: hash(encoded.bytes), productCheck: product,
    }).toMatchObject({
      encoder: spillFixture.encoder, canvas: spillFixture.canvas, artworkSha256: spillFixture.artworkSha256,
      region: spillFixture.region, cropRgbaSha256: spillFixture.cropRgbaSha256,
      outputSha256: spillFixture.outputSha256, productCheck: spillFixture.productCheck,
    });
  }
  if (format === 'jpeg' && quality === 95 && isolated) {
    const wrongCodec = presentationMarkReference(rendered, { ...encoded, encoder: { ...encoded.encoder, name: 'unknown' } });
    expect(wrongCodec).toBeNull();
    const unaligned = { ...markReference, region: { ...region, x: region.x + 1 } };
    for (const invalid of [wrongCodec, unaligned]) {
      const held = qualifyEncodedProductImage({ ...input, markReference: invalid });
      expect(held.verdict).toBe('held');
      expect(held.checks.find(entry => entry.check === 'mark')).toMatchObject({ passed: false, value: null });
      expect(held.checks.find(entry => entry.check === 'mark-product')).toBeUndefined();
    }

    const dirty = rendered.image.data.slice();
    for (let y = 322; y < 326; y++) {
      for (let x = 104; x < 304; x++) dirty.set([108, 221, 237, 255], (y * width + x) * 4);
    }
    const halo = encodeOutput(dirty, width, height, format, quality);
    const held = qualifyEncodedProductImage({ ...input, encodedBytes: halo.bytes, decoded: redecode(halo) });
    expect(held.verdict).toBe('held');
    expect(held.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ check: 'mark', passed: true }),
      expect.objectContaining({ check: 'mark-product', passed: true, value: 0 }),
      expect.objectContaining({ check: 'halo', passed: false }),
    ]));
  }
});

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
      const { unmarked, nativeSupport, ink, ...actual } = await renderPresentationMark(image, mark, options, digest, framed.continuation, 'shop');
      expect(ink.data).toEqual(mark.data);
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
    const encoded = encodeOutput(rendered.image.data, width, height, 'jpeg', quality);
    const reference = presentationMarkReference(rendered, encoded)!;
    expect(reference.region).toEqual({ x: 0, y: 0, width: 128, height: 88 });
    const decodedMark = redecode(encodeOutput(rendered.image.data, width, height, 'jpeg', quality)).rgba;
    const decodedPlain = redecode(encodeOutput(source, width, height, 'jpeg', quality)).rgba;
    let decodedProductWrites = 0;
    for (let i = 0; i < canvasAlpha.length; i++) {
      if (canvasAlpha[i] && [0, 1, 2, 3].some(c => decodedMark[i * 4 + c] !== decodedPlain[i * 4 + c])) decodedProductWrites++;
    }
    expect(decodedProductWrites).toBe(0);
    const qualify = (pixels: Uint8Array, withMark: boolean) => {
      const encode = pixels === rendered.image.data ? encoded : encodeOutput(pixels, width, height, 'jpeg', quality);
      return qualifyEncodedProductImage({
        encodedBytes: encode.bytes, expectedFormat: 'jpeg', decoded: redecode(encode), expectedSize: { width, height },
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

it('tests the exact resampled alpha and four-pixel clearance around hollow, solid and faint ink', async () => {
  const output = { name: 'shop', width: 57, height: 53 };
  const artwork = { width: 9, height: 7, data: new Uint8Array(9 * 7 * 4) };
  for (let y = 0; y < artwork.height; y++) for (let x = 0; x < artwork.width; x++) {
    artwork.data[(y * artwork.width + x) * 4 + 3] = x === 0 || y === 0 ? 255 : 0;
  }
  const assetSha256 = '3'.repeat(64), sourceSha256 = '4'.repeat(64);
  const mark = { sha256: assetSha256, raster: artwork };
  const options = { anchor: 'top-left', inset: 5, opacity: 100 } as const;
  const binding = bindPresentationMark({ file: 'mark.png', anchor: options.anchor, opacity: options.opacity, mode: 'relative',
    widthFraction: 0.32, insetFraction: 0.1, minHeightPx: 1 }, assetSha256, artwork, [output]);
  const placement = presentationMarkClearance(output, binding, artwork, 0)!;
  expect(placement).toEqual({ x: 5, y: 5, width: 17, height: 13 });
  const expectedInk = resampleRgbaCatmullRom(artwork, placement.width, placement.height);
  const expectedSupport = new Set<number>();
  for (let y = 0; y < placement.height; y++) for (let x = 0; x < placement.width; x++) {
    if (!expectedInk.data[(y * placement.width + x) * 4 + 3]) continue;
    expectedSupport.add((placement.y + y) * output.width + placement.x + x);
  }
  // The extra columns are inside the interpolated ink but outside the ideal source stroke.
  expect(2 * artwork.width / placement.width).toBeGreaterThan(1);
  expect(expectedSupport.has((placement.y + 7) * output.width + placement.x + 2)).toBe(true);
  expect(checkPresentationMarkInkClearance(mark, placement, output, (x, y) => x === placement.x + 2 && y === placement.y + 7)).toBeNull();

  const checkedPixels = new Set<number>();
  const checked = checkPresentationMarkInkClearance(mark, placement, output, (x, y) => {
    checkedPixels.add(y * output.width + x);
    return false;
  });
  expect(checkedPixels).toEqual(expectedSupport);
  const image = { ...output, data: new Uint8Array(output.width * output.height * 4).fill(255) };
  const framed = await runPresentationFrame({ source: image, sourceSha256, subject: new Uint8Array(output.width * output.height).fill(255),
    ...output, margin: 0, background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve', mark: binding,
    render: () => ({ raster: image, evidence: true }) });
  const rendered = await renderPresentationMark(image, artwork, options, assetSha256, framed.continuation, output.name, undefined, checked!);
  expect(rendered.image.data).toEqual((await renderPresentationMark(image, artwork, options, assetSha256,
    framed.continuation, output.name)).image.data);
  for (let p = 0; p < output.width * output.height; p++) {
    if (rendered.image.data[p * 4] !== 255) expect(expectedSupport.has(p)).toBe(true);
  }
  await expect(renderPresentationMark(image, artwork, options, assetSha256, framed.continuation, output.name, undefined,
    { ...checked!, productAt: (x, y) => x === placement.x && y === placement.y })).rejects.toThrow('protected product pixels');
  const sameColour = { ...image, data: image.data.slice() };
  const protectedAlpha = new Float32Array(output.width * output.height);
  const protectedPixel = placement.y * output.width + placement.x;
  sameColour.data.set([0, 0, 0, 255], protectedPixel * 4);
  protectedAlpha[protectedPixel] = 0.02;
  await expect(renderPresentationMark(sameColour, artwork, options, assetSha256, framed.continuation, output.name,
    protectedAlpha)).rejects.toThrow('protected product pixels');
  console.log('renderPresentationMark native protection reached=2 triggered=2 adversarialRejected=2');

  const square = { width: 21, height: 21, data: new Uint8Array(21 * 21 * 4) };
  for (let y = 0; y < 21; y++) for (let x = 0; x < 21; x++) {
    if (x === 0 || x === 20 || y === 0 || y === 20) square.data[(y * 21 + x) * 4 + 3] = 255;
  }
  const box = { x: 0, y: 0, width: 21, height: 21 };
  const check = (x: number, y: number) => checkPresentationMarkInkClearance({ sha256: assetSha256, raster: square }, box, output,
    (px, py) => px === x && py === y, 4);
  expect(check(10, 10)).not.toBeNull();
  expect(check(4, 10)).toBeNull();
  expect(check(5, 10)).not.toBeNull();
  expect(check(24, 10)).toBeNull();
  expect(check(25, 10)).not.toBeNull();
  square.data[(10 * 21 + 10) * 4 + 3] = 1;
  expect(check(10, 10)).toBeNull();
  square.data.fill(255);
  expect(check(10, 10)).toBeNull();
  console.log(`Art alpha scanner visited ${checkedPixels.size} resampled ink pixels, with one enlarged-edge hold and seven buffer controls.`);
});

it('distinguishes native clearance from JPEG spill in a shared block after four clear rows', () => {
  const output = { width: 401, height: 403 };
  const source = { ...output, data: new Uint8Array(output.width * output.height * 4).fill(255) };
  const artwork = { width: 112, height: 84, data: new Uint8Array(112 * 84 * 4) };
  const firstProductRow = 69;
  for (let y = firstProductRow; y < 263; y++) for (let x = 24; x < 290; x++) {
    source.data.set([177, 26, 68, 255], (y * output.width + x) * 4);
  }
  for (let y = 12; y < 62; y++) for (let x = 12; x < 101; x++) {
    artwork.data.set([25, 55, 90, 255], (y * artwork.width + x) * 4);
  }
  const placement = { x: 3, y: 3, width: artwork.width, height: artwork.height };
  const options = { anchor: 'top-left', inset: 3, opacity: 100 } as const;
  const productAt = (x: number, y: number) => x >= 24 && x < 290 && y >= firstProductRow && y < 263;
  expect(placement.y + placement.height).toBeGreaterThan(firstProductRow);
  expect(checkPresentationMarkInkClearance({ sha256: '5'.repeat(64), raster: artwork }, placement, output, productAt, 4)).not.toBeNull();
  const stamped = markPhoto(source, artwork, options).image.data;
  const decode = (pixels: Uint8Array) => redecode(encodeOutput(pixels, output.width, output.height, 'jpeg', 95)).rgba;
  const plainJpeg = decode(source.data), markedJpeg = decode(stamped);
  let nativeProductWrites = 0, decodedProductWrites = 0;
  for (let y = firstProductRow; y < 263; y++) for (let x = 24; x < 290; x++) {
    const p = (y * output.width + x) * 4;
    nativeProductWrites += Number([0, 1, 2, 3].some(c => source.data[p + c] !== stamped[p + c]));
    decodedProductWrites += Number([0, 1, 2, 3].some(c => plainJpeg[p + c] !== markedJpeg[p + c]));
  }
  expect(nativeProductWrites).toBe(0);
  expect(decodedProductWrites).toBeGreaterThan(0);
  console.log(`Shared-block JPEG control: ${nativeProductWrites} native product writes, ${decodedProductWrites} decoded product deltas.`);
});

it('shares one corner box across clearance and the native render for three artwork geometries', async () => {
  const fixtureBytes = await readFile('scripts/catalogue/fixtures/shop-mark.png');
  const fixture = await decodeSource(fixtureBytes);
  const art = (width: number, height: number) => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const ink = y >= 2 && y < height - 2 && x > 1 && x < width - 2 && x % 9 < 6;
      data.set(ink ? [12, 45, 90, 220] : [255, 0, 255, 0], p);
    }
    return { width, height, data };
  };
  const sizes = [{ name: 'thumb', width: 257, height: 259 }, { name: 'shop', width: 1001, height: 997 },
    { name: 'hero', width: 1999, height: 1501 }];
  const policy = { file: 'logo.png', anchor: 'bottom-right', opacity: 75,
    mode: 'relative', widthFraction: 0.2, insetFraction: 0.04, minHeightPx: 2 } as const;
  const source = { width: 1, height: 1, data: Uint8Array.of(255, 255, 255, 255) };
  const cases = [[fixture, hash(fixtureBytes)], [art(113, 11), '2'.repeat(64)], [art(19, 37), '3'.repeat(64)]] as const;
  let rendered = 0;
  for (const [mark, digest] of cases) {
    const binding = bindPresentationMark(policy, digest, mark, sizes);
    if (!binding.relative) throw new Error('Expected relative mark policy.');
    for (const size of sizes) {
      const edge = Math.min(size.width, size.height);
      const width = Math.round(0.2 * edge), height = Math.round(width * mark.height / mark.width), inset = Math.round(0.04 * edge);
      const placement = { x: size.width - width - inset, y: size.height - height - inset, width, height };
      expect(binding.outputs.find(output => output.name === size.name)).toMatchObject({ placement, insetPx: inset, minimumApplied: false });
      expect(Math.abs(width / edge - policy.widthFraction)).toBeLessThanOrEqual(0.5 / edge);
      expect(Math.abs(height - width * mark.height / mark.width)).toBeLessThanOrEqual(0.5);
      const clearance = presentationMarkClearance(size, binding, mark)!;
      expect(clearance).toEqual({ x: placement.x - 4, y: placement.y - 4, width: width + 8, height: height + 8 });
      const image = { ...size, data: new Uint8Array(size.width * size.height * 4).fill(255) };
      const product = new Float32Array(size.width * size.height);
      // Same-color product ink touches the tested mark rectangle at its left edge.
      for (let y = placement.y; y < placement.y + placement.height; y++) {
        const index = y * size.width + placement.x - 1;
        product[index] = 1;
        image.data.set([12, 45, 90, 255], index * 4);
      }
      expect(presentationMarkOverlapsSubject(product, size, placement)).toBe(false);
      product[placement.y * size.width + placement.x] = 1 / 255;
      expect(presentationMarkOverlapsSubject(product, size, placement)).toBe(true);
      product[placement.y * size.width + placement.x] = 0;
      const framed = await runPresentationFrame({ source, sourceSha256: '1'.repeat(64), subject: Uint8Array.of(255), ...size,
        margin: 0, background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve', mark: binding,
        render: () => ({ raster: image, evidence: true }),
      });
      const options = { anchor: policy.anchor, opacity: policy.opacity, inset };
      const result = await renderPresentationMark(image, mark, options, digest, framed.continuation, size.name);
      expect(result.placement).toEqual(placement);
      expect(result.visibleChangedPixels).toBeGreaterThan(0);
      let exteriorWrites = 0, productWrites = 0;
      for (let index = 0; index < product.length; index++) {
        const p = index * 4, x = index % size.width, y = Math.floor(index / size.width);
        if (image.data[p] === result.image.data[p] && image.data[p + 1] === result.image.data[p + 1]
          && image.data[p + 2] === result.image.data[p + 2] && image.data[p + 3] === result.image.data[p + 3]) continue;
        if (product[index]) productWrites++;
        if (x < placement.x || x >= placement.x + width || y < placement.y || y >= placement.y + height) exteriorWrites++;
      }
      expect([exteriorWrites, productWrites]).toEqual([0, 0]);
      await expect(renderPresentationMark(image, mark, { ...options, inset: inset + 1 }, digest, framed.continuation, size.name)).rejects.toThrow('planned binding');
      await expect(renderPresentationMark(image, art(9, 9), options, digest, framed.continuation, size.name)).rejects.toThrow('planned binding');
      rendered++;
    }
  }
  expect(rendered).toBe(9);
});

it('checks packed mark clearance against the native support of the exact graphics transform', () => {
  const master = { width: 17, height: 17, data: new Uint8Array(17 * 17 * 4).fill(255), alpha: new Float32Array(17 * 17) };
  const target = { id: 'odd', width: 15, height: 9, background: 'white' } as const;
  const transform = planFit({ width: master.width, height: master.height, format: 'png' }, target).transform;
  master.alpha[8 * master.width + 13] = 0.1;
  const reference = resampleComposite({ foreground: master, alpha: master.alpha, transform });
  const productAt = packedMarkProductAt(master, transform, { x: 2, y: 1, width: 12, height: 7 });
  let hits = 0, clear = 0, compared = 0;
  for (let y = 0; y < target.height; y++) for (let x = 0; x < target.width; x++) {
    const marked = packedMarkOverlapsSubject(master, transform, { x, y, width: 1, height: 1 });
    if (marked) hits++; else clear++;
    expect(marked).toBe(reference.alpha[y * target.width + x]! > 0);
    if (x >= 2 && x < 14 && y >= 1 && y < 8) {
      expect(productAt(x, y)).toBe(marked);
      compared++;
    }
  }
  expect(hits).toBeGreaterThan(0);
  expect(clear).toBeGreaterThan(0);
  expect(hits + clear).toBe(135);
  expect(compared).toBe(84);
  console.log(`Packed product check matched the actual graphics resample in ${compared} offset-window cells.`);
});

it('holds a thin wordmark whose visible ink disappears at a geometrically valid size', async () => {
  const mark = { width: 113, height: 11, data: new Uint8Array(113 * 11 * 4) };
  for (let x = 0; x < mark.width; x++) mark.data[x * 4 + 3] = 255;
  const output = { name: 'mini', width: 101, height: 103 };
  const image = { ...output, data: new Uint8Array(output.width * output.height * 4).fill(255) };
  const markSha = '2'.repeat(64);
  const options = { anchor: 'top-left', opacity: 100, inset: 4 } as const;
  const binding = bindPresentationMark({ file: 'wordmark.png', anchor: options.anchor, opacity: options.opacity,
    mode: 'relative', widthFraction: 0.03, insetFraction: 0.04, minHeightPx: 1 }, markSha, mark, [output]);
  expect(binding.outputs[0]).toMatchObject({ placement: { x: 4, y: 4, width: 3, height: 1 }, minimumApplied: false });
  const framed = await runPresentationFrame({
    source: image, sourceSha256: '1'.repeat(64), subject: new Uint8Array(image.width * image.height).fill(255),
    ...output, margin: 0, background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve', mark: binding,
    render: () => ({ raster: image, evidence: true }),
  });
  await expect(renderPresentationMark(image, mark, options, markSha, framed.continuation, output.name))
    .rejects.toMatchObject({ code: 'empty-mark' });
});

describe('presentationFrameProgram', () => {
  it('binds the subject and runs the compiled frame with the existing product kernel', async () => {
    const photo = await decodeSource(await readFile('scripts/catalogue/fixtures/inputs/SKU-005__01.png'));
    const source = { width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) };
    for (let y = 0; y < source.height; y++) {
      source.data.set(photo.data.subarray(y * photo.width * 4, (y * photo.width + source.width) * 4), y * source.width * 4);
    }
    const subject = new Uint8Array(source.width * source.height);
    for (let y = 48; y < 210; y++) subject.fill(255, y * source.width + 64, y * source.width + 190);
    const before = source.data.slice();
    const expected = frameSubjectOnBackground({
      ...source, rgba: source.data, subjectAlpha: subject, background: [242, 246, 248],
      shadow: 'none', targetSize: { width: 180, height: 140 }, targetFill: 0.8,
    });
    const result = await runPresentationFrame({
      source, sourceSha256: '1'.repeat(64), subject, width: 180, height: 140,
      margin: 0.1, background: [242, 246, 248], shadow: 'remove', toneSync: 'preserve',
      render(raster, frame, policies) {
        expect(frame).toMatchObject({ width: 180, height: 140, margin: 0.1, padding: [242, 246, 248] });
        expect(policies.shadow).toBe('remove');
        const background = frame.padding;
        if (typeof background === 'string') throw new Error('Expected a colour.');
        const evidence = frameSubjectOnBackground({
          ...raster, rgba: raster.data, subjectAlpha: subject, background,
          shadow: 'none', targetSize: { width: frame.width, height: frame.height },
          targetFill: 1 - 2 * (frame.margin ?? 0),
        });
        return { raster: { width: evidence.width, height: evidence.height, data: evidence.rgba }, evidence };
      },
    });
    expect(result.raster.data).toEqual(expected.rgba);
    expect(result.evidence.alpha).toEqual(expected.alpha);
    expect(result.evidence.shadowFootprint).toEqual(expected.shadowFootprint);
    expect(source.data).toEqual(before);
  });

  it('applies the approved contact line through the compiled frame and reports a clamp before mark composition', async () => {
    const width = 240, height = 200;
    const source = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
    const subject = new Uint8Array(width * height);
    for (let y = 70; y < 120; y++) for (let x = 20; x < 220; x++) {
      subject[y * width + x] = 255;
      source.data.set([80, 100, 120, 255], (y * width + x) * 4);
    }
    const run = (baseline?: Parameters<typeof runPresentationFrame>[0]['baseline'], cropAnchor?: PresentationCropDecision) => runPresentationFrame({
      source, sourceSha256: '1'.repeat(64), subject, width: 240, height: 200, margin: 0.1,
      background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve', baseline, cropAnchor,
      render(raster, frame, _policies, transform) {
        const evidence = frameSubjectOnBackground({ ...raster, rgba: raster.data, subjectAlpha: subject, shadow: 'none',
          targetSize: { width: frame.width, height: frame.height }, targetFill: 0.8, ...(transform ? { transform } : {}) });
        return { raster: { width: evidence.width, height: evidence.height, data: evidence.rgba }, evidence };
      },
    });
    const centre = await run();
    const baseline = { fraction: 0.88, admitted: true, clipped: false };
    const aligned = await run(baseline);
    const clamped = await run({ ...baseline, markBox: { x: 172, y: 160, width: 48, height: 25 } });
    expect(aligned.baseline).toMatchObject({ status: 'aligned', actual: 0.88, sourceContactY: 120 });
    expect(clamped.baseline).toMatchObject({ status: 'clamped', actual: 0.78, sourceContactY: 120 });
    for (const [result, bottom] of [[centre, 124], [aligned, 176], [clamped, 156]] as const) {
      const box = alphaBoundingBox(result.evidence.alpha, result.raster)!;
      expect(box.y + box.height).toBe(bottom);
      expect(result.evidence.transform.scale).toBe(centre.evidence.transform.scale);
      expect(result.raster.data.subarray(((bottom - 12) * width + 120) * 4, ((bottom - 12) * width + 120) * 4 + 4)).toEqual(Uint8Array.of(80, 100, 120, 255));
    }
    for (let y = 160; y < 185; y++) {
      const start = (y * width + 172) * 4;
      expect(clamped.raster.data.subarray(start, start + 48 * 4).every(channel => channel === 255)).toBe(true);
    }
    const clipped = await run({ ...baseline, clipped: true });
    expect(clipped.baseline).toMatchObject({ status: 'unavailable', reason: 'source-clip', sourceContactY: null });
    expect(clipped.raster.data).toEqual(centre.raster.data);

    const crop: PresentationCropDecision = {
      mode: 'linked', reference: 'shop', transform: centre.evidence.transform, sharedScale: { min: 0.1, max: 1 },
    };
    const linked = await run(baseline, crop);
    expect(linked.continuation.cropAnchor).toBe(crop);
    expect(linked.baseline).toBeUndefined();
    expect(linked.raster.data).toEqual(centre.raster.data);
    const fallback: PresentationCropDecision = { mode: 'independent', reference: 'shop', reason: 'product-margins' };
    const independent = await run(baseline, fallback);
    expect(independent.continuation.cropAnchor).toBe(fallback);
    expect(independent.baseline).toEqual(aligned.baseline);
    expect(independent.raster.data).toEqual(aligned.raster.data);
  });

  const wideSource = { width: 801, height: 701 };
  const squareish = { name: 'shop', width: 480, height: 400 };
  const portrait = { name: 'portrait', width: 420, height: 500 };
  const narrow = { name: 'narrow', width: 295, height: 500 };
  const approved = { reference: 'shop', sourceX: 0.52, sourceY: 0.46, outputX: 0.46, outputY: 0.47, scale: 0.7, allowPadding: false };

  it('uses the same native focal point and normalized scale on two ratios and sends a leg-cutting ratio to review', async () => {
    const { width, height } = wideSource;
    const subject = new Uint8Array(width * height);
    const data = new Uint8Array(width * height * 4).fill(255);
    for (let y = 245; y < 430; y++) subject.fill(255, y * width + 305, y * width + 570);
    for (let y = 430; y < 550; y++) subject.fill(63, y * width + 235, y * width + 239);
    for (let i = 0; i < subject.length; i++) if (subject[i]) data.fill(60, 4 * i, 4 * i + 3);
    const bounds = wholeProductBounds(subject, wideSource)!;
    const inputs = { source: wideSource, sizes: [squareish, portrait, narrow], margin: 0.08, anchor: approved, mark: null, markSize: null };
    const plans = planPresentationCropVariants({ ...inputs, subject: bounds });
    expect(plans.get(narrow.name)).toEqual({ mode: 'independent', reference: 'shop', reason: 'product-margins' });
    expect(planPresentationCropVariants({ ...inputs, subject: { x: 305, y: 245, width: 265, height: 185 } })
      .get(narrow.name)?.mode).toBe('linked');
    const shared = [];
    for (const size of [squareish, portrait]) {
      const plan = plans.get(size.name);
      if (plan?.mode !== 'linked') throw new Error(`Expected linked ${size.name}.`);
      const result = await runPresentationFrame({
        source: { ...wideSource, data }, sourceSha256: '1'.repeat(64), subject, ...size,
        margin: 0.08, background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve', cropAnchor: plan,
        render(source, frame, _policies, transform) {
          expect(transform).toEqual(plan.transform);
          const rendered = frameSubjectOnBackground({ ...source, rgba: source.data, subjectAlpha: subject, shadow: 'none', targetSize: frame, transform });
          return { raster: { width: rendered.width, height: rendered.height, data: rendered.rgba }, evidence: rendered };
        },
      });
      const { scale, translateX, translateY, placedBox } = result.evidence.transform;
      expect((size.width * approved.outputX - translateX) / scale).toBeCloseTo(width * approved.sourceX, 10);
      expect((size.height * approved.outputY - translateY) / scale).toBeCloseTo(height * approved.sourceY, 10);
      expect(scale / size.height).toBeCloseTo(approved.scale / squareish.height, 12);
      expect(result.evidence.alpha[Math.floor(placedBox.bottom - 3) * size.width + Math.round(translateX + 237 * scale)]).toBeGreaterThan(0.12);
      const checked = checkMarketplaceImage({
        output: result.raster, alpha: result.evidence.alpha, resampledSource: result.evidence.resampledSource,
        profiles: [MARKETPLACE_PROFILES.shopify],
        expectedCentre: {
          x: (placedBox.left + placedBox.right) / (2 * size.width) - 0.5,
          y: (placedBox.top + placedBox.bottom) / (2 * size.height) - 0.5,
        },
      });
      expect(checked.verdicts[0]!.rules.find(rule => rule.rule === 'centre')?.verdict).toBe('pass');
      expect(result.continuation.cropAnchor).toEqual(plan);
      shared.push(plan.sharedScale);
    }
    expect(shared[0]).toEqual(shared[1]);
    expect(shared[0]!.min).toBeLessThanOrEqual(approved.scale);
    expect(shared[0]!.max).toBeGreaterThanOrEqual(approved.scale);
  });

  it('isolates padding, enlargement, mark and resized-source refusals and bypasses single-aspect recipes', () => {
    const sizes = [squareish, { name: 'wide', width: 660, height: 400 }, { name: 'tall', width: 400, height: 600 }];
    const input = {
      source: wideSource, sizes, subject: { x: 360, y: 150, width: 80, height: 380 }, margin: 0.08,
      anchor: { ...approved, sourceY: 0.45 }, mark: null, markSize: null,
    };
    const plans = planPresentationCropVariants(input);
    expect(plans.get('shop')?.mode).toBe('linked');
    expect(plans.get('wide')).toMatchObject({ mode: 'independent', reason: 'padding-not-approved' });
    const withPadding = { ...input, anchor: { ...input.anchor, allowPadding: true } };
    expect(planPresentationCropVariants(withPadding).get('wide')?.mode).toBe('linked');
    expect(planPresentationCropVariants({ ...input, sizes: [squareish] }).size).toBe(0);
    expect(planPresentationCropVariants({ ...input, sizes: [squareish, { name: 'half', width: 240, height: 200 }] }).size).toBe(0);
    expect(planPresentationCropVariants({ ...withPadding, sourceResized: true }).get('shop')).toMatchObject({ reason: 'source-resized' });
    expect(planPresentationCropVariants({
      ...withPadding, subject: { x: 396, y: 300, width: 35, height: 40 }, anchor: { ...withPadding.anchor, scale: 2.1 },
    }).get('shop')).toMatchObject({ reason: 'enlargement' });
    const marked = planPresentationCropVariants({
      ...withPadding, mark: { sha256: '1'.repeat(64), options: { anchor: 'bottom-right', inset: 0, opacity: 100 }, outputs: sizes },
      markSize: { width: 225, height: 145 },
    });
    expect(marked.get('shop')?.mode).toBe('linked');
    expect(marked.get('tall')).toMatchObject({ mode: 'independent', reason: 'mark-clearance' });
  });
});
