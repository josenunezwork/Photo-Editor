import { describe, expect, it } from 'vitest';
import { prepareMarkRemovalPatch, renderMarkRemovalPatch } from './markRemovalPatch';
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

function cataloguePhoto() {
  const photo = blankPhoto(320, 280);
  const { paint } = photo;
  paint(100, 32, 208, 222, [50, 70, 90]);
  for (let x = 254; x < 298; x += 9) {
    paint(x, 252, x + 2, 262, [32, 32, 32]);
    paint(x, 252, x + 6, 254, [32, 32, 32]);
    paint(x, 259, x + 6, 261, [32, 32, 32]);
  }
  return photo;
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

  it.each([
    'Remove the Salsbury logo in the bottom-right corner',
    'Remove the blue logo in the bottom-right corner',
    'Please remove the logo in the bottom-right corner of the photo',
    'Remove the blue Salsbury badge in the bottom-right corner',
    'Take off the acme studio emblem in the lower right of this image',
  ])('prepares the same corner patch for “%s”', words => {
    const photo = cataloguePhoto();
    const plain = readMarkRemovalRequest('Remove the logo in the bottom-right corner')!;
    const expected = prepareMarkRemovalPatch(photo, plain);
    expect(expected).not.toBeNull();
    const request = readMarkRemovalRequest(words);
    expect(request).toMatchObject({ target: 'logo', corner: 'bottom-right', supported: true });
    expect(prepareMarkRemovalPatch(photo, request!)).toEqual(expected);
  });

  it.each([
    'Remove the door logo in the bottom-right corner',
    'Remove the logo on the door in the bottom-right corner',
    'Remove the top of the logo in the bottom-right corner',
    'Remove the top-left logo in the bottom-right corner',
    'Remove the blue logo in the bottom-right corner of the product',
    'Remove the blue logo and the badge in the bottom-right corner',
  ])('does not turn “%s” into a whole-photo corner repair', words => {
    expect(readMarkRemovalRequest(words)?.supported ?? false).toBe(false);
  });

  it('declines a named badge that touches same-colour product hardware', () => {
    const photo = cataloguePhoto();
    photo.paint(190, 160, 255, 260, [32, 32, 32]);
    const initial = photo.rgba.slice();
    const request = readMarkRemovalRequest('Remove the black Acme badge in the bottom-right corner')!;
    expect(request.supported).toBe(true);
    expect(prepareMarkRemovalPatch(photo, request)).toBeNull();
    expect(photo.rgba).toEqual(initial);
  });
});
