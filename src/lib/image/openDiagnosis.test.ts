import { describe, expect, it } from 'vitest';

import { diagnoseImageFailure, openedImageNotes } from './openDiagnosis';

const text = (value: string): number[] => [...new TextEncoder().encode(value)];
const file = (bytes: readonly number[], name: string): File => new File([new Uint8Array(bytes)], name);
const u32 = (value: number): number[] => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const chunk = (type: string, data: readonly number[]): number[] => [...u32(data.length), ...text(type), ...data, 0, 0, 0, 0];
const png = (width: number, height: number, ...chunks: number[][]): number[] => [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ...chunk('IHDR', [...u32(width), ...u32(height), 8, 6, 0, 0, 0]), ...chunks.flat(), ...chunk('IDAT', [0]),
];
const gif = (frames: number): number[] => [
  ...text('GIF89a'), 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255,
  ...Array.from({ length: frames }, () => [0x21, 0xf9, 4, 0, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0]).flat(), 0x3b,
];
const webp = (flags: number): number[] => [...text('RIFF'), 30, 0, 0, 0, ...text('WEBPVP8X'), 10, 0, 0, 0, flags, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const segment = (marker: number, data: readonly number[]): number[] => [0xff, marker, 0, data.length + 2, ...data];
const jpeg = (channels: number, ...before: number[][]): number[] => [
  0xff, 0xd8, ...before.flat(), ...segment(0xc0, [8, 0, 1, 0, 1, channels]), ...segment(0xda, [0]),
];

describe('openedImageNotes', () => {
  it.each([
    ['a.gif', gif(2)],
    ['a.png', png(1, 1, chunk('acTL', [...u32(3), ...u32(0)]))],
    ['a.webp', webp(0x02)],
    ['a.avif', [0, 0, 0, 16, ...text('ftypavis'), 0, 0, 0, 0]],
  ])('says only the first frame of an animated %s was opened', async (name, bytes) => {
    await expect(openedImageNotes(file(bytes, name))).resolves.toEqual([`“${name}” is animated. Only its first frame was opened.`]);
  });

  it.each([
    ['one-frame.gif', gif(1)], ['cut.gif', gif(2).slice(0, 25)], ['still.png', png(1, 1)], ['one.png', png(1, 1, chunk('acTL', [...u32(1), ...u32(0)]))],
    ['still.webp', webp(0x10)], ['rgb.jpg', jpeg(3)], ['empty.png', []],
  ])('says nothing about %s', async (name, bytes) => {
    await expect(openedImageNotes(file(bytes, name))).resolves.toEqual([]);
  });

  it('says a CMYK JPEG was approximated only when it carries no profile', async () => {
    await expect(openedImageNotes(file(jpeg(4), 'a.jpg'))).resolves.toEqual([expect.stringContaining('CMYK image has no color profile')]);
    await expect(openedImageNotes(file(jpeg(4, segment(0xe2, [...text('ICC_PROFILE'), 0, 1, 1])), 'a.jpg'))).resolves.toEqual([]);
  });
});

describe('diagnoseImageFailure', () => {
  const failed = new Error('The source image could not be decoded.');

  it.each([
    ['empty.jpg', [], 'empty', '“empty.jpg” is empty (0 bytes)'],
    ['huge.png', png(30_000, 30_000), 'too-large', '“huge.png” is 30000 × 30000 px, which is too large for this browser'],
    ['page.jpg', text('\n<!DOCTYPE html><html>'), 'not-image', '“page.jpg” is a web page saved under an image name'],
    ['clip.jpg', [0, 0, 0, 16, ...text('ftypmp42'), 0, 0, 0, 0], 'not-image', '“clip.jpg” is a video'],
    ['note.png', text('hello'), 'not-image', '“note.png” holds nothing the editor recognizes'],
    ['big.tif', [0x49, 0x49, 43, 0, 8, 0, 0, 0], 'unsupported', '“big.tif” is a BigTIFF'],
    ['cut.png', png(10, 10), 'damaged', '“cut.png” could not be opened. It may be damaged'],
    ['cut.heic', [0, 0, 0, 16, ...text('ftypheic'), 0, 0, 0, 0], 'damaged', '“cut.heic” could not be opened'],
    ['Pasted Image.png', [], 'empty', 'The pasted image is empty'],
  ])('explains %s', async (name, bytes, reason, start) => {
    const problem = await diagnoseImageFailure(file(bytes, name), failed);
    expect(problem.reason).toBe(reason);
    expect(problem.message.startsWith(start)).toBe(true);
  });

  it('believes the HEIC decoder when it says a photo is too large', async () => {
    const tooLarge = new Error('This HEIC image is 20000×20000, which cannot be opened.');
    await expect(diagnoseImageFailure(file([0, 0, 0, 16, ...text('ftypheic'), 0, 0, 0, 0], 'a.heic'), tooLarge)).resolves.toMatchObject({ reason: 'too-large' });
  });

  it('believes the TIFF decoder when it says a file is too large', async () => {
    const tooLarge = new Error('open failed', { cause: Object.assign(new Error('x'), { name: 'TiffDecodeError', code: 'too-large' }) });
    await expect(diagnoseImageFailure(file([0x49, 0x49, 42, 0], 'scan.tif'), tooLarge)).resolves.toMatchObject({ reason: 'too-large' });
  });
});
