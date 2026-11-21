import { describe, expect, it } from 'vitest';
import { prepareMarkRemovalPatch, renderMarkRemovalPatch } from './markRemovalPatch';
import { MARK_REMOVAL_INITIAL_PERMILLE, readMarkRemovalRequest } from './markRemovalRequest';

function cataloguePhoto() {
  const width = 320, height = 280;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const paint = (left: number, top: number, right: number, bottom: number, rgb: readonly number[]) => {
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) rgba.set(rgb, (y * width + x) * 4);
    }
  };
  paint(100, 32, 208, 222, [50, 70, 90]);
  for (let x = 254; x < 298; x += 9) {
    paint(x, 252, x + 2, 262, [32, 32, 32]);
    paint(x, 252, x + 6, 254, [32, 32, 32]);
    paint(x, 259, x + 6, 261, [32, 32, 32]);
  }
  return { width, height, rgba, paint };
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

  it('recognizes the request without treating compounds or a mark on the product as local authority', () => {
    expect(readMarkRemovalRequest('erase the watermark on this photo')).toMatchObject({ target: 'watermark', supported: true });
    expect(readMarkRemovalRequest('remove the red promotional text')).toMatchObject({ target: 'text', red: true, supported: true });
    expect(readMarkRemovalRequest('remove the logo and export the photo')).toBeNull();
    expect(readMarkRemovalRequest('remove the logo from the product')).toMatchObject({ supported: false });
  });
});
