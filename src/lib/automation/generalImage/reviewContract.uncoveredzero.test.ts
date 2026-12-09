import { describe, expect, it } from 'vitest';
import {
  coverReviewChangesWithRemainder, pixelRectToNormRect, rankCropsWithOptions, type UncoveredChange,
} from './criticCoverageKernel';
import type { PixelRect, Raster, ReviewOverview } from './layerProgramTypes';
import { buildReviewPromptPayload, REVIEW_UNCOVERED_LISTED, uncoveredChangesLine } from './reviewContract';

// Synthetic scenes only (no photo data).

function flat(width: number, height: number, grey = 200): Raster {
  const data = new Uint8Array(width * height * 4).fill(grey);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}

function fillRect(raster: Raster, rect: PixelRect, rgb: readonly [number, number, number]): void {
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const o = (y * raster.width + x) * 4;
      raster.data[o] = rgb[0]; raster.data[o + 1] = rgb[1]; raster.data[o + 2] = rgb[2];
    }
  }
}

/** Main's `uncoveredChangesLine` (532862bfb), verbatim, as the identity reference. */
function mainLine(overview: ReviewOverview & Readonly<{ uncovered?: readonly UncoveredChange[] }>): string | null {
  const uncovered = (overview.uncovered ?? []).filter(item => item.changedPixels > 0 && item.roi.width > 0 && item.roi.height > 0);
  if (!uncovered.length) return null;
  const { width, height } = overview.after;
  const listed = [...uncovered].sort((a, b) => b.changedPixels - a.changedPixels).slice(0, 6).map(item => {
    const box = pixelRectToNormRect(item.roi, width, height);
    return `${box.left},${box.top},${box.right},${box.bottom} (${item.changedPixels} px)`;
  });
  const more = uncovered.length - listed.length;
  return `Changed regions no attached crop shows at 1:1 (check them on overview-after): ${listed.join('; ')}${more > 0 ? `; and ${more} more` : ''}.`;
}

const overviewOf = (before: Raster, after: Raster, uncovered: readonly UncoveredChange[]) =>
  ({ before, after, maxEdge: 1024, aligned: true, uncovered }) as ReviewOverview & Readonly<{ uncovered: readonly UncoveredChange[] }>;
const boxText = (roi: PixelRect, width: number, height: number) => {
  const box = pixelRectToNormRect(roi, width, height);
  return `${box.left},${box.top},${box.right},${box.bottom}`;
};

/** 1024x1024: an edit at the lower right, an unchanged mark a witness flagged at the upper left. */
function missedMarkScene() {
  const before = flat(1024, 1024);
  const after = flat(1024, 1024);
  const mark: PixelRect = { x: 60, y: 80, width: 64, height: 64 };
  fillRect(before, mark, [40, 40, 40]); fillRect(after, mark, [40, 40, 40]);
  fillRect(after, { x: 700, y: 760, width: 120, height: 80 }, [120, 130, 140]);
  return { before, after, hotspots: [{ box: mark, reason: 'unchanged-target' as const, layerId: 'remove-mark' }] };
}

describe('a flagged spot the draft left unchanged is named in the review text', () => {
  it('through the real kernel at limit 1: the unchanged hotspot box is named, apart from changed regions', () => {
    const { before, after, hotspots } = missedMarkScene();
    const ranked = rankCropsWithOptions(before, after, [], 4, { hotspots });
    const { crops, uncovered } = coverReviewChangesWithRemainder(before, after, ranked, 1, 'remove-mark');
    const line = uncoveredChangesLine(overviewOf(before, after, uncovered));
    console.log(`crops ${crops.map(c => `${c.id}@${c.roi.x},${c.roi.y},${c.roi.width}x${c.roi.height}`).join(' ')}; uncovered ${JSON.stringify(uncovered)}; line ${JSON.stringify(line)}`);
    expect(crops.map(c => c.id)).toEqual(['coverage-1']);
    expect(uncovered).toEqual([{ roi: ranked[0]!.roi, changedPixels: 0 }]);
    // Main (532862bfb) filters changedPixels > 0, so the hotspot vanished: no line at all.
    expect(mainLine(overviewOf(before, after, uncovered))).toBeNull();
    expect(line).toBe(`Flagged spots no attached crop shows at 1:1, unchanged outside the crops (check them on overview-after): ${boxText(ranked[0]!.roi, 1024, 1024)}.`);
    const payload = buildReviewPromptPayload(overviewOf(before, after, uncovered), crops, [{ id: 'i', layerId: 'remove-mark', say: 'Remove the mark.' }]);
    expect(payload.instructions.split('\n')).toContain(line);
  });

  it('without a hotspot the same scene gives main\'s line, byte for byte', () => {
    const { before, after } = missedMarkScene();
    for (const limit of [1, 2, 3, 4]) {
      const ranked = rankCropsWithOptions(before, after, [], 4, {});
      const { uncovered } = coverReviewChangesWithRemainder(before, after, ranked, limit, 'edit');
      expect(uncoveredChangesLine(overviewOf(before, after, uncovered))).toBe(mainLine(overviewOf(before, after, uncovered)));
    }
    // A large edit with the difference view: capped tiles leave changed regions, worded as on main.
    const wideBefore = flat(1024, 512), wideAfter = flat(1024, 512);
    fillRect(wideAfter, { x: 40, y: 40, width: 940, height: 430 }, [150, 160, 170]);
    const ranked = rankCropsWithOptions(wideBefore, wideAfter, [], 4, { amplifiedDifference: true });
    const lines: (string | null)[] = [];
    for (const limit of [1, 2, 3]) {
      const { uncovered } = coverReviewChangesWithRemainder(wideBefore, wideAfter, ranked, limit, 'edit');
      expect(uncovered.every(entry => entry.changedPixels > 0)).toBe(true);
      lines.push(uncoveredChangesLine(overviewOf(wideBefore, wideAfter, uncovered)));
      expect(lines.at(-1)).toBe(mainLine(overviewOf(wideBefore, wideAfter, uncovered)));
    }
    console.log(`no-hotspot lines ${JSON.stringify(lines)}`);
    expect(lines.some(line => line?.startsWith('Changed regions'))).toBe(true);
  });

  it('a hotspot wider than the difference window, all of its change shown across views, is still named as a flagged spot', () => {
    const before = flat(1024, 512), after = flat(1024, 512);
    const edit: PixelRect = { x: 280, y: 160, width: 440, height: 180 };
    fillRect(after, edit, [150, 160, 170]);
    const ranked = rankCropsWithOptions(before, after, [], 3, { hotspots: [{ box: edit }], amplifiedDifference: true });
    const { uncovered } = coverReviewChangesWithRemainder(before, after, ranked, 4, 'edit');
    expect(uncovered).toHaveLength(1);
    expect(uncovered[0]!.changedPixels).toBe(0);
    const line = uncoveredChangesLine(overviewOf(before, after, uncovered))!;
    expect(line).toBe(`Flagged spots no attached crop shows at 1:1, unchanged outside the crops (check them on overview-after): ${boxText(uncovered[0]!.roi, 1024, 512)}.`);
  });
});

describe('fixtures (1000x500 draft)', () => {
  const raster = (width: number, height: number): Raster => ({ width, height, data: new Uint8Array(width * height * 4) });
  const overview = (uncovered: readonly UncoveredChange[]) => overviewOf(raster(1000, 500), raster(1000, 500), uncovered);
  const changed = (count: number, firstPixels = 900) => Array.from({ length: count }, (_, index): UncoveredChange =>
    ({ roi: { x: index * 100, y: 0, width: 50, height: 50 }, changedPixels: firstPixels - index }));
  const flagged = (count: number) => Array.from({ length: count }, (_, index): UncoveredChange =>
    ({ roi: { x: index * 100, y: 300, width: 40, height: 40 }, changedPixels: 0 }));

  it('changed regions only: byte-identical to main on every existing fixture and on random ones', () => {
    const fixtures: UncoveredChange[][] = [
      [],
      [{ roi: { x: 0, y: 0, width: 100, height: 50 }, changedPixels: 40 }, { roi: { x: 500, y: 250, width: 100, height: 100 }, changedPixels: 900 }],
      Array.from({ length: 9 }, (_, index) => ({ roi: { x: index * 100, y: 0, width: 50, height: 50 }, changedPixels: 100 - index })),
    ];
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let n = 0; n < 200; n++) {
      fixtures.push(Array.from({ length: next(12) }, () => ({
        roi: { x: next(900), y: next(400), width: next(100), height: next(100) }, changedPixels: 1 + next(5000),
      })));
    }
    for (const uncovered of fixtures) expect(uncoveredChangesLine(overview(uncovered))).toBe(mainLine(overview(uncovered)));
  });

  it('mixed: changed regions keep their wording and order, flagged spots follow in one clause', () => {
    const line = uncoveredChangesLine(overview([...flagged(1), ...changed(2)]));
    expect(line).toBe('Changed regions no attached crop shows at 1:1 (check them on overview-after): 0,0,500,1000 (900 px); 1000,0,1500,1000 (899 px); flagged spots unchanged outside the crops: 0,6000,400,6800.');
  });

  it('an empty-box entry is still dropped, flagged or changed', () => {
    const empty: UncoveredChange[] = [
      { roi: { x: 10, y: 10, width: 0, height: 40 }, changedPixels: 0 },
      { roi: { x: 10, y: 10, width: 40, height: 0 }, changedPixels: 0 },
      { roi: { x: 10, y: 10, width: 0, height: 0 }, changedPixels: 50 },
    ];
    expect(uncoveredChangesLine(overview(empty))).toBeNull();
    expect(uncoveredChangesLine(overview([...empty, ...changed(1)]))).toBe(mainLine(overview(changed(1))));
  });

  it(`the ${REVIEW_UNCOVERED_LISTED}-entry cap: flagged spots keep up to half the slots, the rest go to the largest changed regions`, () => {
    const count = (line: string | null, re: RegExp) => (line?.match(re) ?? []).length;
    const listedFlags = (line: string | null) => count(line?.split('flagged spots')[1] ?? line?.split('Flagged spots')[1] ?? null, /\d+,\d+,\d+,\d+/gu);
    // 9 changed + 1 flagged: 5 changed, 1 flagged, 4 more.
    let line = uncoveredChangesLine(overview([...changed(9), ...flagged(1)]));
    expect([count(line, / px\)/gu), listedFlags(line)]).toEqual([5, 1]);
    expect(line).toMatch(/: 0,6000,400,6800; and 4 more\.$/u);
    // 9 + 9: 3 and 3.
    line = uncoveredChangesLine(overview([...changed(9), ...flagged(9)]));
    expect([count(line, / px\)/gu), listedFlags(line)]).toEqual([3, 3]);
    expect(line).toMatch(/; and 12 more\.$/u);
    // 1 changed + 9 flagged: the unused changed slots go to flagged spots.
    line = uncoveredChangesLine(overview([...changed(1), ...flagged(9)]));
    expect([count(line, / px\)/gu), listedFlags(line)]).toEqual([1, 5]);
    // Flagged only: all six slots, kernel order.
    line = uncoveredChangesLine(overview(flagged(9)));
    expect(line).toBe('Flagged spots no attached crop shows at 1:1, unchanged outside the crops (check them on overview-after): 0,6000,400,6800; 1000,6000,1400,6800; 2000,6000,2400,6800; 3000,6000,3400,6800; 4000,6000,4400,6800; 5000,6000,5400,6800; and 3 more.');
    // The largest changed regions are the ones kept.
    line = uncoveredChangesLine(overview([...changed(9, 100), ...flagged(2)]));
    expect(line).toContain('(100 px); ');
    expect(line).toContain('(97 px); flagged spots');
    expect(line).not.toContain('(96 px)');
  });
});
