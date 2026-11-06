import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { decodeSource } from '../graphicsPack/decode';
import { admitJpeg } from './jpeg';
import { exif, photo, prepend, privateExif, removeJfif, segment, srgbExif } from './fixtures.test-support';

describe('bounded camera container admission', () => {
  const original = photo();
  it('requires a separate operator assertion for untagged RGB', () => {
    expect(() => admitJpeg(original, false)).toThrow('operator-srgb-assertion-required');
    expect(admitJpeg(original, true).alreadyEligible).toBe(true);
    expect(() => admitJpeg(removeJfif(original), true)).toThrow('jpeg-colour-model-unproven');
  });
  it('qualifies the precise EXIF sRGB/YCbCr carrier without a caller colour override', async () => {
    const source = prepend(removeJfif(original), srgbExif()), admission = admitJpeg(source, false);
    expect(admission.carrierJfifInserted).toBe(true); expect(admission.colourBasis).toBe('exif-srgb');
    expect(admission.orientation).toBe(6);
    expect(Buffer.from((await decodeSource(admission.carrier)).data)).toEqual(Buffer.from(jpeg.decode(source, { useTArray: true, tolerantDecoding: false }).data));
    const conflicting = srgbExif(); conflicting.writeUInt16LE(65535, 94);
    expect(() => admitJpeg(prepend(original, conflicting), true)).toThrow('exif-colour-evidence-unsupported');
    const highVersion = srgbExif(); highVersion.fill(0xb0, 70, 74);
    expect(() => admitJpeg(prepend(original, highVersion), true)).toThrow('exif-version-unsupported');
  });
  for (const little of [true, false]) it(`parses orientation in ${little ? 'little' : 'big'} endian TIFF`, async () => {
    const source = prepend(original, exif(6, little), segment(0xfe, Buffer.from('PRIVATE-COMMENT')));
    const admitted = admitJpeg(source, true), decoded = await decodeSource(admitted.carrier);
    expect(admitted.orientation).toBe(6); expect(admitted.alreadyEligible).toBe(false);
    expect(admitted.carrier.includes(Buffer.from('PRIVATE-COMMENT'))).toBe(false);
    expect(Buffer.from(decoded.data)).toEqual(Buffer.from(jpeg.decode(source, { useTArray: true, tolerantDecoding: false }).data));
  });
  it('holds unknown metadata, Photoshop, all ICC signatures and Adobe regardless of assertion', () => {
    for (const [marker, payload] of [
      [0xe1, 'http://ns.adobe.com/xap/1.0/\0'], [0xe2, 'ICC_PROFILE\0\x01\x01sRGB'],
      [0xe2, 'ICC_PROFILE\0\x02\x01'], [0xe2, 'not-a-profile'], [0xed, 'Photoshop 3.0\x008BIM'],
      [0xee, 'Adobe'], [0xe3, 'PRIVATE-MARKER'],
    ] as const) expect(() => admitJpeg(prepend(original, segment(marker, Buffer.from(payload))), true)).toThrow();
  });
  it('refuses duplicate EXIF, unknown tags, malformed offsets and conflicting colour evidence', () => {
    expect(() => admitJpeg(prepend(original, exif(1), exif(1)), true)).toThrow('duplicate-exif');
    expect(() => admitJpeg(prepend(original, exif(1), exif(8)), true)).toThrow('duplicate-exif');
    for (const mutation of [
      (b: Buffer) => b.fill(0xc9, 10, 12),
      (b: Buffer) => b.writeUInt32LE(0xfffffff0, 14),
      (b: Buffer) => b.writeUInt16LE(0x7777, 20),
      (b: Buffer) => b.writeUInt16LE(0x8773, 20),
      (b: Buffer) => b.writeUInt16LE(0, 28),
      (b: Buffer) => b.writeUInt32LE(0xffffffff, 24),
      (b: Buffer) => { b.writeUInt16LE(0x8769, 20); b.writeUInt16LE(4, 22); b.writeUInt32LE(0, 28); },
      (b: Buffer) => { b.writeUInt16LE(0x10f, 20); b.writeUInt16LE(4, 22); },
    ]) {
      const e = exif(1); mutation(e);
      expect(() => admitJpeg(prepend(original, e), true)).toThrow();
    }
  });
  it('refuses marker lengths, missing EOI, trailing bytes, frame truncation and progressive frames', () => {
    const corrupt = Buffer.from(original); corrupt.writeUInt16BE(0xffff, 4);
    const progressive = Buffer.from(original), at = progressive.indexOf(Buffer.from([255, 192])); progressive[at + 1] = 194;
    for (const bytes of [corrupt, original.subarray(0, -2), Buffer.concat([original, Buffer.from([0])]), original.subarray(0, 24)]) {
      expect(() => admitJpeg(bytes, true)).toThrow();
    }
    expect(() => admitJpeg(progressive, true)).toThrow('progressive-jpeg-unsupported');
  });
  it('bounds baseline sampling blocks and marker work independently of permissive decoder behaviour', () => {
    const source = Buffer.from(original), frame = source.indexOf(Buffer.from([255, 192]));
    for (const at of [frame + 11, frame + 14, frame + 17]) source[at] = 0x44;
    expect(() => admitJpeg(source, true)).toThrow('malformed-jpeg-sampling');
    const markers = Array.from({ length: 4097 }, () => segment(0xfe, Buffer.alloc(0)));
    expect(() => admitJpeg(prepend(original, ...markers), true)).toThrow('malformed-jpeg-container');
    expect(() => admitJpeg(prepend(original, segment(0xdd, Buffer.from([0, 1]))), true)).toThrow('restart-jpeg-unsupported');
  });
  it('validates private metadata shape without interpreting or retaining its values', () => {
    for (const block of [privateExif('gps', 8, 2, Buffer.from('3\0')), privateExif('exif', 0xa20c, 7, Buffer.from([1, 2, 3, 4]))]) {
      expect(admitJpeg(prepend(original, block), true).metadataRemoved).toContain('exif');
    }
    expect(() => admitJpeg(prepend(original, privateExif('exif', 0xa20c, 4, Buffer.from([1, 2, 3, 4]))), true)).toThrow('malformed-exif-tag-shape');
    expect(() => admitJpeg(prepend(original, privateExif('exif', 0xa420, 2, Buffer.from('abc\0'))), true)).toThrow('malformed-exif-tag-shape');
  });
});
