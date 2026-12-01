import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { prepareMarkRemovalPatch, renderMarkRemovalPatch, type MarkRemovalPatch } from './markRemovalPatch';
import { MARK_REMOVAL_INITIAL_PERMILLE, readMarkRemovalRequest } from './markRemovalRequest';

function blankPhoto(width: number, height: number) {
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const paint = (left: number, top: number, right: number, bottom: number, rgb: readonly number[]) => {
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) rgba.set(rgb, (y * width + x) * 4);
    }
  };
  return { width, height, rgba, paint };
}

function cataloguePhoto(scale = 1) {
  const photo = blankPhoto(320 * scale, 280 * scale);
  const paint = (left: number, top: number, right: number, bottom: number, rgb: readonly number[]) =>
    photo.paint(left * scale, top * scale, right * scale, bottom * scale, rgb);
  paint(100, 32, 208, 222, [50, 70, 90]);
  for (let x = 254; x < 298; x += 9) {
    paint(x, 252, x + 2, 262, [32, 32, 32]);
    paint(x, 252, x + 6, 254, [32, 32, 32]);
    paint(x, 259, x + 6, 261, [32, 32, 32]);
  }
  return photo;
}

const cornerLogo = readMarkRemovalRequest('Remove the logo in the bottom-right corner')!;

function repairedPixel(photo: ReturnType<typeof blankPhoto>, patch: MarkRemovalPatch, pixels: Uint8Array, x: number, y: number) {
  if (x >= patch.x && x < patch.x + patch.width && y >= patch.y && y < patch.y + patch.height) {
    const i = ((y - patch.y) * patch.width + x - patch.x) * 4;
    if (pixels[i + 3] === 255) return pixels.subarray(i, i + 4);
  }
  const i = (y * photo.width + x) * 4;
  return photo.rgba.subarray(i, i + 4);
}

describe('local mark removal', () => {
  it('makes a bounded repair for detached corner ink and extends the verified fringe when asked', () => {
    const photo = cataloguePhoto();
    const original = photo.rgba.slice();
    const patch = prepareMarkRemovalPatch(photo, readMarkRemovalRequest('Remove the logo in the bottom-right corner')!);
    expect(patch).not.toBeNull();
    const { x, y, width, height } = patch!;
    expect(x).toBeGreaterThan(240);
    expect(y).toBeGreaterThan(240);
    expect(x + width).toBeLessThan(315);
    expect(y + height).toBeLessThan(275);
    const initial = renderMarkRemovalPatch(patch!, MARK_REMOVAL_INITIAL_PERMILLE);
    expect(initial.slice(((252 - y) * width + 254 - x) * 4, ((252 - y) * width + 254 - x) * 4 + 4)).toEqual(Uint8Array.of(255, 255, 255, 255));
    const countOpaque = (pixels: Uint8Array) => pixels.filter((value, i) => i % 4 === 3 && value === 255).length;
    expect(countOpaque(renderMarkRemovalPatch(patch!, 1000))).toBeGreaterThan(countOpaque(initial));
    expect(photo.rgba).toEqual(original);
  });

  it('declines an ambiguous location, an intersecting product and a colour mismatch', () => {
    const photo = cataloguePhoto();
    expect(prepareMarkRemovalPatch(photo, readMarkRemovalRequest('remove the logo in the top left')!)).toBeNull();
    expect(prepareMarkRemovalPatch(photo, readMarkRemovalRequest('remove the red text in the corner')!)).toBeNull();
    photo.paint(190, 160, 275, 260, [50, 70, 90]);
    expect(prepareMarkRemovalPatch(photo, readMarkRemovalRequest('remove the logo')!)).toBeNull();
  });

  it('removes faint ringing on the padded edge without changing a separate pale detail', () => {
    const photo = cataloguePhoto();
    photo.paint(253, 256, 254, 257, [242, 244, 241]);
    photo.paint(260, 251, 261, 252, [236, 236, 236]);
    photo.paint(250, 256, 251, 257, [242, 244, 241]);
    const patch = prepareMarkRemovalPatch(photo, cornerLogo);
    expect(patch).not.toBeNull();
    for (const amount of [MARK_REMOVAL_INITIAL_PERMILLE, 1000]) {
      const pixels = renderMarkRemovalPatch(patch!, amount);
      expect(repairedPixel(photo, patch!, pixels, 254, 252)).toEqual(Uint8Array.of(255, 255, 255, 255));
      expect(repairedPixel(photo, patch!, pixels, 253, 256)).toEqual(Uint8Array.of(255, 255, 255, 255));
      expect(repairedPixel(photo, patch!, pixels, 250, 256)).toEqual(Uint8Array.of(242, 244, 241, 255));
    }
  });

  it('removes the lettering from a JPEG-encoded corner mark', () => {
    const photo = cataloguePhoto();
    for (const quality of [60, 75]) {
      const decoded = jpeg.decode(jpeg.encode({ ...photo, data: photo.rgba }, quality).data,
        { useTArray: true, formatAsRGBA: true });
      const compressed = { ...photo, rgba: new Uint8Array(decoded.data) };
      const patch = prepareMarkRemovalPatch(compressed, cornerLogo);
      expect(patch, `JPEG quality ${quality}`).not.toBeNull();
      for (const amount of [MARK_REMOVAL_INITIAL_PERMILLE, 1000]) {
        const pixels = renderMarkRemovalPatch(patch!, amount);
        let darkest = 255;
        for (let y = 252; y < 262; y++) {
          for (let x = 254; x < 297; x++) darkest = Math.min(darkest, ...repairedPixel(compressed, patch!, pixels, x, y));
        }
        expect(darkest).toBeGreaterThanOrEqual(243);
      }
    }
  });

  it('declines a short pale stroke crossing the box edge', () => {
    const photo = cataloguePhoto();
    photo.paint(275, 250, 276, 253, [240, 240, 240]);
    expect(prepareMarkRemovalPatch(photo, cornerLogo)).toBeNull();
  });

  it('declines a pale rail running along the padded edge', () => {
    const photo = cataloguePhoto();
    photo.paint(258, 251, 293, 252, [240, 240, 240]);
    expect(prepareMarkRemovalPatch(photo, cornerLogo)).toBeNull();
  });

  it('declines a pale diagonal that continues beyond the edge', () => {
    const photo = cataloguePhoto();
    for (let step = 0; step < 4; step++) {
      photo.paint(275 - step, 252 - step, 276 - step, 253 - step, [240, 240, 240]);
    }
    expect(prepareMarkRemovalPatch(photo, cornerLogo)).toBeNull();
  });

  it('declines native-resolution ink that the downsampled corner detector misses at the edge', () => {
    const photo = cataloguePhoto(4);
    const clean = prepareMarkRemovalPatch(photo, cornerLogo)!;
    const edge = clean.y + 2;
    photo.paint(1100, edge - 1, 1101, edge + 1, [219, 219, 219]);
    expect(prepareMarkRemovalPatch(photo, cornerLogo)).toBeNull();
  });

  it('cleans red promotional text separated from a product on a plain margin', () => {
    const photo = blankPhoto(600, 600);
    const { paint } = photo;
    paint(290, 60, 530, 540, [68, 76, 88]);
    for (let i = 0; i < 8; i++) {
      const x = 36 + i * 15;
      const red = [180, 30, 35];
      paint(x, 200, x + 2, 218, red);
      if (i % 3 === 0) paint(x, 200, x + 10, 202, red);
      if (i % 3 !== 2) paint(x, 208, x + 8, 210, red);
      if (i % 3 !== 1) paint(x, 216, x + 10, 218, red);
    }
    const patch = prepareMarkRemovalPatch(photo, readMarkRemovalRequest('remove the red promotional text')!);
    expect(patch).not.toBeNull();
    expect(patch!.x + patch!.width).toBeLessThan(200);
  });

  it('recognizes the request without treating compounds or a mark on the product as local authority', () => {
    expect(readMarkRemovalRequest('erase the watermark on this photo')).toMatchObject({ target: 'watermark', supported: true });
    expect(readMarkRemovalRequest('remove the red promotional text')).toMatchObject({ target: 'text', red: true, supported: true });
    expect(readMarkRemovalRequest('remove the logo and export the photo')).toBeNull();
    expect(readMarkRemovalRequest('remove the logo from the product')).toMatchObject({ supported: false });
  });
});
