import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  coverReviewChangesWithRemainder, differenceWindow, GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH, rankCropsWithOptions,
  type RankCropsHotspot, type ReviewCropPair, type UncoveredChange,
} from './criticCoverageKernel';
import type { CropPair, PixelRect, Raster } from './layerProgramTypes';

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

const inside = (outer: PixelRect, inner: PixelRect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

const describeCrops = (crops: readonly CropPair[]) =>
  crops.map(c => `${c.id}:${c.reason}${(c as ReviewCropPair).hotspot ? '*' : ''}@${c.roi.x},${c.roi.y},${c.roi.width}x${c.roi.height}`).join(' ');

/** What `rankCropsWithOptions` says about supplied hotspots it returned no crop for (carried on its first crop). */
const rankUncovered = (crops: readonly ReviewCropPair[]): readonly UncoveredChange[] =>
  crops.flatMap(crop => (crop as { unshownHotspots?: readonly UncoveredChange[] }).unshownHotspots ?? []);

/**
 * The hotspot invariant, on every return path: every pixel of each supplied hotspot box lies in a returned non-control
 * crop or an `uncovered` entry (a cut crop and its spare window or listed strip together count), and a box one crop
 * contains is never also listed.
 */
function expectEveryHotspotAccounted(hotspots: readonly RankCropsHotspot[], crops: readonly CropPair[], uncovered: readonly UncoveredChange[]): void {
  const views = [...crops.filter(crop => crop.reason !== 'control').map(crop => crop.roi), ...uncovered.map(entry => entry.roi)];
  for (const { box } of hotspots) {
    let unshown = 0;
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let x = box.x; x < box.x + box.width; x++) {
        if (!views.some(v => x >= v.x && x < v.x + v.width && y >= v.y && y < v.y + v.height)) unshown++;
      }
    }
    const inOne = crops.some(crop => crop.reason !== 'control' && inside(crop.roi, box));
    const listed = uncovered.filter(entry => inside(entry.roi, box)).length;
    expect({ box, unshown, listed: inOne ? listed : 0 }).toEqual({ box, unshown: 0, listed: 0 });
  }
}

/** One unchanged mark a witness flagged on the left, an edit on the right. */
function leftMarkScene() {
  const before = flat(1024, 512);
  const after = flat(1024, 512);
  const mark: PixelRect = { x: 40, y: 100, width: 64, height: 64 };
  fillRect(before, mark, [40, 40, 40]); fillRect(after, mark, [40, 40, 40]);
  fillRect(after, { x: 700, y: 200, width: 120, height: 80 }, [120, 130, 140]);
  return { before, after, hotspots: [{ box: mark, reason: 'unchanged-target' as const, layerId: 'remove-mark' }] };
}

/** Four unchanged marks a witness flagged along the bottom, one edit above. */
function fourMarkScene() {
  const before = flat(1200, 900);
  const after = flat(1200, 900);
  const marks: PixelRect[] = [80, 380, 680, 980].map(x => ({ x, y: 760, width: 20, height: 16 }));
  for (const mark of marks) { fillRect(before, mark, [40, 40, 40]); fillRect(after, mark, [40, 40, 40]); }
  fillRect(after, { x: 500, y: 200, width: 150, height: 100 }, [120, 130, 140]);
  const hotspots = marks.map((box, index) => ({ box, reason: 'unchanged-target' as const, layerId: 'remove-mark', score: 4 - index }));
  return { before, after, hotspots };
}

describe('every supplied hotspot ends in a crop or in uncovered', () => {
  it('limit 1: an unchanged-pixel hotspot the coverage tile displaces is reported', () => {
    const { before, after, hotspots } = leftMarkScene();
    const ranked = rankCropsWithOptions(before, after, [], 4, { hotspots });
    console.log(`ranked ${describeCrops(ranked)}`);
    expectEveryHotspotAccounted(hotspots, ranked, rankUncovered(ranked));
    const { crops, uncovered } = coverReviewChangesWithRemainder(before, after, ranked, 1, 'remove-mark');
    // Main (c78d42f33): crops [coverage-1 over the right-hand edit], uncovered [] (the hotspot vanished).
    console.log(`limit 1 ${describeCrops(crops)}; uncovered ${JSON.stringify(uncovered)}`);
    expect(crops.map(c => c.id)).toEqual(['coverage-1']);
    expectEveryHotspotAccounted(hotspots, crops, uncovered);
    expect(uncovered).toEqual([{ roi: { ...ranked[0]!.roi }, changedPixels: 0 }]);
  });

  it('four hotspots at k = 4: the ranker reports the two it has no slot for, and every coverage limit accounts for all four', () => {
    const { before, after, hotspots } = fourMarkScene();
    const ranked = rankCropsWithOptions(before, after, [], 4, { hotspots });
    // Main: crop-1 and crop-2 over the two strongest marks, the ranker's own edit crop and a control; marks 3 and 4 unmentioned.
    console.log(`ranked ${describeCrops(ranked)}; unshown ${JSON.stringify(rankUncovered(ranked))}`);
    expect(ranked.filter(c => (c as ReviewCropPair).hotspot)).toHaveLength(2);
    expectEveryHotspotAccounted(hotspots, ranked, rankUncovered(ranked));
    expect(rankUncovered(ranked).map(entry => entry.changedPixels)).toEqual([0, 0]);
    for (const limit of [1, 2, 3, 4, 5]) {
      const { crops, uncovered } = coverReviewChangesWithRemainder(before, after, ranked, limit, 'remove-mark');
      console.log(`limit ${limit} ${describeCrops(crops)}; uncovered ${JSON.stringify(uncovered)}`);
      expect(crops.length).toBeLessThanOrEqual(limit);
      expectEveryHotspotAccounted(hotspots, crops, uncovered);
    }
  });

  it('a hotspot ranked past the coverage limit is reported, not sliced away', () => {
    const { before, after, hotspots } = fourMarkScene();
    // A caller that concatenates two ranked lists can put a hotspot crop past `limit`.
    const ranked = [...rankCropsWithOptions(before, after, [], 2, { includeControl: false }), ...rankCropsWithOptions(before, after, [], 4, { hotspots })];
    const { crops, uncovered } = coverReviewChangesWithRemainder(before, after, ranked, 2, 'remove-mark');
    console.log(`past limit ${describeCrops(crops)}; uncovered ${JSON.stringify(uncovered)}`);
    expectEveryHotspotAccounted(hotspots, crops, uncovered);
  });
});

/** A 440x180 edit the caller flagged as a hotspot (crop 472 px wide, cut to 341 for the difference panel). */
function wideEditScene() {
  const before = flat(1024, 512);
  const after = flat(1024, 512);
  const edit: PixelRect = { x: 280, y: 160, width: 440, height: 180 };
  fillRect(after, edit, [150, 160, 170]);
  return { before, after, hotspots: [{ box: edit }] };
}

const plainRoi = (before: Raster, after: Raster, hotspots: readonly RankCropsHotspot[]) =>
  rankCropsWithOptions(before, after, [], 4, { hotspots })[0]!.roi;

describe('the amplified difference cut does not evict ranked crops', () => {
  it('a 440x180 top crop with amplifiedDifference keeps the second ranked crop at limit 2 and reports the cut-off strip', () => {
    const { before, after, hotspots } = wideEditScene();
    const plain = rankCropsWithOptions(before, after, [], 4, { hotspots });
    const ranked = rankCropsWithOptions(before, after, [], 4, { hotspots, amplifiedDifference: true });
    const without = coverReviewChangesWithRemainder(before, after, plain, 2, 'edit');
    const { crops, uncovered } = coverReviewChangesWithRemainder(before, after, ranked, 2, 'edit');
    // Main (c78d42f33): without the difference view [crop-1 (472 px), crop-2]; with it [crop-1-diff (341 px), coverage-1]
    // (the 131 px strip the cut left out became a coverage tile and evicted crop-2), uncovered [].
    console.log(`plain ${describeCrops(without.crops)}; diff ${describeCrops(crops)}; uncovered ${JSON.stringify(uncovered)}`);
    expect(without.crops.map(c => c.id)).toEqual(['crop-1', 'crop-2']);
    expect(ranked[0]!.roi.width).toBe(GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH);
    expect(crops.map(c => c.id)).toEqual(['crop-1-diff', 'crop-2']);
    expect(crops[1]!.roi).toEqual(without.crops[1]!.roi);
    // The edit columns the 341 px window left out are named, with their changed-pixel count.
    const full = plain[0]!.roi;
    const cut = ranked[0]!.roi;
    const leftOut = 180 * (440 - (Math.min(cut.x + cut.width, 720) - Math.max(cut.x, 280)));
    expect(uncovered.reduce((sum, entry) => sum + entry.changedPixels, 0)).toBe(leftOut);
    for (const entry of uncovered) expect(inside(full, entry.roi)).toBe(true);
    expectEveryHotspotAccounted(hotspots, crops, uncovered);
  });

  it('with spare slots the cut-off strip is shown at 1:1 instead', () => {
    const { before, after, hotspots } = wideEditScene();
    const ranked = rankCropsWithOptions(before, after, [], 3, { hotspots, amplifiedDifference: true });
    const { crops, uncovered } = coverReviewChangesWithRemainder(before, after, ranked, 4, 'edit');
    console.log(`spare ${describeCrops(crops)}; uncovered ${JSON.stringify(uncovered)}`);
    // Main (c78d42f33) got here too, but only because the cut-off strip counted as an uncovered tile.
    expect(crops.slice(0, ranked.length)).toEqual(ranked);
    const strip = crops[ranked.length]!;
    expect(strip.id).toBe('coverage-1');
    expect(inside(plainRoi(before, after, hotspots), strip.roi)).toBe(true);
    // Every pixel of the 440 px box is shown at 1:1 by the cut crop and the strip together, so it is not named
    // (main a8fce15b5 still named it, with 0 px left, because no single view held it).
    expect(uncovered).toEqual([]);
    expectEveryHotspotAccounted(hotspots, crops, uncovered);
  });
});

describe('the difference window of a hotspot crop holds the hotspot', () => {
  it('a hotspot at the far end of a 512 px crop whose dense change is at the other end: the window holds its centre', () => {
    const before = flat(1200, 600);
    const after = flat(1200, 600);
    // A 480 px witness box (crop 512 px); the dense change is a solid block at its left end, the flagged seam a faint
    // one-pixel line at its right end.
    const box: PixelRect = { x: 300, y: 200, width: 480, height: 120 };
    fillRect(after, { x: 300, y: 200, width: 120, height: 120 }, [120, 130, 140]);
    fillRect(after, { x: 760, y: 200, width: 1, height: 120 }, [195, 195, 195]);
    const crops = rankCropsWithOptions(before, after, [], 4, { hotspots: [{ box }], amplifiedDifference: true });
    const top = crops[0]!;
    console.log(`window ${describeCrops([top])}`);
    expect(top.id).toBe('crop-1-diff');
    expect(top.roi.width).toBe(GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH);
    const centre = box.x + box.width / 2;
    expect(top.roi.x <= centre && centre < top.roi.x + top.roi.width).toBe(true);
    expectEveryHotspotAccounted([{ box }], crops, rankUncovered(crops));
  });

  it('a hotspot box that fits the window is held whole, even when the densest change sits at the crop edge', () => {
    const before = flat(1200, 600);
    const after = flat(1200, 600);
    // A 340 px box gives a 372 px crop; the densest change is the crop's left margin, so main's window stops 15 px short.
    const box: PixelRect = { x: 400, y: 200, width: 340, height: 100 };
    fillRect(after, { x: 384, y: 200, width: 40, height: 100 }, [100, 110, 120]);
    fillRect(after, { x: 700, y: 240, width: 40, height: 20 }, [190, 190, 190]);
    const crops = rankCropsWithOptions(before, after, [], 4, { hotspots: [{ box }], amplifiedDifference: true });
    const top = crops[0]!;
    // Main (c78d42f33): crop-1-diff at x 384-725, which leaves out the box's last 15 columns (725-740).
    console.log(`window ${describeCrops([top])}`);
    expect(top.id).toBe('crop-1-diff');
    expect(inside(top.roi, box)).toBe(true);
    expectEveryHotspotAccounted([{ box }], crops, rankUncovered(crops));
  });
});

/** Seeded scenes: dark marks on grey, then 3-11 changed rectangles up to 460 px wide (no photo data). */
function seededScenes() {
  const out: { name: string; before: Raster; after: Raster }[] = [];
  let s = 7;
  const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const fill = (r: Raster, rect: PixelRect, v: number) => fillRect(r, rect, [v, v - 5, v + 5]);
  for (const [w, h] of [[1536, 1024], [1024, 512], [800, 600]] as const) {
    for (let v = 0; v < 3; v++) {
      const before = flat(w, h);
      const after = flat(w, h);
      for (let n = 0; n < 6; n++) fill(before, { x: Math.floor(rand() * (w - 40)), y: Math.floor(rand() * (h - 40)), width: 30, height: 30 }, 60);
      after.data.set(before.data);
      for (let n = 0; n < 3 + v * 4; n++) {
        const ww = 40 + Math.floor(rand() * 420), hh = 20 + Math.floor(rand() * 200);
        fill(after, { x: Math.floor(rand() * (w - ww)), y: Math.floor(rand() * (h - hh)), width: ww, height: hh }, 120 + Math.floor(rand() * 60));
      }
      out.push({ name: `${w}x${h}-${v}`, before, after });
    }
  }
  return out;
}

describe('without hotspots the output is main\'s', () => {
  it('rankCrops, the difference-view ranking and coverage at limits 1-6 match main byte for byte on nine seeded scenes', () => {
    const fp = (crops: readonly CropPair[]) => crops.map(c => `${c.id}@${c.roi.x},${c.roi.y},${c.roi.width}x${c.roi.height}`).join(' ');
    const lines = seededScenes().map(({ name, before, after }) => {
      const plain = rankCropsWithOptions(before, after, [], 4);
      const amp = rankCropsWithOptions(before, after, [], 4, { amplifiedDifference: true });
      for (const crop of [...plain, ...amp]) expect(Object.keys(crop).filter(key => /hotspot|uncut|unshown/i.test(key))).toEqual([]);
      const cov = [1, 2, 3, 4, 6].map(limit => {
        const { crops, uncovered } = coverReviewChangesWithRemainder(before, after, plain, limit, 'L');
        return `${limit}:${fp(crops)}|${JSON.stringify(uncovered)}`;
      });
      return `${name} plain ${fp(plain)} amp ${fp(amp)} cov ${cov.join(' ; ')}`;
    });
    // sha256 of the same JSON on main (c78d42f33), re-pinned by es-coverkernel: its remainder merge changed only cells
    // where main left changes uncovered (6 of 54 such cells now fully covered, every crop <= 512 px; the rest identical).
    // Re-pinned by es-coversplit: its tall-remainder split changed only limits 3 and 4 of one scene, where the merge had
    // left two changes uncovered (now fully covered by two 452 x 304 tiles, every crop <= 512 px; the rest identical).
    expect(createHash('sha256').update(JSON.stringify(lines)).digest('hex')).toBe('c0bbd2bc86c74d3fd80b676e6705305b9ef62c742581e2955e987b7bf794c260');
  });

  it('the crop-local difference window picks main\'s full-frame window for every crop without a hotspot', () => {
    const scenes = seededScenes().filter(scene => scene.before.width === 1536);
    // [ranked hotspot crop, main's -diff window] on the three 1536 px scenes, six boxes each (main c78d42f33).
    const pins: readonly (readonly [PixelRect, PixelRect])[] = [
      [{ x: 382, y: 51, width: 434, height: 154 }, { x: 428, y: 51, width: 341, height: 154 }],
      [{ x: 100, y: 508, width: 512, height: 325 }, { x: 185, y: 508, width: 341, height: 325 }],
      [{ x: 909, y: 232, width: 393, height: 136 }, { x: 961, y: 232, width: 341, height: 136 }],
      [{ x: 553, y: 547, width: 469, height: 178 }, { x: 681, y: 547, width: 341, height: 178 }],
      [{ x: 711, y: 319, width: 479, height: 215 }, { x: 849, y: 319, width: 341, height: 215 }],
      [{ x: 886, y: 11, width: 400, height: 291 }, { x: 915, y: 11, width: 341, height: 291 }],
      [{ x: 626, y: 31, width: 453, height: 109 }, { x: 682, y: 31, width: 341, height: 109 }],
      [{ x: 869, y: 499, width: 470, height: 349 }, { x: 869, y: 499, width: 341, height: 349 }],
      [{ x: 385, y: 736, width: 512, height: 86 }, { x: 553, y: 736, width: 341, height: 86 }],
      [{ x: 1012, y: 146, width: 371, height: 136 }, { x: 1012, y: 146, width: 341, height: 136 }],
      [{ x: 826, y: 662, width: 446, height: 333 }, { x: 826, y: 662, width: 341, height: 333 }],
      [{ x: 475, y: 540, width: 512, height: 118 }, { x: 475, y: 540, width: 341, height: 118 }],
      [{ x: 257, y: 515, width: 512, height: 195 }, { x: 257, y: 515, width: 341, height: 195 }],
      [{ x: 796, y: 117, width: 498, height: 86 }, { x: 820, y: 117, width: 341, height: 86 }],
      [{ x: 463, y: 436, width: 372, height: 279 }, { x: 494, y: 436, width: 341, height: 279 }],
      [{ x: 144, y: 96, width: 445, height: 370 }, { x: 248, y: 96, width: 341, height: 370 }],
      [{ x: 316, y: 252, width: 374, height: 226 }, { x: 349, y: 252, width: 341, height: 226 }],
      [{ x: 218, y: 434, width: 512, height: 225 }, { x: 282, y: 434, width: 341, height: 225 }],
    ];
    pins.forEach(([roi, window], index) => {
      const { before, after } = scenes[Math.floor(index / 6)]!;
      expect(differenceWindow(before, after, roi)).toEqual(window);
    });
  });

  it('timing: the crop-local window costs a fraction of the full-frame table it replaced (1536x1024, 512x400 crop)', () => {
    const { before, after } = seededScenes()[2]!;
    const roi: PixelRect = { x: 600, y: 300, width: 512, height: 400 };
    // Main's differenceWindow began with a full-frame changed-pixel table; this is that table alone.
    const fullFrame = () => {
      const { width, height } = after;
      const integral = new Int32Array((width + 1) * (height + 1));
      for (let y = 0, i = 0; y < height; y++) {
        let rowSum = 0;
        for (let x = 0; x < width; x++, i++) {
          const o = i * 4;
          if (before.data[o] !== after.data[o] || before.data[o + 1] !== after.data[o + 1]
            || before.data[o + 2] !== after.data[o + 2] || before.data[o + 3] !== after.data[o + 3]) rowSum++;
          integral[(y + 1) * (width + 1) + x + 1] = integral[y * (width + 1) + x + 1]! + rowSum;
        }
      }
      return integral[integral.length - 1]!;
    };
    const local = () => differenceWindow(before, after, roi).x;
    const time = (fn: () => number) => { const t0 = performance.now(); for (let n = 0; n < 5; n++) fn(); return (performance.now() - t0) / 5; };
    const runs = { full: [] as number[], local: [] as number[] };
    // Alternate arm order per run and compare the fastest run of each (shared-machine noise).
    for (let run = 0; run < 6; run++) {
      if (run % 2) { runs.local.push(time(local)); runs.full.push(time(fullFrame)); }
      else { runs.full.push(time(fullFrame)); runs.local.push(time(local)); }
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
    const ratio = Math.min(...runs.local) / Math.min(...runs.full);
    console.log(`window ${median(runs.local).toFixed(2)} ms (median) vs full-frame table ${median(runs.full).toFixed(2)} ms; fastest-run ratio ${ratio.toFixed(3)}`);
    expect(ratio).toBeLessThan(0.5);
  });
});
