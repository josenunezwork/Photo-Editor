import jpeg from 'jpeg-js';
import { describe, expect, it, vi } from 'vitest';
import * as localSubject from '@/lib/automation/generalImage/methodLocalSubject';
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

/** A catalogue photo: a product, a grey note in the left margin, footer text and a red corner logo. */
function marginNotesPhoto() {
  const photo = blankPhoto(400, 400);
  const { paint } = photo;
  paint(150, 60, 330, 330, [52, 66, 84]);
  for (let i = 0; i < 8; i++) {
    const x = 20 + i * 10;
    paint(x, 192, x + 2, 208, [128, 128, 128]);
    paint(x, 192, x + 6, 194, [128, 128, 128]);
    if (i % 2 === 0) paint(x, 199, x + 5, 201, [128, 128, 128]);
  }
  for (let i = 0; i < 14; i++) paint(24 + i * 9, 362, 30 + i * 9, 370, [40, 40, 40]);
  paint(362, 362, 386, 386, [190, 30, 36]);
  return photo;
}

function brush(photo: { width: number; height: number }, left: number, top: number, right: number, bottom: number) {
  const area = new Uint8Array(photo.width * photo.height);
  for (let y = top; y < bottom; y++) area.fill(255, y * photo.width + left, y * photo.width + right);
  return area;
}

function applyPatch(photo: { width: number; rgba: Uint8Array }, patch: MarkRemovalPatch, amount: number) {
  const out = photo.rgba.slice();
  const pixels = renderMarkRemovalPatch(patch, amount);
  for (let row = 0; row < patch.height; row++) {
    for (let col = 0; col < patch.width; col++) {
      const src = (row * patch.width + col) * 4, dst = ((patch.y + row) * photo.width + patch.x + col) * 4;
      const alpha = pixels[src + 3]! / 255;
      for (let c = 0; c < 3; c++) out[dst + c] = Math.round(pixels[src + c]! * alpha + out[dst + c]! * (1 - alpha));
    }
  }
  return out;
}

function inkIn(rgba: Uint8Array, width: number, left: number, top: number, right: number, bottom: number) {
  let ink = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const p = (y * width + x) * 4;
      if (Math.max(255 - rgba[p]!, 255 - rgba[p + 1]!, 255 - rgba[p + 2]!) > 12) ink++;
    }
  }
  return ink;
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

  it('repairs the mark the person brushed even when the photo has several detached margin marks', () => {
    const photo = marginNotesPhoto();
    const original = photo.rgba.slice();
    const request = readMarkRemovalRequest('Remove this text', { markedArea: true })!;
    expect(prepareMarkRemovalPatch(photo, readMarkRemovalRequest('Remove this text')!)).toBeNull();
    const area = brush(photo, 14, 186, 98, 214);
    const patch = prepareMarkRemovalPatch(photo, request, area);
    expect(patch).not.toBeNull();
    for (const strength of [MARK_REMOVAL_INITIAL_PERMILLE, 1000]) {
      const repaired = applyPatch(photo, patch!, strength);
      expect(inkIn(repaired, photo.width, 10, 180, 110, 222)).toBe(0);
      expect(repaired.findIndex((byte, i) => area[i >> 2]! < 128 && byte !== original[i])).toBe(-1);
    }
    expect(photo.rgba).toEqual(original);
  });

  it('does not repair a same-colour neighbour in the feather below half coverage', () => {
    const photo = marginNotesPhoto();
    photo.paint(96, 193, 97, 194, [128, 128, 128]);
    const area = brush(photo, 14, 186, 96, 214);
    area[193 * photo.width + 96] = 127;
    const request = readMarkRemovalRequest('Remove this', { markedArea: true })!;
    const patch = prepareMarkRemovalPatch(photo, request, area);
    expect(patch).not.toBeNull();
    for (const strength of [MARK_REMOVAL_INITIAL_PERMILLE, 1000]) {
      const repaired = applyPatch(photo, patch!, strength);
      expect(inkIn(repaired, photo.width, 14, 186, 96, 214)).toBe(0);
      expect(repaired.findIndex((byte, i) => area[i >> 2]! < 128 && byte !== photo.rgba[i])).toBe(-1);
    }
  });

  it('declines when ink inside the brush touches a same-colour part connected to the product', () => {
    const photo = marginNotesPhoto();
    photo.paint(90, 199, 150, 200, [128, 128, 128]);
    const request = readMarkRemovalRequest('Remove this text', { markedArea: true })!;
    const guard = vi.spyOn(localSubject, 'applyCapabilityExclusionMask');
    try {
      expect(prepareMarkRemovalPatch(photo, request, brush(photo, 14, 186, 98, 214))).toBeNull();
      expect(guard).toHaveBeenCalledOnce();
      expect(guard).toHaveReturnedWith({ ok: false, reason: 'capability-mask-touched-product' });
    } finally {
      guard.mockRestore();
    }
  });

  it('declines a brushed area that reaches the product, covers no mark or carries no backdrop around it', () => {
    const photo = marginNotesPhoto();
    const request = readMarkRemovalRequest('Remove this', { markedArea: true })!;
    expect(prepareMarkRemovalPatch(photo, request, brush(photo, 14, 186, 160, 214))).toBeNull();
    expect(prepareMarkRemovalPatch(photo, request, brush(photo, 20, 20, 60, 60))).toBeNull();
    expect(prepareMarkRemovalPatch(photo, request, brush(photo, 0, 0, photo.width, photo.height))).toBeNull();
    expect(prepareMarkRemovalPatch(photo, request, new Uint8Array(7))).toBeNull();
  });

  it('reads removal words that point at a marked area only while one is marked', () => {
    expect(readMarkRemovalRequest('Remove this')).toBeNull();
    expect(readMarkRemovalRequest('Remove this', { markedArea: true })).toMatchObject({ target: 'mark', supported: true });
    expect(readMarkRemovalRequest('please get rid of it', { markedArea: true })).toMatchObject({ target: 'mark', supported: true });
    expect(readMarkRemovalRequest('clean this up', { markedArea: true })).toBeNull();
    expect(readMarkRemovalRequest('Remove this text', { markedArea: true })).toMatchObject({ target: 'text', supported: true });
    expect(readMarkRemovalRequest('erase the writing in the marked area', { markedArea: true })).toMatchObject({ target: 'text', supported: true });
    expect(readMarkRemovalRequest('remove the stamp here', { markedArea: true })).toMatchObject({ target: 'mark', supported: true });
    expect(readMarkRemovalRequest('Remove this. Keep everything else unchanged', { markedArea: true })).toMatchObject({ supported: true });
    expect(readMarkRemovalRequest('remove the background', { markedArea: true })).toBeNull();
    expect(readMarkRemovalRequest('remove this and warm it', { markedArea: true })).toBeNull();
    expect(readMarkRemovalRequest('make this brighter', { markedArea: true })).toBeNull();
    expect(readMarkRemovalRequest('remove this text from the product', { markedArea: true })).toMatchObject({ supported: false });
    expect(readMarkRemovalRequest('remove this from the photo', { markedArea: true })).toMatchObject({ target: 'mark', supported: true });
    expect(readMarkRemovalRequest('remove this from the photo')).toBeNull();
    // “Remove something…” leaves only the verb in the box, for the mark to say what.
    for (const bare of ['Remove ', 'please erase', 'Remove here', 'remove something', 'Remove. Keep everything else unchanged']) {
      expect(readMarkRemovalRequest(bare)).toBeNull();
      expect(readMarkRemovalRequest(bare, { markedArea: true })).toMatchObject({ target: 'mark', supported: true });
    }
  });

  it('recognizes the request without treating compounds or a mark on the product as local authority', () => {
    expect(readMarkRemovalRequest('erase the watermark on this photo')).toMatchObject({ target: 'watermark', supported: true });
    expect(readMarkRemovalRequest('remove the red promotional text')).toMatchObject({ target: 'text', red: true, supported: true });
    expect(readMarkRemovalRequest('remove the logo and export the photo')).toBeNull();
    expect(readMarkRemovalRequest('remove the logo from the product')).toMatchObject({ supported: false });
  });

  it.each([
    'Remove the Acme logo in the bottom-right corner',
    'Remove the blue logo in the bottom-right corner',
    'Please remove the logo in the bottom-right corner of the photo',
    'Remove the blue Acme badge in the bottom-right corner',
    'Take off the acme studio emblem in the lower right of this image',
    'Remove the acme.com logo in the bottom-right corner',
    'Remove the Acme® logo in the bottom-right corner',
    'Remove the Mailboxes™ logo in the bottom-right corner',
    'Remove the acme.com® badge in the lower-right margin',
  ])('prepares the same corner patch for “%s”', words => {
    const photo = cataloguePhoto();
    const initial = photo.rgba.slice();
    const plain = readMarkRemovalRequest('Remove the logo in the bottom-right corner')!;
    const expected = prepareMarkRemovalPatch(photo, plain);
    expect(expected).not.toBeNull();
    const request = readMarkRemovalRequest(words);
    expect(request).toEqual({ target: 'logo', corner: 'bottom-right', cornerOnly: true, red: false, supported: true });
    expect(prepareMarkRemovalPatch(photo, request!)).toEqual(expected);
    expect(photo.rgba).toEqual(initial);
  });

  it.each([
    'Remove the door logo in the bottom-right corner',
    'Remove the logo on the door in the bottom-right corner',
    'Remove the top of the logo in the bottom-right corner',
    'Remove the top-left logo in the bottom-right corner',
    'Remove the blue logo in the bottom-right corner of the product',
    'Remove the blue logo and the badge in the bottom-right corner',
    'Remove the Mailboxes logo',
    'Remove the Acme logo',
    'Remove the acme.com logo',
    'Remove the mailboxes. logo in the bottom-right corner',
    'Remove the .com logo in the bottom-right corner',
    'Remove the a..b logo in the bottom-right corner',
    'Remove the a/b logo in the bottom-right corner',
  ])('does not turn “%s” into a whole-photo corner repair', words => {
    expect(readMarkRemovalRequest(words)?.supported ?? false).toBe(false);
  });

  it.each([
    'Acme logo',
    'acme.com stamping on the key',
    'a/b logo…',
    'phone',
    'power line',
    'grey ordering note',
  ])('leaves “%s” outside mark removal', words => {
    expect(readMarkRemovalRequest(words)).toBeNull();
  });

  it('still recognizes an unnamed logo with trailing punctuation', () => {
    expect(readMarkRemovalRequest('Remove the logo. ')).toEqual({
      target: 'logo', corner: null, cornerOnly: false, red: false, supported: true,
    });
  });

  it('declines a named badge that touches same-colour product hardware', () => {
    const photo = cataloguePhoto();
    photo.paint(190, 160, 255, 260, [32, 32, 32]);
    const initial = photo.rgba.slice();
    const request = readMarkRemovalRequest('Remove the black Acme.com® badge in the bottom-right corner')!;
    expect(request.supported).toBe(true);
    expect(prepareMarkRemovalPatch(photo, request)).toBeNull();
    expect(photo.rgba).toEqual(initial);
  });
});
