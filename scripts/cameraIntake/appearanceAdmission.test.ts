import { describe, expect, it } from 'vitest';
import { admitAppearance } from './appearanceAdmission';
import { validateProfile } from './appearanceIcc';
import { admitJpeg } from './jpeg';
import { exif, photo, prepend, segment, srgbExif } from './fixtures.test-support';
import { icc, matrixProfile, progressive, thumbnailExif } from './appearanceFixtures.test-support';

describe('complete bounded appearance admission', () => {
  it('keeps exact default progressive and ICC decisions and qualifies distinct appearance policy', () => {
    const p = progressive(), baseline = prepend(photo(), icc(matrixProfile()));
    expect(() => admitJpeg(p, true)).toThrow('progressive-jpeg-unsupported');
    expect(() => admitJpeg(baseline, true)).toThrow('embedded-icc-or-app2-unsupported');
    expect(admitAppearance(p, true)).toMatchObject({ progressive: true, scans: 8, strictConsumerEligible: false });
    expect(admitAppearance(baseline, false).profile?.model).toBe('rgb-matrix-trc');
    expect(() => admitAppearance(p, false)).toThrow('operator-srgb-assertion-required');
  });
  it('rejects incomplete, reordered, duplicate, extra and malformed progressive entropy before any capture', () => {
    const p = progressive(), sos = p.indexOf(Buffer.from([255, 218]));
    const firstEnd = sos + 2 + p.readUInt16BE(sos + 2) + 1;
    const truncated = Buffer.concat([p.subarray(0, firstEnd), Buffer.from([255, 217])]);
    expect(() => admitAppearance(truncated, true)).toThrow('jpeg-scan-incomplete');
    const extra = Buffer.concat([p.subarray(0, firstEnd), Buffer.from([0]), p.subarray(firstEnd)]);
    expect(() => admitAppearance(extra, true)).toThrow('jpeg-entropy-incomplete-or-excess');
    const badPad = Buffer.from(p); badPad[firstEnd - 1] = 0;
    expect(() => admitAppearance(badPad, true)).toThrow('jpeg-entropy-incomplete-or-excess');
    const duplicate = Buffer.concat([p.subarray(0, firstEnd), p.subarray(sos, firstEnd), p.subarray(firstEnd)]);
    expect(() => admitAppearance(duplicate, true)).toThrow('jpeg-scan-refinement-invalid');
    const wrongRefinement = Buffer.from(p); wrongRefinement[firstEnd - 2] = 0x21;
    expect(() => admitAppearance(wrongRefinement, true)).toThrow('jpeg-scan-refinement-invalid');
    expect(() => admitAppearance(progressive([{ components: [1], ss: 1, se: 63, ah: 0, al: 0 }]), true)).toThrow('jpeg-scan-selectors-invalid');
    const noEntropy = Buffer.concat([p.subarray(0, firstEnd - 1), p.subarray(firstEnd)]);
    expect(() => admitAppearance(noEntropy, true)).toThrow('jpeg-entropy-truncated');
  });
  it('rejects baseline truncation with EOI restored, excess entropy and restart markers', () => {
    const p = photo(), sos = p.indexOf(Buffer.from([255, 218])), start = sos + 2 + p.readUInt16BE(sos + 2);
    expect(() => admitAppearance(Buffer.concat([p.subarray(0, start + 4), Buffer.from([255, 217])]), true)).toThrow('jpeg-entropy-truncated');
    expect(() => admitAppearance(Buffer.concat([p.subarray(0, -2), Buffer.from([0]), p.subarray(-2)]), true)).toThrow('jpeg-entropy-incomplete-or-excess');
    expect(() => admitAppearance(prepend(p, segment(0xdd, Buffer.from([0, 1]))), true)).toThrow('restart-jpeg-unsupported');
  });
  it('separates a genuinely disjoint inert thumbnail and rejects aliased or non-JPEG thumbnails', () => {
    const p = photo(), safe = prepend(p, thumbnailExif(p, false));
    expect(admitAppearance(safe, true).orientation).toBe(6);
    expect(() => admitJpeg(safe, true)).toThrow('conflicting-exif-orientation');
    expect(() => admitAppearance(prepend(p, thumbnailExif(p, true)), true)).toThrow('malformed-exif-thumbnail');
    expect(() => admitAppearance(prepend(p, thumbnailExif(Buffer.alloc(16), false)), true)).toThrow('malformed-jpeg-container');
  });
  it('holds opaque APP data, duplicate EXIF, and contradictory ICC/EXIF independently of browser decoding', () => {
    const p = photo();
    for (const m of [0xe4, 0xe5, 0xeb, 0xed]) expect(() => admitAppearance(prepend(p, segment(m, Buffer.from('opaque'))), true)).toThrow();
    expect(() => admitAppearance(prepend(p, exif(1), exif(1)), true)).toThrow('duplicate-exif');
    expect(() => admitAppearance(prepend(p, srgbExif(), icc(matrixProfile())), true)).toThrow('exif-icc-colour-conflict');
    const e = srgbExif(); e.writeUInt16LE(65535, 94);
    expect(() => admitAppearance(prepend(p, e, icc(matrixProfile())), true)).toThrow('exif-interop-colour-conflict');
    expect(() => admitAppearance(prepend(p, icc(matrixProfile()), icc(matrixProfile())), true)).toThrow('icc-assembly-invalid');
  });
  it('validates profile shape, white point, matrices and curves rather than names or source hashes', () => {
    const original = matrixProfile(); expect(validateProfile(original).agreesWithSrgb).toBe(false);
    const offsets = [0, 12, 16, 20, 36, 100, 128, 136, 140];
    for (const at of offsets) { const b = Buffer.from(original); b.fill(255, at, at + 4); expect(() => validateProfile(b)).toThrow(); }
    const duplicate = Buffer.from(original); duplicate.write('rXYZ', 144); expect(() => validateProfile(duplicate)).toThrow();
    const overlap = Buffer.from(original); overlap.writeUInt32BE(overlap.readUInt32BE(136) + 4, 148); expect(() => validateProfile(overlap)).toThrow();
    const singular = Buffer.from(original); singular.fill(0, singular.readUInt32BE(136) + 8, singular.readUInt32BE(136) + 20); expect(() => validateProfile(singular)).toThrow();
    const gamma = Buffer.from(original); gamma.writeUInt16BE(0, gamma.readUInt32BE(136 + 4 * 12) + 12); expect(() => validateProfile(gamma)).toThrow();
    const white = Buffer.from(original); white.writeInt32BE(-65536, white.readUInt32BE(136 + 3 * 12) + 8); expect(() => validateProfile(white)).toThrow();
    const lut = Buffer.from(original); lut.write('A2B0', 132); expect(() => validateProfile(lut)).toThrow();
    const curve = Buffer.alloc(20); curve.write('curv'); curve.writeUInt32BE(4, 8);
    [0, 60000, 30000, 65535].forEach((v, i) => curve.writeUInt16BE(v, 12 + 2 * i));
    expect(() => validateProfile(matrixProfile(curve))).toThrow();
    expect(() => validateProfile(original.subarray(0, -1))).toThrow();
  });
  it('bounds declared pixels, metadata and profile allocation before rendering', () => {
    const p = progressive(), frame = p.indexOf(Buffer.from([255, 194]));
    for (const [width, height] of [[8193, 1], [4001, 4000], [0, 8]]) {
      const huge = Buffer.from(p); huge.writeUInt16BE(height!, frame + 5); huge.writeUInt16BE(width!, frame + 7);
      expect(() => admitAppearance(huge, true)).toThrow('jpeg-pixel-limit');
    }
    expect(() => admitAppearance(prepend(p, ...Array.from({ length: 17 }, () => segment(0xfe, Buffer.alloc(65500)))), true)).toThrow('jpeg-metadata-limit');
    expect(() => validateProfile(Buffer.alloc(256 * 1024 + 4))).toThrow();
  });
  it('checks supported parametric and table TRCs numerically, including branch continuity', () => {
    const parameter = (kind: number, values: number[]) => {
      const b = Buffer.alloc(12 + values.length * 4); b.write('para'); b.writeUInt16BE(kind, 8);
      values.forEach((v, i) => b.writeInt32BE(Math.round(v * 65536), 12 + 4 * i)); return b;
    };
    for (const curve of [parameter(0, [2.2]), parameter(3, [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045]),
      parameter(4, [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045, 0, 0])]) {
      expect(validateProfile(matrixProfile(curve)).model).toBe('rgb-matrix-trc');
    }
    expect(() => validateProfile(matrixProfile(parameter(4, [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045, 0.1, 0])))).toThrow();
    const table = Buffer.alloc(20); table.write('curv'); table.writeUInt32BE(4, 8);
    [0, 10000, 30000, 65535].forEach((v, i) => table.writeUInt16BE(v, 12 + 2 * i));
    expect(validateProfile(matrixProfile(table)).model).toBe('rgb-matrix-trc');
  });
});
