import { describe, expect, it } from 'vitest';
import {
  coverReviewChangesWithRemainder, pixelRectToNormRect, rankCropsWithOptions, type ReviewCropPair,
} from './criticCoverageKernel';
import type { CropPair, PixelRect, Raster, ReviewOverview } from './layerProgramTypes';
import { uncoveredChangesLine } from './reviewContract';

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

const overviewOf = (before: Raster, after: Raster, uncovered: ReturnType<typeof coverReviewChangesWithRemainder>['uncovered']) =>
  ({ before, after, maxEdge: 1024, aligned: true, uncovered }) as ReviewOverview & Readonly<{ uncovered: typeof uncovered }>;
const boxText = (roi: PixelRect, width: number, height: number) => {
  const box = pixelRectToNormRect(roi, width, height);
  return `${box.left},${box.top},${box.right},${box.bottom}`;
};
const describeCrops = (crops: readonly CropPair[]) =>
  crops.map(c => `${c.id}:${c.reason}@${c.roi.x},${c.roi.y},${c.roi.width}x${c.roi.height}`).join(' ');

/** 1024x1024: one changed edit 452 px wide (wider than the 341 px difference window), supplied as the hotspot. */
function wideHotspotScene() {
  const before = flat(1024, 1024), after = flat(1024, 1024);
  const edit: PixelRect = { x: 280, y: 400, width: 452, height: 160 };
  fillRect(after, edit, [150, 160, 170]);
  return { before, after, edit };
}
const inside = (outer: PixelRect, inner: PixelRect) => inner.x >= outer.x && inner.y >= outer.y
  && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

describe('a hotspot split across a cut crop and its spare window counts as shown', () => {
  it('limit 4: the cut difference crop plus its spare window cover the box, so the review text does not name it', () => {
    const { before, after, edit } = wideHotspotScene();
    const ranked = rankCropsWithOptions(before, after, [], 3, { hotspots: [{ box: edit }], amplifiedDifference: true });
    const cut = ranked[0] as ReviewCropPair;
    expect([cut.hotspot, cut.roi.width, cut.uncutRoi !== undefined]).toEqual([true, 341, true]);
    const { crops, uncovered } = coverReviewChangesWithRemainder(before, after, ranked, 4, 'edit');
    const line = uncoveredChangesLine(overviewOf(before, after, uncovered));
    console.log(`limit 4 crops ${describeCrops(crops)}; uncovered ${JSON.stringify(uncovered)}; line ${JSON.stringify(line)}`);
    // No single shown crop holds the hotspot box, but the cut crop and the spare window over its cut-off columns do.
    const shown = crops.filter(crop => crop.reason !== 'control');
    expect(shown.some(crop => inside(crop.roi, cut.hotspotBox!))).toBe(false);
    expect(crops.map(crop => crop.id)).toEqual(['crop-1-diff', 'crop-2', 'crop-3', 'coverage-1']);
    expect(crops[3]!.roi).toEqual({ x: 621, y: 400, width: 111, height: 160 });
    // Main named it: "Flagged spots no attached crop shows at 1:1, unchanged outside the crops (check them on overview-after): <box>."
    expect(uncovered).toEqual([]);
    expect(line).toBeNull();
  });

  it('limit 1: no spare window, the hotspot\'s unshown columns are still named', () => {
    const { before, after, edit } = wideHotspotScene();
    const ranked = rankCropsWithOptions(before, after, [], 3, { hotspots: [{ box: edit }], amplifiedDifference: true });
    const { crops, uncovered } = coverReviewChangesWithRemainder(before, after, ranked, 1, 'edit');
    const line = uncoveredChangesLine(overviewOf(before, after, uncovered));
    console.log(`limit 1 crops ${describeCrops(crops)}; uncovered ${JSON.stringify(uncovered)}; line ${JSON.stringify(line)}`);
    expect(crops.map(crop => crop.id)).toEqual(['crop-1-diff']);
    // The cut-off columns of the hotspot are listed with their changed pixels, inside the hotspot box.
    const remainder = { x: 621, y: 400, width: 111, height: 160 };
    expect(uncovered).toEqual([{ roi: remainder, changedPixels: 111 * 160 }]);
    expect(inside(edit, remainder)).toBe(true);
    expect(line).toBe(`Changed regions no attached crop shows at 1:1 (check them on overview-after): ${boxText(remainder, 1024, 1024)} (17760 px).`);
  });

  it('a narrow unchanged hotspot no crop shows is still named', () => {
    const before = flat(1024, 1024), after = flat(1024, 1024);
    const mark: PixelRect = { x: 60, y: 80, width: 64, height: 64 };
    fillRect(before, mark, [40, 40, 40]); fillRect(after, mark, [40, 40, 40]);
    fillRect(after, { x: 700, y: 760, width: 120, height: 80 }, [120, 130, 140]);
    const ranked = rankCropsWithOptions(before, after, [], 4, { hotspots: [{ box: mark, reason: 'unchanged-target', layerId: 'remove-mark' }] });
    const { uncovered } = coverReviewChangesWithRemainder(before, after, ranked, 1, 'remove-mark');
    expect(uncovered).toEqual([{ roi: ranked[0]!.roi, changedPixels: 0 }]);
    expect(uncoveredChangesLine(overviewOf(before, after, uncovered))).toBe(
      `Flagged spots no attached crop shows at 1:1, unchanged outside the crops (check them on overview-after): ${boxText(ranked[0]!.roi, 1024, 1024)}.`,
    );
  });

  it('a control crop does not count as showing a hotspot', () => {
    const before = flat(1024, 512), after = flat(1024, 512);
    const box: PixelRect = { x: 150, y: 100, width: 300, height: 80 };
    const pair = (id: string, roi: PixelRect, reason: CropPair['reason'], extra: object = {}): CropPair => ({
      id, layerId: 'edit', roi, normRect: pixelRectToNormRect(roi, 1024, 512), reason, score: 1,
      before: { width: 0, height: 0, data: new Uint8Array(0) }, after: { width: 0, height: 0, data: new Uint8Array(0) }, ...extra,
    } as CropPair);
    const left = pair('crop-1', { x: 100, y: 60, width: 220, height: 160 }, 'unchanged-target', { hotspot: true, hotspotBox: box });
    const right = { x: 300, y: 60, width: 200, height: 160 };
    const shownBy = (reason: CropPair['reason']) =>
      coverReviewChangesWithRemainder(before, after, [left, pair('crop-2', right, reason)], 2, 'edit').uncovered;
    expect(shownBy('unchanged-target')).toEqual([]);
    expect(shownBy('control')).toEqual([{ roi: left.roi, changedPixels: 0 }]);
  });
});

describe('outputs that did not depend on the union stay byte-identical to main', () => {
  /** FNV-1a over a string, enough to pin a JSON fingerprint. */
  const fnv = (text: string) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16);
  };
  const fingerprint = (before: Raster, after: Raster, options: Parameters<typeof rankCropsWithOptions>[4]) => {
    const out: unknown[] = [];
    for (const limit of [1, 2, 3, 4, 6]) {
      const ranked = rankCropsWithOptions(before, after, [], 4, options);
      const { crops, uncovered } = coverReviewChangesWithRemainder(before, after, ranked, limit, 'edit');
      out.push(crops.map(c => [c.id, c.reason, c.roi, (c as ReviewCropPair).unshownHotspots ?? null]), uncovered,
        uncoveredChangesLine(overviewOf(before, after, uncovered)));
    }
    return JSON.stringify(out);
  };

  it('no hotspots supplied, and narrow hotspots, across limits: same crops, entries and line as main', () => {
    const { before, after } = wideHotspotScene();
    fillRect(after, { x: 80, y: 860, width: 60, height: 40 }, [90, 100, 110]);
    const wideBefore = flat(1024, 512), wideAfter = flat(1024, 512);
    fillRect(wideAfter, { x: 40, y: 40, width: 940, height: 430 }, [150, 160, 170]);
    const mark: PixelRect = { x: 60, y: 80, width: 64, height: 64 };
    const prints = [
      fingerprint(before, after, {}),
      fingerprint(before, after, { amplifiedDifference: true }),
      fingerprint(wideBefore, wideAfter, { amplifiedDifference: true }),
      fingerprint(before, after, { hotspots: [{ box: mark }], amplifiedDifference: true }),
      fingerprint(before, after, { hotspots: [{ box: { x: 300, y: 420, width: 120, height: 100 } }] }),
    ].map(fnv);
    console.log(`fingerprints ${prints.join(' ')}`);
    // Recorded on main (a8fce15b5); prints 1 and 3 re-pinned by es-coverkernel, whose remainder merge fully covers the
    // limit 2-3 cells main left with one uncovered change (no cell main covered fully changed).
    expect(prints).toEqual(['9af2e79', '748bb659', '9ef6f54f', '2f91ae74', '8f96c21d']);
  });
});
