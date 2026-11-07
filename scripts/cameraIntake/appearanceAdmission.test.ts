import { describe, expect, it } from 'vitest';
import { admitAppearance } from './appearanceAdmission';
import { validateProfile } from './appearanceIcc';
import { admitJpeg } from './jpeg';
import { inspectSource } from '../graphicsPack/decode';
import { exif, photo, prepend, segment, srgbExif } from './fixtures.test-support';
import { icc, matrixProfile, monitorMetadata, progressive, thumbnailExif, viewingDescription } from './appearanceFixtures.test-support';

describe('complete bounded appearance admission', () => {
  it('keeps exact default progressive and ICC decisions and qualifies distinct appearance policy', () => {
    const p = progressive(), baseline = prepend(photo(), icc(matrixProfile()));
    expect(admitJpeg(photo(), true).alreadyEligible).toBe(true);
    expect(inspectSource(photo()).format).toBe('jpeg');
    expect(() => admitJpeg(p, true)).toThrow('progressive-jpeg-unsupported');
    expect(() => admitJpeg(baseline, true)).toThrow('embedded-icc-or-app2-unsupported');
    expect(admitAppearance(p, true)).toMatchObject({ progressive: true, scans: 8, strictConsumerEligible: false });
    expect(admitAppearance(baseline, false).profile?.model).toBe('rgb-matrix-trc');
    expect(() => admitAppearance(p, false)).toThrow('operator-srgb-assertion-required');
  });
  it.each([0, 1, 2, 3])('admits unused progressive selector %i without requiring that table', unused => {
    // T.81 B.2.3/G.1: DC-first uses Td, AC uses Ta, DC refinement uses neither; only table 0 exists.
    const ac = unused << 4;
    const p = progressive(undefined, [unused, ac, ac, ac, ac | unused, ac, ac, ac]);
    expect(admitAppearance(p, true)).toMatchObject({ progressive: true, scans: 8, strictConsumerEligible: false });
    expect(() => admitJpeg(p, true)).toThrow('progressive-jpeg-unsupported');
    expect(() => inspectSource(p)).toThrow();
  });
  it.each([['DC-first', 0, 0x10], ['AC-first', 1, 0x01], ['AC-refinement', 5, 0x01]] as const)(
    'refuses a missing used table in %s', (_name, scan, selector) => {
      const selectors = Array<number>(8).fill(0); selectors[scan] = selector;
      expect(() => admitAppearance(progressive(undefined, selectors), true)).toThrow('jpeg-huffman-missing');
    },
  );
  it.each([['DC-first', 0], ['AC-first', 1], ['DC-refinement', 4], ['AC-refinement', 5]] as const)(
    'bounds both selector nibbles in %s even when unused', (_name, scan) => {
      for (const selector of [0x04, 0x40, 0x0f, 0xf0]) {
        const selectors = Array<number>(8).fill(0); selectors[scan] = selector;
        expect(() => admitAppearance(progressive(undefined, selectors), true), `selector ${selector}`).toThrow('jpeg-scan-components-invalid');
      }
    },
  );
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

describe('bounded v2 monitor metadata regressions', () => {
  const reject = (sig: string, data: Buffer): void => {
    expect(() => validateProfile(matrixProfile(undefined, [[sig, data]]))).toThrow('icc-profile-unsupported-or-malformed');
  };
  const edited = (data: Buffer, edit: (b: Buffer) => void): Buffer => { const copy = Buffer.from(data); edit(copy); return copy; };

  it.each(monitorMetadata())('admits %s only with its bounded type, size, reserved bytes and v2 monitor header', (sig, data) => {
    const profile = matrixProfile(undefined, [[sig, data]]);
    expect(validateProfile(profile)).toMatchObject({ version: 2, model: 'rgb-matrix-trc', agreesWithSrgb: false });
    reject('zzzz', data);
    reject(sig, edited(data, b => { b.write('zzzz'); }));
    reject(sig, edited(data, b => { b.writeUInt32BE(1, 4); }));
    reject(sig, data.subarray(0, -1));
    reject(sig, Buffer.concat([data, Buffer.alloc(4)]));
    for (const changed of [edited(profile, b => { b[8] = 4; }), edited(profile, b => { b.write('scnr', 12); })]) {
      expect(() => validateProfile(changed)).toThrow('icc-profile-unsupported-or-malformed');
    }
    const malformed = matrixProfile(undefined, [[sig, edited(data, b => { b.writeUInt32BE(1, 4); })]]);
    expect(() => admitAppearance(prepend(photo(), icc(malformed)), false)).toThrow('icc-profile-unsupported-or-malformed');
  });

  it('admits all five tags through appearance admission while strict consumers still refuse ICC', () => {
    // v2 absolute XYZ permits nonzero luminance X/Z and different viewing/luminance Y values.
    const p = prepend(photo(), icc(matrixProfile(undefined, monitorMetadata())));
    expect(admitAppearance(p, false)).toMatchObject({ colourBasis: 'validated-rgb-icc', strictConsumerEligible: false,
      profile: { version: 2, model: 'rgb-matrix-trc', agreesWithSrgb: false } });
    expect(() => admitJpeg(p, true)).toThrow('embedded-icc-or-app2-unsupported');
    expect(() => inspectSource(p)).toThrow('jpeg-metadata-unsupported');
  });

  it('retains optional-tag span, duplicate and transformation holds', () => {
    const tags = monitorMetadata(), profile = matrixProfile(undefined, tags), row = 132 + 7 * 12;
    for (const offset of [132, profile.readUInt32BE(row + 4) + 1, profile.length]) {
      expect(() => validateProfile(edited(profile, b => { b.writeUInt32BE(offset, row + 4); })), `offset ${offset}`)
        .toThrow('icc-profile-unsupported-or-malformed');
    }
    // Both payloads validate separately; embedding XYZ inside view makes the overlap itself the only refusal.
    const view = Buffer.from(tags[1]![1]); view.write('XYZ ', 16); view.writeUInt32BE(0, 20);
    const disjoint = matrixProfile(undefined, [['view', view], ['lumi', view.subarray(16)]]);
    expect(validateProfile(disjoint).model).toBe('rgb-matrix-trc');
    const overlap = edited(disjoint, b => { b.writeUInt32BE(b.readUInt32BE(row + 4) + 16, row + 12 + 4); });
    expect(() => validateProfile(overlap)).toThrow('icc-profile-unsupported-or-malformed');
    expect(() => validateProfile(matrixProfile(undefined, [...tags, tags[0]!]))).toThrow('icc-profile-unsupported-or-malformed');
    for (const sig of ['chad', 'A2B0', 'vcgt']) reject(sig, tags[1]![1]);
  });

  it.each(monitorMetadata().filter(([sig]) => sig === 'view' || sig === 'lumi' || sig === 'meas'))(
    'keeps %s physical values and enum boundaries within the qualified subset', (sig, data) => {
      const xyzOffsets = sig === 'view' ? [8, 12, 16, 20, 24, 28] : sig === 'lumi' ? [8, 12, 16] : [12, 16, 20];
      for (const at of xyzOffsets) reject(sig, edited(data, b => { b.writeInt32BE(-1, at); }));
      if (sig !== 'meas') reject(sig, edited(data, b => { b.writeInt32BE(0, 12); }));
      const fields: [number, number[], number[]][] = sig === 'lumi' ? [] : [[32, [1, 8], [0, 9]]];
      if (sig === 'meas') fields.push([8, [1, 2], [0, 3]], [24, [0, 1, 2], [3]], [28, [0, 65536], [65537, 0xffffffff]]);
      for (const [at, valid, invalid] of fields) {
        for (const value of valid) {
          expect(validateProfile(matrixProfile(undefined, [[sig, edited(data, b => { b.writeUInt32BE(value, at); })]])).model).toBe('rgb-matrix-trc');
        }
        for (const value of invalid) reject(sig, edited(data, b => { b.writeUInt32BE(value, at); }));
      }
    },
  );

  it('admits the five display technologies and holds other standard or unknown technologies', () => {
    const data = monitorMetadata().find(([sig]) => sig === 'tech')![1];
    for (const technology of ['CRT ', 'PMD ', 'AMD ', 'vidm', 'pjtv']) {
      expect(validateProfile(matrixProfile(undefined, [['tech', edited(data, b => { b.write(technology, 8); })]])).model).toBe('rgb-matrix-trc');
    }
    for (const technology of ['dcam', 'ijet', 'zzzz']) reject('tech', edited(data, b => { b.write(technology, 8); }));
  });

  it('bounds vued ASCII, Unicode fields and optional Roman ScriptCode independently of wording', () => {
    for (const data of [viewingDescription('Daylight'), viewingDescription('Proof', 'Room'), viewingDescription('Display', 'R'.repeat(66))]) {
      expect(validateProfile(matrixProfile(undefined, [['vued', data]])).model).toBe('rgb-matrix-trc');
    }
    for (const text of ['', 'A\0B', '\u0080']) reject('vued', viewingDescription(text));
    reject('vued', Buffer.from('text\0\0\0\0View\0', 'latin1'));
    const data = viewingDescription('View', 'Room'), end = 12 + 5, tail = end + 8;
    const edits: [string, (b: Buffer) => void][] = [
      ['ASCII terminator', b => { b[end - 1] = 65; }],
      ['Unicode language', b => { b.writeUInt32BE(1, end); }],
      ['non-Roman ScriptCode', b => { b.writeUInt16BE(1, tail); }],
      ['ScriptCode count', b => { b[tail + 2] = 68; }],
      ['ScriptCode terminator', b => { b[tail + 3 + 4] = 65; }],
      ['ScriptCode high bit', b => { b[tail + 3] = 128; }],
      ['ScriptCode embedded NUL', b => { b[tail + 3] = 0; }],
      ['unused ScriptCode tail', b => { b[b.length - 1] = 1; }],
    ];
    for (const [name, edit] of edits) {
      expect(() => validateProfile(matrixProfile(undefined, [['vued', edited(data, edit)]])), name).toThrow('icc-profile-unsupported-or-malformed');
    }
    // Include a structurally complete UTF-16 string so refusal tests the held encoding, not a length mismatch.
    const unicode = Buffer.concat([data.subarray(0, tail), Buffer.from([0, 65, 0, 0]), data.subarray(tail)]);
    unicode.writeUInt32BE(2, end + 4); reject('vued', unicode);
    reject('vued', edited(viewingDescription('View'), b => { b[b.length - 1] = 1; }));
  });
});
