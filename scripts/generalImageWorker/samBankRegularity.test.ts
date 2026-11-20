import { describe, expect, it } from 'vitest';
import { filterRepeatedPaneBank, SAM_BANK_MIN_INSTANCES, type SamBankAcceptedBox } from './samBankRegularity';

const WIDTH = 1380;
const HEIGHT = 698;

/**
 * Recorded 12-column x 4-row locker bank geometry from `warehouse-lockers-composite.webp` (1380 x 698),
 * plus the 8 bright square warehouse wall windows (`x > 880`) and open doorless cubby at Col 6 Row 0.
 */
const RECORDED_CLOSED_PANES: readonly Readonly<{ col: number; row: number; x: number; y: number; width: number; height: number }>[] = [
  // Col 0 (clipped at left border x=0)
  { col: 0, row: 0, x: 0, y: 142, width: 43, height: 107 },
  { col: 0, row: 1, x: 0, y: 286, width: 43, height: 108 },
  { col: 0, row: 2, x: 0, y: 429, width: 43, height: 112 },
  { col: 0, row: 3, x: 0, y: 573, width: 43, height: 115 },
  // Col 1
  { col: 1, row: 0, x: 79, y: 142, width: 48, height: 103 },
  { col: 1, row: 1, x: 79, y: 281, width: 48, height: 106 },
  { col: 1, row: 2, x: 79, y: 420, width: 48, height: 109 },
  { col: 1, row: 3, x: 79, y: 558, width: 48, height: 113 },
  // Col 2
  { col: 2, row: 0, x: 161, y: 141, width: 47, height: 101 },
  { col: 2, row: 1, x: 161, y: 276, width: 47, height: 102 },
  { col: 2, row: 2, x: 161, y: 410, width: 47, height: 106 },
  { col: 2, row: 3, x: 161, y: 545, width: 47, height: 109 },
  // Col 3
  { col: 3, row: 0, x: 242, y: 141, width: 46, height: 97 },
  { col: 3, row: 1, x: 242, y: 271, width: 46, height: 99 },
  { col: 3, row: 2, x: 242, y: 401, width: 46, height: 103 },
  { col: 3, row: 3, x: 242, y: 531, width: 46, height: 106 },
  // Col 4
  { col: 4, row: 0, x: 320, y: 140, width: 44, height: 95 },
  { col: 4, row: 1, x: 320, y: 266, width: 44, height: 97 },
  { col: 4, row: 2, x: 320, y: 392, width: 44, height: 100 },
  { col: 4, row: 3, x: 320, y: 518, width: 44, height: 103 },
  // Col 5
  { col: 5, row: 0, x: 395, y: 140, width: 43, height: 91 },
  { col: 5, row: 1, x: 395, y: 261, width: 43, height: 94 },
  { col: 5, row: 2, x: 395, y: 383, width: 43, height: 97 },
  { col: 5, row: 3, x: 395, y: 505, width: 43, height: 100 },
  // Col 6 (Row 0 is the open doorless cubby — omitted here)
  { col: 6, row: 1, x: 469, y: 257, width: 41, height: 91 },
  { col: 6, row: 2, x: 469, y: 375, width: 41, height: 94 },
  { col: 6, row: 3, x: 469, y: 493, width: 41, height: 96 },
  // Col 7 (Row 0 is the swung-open glass door leaf)
  { col: 7, row: 0, x: 534, y: 132, width: 40, height: 93 },
  { col: 7, row: 1, x: 537, y: 253, width: 40, height: 88 },
  { col: 7, row: 2, x: 537, y: 367, width: 40, height: 91 },
  { col: 7, row: 3, x: 537, y: 482, width: 40, height: 93 },
  // Col 8
  { col: 8, row: 0, x: 603, y: 139, width: 40, height: 83 },
  { col: 8, row: 1, x: 603, y: 249, width: 40, height: 86 },
  { col: 8, row: 2, x: 603, y: 360, width: 40, height: 88 },
  { col: 8, row: 3, x: 603, y: 470, width: 40, height: 91 },
  // Col 9
  { col: 9, row: 0, x: 668, y: 138, width: 37, height: 82 },
  { col: 9, row: 1, x: 668, y: 245, width: 37, height: 83 },
  { col: 9, row: 2, x: 668, y: 352, width: 37, height: 86 },
  { col: 9, row: 3, x: 668, y: 460, width: 37, height: 87 },
  // Col 10
  { col: 10, row: 0, x: 731, y: 138, width: 36, height: 79 },
  { col: 10, row: 1, x: 731, y: 241, width: 36, height: 81 },
  { col: 10, row: 2, x: 731, y: 345, width: 36, height: 83 },
  { col: 10, row: 3, x: 731, y: 449, width: 36, height: 85 },
  // Col 11
  { col: 11, row: 0, x: 791, y: 138, width: 35, height: 76 },
  { col: 11, row: 1, x: 791, y: 237, width: 35, height: 79 },
  { col: 11, row: 2, x: 791, y: 338, width: 35, height: 81 },
  { col: 11, row: 3, x: 791, y: 439, width: 35, height: 82 },
];

const OPEN_CUBBY = { x: 453, y: 120, width: 65, height: 119 };

const RECORDED_WALL_WINDOWS: readonly Readonly<{ x: number; y: number; width: number; height: number }>[] = [
  { x: 883, y: 126, width: 30, height: 39 },
  { x: 984, y: 128, width: 30, height: 37 },
  { x: 1051, y: 122, width: 32, height: 41 },
  { x: 1157, y: 120, width: 34, height: 42 },
  { x: 1157, y: 213, width: 34, height: 43 },
  { x: 1229, y: 214, width: 35, height: 43 },
  { x: 1230, y: 119, width: 33, height: 42 },
  { x: 1341, y: 223, width: 34, height: 33 },
];

function fillRectAlpha(mask: Uint8Array, width: number, height: number, rect: Readonly<{ x: number; y: number; width: number; height: number }>, value = 255): void {
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(width, rect.x + rect.width);
  const y1 = Math.min(height, rect.y + rect.height);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      mask[y * width + x] = value;
    }
  }
}

function buildSyntheticLockerScene(): Uint8Array {
  const rgba = new Uint8Array(WIDTH * HEIGHT * 4);
  // Steel locker body tone (measured from warehouse-lockers-composite: ~[72, 71, 68]).
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const at = (y * WIDTH + x) * 4;
      const onLocker = x < 840 && y >= 90;
      rgba[at] = onLocker ? 72 : 165;
      rgba[at + 1] = onLocker ? 71 : 170;
      rgba[at + 2] = onLocker ? 68 : 175;
      rgba[at + 3] = 255;
    }
  }
  // Closed pane interiors (darker recessed interior ~[48, 52, 56]) surrounded by painted steel rails.
  for (const pane of RECORDED_CLOSED_PANES) {
    for (let y = pane.y; y < pane.y + pane.height; y += 1) {
      for (let x = pane.x; x < pane.x + pane.width; x += 1) {
        const at = (y * WIDTH + x) * 4;
        rgba[at] = 52;
        rgba[at + 1] = 56;
        rgba[at + 2] = 60;
      }
    }
  }
  // Open doorless cubby at Col 6 Row 0: pitch-black interior void extending above the normal rail height (~[8, 7, 7]).
  for (let y = OPEN_CUBBY.y; y < OPEN_CUBBY.y + OPEN_CUBBY.height; y += 1) {
    for (let x = OPEN_CUBBY.x; x < OPEN_CUBBY.x + OPEN_CUBBY.width; x += 1) {
      const at = (y * WIDTH + x) * 4;
      rgba[at] = 8;
      rgba[at + 1] = 7;
      rgba[at + 2] = 7;
    }
  }
  // Bright warehouse wall windows (~[232, 234, 232]).
  for (const win of RECORDED_WALL_WINDOWS) {
    for (let y = win.y; y < win.y + win.height; y += 1) {
      for (let x = win.x; x < win.x + win.width; x += 1) {
        const at = (y * WIDTH + x) * 4;
        rgba[at] = 232;
        rgba[at + 1] = 234;
        rgba[at + 2] = 232;
      }
    }
  }
  return rgba;
}

describe('filterRepeatedPaneBank on the recorded locker bank geometry', () => {
  it('recovers all 47 closed panes, infers missed closed cells, and excludes the open cubby and 8 wall windows', () => {
    const sourceRgba = buildSyntheticLockerScene();
    // Simulate SAM detecting 43 of the 47 closed panes (4 missed on the right) + 8 wall windows = 51 total matches.
    const missedIndices = new Set([30, 34, 39, 43]);
    const detectedPanes = RECORDED_CLOSED_PANES.filter((_, index) => !missedIndices.has(index));
    const boxes: SamBankAcceptedBox[] = [
      ...detectedPanes.map((pane, index) => ({
        score: 0.905 - index * 0.002,
        bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
        area: pane.width * pane.height,
      })),
      ...RECORDED_WALL_WINDOWS.map((win, index) => ({
        score: 0.72 - index * 0.01,
        bbox: win,
        area: win.width * win.height,
      })),
    ];
    expect(boxes).toHaveLength(51);

    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
    });

    expect(result.applied).toBe(true);
    expect(result.keptPanes).toHaveLength(47);
    expect(result.inferredPanes).toHaveLength(4);
    expect(result.excludedOutliers).toHaveLength(8);
    expect(result.excludedOpenSlots).toHaveLength(1);

    // Every one of the 8 warehouse wall windows must be completely unmasked.
    for (const win of RECORDED_WALL_WINDOWS) {
      let inside = 0;
      for (let y = win.y; y < win.y + win.height; y += 1) {
        for (let x = win.x; x < win.x + win.width; x += 1) {
          if (result.alpha[y * WIDTH + x]! > 0) inside += 1;
        }
      }
      expect(inside).toBe(0);
    }

    // Col 6 Row 0 open doorless cubby must stay completely unmasked.
    let openCubbyPixels = 0;
    for (let y = OPEN_CUBBY.y; y < OPEN_CUBBY.y + OPEN_CUBBY.height; y += 1) {
      for (let x = OPEN_CUBBY.x; x < OPEN_CUBBY.x + OPEN_CUBBY.width; x += 1) {
        if (result.alpha[y * WIDTH + x]! > 0) openCubbyPixels += 1;
      }
    }
    expect(openCubbyPixels).toBe(0);

    // Every one of the 47 closed panes (including the 4 inferred ones) must be covered.
    for (const pane of RECORDED_CLOSED_PANES) {
      const cx = Math.floor(pane.x + pane.width / 2);
      const cy = Math.floor(pane.y + pane.height / 2);
      expect(result.alpha[cy * WIDTH + cx]).toBe(255);
    }
  });

  it('also rejects an open cubby when SAM mistakenly included it as a detection', () => {
    const sourceRgba = buildSyntheticLockerScene();
    const boxes: SamBankAcceptedBox[] = [
      ...RECORDED_CLOSED_PANES.map((pane, index) => ({
        score: 0.905 - index * 0.001,
        bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
        area: pane.width * pane.height,
      })),
      { score: 0.78, bbox: OPEN_CUBBY, area: OPEN_CUBBY.width * OPEN_CUBBY.height },
      ...RECORDED_WALL_WINDOWS.map((win, index) => ({
        score: 0.7 - index * 0.01,
        bbox: win,
        area: win.width * win.height,
      })),
    ];
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
    });

    expect(result.applied).toBe(true);
    expect(result.keptPanes).toHaveLength(47);
    expect(result.excludedOpenSlots.length + result.excludedOutliers.length).toBeGreaterThanOrEqual(9);
    // Open cubby center must not be editable.
    expect(result.alpha[(OPEN_CUBBY.y + 40) * WIDTH + (OPEN_CUBBY.x + 30)]).toBe(0);
  });

  it('subtracts person masks (dilated by 2 px) and protruding keypad masks from the editable region', () => {
    const sourceRgba = buildSyntheticLockerScene();
    const boxes: SamBankAcceptedBox[] = RECORDED_CLOSED_PANES.map((pane, index) => ({
      score: 0.9 - index * 0.001,
      bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
      area: pane.width * pane.height,
    }));
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    // Worker's khaki sleeve overlapping Col 11 Rows 1-2.
    const personMask = new Uint8Array(WIDTH * HEIGHT);
    fillRectAlpha(personMask, WIDTH, HEIGHT, { x: 805, y: 220, width: 90, height: 170 });

    // Protruding keypad intruding 5 px into the left edge of Col 5 Row 1.
    const keypadMask = new Uint8Array(WIDTH * HEIGHT);
    fillRectAlpha(keypadMask, WIDTH, HEIGHT, { x: 389, y: 290, width: 11, height: 32 });

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
      personMasks: [personMask],
      hardwareMasks: [keypadMask],
    });

    // Zero overlap with personMask (and 2 px border around it).
    for (let y = 218; y < 392; y += 1) {
      for (let x = 803; x < 897; x += 1) {
        expect(result.alpha[y * WIDTH + x]).toBe(0);
      }
    }
    // Zero overlap with keypad protrusion AND 3 px clearance around the keypad bezel.
    for (let y = 287; y < 325; y += 1) {
      for (let x = 386; x < 403; x += 1) {
        expect(result.alpha[y * WIDTH + x]).toBe(0);
      }
    }
    // Outer 2 px frame border of interior panes (e.g. Col 5 Row 1: x=395..438, y=261..355) is eroded clear of frames.
    const col5Row1 = RECORDED_CLOSED_PANES.find(p => p.col === 5 && p.row === 1)!;
    expect(result.alpha[col5Row1.y * WIDTH + (col5Row1.x + 20)]).toBe(0);
    expect(result.alpha[(col5Row1.y + 1) * WIDTH + (col5Row1.x + 20)]).toBe(0);
    expect(result.alpha[(col5Row1.y + col5Row1.height - 1) * WIDTH + (col5Row1.x + 20)]).toBe(0);
    expect(result.alpha[(col5Row1.y + 40) * WIDTH + (col5Row1.x + col5Row1.width - 1)]).toBe(0);
    // Unoccluded right interior of Col 5 Row 1 stays editable.
    expect(result.alpha[305 * WIDTH + 420]).toBe(255);
  });

  it('never invents a 12th rectangle from 11 grid detections on a uniform grey image', () => {
    const w = 400;
    const h = 300;
    const grey = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      grey.set([128, 128, 128, 255], i * 4);
    }

    // 4 cols x 3 rows = 12 lattice slots; omit (col=3, row=2).
    const boxes: SamBankAcceptedBox[] = [];
    const unionAlpha = new Uint8Array(w * h);
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        if (c === 3 && r === 2) continue;
        const bbox = { x: 40 + c * 80, y: 30 + r * 80, width: 48, height: 60 };
        boxes.push({ score: 0.9, bbox, area: bbox.width * bbox.height });
        fillRectAlpha(unionAlpha, w, h, bbox);
      }
    }
    expect(boxes).toHaveLength(11);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: w,
      height: h,
      sourceRgba: grey,
    });

    expect(result.inferredPanes).toHaveLength(0);
    expect(result.keptPanes).toHaveLength(11);
    expect(result.keptPanes.every(p => !p.inferred)).toBe(true);
    // The 12th slot at (280, 190, 48, 60) must have 0 masked pixels.
    let inventedPixels = 0;
    for (let y = 190; y < 250; y += 1) {
      for (let x = 280; x < 328; x += 1) {
        if (result.alpha[y * w + x]! > 0) inventedPixels += 1;
      }
    }
    expect(inventedPixels).toBe(0);
  });

  it('never invents cells when sourceRgba is absent or when fewer than 3 sides show edge evidence', () => {
    const w = 400;
    const h = 300;
    const boxes: SamBankAcceptedBox[] = [];
    const unionAlpha = new Uint8Array(w * h);
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        if (c === 3 && r === 2) continue;
        const bbox = { x: 40 + c * 80, y: 30 + r * 80, width: 48, height: 60 };
        boxes.push({ score: 0.9, bbox, area: bbox.width * bbox.height });
        fillRectAlpha(unionAlpha, w, h, bbox);
      }
    }

    // Without image pixels, never infer.
    const noImage = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: w,
      height: h,
      sourceRgba: null,
    });
    expect(noImage.inferredPanes).toHaveLength(0);

    // Draw real dark panes for all 11 detected slots, but only a 2-sided corner (top + left bar) at the 12th slot.
    const twoSided = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) twoSided.set([110, 110, 108, 255], i * 4);
    for (const box of boxes) {
      for (let y = box.bbox.y; y < box.bbox.y + box.bbox.height; y += 1) {
        for (let x = box.bbox.x; x < box.bbox.x + box.bbox.width; x += 1) {
          twoSided.set([48, 52, 56, 255], (y * w + x) * 4);
        }
      }
    }
    // At the 12th slot (280..328, 190..250): darken a large open region extending right & down so only top and left have edges.
    for (let y = 190; y < h; y += 1) {
      for (let x = 280; x < w; x += 1) {
        twoSided.set([48, 52, 56, 255], (y * w + x) * 4);
      }
    }

    const partial = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: w,
      height: h,
      sourceRgba: twoSided,
    });
    expect(partial.inferredPanes).toHaveLength(0);
  });

  it('rejects a 12th slot whose interior color differs strongly from its detected neighbours even with 4-sided edges', () => {
    const w = 400;
    const h = 300;
    const scene = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) scene.set([110, 110, 108, 255], i * 4);
    const boxes: SamBankAcceptedBox[] = [];
    const unionAlpha = new Uint8Array(w * h);
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        const bbox = { x: 40 + c * 80, y: 30 + r * 80, width: 48, height: 60 };
        const color: readonly [number, number, number, number] = c === 3 && r === 2
          ? [195, 40, 40, 255] // red sign, NOT a dark glass pane
          : [48, 52, 56, 255];
        for (let y = bbox.y; y < bbox.y + bbox.height; y += 1) {
          for (let x = bbox.x; x < bbox.x + bbox.width; x += 1) {
            scene.set(color, (y * w + x) * 4);
          }
        }
        if (c === 3 && r === 2) continue;
        boxes.push({ score: 0.9, bbox, area: bbox.width * bbox.height });
        fillRectAlpha(unionAlpha, w, h, bbox);
      }
    }

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: w,
      height: h,
      sourceRgba: scene,
    });
    expect(result.inferredPanes).toHaveLength(0);
  });

  it('activates at 4 detections (SAM_BANK_MIN_INSTANCES) and recovers a 4-pane sparse oblique grid', () => {
    expect(SAM_BANK_MIN_INSTANCES).toBe(4);
    const sourceRgba = buildSyntheticLockerScene();
    // Only 4 panes detected: Col 2 Rows 0-1 and Col 3 Rows 0-1 (2 columns x 2 rows = 4 detections).
    const sparse = RECORDED_CLOSED_PANES.filter(p => (p.col === 2 || p.col === 3) && (p.row === 0 || p.row === 1));
    expect(sparse).toHaveLength(4);
    const boxes: SamBankAcceptedBox[] = sparse.map((pane, index) => ({
      score: 0.72 - index * 0.02,
      bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
      area: pane.width * pane.height,
    }));
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
    });

    expect(result.applied).toBe(true);
    // Perspective outward column extension recovers closed cells along the oblique locker bank without touching wall windows.
    expect(result.keptPanes.length).toBeGreaterThanOrEqual(16);
    expect(result.inferredPanes.length).toBeGreaterThanOrEqual(12);
    for (const win of RECORDED_WALL_WINDOWS) {
      let inside = 0;
      for (let y = win.y; y < win.y + win.height; y += 1) {
        for (let x = win.x; x < win.x + win.width; x += 1) {
          if (result.alpha[y * WIDTH + x]! > 0) inside += 1;
        }
      }
      expect(inside).toBe(0);
    }
    expect(result.alpha[(OPEN_CUBBY.y + 40) * WIDTH + (OPEN_CUBBY.x + 30)]).toBe(0);
  });

  it('reconstructs an entire missing interior column with perspective width and pitch taper', () => {
    const sourceRgba = buildSyntheticLockerScene();
    // Drop ALL 4 panes of Col 5 (x=395, width=43) so SAM completely missed an interior column.
    const detectedPanes = RECORDED_CLOSED_PANES.filter(p => p.col !== 5);
    const boxes: SamBankAcceptedBox[] = detectedPanes.map((pane, index) => ({
      score: 0.9 - index * 0.002,
      bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
      area: pane.width * pane.height,
    }));
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
    });

    expect(result.applied).toBe(true);
    expect(result.keptPanes).toHaveLength(47);
    expect(result.inferredPanes).toHaveLength(4);
    for (const col5Pane of RECORDED_CLOSED_PANES.filter(p => p.col === 5)) {
      const cx = Math.floor(col5Pane.x + col5Pane.width / 2);
      const cy = Math.floor(col5Pane.y + col5Pane.height / 2);
      expect(result.alpha[cy * WIDTH + cx]).toBe(255);
    }
  });

  it('recovers a 4-row oblique bank with zero full 4-row columns via perspective fan slopes', () => {
    const sourceRgba = buildSyntheticLockerScene();
    // 6 panes spanning 3 columns and all 4 rows, with zero full 4-row columns (max 2 per column).
    const sparse = RECORDED_CLOSED_PANES.filter(p =>
      (p.col === 1 && (p.row === 0 || p.row === 3))
      || (p.col === 2 && (p.row === 1 || p.row === 2))
      || (p.col === 3 && (p.row === 0 || p.row === 3)),
    );
    expect(sparse).toHaveLength(6);
    const boxes: SamBankAcceptedBox[] = sparse.map((pane, index) => ({
      score: 0.78 - index * 0.02,
      bbox: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
      area: pane.width * pane.height,
    }));
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    for (const box of boxes) fillRectAlpha(unionAlpha, WIDTH, HEIGHT, box.bbox);

    const result = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
    });

    expect(result.applied).toBe(true);
    expect(result.keptPanes.length).toBeGreaterThanOrEqual(40);
    expect(result.alpha[(OPEN_CUBBY.y + 40) * WIDTH + (OPEN_CUBBY.x + 30)]).toBe(0);
  });
});
