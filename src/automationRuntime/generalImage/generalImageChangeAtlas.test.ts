import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import { createGeneralImageSubjectMaskCache, extractCollateralBoxes, generalImageChangeAtlas, generalImageCollateralFacts, generalImageCriticCoverage, generalImageCriticCoverageFeedback, generalImageRimSweep, generalImageSubjectRim, GENERAL_IMAGE_RIM_SWEEP_MAX_PAIRS } from './generalImageChangeAtlas';

const frame = (width: number, height: number, value = 120) => { const bytes = new Uint8Array(width * height * 4); for (let i = 0; i < bytes.length; i += 4) { bytes[i] = bytes[i + 1] = bytes[i + 2] = value; bytes[i + 3] = 255; } return bytes; };
const paint = (bytes: Uint8Array, width: number, rect: GeneralImageInspectionRect, value: number) => { for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) { const o = (y * width + x) * 4; bytes[o] = bytes[o + 1] = bytes[o + 2] = value; } };
const inside = (outer: GeneralImageInspectionRect, inner: GeneralImageInspectionRect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

describe('change atlas', () => {
  // 33 separated 5x5 blobs on a 1200x1000 frame, one of them much weaker than the rest (the s07 blob ranked 12th of 33).
  const width = 1200, height = 1000, source = frame(width, height), candidate = frame(width, height);
  const blobs: GeneralImageInspectionRect[] = [];
  for (let k = 0; k < 33; k++) blobs.push({ x: 40 + (k % 11) * 105, y: 60 + Math.floor(k / 11) * 300, width: 5, height: 5 });
  blobs.forEach((blob, k) => paint(candidate, width, blob, k === 11 ? 150 : 250));
  it('puts every changed component in a tile with no top-K cutoff, strongest summed delta first', () => {
    const { tiles, componentsInViews } = generalImageChangeAtlas({ source, candidate, width, height, views: [] });
    expect(tiles).toHaveLength(33); expect(componentsInViews).toBe(0);
    for (const blob of blobs) expect(tiles.some(tile => inside(tile.rect, blob))).toBe(true);
    expect(inside(tiles.at(-1)!.rect, blobs[11]!)).toBe(true);
    for (const { rect } of tiles) { expect(rect.width).toBeLessThanOrEqual(512); expect(rect.height).toBeLessThanOrEqual(512); expect(rect.x + rect.width).toBeLessThanOrEqual(width); }
  });
  it('excludes a component already inside an existing view and bounds the attached pairs', () => {
    const view = { x: blobs[0]!.x - 20, y: blobs[0]!.y - 20, width: 60, height: 60 };
    const atlas = generalImageChangeAtlas({ source, candidate, width, height, views: [view] });
    expect(atlas.tiles).toHaveLength(32); expect(atlas.componentsInViews).toBe(1);
    expect(atlas.tiles.some(tile => inside(tile.rect, blobs[0]!))).toBe(false);
    const coverage = generalImageCriticCoverage({ source, candidate, width, height, views: [view], subject: null, maxPairs: 3 });
    expect(coverage.atlasPairs.length + coverage.sweepPairs.length).toBeLessThanOrEqual(3);
    // Merged pairs hold several blobs each; the rest are counted as dropped (listed in feedback, not attached).
    const attached = blobs.slice(1).filter(blob => coverage.atlasPairs.some(pair => inside(pair, blob))).length;
    expect(attached).toBeGreaterThan(coverage.atlasPairs.length); expect(coverage.atlasDroppedTiles).toBe(32 - attached);
    expect(generalImageCriticCoverage({ source, candidate, width, height, views: [], subject: null, maxPairs: 0 })).toMatchObject({ atlasPairs: [], sweepPairs: [], atlasDroppedTiles: 33 });
  });
  it('names the attached pairs, lists at most 12 unattached tiles by box and counts the rest', () => {
    const coverage = generalImageCriticCoverage({ source, candidate, width, height, views: [], subject: null, maxPairs: 1 });
    const lines = generalImageCriticCoverageFeedback(coverage, 'External image-edit candidate received.').split('\n');
    expect(lines[0]).toBe(`Change atlas (33 changed regions outside the other attached views): the attached native source|candidate pairs at x ${coverage.atlasPairs[0]!.x}-${coverage.atlasPairs[0]!.x + coverage.atlasPairs[0]!.width}, y ${coverage.atlasPairs[0]!.y}-${coverage.atlasPairs[0]!.y + coverage.atlasPairs[0]!.height} show the strongest; give one finding per atlas pair (intended change, nonissue or defect).`);
    expect(lines[1]!.match(/x \d+-\d+, y \d+-\d+/g)).toHaveLength(12); expect(lines[1]).toContain(`; and ${coverage.atlasDroppedTiles - 12} more.`);
    expect(generalImageCriticCoverageFeedback({ ...coverage, tiles: [], atlasPairs: [], sweepPairs: [] }, '')).toBe('');
  });
  it('splits a component wider than 512 px into in-frame tiles that each hold changed pixels', () => {
    const wide = frame(width, height); paint(wide, width, { x: 50, y: 400, width: 1100, height: 6 }, 250);
    const { tiles } = generalImageChangeAtlas({ source, candidate: wide, width, height, views: [] });
    expect(tiles.length).toBeGreaterThanOrEqual(3);
    for (const { rect, changedPixels } of tiles) { expect(rect.width).toBeLessThanOrEqual(512); expect(changedPixels).toBeGreaterThan(0); }
  });
});

describe('subject rim sweep', () => {
  it('raises rim coverage of 0.05 to at least 0.9 or uses all four pairs, never more', () => {
    const width = 1400, height = 1000, subject = new Uint8Array(width * height);
    for (let y = 150; y < 850; y++) for (let x = 200; x < 1200; x++) subject[y * width + x] = 1;
    const source = frame(width, height), rim = generalImageSubjectRim(source, width, height, subject);
    let total = 0; for (const value of rim) total += value;
    // A view over the top-left corner of the rim covers about 5% of it.
    const view = { x: 180, y: 130, width: 130, height: 130 };
    const covered = new Uint8Array(width * height); for (let y = view.y; y < view.y + view.height; y++) covered.fill(1, y * width + view.x, y * width + view.x + view.width);
    let before = 0; for (let i = 0; i < rim.length; i++) before += rim[i]! & covered[i]!;
    expect(before / total).toBeGreaterThan(0.03); expect(before / total).toBeLessThan(0.08);
    const coverage = generalImageCriticCoverage({ source, candidate: source, width, height, views: [view], subject, maxPairs: 8 });
    expect(coverage.sweepPairs.length).toBeLessThanOrEqual(GENERAL_IMAGE_RIM_SWEEP_MAX_PAIRS);
    expect(coverage.rimCoverageBefore).toBeCloseTo(before / total, 5);
    expect(coverage.rimCoverageAfter! >= 0.9 || coverage.sweepPairs.length === GENERAL_IMAGE_RIM_SWEEP_MAX_PAIRS).toBe(true);
    expect(coverage.rimCoverageAfter!).toBeGreaterThan(coverage.rimCoverageBefore!);
    for (const pair of coverage.sweepPairs) { expect(pair.width).toBeLessThanOrEqual(512); expect(pair.height).toBeLessThanOrEqual(512); expect(pair.x + pair.width).toBeLessThanOrEqual(width); expect(pair.y + pair.height).toBeLessThanOrEqual(height); }
    expect(generalImageRimSweep(rim, covered, width, height, 9).length).toBeLessThanOrEqual(9);
  });
  it('reaches full coverage of a small rim and skips the sweep when the views already cover it', () => {
    const width = 600, height = 400, subject = new Uint8Array(width * height);
    for (let y = 100; y < 300; y++) for (let x = 150; x < 450; x++) subject[y * width + x] = 1;
    const source = frame(width, height);
    const swept = generalImageCriticCoverage({ source, candidate: source, width, height, views: [], subject, maxPairs: 4 });
    expect(swept.rimCoverageBefore).toBe(0); expect(swept.rimCoverageAfter).toBe(1); expect(swept.sweepPairs.length).toBeLessThanOrEqual(2);
    const seen = generalImageCriticCoverage({ source, candidate: source, width, height, views: [{ x: 0, y: 0, width: 512, height: 400 }, { x: 88, y: 0, width: 512, height: 400 }], subject, maxPairs: 4 });
    expect(seen).toMatchObject({ rimCoverageBefore: 1, rimCoverageAfter: 1, sweepPairs: [] });
    // A view stopping 7 px short of the right rim leaves it about 94% covered: above the 90% target, so no sweep pair is spent.
    const most = generalImageCriticCoverage({ source, candidate: source, width, height, views: [{ x: 0, y: 0, width: 455, height: 400 }], subject, maxPairs: 4 });
    expect(most.rimCoverageBefore!).toBeGreaterThan(0.9); expect(most.rimCoverageBefore!).toBeLessThan(1);
    expect(most).toMatchObject({ sweepPairs: [], rimCoverageAfter: most.rimCoverageBefore });
  });
  it('falls back to the source\'s top-decile Sobel edges when no subject region is held', () => {
    const width = 300, height = 200, source = frame(width, height, 40); paint(source, width, { x: 100, y: 50, width: 100, height: 100 }, 220);
    const rim = generalImageSubjectRim(source, width, height, null);
    expect(rim[100 * width + 100]).toBe(1); expect(rim[100 * width + 150]).toBe(0); expect(rim[20 * width + 20]).toBe(0);
  });
});

describe('host collateral sentences', () => {
  // L4's golden strings (collateralGate.test.ts and collateralGate.ts collateralGateFact / collateralEvidenceFact).
  const one = 'Host collateral check flagged possible damage outside the requested change: changed area of 3723 px outside the region the edit was allowed to touch at x 88-116, y 0-141. Compare source and candidate crops there before accepting.';
  const three = 'Host collateral check flagged possible damage outside the requested change: changed area of 812 px outside the region the edit was allowed to touch at x 10-40, y 20-60; the whole person\'s mean colour shifted by dE 1.6 (re-graded, darkened or tinted) at x 100-300, y 50-400; the rim just outside the subject got paler than its surroundings (dL* 31.2): a halo or pale fringe at x 7-9, y 1000-1180. Compare source and candidate crops there before accepting.';
  const evidence = 'Host collateral evidence (weak signals for inspection, not proof of damage): a new near-white blob appeared (95 px; 2 in all) at x 88-112, y 140-150. Look at source and candidate crops there and judge each on sight.';
  it('round-trips the strong sentence boxes for one to three findings inside a longer service summary', () => {
    expect(extractCollateralBoxes(`External image-edit candidate received. Worker detail guard v1: kept 90%. ${one}`)).toEqual([{ x: 88, y: 0, width: 28, height: 141 }]);
    expect(extractCollateralBoxes(three)).toEqual([{ x: 10, y: 20, width: 30, height: 40 }, { x: 100, y: 50, width: 200, height: 350 }, { x: 7, y: 1000, width: 2, height: 180 }]);
    expect(generalImageCollateralFacts(`Received. ${three} ${evidence}`)).toEqual({ strong: three, evidence });
  });
  it('returns no boxes for evidence-only, absent or truncated sentences', () => {
    expect(extractCollateralBoxes(evidence)).toEqual([]); expect(extractCollateralBoxes('External image-edit candidate received.')).toEqual([]);
    expect(extractCollateralBoxes(one.slice(0, -20))).toEqual([]);
    expect(generalImageCollateralFacts(evidence)).toEqual({ strong: '', evidence });
  });
});

describe('subject mask cache', () => {
  const region = (id: string, alpha: string) => ({ id, width: 2, height: 2, alpha8Base64: alpha });
  it('decodes once while the held region set and frame are unchanged, and again when either changes', () => {
    const decode = vi.fn((base64: string, length: number) => base64 === 'bad' ? null : Uint8Array.from({ length }, (_, i) => base64 === 'left' ? Number(i % 2 === 0) : Number(i === 3)));
    const mask = createGeneralImageSubjectMaskCache(decode), held = [region('a', 'left')];
    expect(mask(held, 2, 2)).toEqual(Uint8Array.from([1, 0, 1, 0]));
    expect(mask([...held], 2, 2)).toEqual(Uint8Array.from([1, 0, 1, 0])); expect(decode).toHaveBeenCalledTimes(1);
    const grown = [...held, region('b', 'corner')];
    expect(mask(grown, 2, 2)).toEqual(Uint8Array.from([1, 0, 1, 1])); expect(decode).toHaveBeenCalledTimes(3);
    expect(mask([region('a', 'left'), region('c', 'corner')], 2, 2)).toEqual(Uint8Array.from([1, 0, 1, 1])); expect(decode).toHaveBeenCalledTimes(5);
    expect(mask([region('c', 'corner')], 2, 2)).toEqual(Uint8Array.from([0, 0, 0, 1])); expect(decode).toHaveBeenCalledTimes(6);
    expect(mask([region('c', 'corner')], 4, 1)).toBeNull(); expect(decode).toHaveBeenCalledTimes(6);
    expect(mask([region('d', 'bad')], 2, 2)).toBeNull(); expect(mask([region('d', 'bad')], 2, 2)).toBeNull(); expect(decode).toHaveBeenCalledTimes(7);
  });
});
