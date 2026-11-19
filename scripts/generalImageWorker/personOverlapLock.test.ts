import { describe, expect, it } from 'vitest';
import {
  buildGeneralImagePixelLockSummary,
  compositeWithInwardMaskLock,
  verifyCandidatePixelLock,
} from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { filterRepeatedPaneBank, type SamBankAcceptedBox } from './samBankRegularity';

const WIDTH = 1380;
const HEIGHT = 698;

/** Recorded 47 closed locker panes from `warehouse-lockers-composite.webp` (1380 x 698). */
const RECORDED_CLOSED_PANES: readonly Readonly<{ x: number; y: number; width: number; height: number }>[] = [
  { x: 0, y: 142, width: 43, height: 107 }, { x: 0, y: 286, width: 43, height: 108 },
  { x: 0, y: 429, width: 43, height: 112 }, { x: 0, y: 573, width: 43, height: 115 },
  { x: 79, y: 142, width: 48, height: 103 }, { x: 79, y: 281, width: 48, height: 106 },
  { x: 79, y: 420, width: 48, height: 109 }, { x: 79, y: 558, width: 48, height: 113 },
  { x: 161, y: 141, width: 47, height: 101 }, { x: 161, y: 276, width: 47, height: 102 },
  { x: 161, y: 410, width: 47, height: 106 }, { x: 161, y: 545, width: 47, height: 109 },
  { x: 242, y: 141, width: 46, height: 97 }, { x: 242, y: 271, width: 46, height: 99 },
  { x: 242, y: 401, width: 46, height: 103 }, { x: 242, y: 531, width: 46, height: 106 },
  { x: 320, y: 140, width: 44, height: 95 }, { x: 320, y: 266, width: 44, height: 97 },
  { x: 320, y: 392, width: 44, height: 100 }, { x: 320, y: 518, width: 44, height: 103 },
  { x: 395, y: 140, width: 43, height: 91 }, { x: 395, y: 261, width: 43, height: 94 },
  { x: 395, y: 383, width: 43, height: 97 }, { x: 395, y: 505, width: 43, height: 100 },
  // Col 6 (Row 0 open cubby omitted)
  { x: 469, y: 257, width: 41, height: 91 }, { x: 469, y: 375, width: 41, height: 94 },
  { x: 469, y: 493, width: 41, height: 96 },
  { x: 534, y: 132, width: 40, height: 93 }, { x: 537, y: 253, width: 40, height: 88 },
  { x: 537, y: 367, width: 40, height: 91 }, { x: 537, y: 482, width: 40, height: 93 },
  { x: 603, y: 139, width: 40, height: 83 }, { x: 603, y: 249, width: 40, height: 86 },
  { x: 603, y: 360, width: 40, height: 88 }, { x: 603, y: 470, width: 40, height: 91 },
  { x: 668, y: 138, width: 37, height: 82 }, { x: 668, y: 245, width: 37, height: 83 },
  { x: 668, y: 352, width: 37, height: 86 }, { x: 668, y: 460, width: 37, height: 87 },
  { x: 731, y: 138, width: 36, height: 79 }, { x: 731, y: 241, width: 36, height: 81 },
  { x: 731, y: 345, width: 36, height: 83 }, { x: 731, y: 449, width: 36, height: 85 },
  // Col 11 (Rows 1-2 touch the left worker's khaki sleeve)
  { x: 791, y: 138, width: 35, height: 76 }, { x: 791, y: 237, width: 35, height: 79 },
  { x: 791, y: 338, width: 35, height: 81 }, { x: 791, y: 439, width: 35, height: 82 },
];

/** Recorded left worker's sleeve + torso silhouette overlapping Col 11 Rows 1-2 (`x = 793..844, y = 216..388`). */
const WORKER_SLEEVE_RECT = { x: 793, y: 216, width: 120, height: 172 };

function fillAlpha(mask: Uint8Array, rect: Readonly<{ x: number; y: number; width: number; height: number }>): void {
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    const row = y * WIDTH;
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      mask[row + x] = 255;
    }
  }
}

describe('person overlap exclusion on recorded locker-bank geometry', () => {
  it('excludes the overlapping worker sleeve from the editable region by construction so every person pixel stays bit-identical', () => {
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    const boxes: SamBankAcceptedBox[] = RECORDED_CLOSED_PANES.map((bbox, index) => {
      fillAlpha(unionAlpha, bbox);
      return { score: 0.905 - index * 0.001, bbox, area: bbox.width * bbox.height };
    });

    const personMask = new Uint8Array(WIDTH * HEIGHT);
    fillAlpha(personMask, WORKER_SLEEVE_RECT);

    // Before person subtraction, Col 11 Rows 1-2 directly overlap the worker's khaki sleeve.
    let rawOverlap = 0;
    for (let i = 0; i < unionAlpha.length; i += 1) {
      if (unionAlpha[i]! > 0 && personMask[i]! > 0) rawOverlap += 1;
    }
    expect(rawOverlap).toBeGreaterThan(2_000);

    // Build source photo with steel doors, dark panes, open doorless cubby at Col 6 Row 0, and light khaki sleeve.
    const sourceRgba = new Uint8Array(WIDTH * HEIGHT * 4);
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        const i = y * WIDTH + x;
        const off = i * 4;
        const inOpenCubby = x >= 453 && x < 518 && y >= 120 && y < 239;
        if (personMask[i]! > 0) {
          sourceRgba[off] = 185; sourceRgba[off + 1] = 178; sourceRgba[off + 2] = 152; sourceRgba[off + 3] = 255;
        } else if (inOpenCubby) {
          sourceRgba[off] = 8; sourceRgba[off + 1] = 7; sourceRgba[off + 2] = 7; sourceRgba[off + 3] = 255;
        } else if (unionAlpha[i]! > 0) {
          sourceRgba[off] = 48; sourceRgba[off + 1] = 52; sourceRgba[off + 2] = 56; sourceRgba[off + 3] = 255;
        } else {
          sourceRgba[off] = 72; sourceRgba[off + 1] = 71; sourceRgba[off + 2] = 68; sourceRgba[off + 3] = 255;
        }
      }
    }

    const filtered = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
      personMasks: [personMask],
      personDilatePx: 2,
    });

    expect(filtered.applied).toBe(true);
    expect(filtered.keptPanes).toHaveLength(47);

    // Zero overlap with the person mask by construction.
    let postOverlap = 0;
    for (let i = 0; i < filtered.alpha.length; i += 1) {
      if (filtered.alpha[i]! > 0 && personMask[i]! > 0) postOverlap += 1;
    }
    expect(postOverlap).toBe(0);

    // Simulate a model candidate that edits every pane AND darkens the worker's sleeve by 29/255.
    const rawCandidate = new Uint8Array(sourceRgba);
    for (let i = 0; i < WIDTH * HEIGHT; i += 1) {
      const off = i * 4;
      if (personMask[i]! > 0) {
        rawCandidate[off] = 185 - 29;
        rawCandidate[off + 1] = 178 - 29;
        rawCandidate[off + 2] = 152 - 29;
      } else if (unionAlpha[i]! > 0) {
        rawCandidate[off] = 88;
        rawCandidate[off + 1] = 94;
        rawCandidate[off + 2] = 102;
      }
    }

    // Without person exclusion, compositing through raw unionAlpha WOULD alter sleeve pixels!
    const withoutPersonExclusion = compositeWithInwardMaskLock(sourceRgba, rawCandidate, unionAlpha, WIDTH, HEIGHT);
    let sleeveChangedWithoutExclusion = 0;
    for (let i = 0; i < personMask.length; i += 1) {
      if (personMask[i]! === 0) continue;
      const off = i * 4;
      if (
        withoutPersonExclusion.pixels[off] !== sourceRgba[off]
        || withoutPersonExclusion.pixels[off + 1] !== sourceRgba[off + 1]
        || withoutPersonExclusion.pixels[off + 2] !== sourceRgba[off + 2]
      ) {
        sleeveChangedWithoutExclusion += 1;
      }
    }
    expect(sleeveChangedWithoutExclusion).toBeGreaterThan(2_000);

    // With person exclusion by construction, every pixel of the person mask is bit-identical (0/255).
    const locked = compositeWithInwardMaskLock(sourceRgba, rawCandidate, filtered.alpha, WIDTH, HEIGHT);
    expect(locked.outsideFeatherMaxDelta).toBe(0);
    expect(() => verifyCandidatePixelLock(sourceRgba, locked.pixels, locked.featherWeights)).not.toThrow();

    let personChanged = 0;
    let personMaxDelta = 0;
    for (let i = 0; i < personMask.length; i += 1) {
      if (personMask[i]! === 0) continue;
      const off = i * 4;
      for (let c = 0; c < 4; c += 1) {
        const d = Math.abs(locked.pixels[off + c]! - sourceRgba[off + c]!);
        if (d > 0) personChanged += 1;
        if (d > personMaxDelta) personMaxDelta = d;
      }
    }
    expect(personChanged).toBe(0);
    expect(personMaxDelta).toBe(0);

    const summary = buildGeneralImagePixelLockSummary(sourceRgba, locked.pixels, filtered.alpha, WIDTH, HEIGHT);
    expect(summary).toMatchObject({
      outsideAreaMaxDelta: 0,
      outsideAreaChangedPixels: 0,
      summarySentence: PIXEL_LOCK_COPY.zeroOutsideSentence,
    });
  });
});
