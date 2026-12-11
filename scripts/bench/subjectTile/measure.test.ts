import { describe, expect, it } from 'vitest';
import { bandedMinUpsample, fullSizePlaneBytes, parseSubjectTileArgs, refuseHeldOutPath, syntheticMattes, wholeFrameMinUpsample, workingGeometry } from './measure';

describe('subjectTile bench', () => {
  it('parses arguments and refuses bad values', () => {
    expect(parseSubjectTileArgs([])).toMatchObject({ width: 4000, height: 3000, runs: 3, band: 64 });
    expect(parseSubjectTileArgs(['--band', '16', '--width', '800'])).toMatchObject({ band: 16, width: 800 });
    expect(() => parseSubjectTileArgs(['--band', '0'])).toThrow(/--band/);
  });
  it('refuses held-out paths', () => {
    expect(() => refuseHeldOutPath('a/holdout/b')).toThrow(/held-out/);
    expect(() => parseSubjectTileArgs(['--out', 'x/held-out'])).toThrow(/held-out/);
  });
  it('accounts the full-size planes', () => {
    expect(fullSizePlaneBytes(4000, 3000, 64)).toEqual({ wholeFrame: 36_000_000, banded: 12_000_000 + 512_000, saved: 23_488_000 });
    expect(workingGeometry(4000, 3000)).toEqual({ width: 768, height: 576 });
  });
  it('banded matte is byte-identical to the whole-frame matte across sizes and bands', () => {
    const cases: [number, number, number][] = [[400, 300, 1], [400, 300, 7], [401, 299, 64], [97, 211, 300], [64, 64, 64]];
    for (const [w, h, band] of cases) {
      const g = workingGeometry(w, h, 77);
      const { mask, probability } = syntheticMattes(w * 31 + band, g.width, g.height, 103, 103);
      const whole = wholeFrameMinUpsample(mask, g.width, g.height, probability, 103, 103, w, h);
      expect(Buffer.from(bandedMinUpsample(mask, g.width, g.height, probability, 103, 103, w, h, band)).equals(Buffer.from(whole))).toBe(true);
    }
    // Same-size planes take the copy path.
    const { mask, probability } = syntheticMattes(5, 50, 40, 50, 40);
    expect(Buffer.from(bandedMinUpsample(mask, 50, 40, probability, 50, 40, 50, 40, 9)).equals(Buffer.from(wholeFrameMinUpsample(mask, 50, 40, probability, 50, 40, 50, 40)))).toBe(true);
  });
});
