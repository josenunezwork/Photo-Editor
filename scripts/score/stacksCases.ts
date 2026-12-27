/**
 * The 42 cases of `stacks.ts`: exposure brackets, focus steps, and night bursts.
 * Half (`work`) are for setting the bar and finding causes; half (`count`) are disjoint photos
 * and disjoint cut-out objects, counted only for the baseline and after-cure numbers.
 */
export type StackKind = 'exposure' | 'focus' | 'night';
export type Half = 'work' | 'count';

export interface ExposureSpec {
  /** Camera moves `[dxPx, dyPx, deg]` for the -2 EV and +2 EV shots relative to the 0 EV reference. */
  readonly moves: readonly [readonly [number, number, number], readonly [number, number, number]];
  /** Order of exposures `[-2, 0, +2]` in the layer stack (0 = -2 EV, 1 = 0 EV, 2 = +2 EV). */
  readonly order: readonly [number, number, number];
  /** Sensor noise strength (relative to a phone camera: ~0.45 is realistic shadow noise). */
  readonly noise: number;
  /** Optional moving object cut out from `pickOutlines.json` (same half), placed in 0 EV at `at` and shifted in other shots. */
  readonly moving?: Readonly<{
    readonly thing: string;
    readonly share: number;
    readonly at: readonly [number, number];
    /** Shift `[dxFrac, dyFrac]` in -2 EV and +2 EV (null means stays at `at` in that shot). */
    readonly shiftLow: readonly [number, number] | null;
    readonly shiftHigh: readonly [number, number] | null;
  }>;
}

export interface FocusObject {
  readonly thing: string;
  /** Center `[fx, fy]` in shares of the frame, and area share. */
  readonly at: readonly [number, number];
  readonly share: number;
}

export interface FocusSpec {
  /** Cut-out layers from far to near (`objects.length + 1` total depth steps = 3..5). */
  readonly objects: readonly FocusObject[];
  /** Whether frame 0 focuses near-to-far (`true`) or far-to-near (`false`). */
  readonly nearFirst: boolean;
  /** Small handheld shift/turn (`true`) or fixed tripod rail (`false`). */
  readonly handheld: boolean;
  /** Base blur radius per depth step, in fraction of the long edge. */
  readonly stepBlur: number;
}

export interface NightSpec {
  /** Number of shots in the burst (6..12). */
  readonly shots: number;
  /** Index of the one shaken shot (0 tests reference-frame vulnerability). */
  readonly shakenIndex: number;
  /** Target linear mean luminance for the dark scene (0.035..0.085). */
  readonly targetLuma: number;
  /** High-ISO sensor grain strength (`detailDamage.ts` scale, ~0.85..1.2). */
  readonly grain: number;
  /** Motion-blur smear length in pixels (at 2000 px long edge; scales with image size). */
  readonly shakePx: number;
  /** Motion-blur angle in degrees. */
  readonly shakeDeg: number;
}

export interface StackCase {
  readonly index: number;
  readonly key: string;
  readonly half: Half;
  readonly kind: StackKind;
  readonly photo: string;
  readonly large: boolean;
  readonly exposure?: ExposureSpec;
  readonly focus?: FocusSpec;
  readonly night?: NightSpec;
}

const RAW_CASES: readonly Omit<StackCase, 'index' | 'key'>[] = [
  // ===================== WORK HALF (21 cases, 7 large) =====================
  // Exposure Fusion (7 work: 2 large, 3 with moving objects)
  {
    half: 'work', kind: 'exposure', photo: 'alpine-lake', large: true,
    exposure: { moves: [[14, -10, 0.8], [-12, 9, -0.6]], order: [0, 1, 2], noise: 0.42 },
  },
  {
    half: 'work', kind: 'exposure', photo: 'brunch', large: false,
    exposure: {
      moves: [[18, -12, 0.9], [-9, 14, -0.5]], order: [2, 1, 0], noise: 0.45,
      moving: { thing: 'spoon', share: 0.035, at: [0.34, 0.56], shiftLow: [0.14, -0.05], shiftHigh: [-0.12, 0.06] },
    },
  },
  {
    half: 'work', kind: 'exposure', photo: 'desk-lamp', large: false,
    exposure: { moves: [[-12, 16, -0.7], [15, -8, 0.4]], order: [1, 0, 2], noise: 0.5 },
  },
  {
    half: 'work', kind: 'exposure', photo: 'green-sofa', large: true,
    exposure: {
      moves: [[15, 8, 0.5], [-17, -11, -0.8]], order: [0, 2, 1], noise: 0.48,
      moving: { thing: 'clay-mug', share: 0.045, at: [0.58, 0.52], shiftLow: null, shiftHigh: [-0.15, 0.04] },
    },
  },
  {
    half: 'work', kind: 'exposure', photo: 'portrait-curls', large: false,
    exposure: { moves: [[-16, -11, -0.9], [11, 13, 0.6]], order: [0, 1, 2], noise: 0.44 },
  },
  {
    half: 'work', kind: 'exposure', photo: 'cat-cushion', large: false,
    exposure: {
      moves: [[9, -18, 1.0], [-14, 7, -0.7]], order: [2, 0, 1], noise: 0.46,
      moving: { thing: 'blue-candle', share: 0.04, at: [0.28, 0.62], shiftLow: [0.16, 0.03], shiftHigh: [0.09, -0.09] },
    },
  },
  {
    half: 'work', kind: 'exposure', photo: 'mug-spoon', large: false,
    exposure: { moves: [[11, 14, -0.4], [-19, -6, 0.9]], order: [0, 1, 2], noise: 0.45 },
  },

  // Focus Stack (7 work: 2 large, 3..5 focus steps)
  {
    half: 'work', kind: 'focus', photo: 'desk-lamp2', large: false,
    focus: {
      nearFirst: false, handheld: false, stepBlur: 0.0024,
      objects: [
        { thing: 'clay-mug', at: [0.32, 0.62], share: 0.14 },
        { thing: 'coral-shoe', at: [0.64, 0.58], share: 0.16 },
      ],
    },
  },
  {
    half: 'work', kind: 'focus', photo: 'bath-bottle', large: true,
    focus: {
      nearFirst: true, handheld: true, stepBlur: 0.0022,
      objects: [
        { thing: 'linen-lamp', at: [0.26, 0.48], share: 0.12 },
        { thing: 'blue-candle', at: [0.54, 0.64], share: 0.11 },
        { thing: 'cat-vase', at: [0.72, 0.46], share: 0.13 },
      ],
    },
  },
  {
    half: 'work', kind: 'focus', photo: 'portrait-day', large: false,
    focus: {
      nearFirst: false, handheld: true, stepBlur: 0.0023,
      objects: [
        { thing: 'brunch-plate', at: [0.30, 0.66], share: 0.13 },
        { thing: 'mug (spoon)', at: [0.52, 0.54], share: 0.11 },
        { thing: 'brunch-cup', at: [0.74, 0.62], share: 0.10 },
      ],
    },
  },
  {
    half: 'work', kind: 'focus', photo: 'dark-headphones', large: false,
    focus: {
      nearFirst: true, handheld: false, stepBlur: 0.0020,
      objects: [
        { thing: 'desk-lamp', at: [0.22, 0.46], share: 0.11 },
        { thing: 'cat-bowl', at: [0.46, 0.68], share: 0.10 },
        { thing: 'spoon', at: [0.60, 0.56], share: 0.08 },
        { thing: 'cat-sneaker', at: [0.76, 0.62], share: 0.12 },
      ],
    },
  },
  {
    half: 'work', kind: 'focus', photo: 'cat-vase', large: true,
    focus: {
      nearFirst: false, handheld: false, stepBlur: 0.0025,
      objects: [
        { thing: 'cat-cushion', at: [0.38, 0.66], share: 0.16 },
        { thing: 'blue-candle', at: [0.64, 0.50], share: 0.13 },
      ],
    },
  },
  {
    half: 'work', kind: 'focus', photo: 'cat-bowl', large: false,
    focus: {
      nearFirst: true, handheld: true, stepBlur: 0.0021,
      objects: [
        { thing: 'clay-mug', at: [0.30, 0.46], share: 0.12 },
        { thing: 'coral-shoe', at: [0.58, 0.60], share: 0.13 },
        { thing: 'brunch-cup', at: [0.42, 0.72], share: 0.10 },
      ],
    },
  },
  {
    half: 'work', kind: 'focus', photo: 'cat-sneaker', large: false,
    focus: {
      nearFirst: false, handheld: true, stepBlur: 0.0019,
      objects: [
        { thing: 'linen-lamp', at: [0.25, 0.42], share: 0.10 },
        { thing: 'cat-vase', at: [0.50, 0.52], share: 0.11 },
        { thing: 'mug (spoon)', at: [0.72, 0.66], share: 0.10 },
        { thing: 'blue-candle', at: [0.38, 0.72], share: 0.09 },
      ],
    },
  },

  // Night Shots (7 work: 3 large, 6..12 shots, 1 shaken)
  {
    half: 'work', kind: 'night', photo: 'old-print', large: true,
    night: { shots: 6, shakenIndex: 2, targetLuma: 0.055, grain: 0.95, shakePx: 12, shakeDeg: 25 },
  },
  {
    half: 'work', kind: 'night', photo: 'clay-mug', large: false,
    night: { shots: 7, shakenIndex: 0, targetLuma: 0.065, grain: 1.05, shakePx: 14, shakeDeg: 68 },
  },
  {
    half: 'work', kind: 'night', photo: 'desk-lamp3', large: false,
    night: { shots: 8, shakenIndex: 4, targetLuma: 0.050, grain: 1.00, shakePx: 12, shakeDeg: 115 },
  },
  {
    half: 'work', kind: 'night', photo: 'blue-candle', large: false,
    night: { shots: 9, shakenIndex: 0, targetLuma: 0.045, grain: 1.10, shakePx: 15, shakeDeg: 40 },
  },
  {
    half: 'work', kind: 'night', photo: 'linen-lamp', large: true,
    night: { shots: 10, shakenIndex: 5, targetLuma: 0.060, grain: 1.05, shakePx: 13, shakeDeg: 145 },
  },
  {
    half: 'work', kind: 'night', photo: 'skin/woman-dark-skin', large: false,
    night: { shots: 11, shakenIndex: 0, targetLuma: 0.055, grain: 0.95, shakePx: 11, shakeDeg: 10 },
  },
  {
    half: 'work', kind: 'night', photo: 'coral-shoe', large: true,
    night: { shots: 12, shakenIndex: 7, targetLuma: 0.050, grain: 1.15, shakePx: 16, shakeDeg: 82 },
  },

  // ===================== COUNT HALF (21 cases, 7 large) =====================
  // Exposure Fusion (7 count: 3 large, 3 with moving objects)
  {
    half: 'count', kind: 'exposure', photo: 'city-rain', large: true,
    exposure: { moves: [[-15, 11, -0.7], [13, -14, 0.8]], order: [0, 1, 2], noise: 0.45 },
  },
  {
    half: 'count', kind: 'exposure', photo: 'seaside-1960s', large: true,
    exposure: {
      moves: [[16, -9, 0.6], [-13, 12, -0.9]], order: [2, 1, 0], noise: 0.46,
      moving: { thing: 'beach-dog', share: 0.045, at: [0.42, 0.66], shiftLow: [0.15, -0.02], shiftHigh: [-0.14, 0.03] },
    },
  },
  {
    half: 'count', kind: 'exposure', photo: 'beach-dog', large: false,
    exposure: { moves: [[12, 17, 0.9], [-18, -8, -0.5]], order: [1, 0, 2], noise: 0.42 },
  },
  {
    half: 'count', kind: 'exposure', photo: 'candle-fur', large: false,
    exposure: {
      moves: [[-11, -15, -0.8], [19, 6, 0.7]], order: [0, 2, 1], noise: 0.50,
      moving: { thing: 'green-mug', share: 0.04, at: [0.62, 0.58], shiftLow: [-0.16, 0.04], shiftHigh: null },
    },
  },
  {
    half: 'count', kind: 'exposure', photo: 'floor-backpack', large: true,
    exposure: { moves: [[14, -16, 0.5], [-10, 15, -0.6]], order: [0, 1, 2], noise: 0.48 },
  },
  {
    half: 'count', kind: 'exposure', photo: 'cat-lamp', large: false,
    exposure: {
      moves: [[-17, 9, -1.0], [11, -13, 0.4]], order: [2, 0, 1], noise: 0.44,
      moving: { thing: 'watch', share: 0.035, at: [0.36, 0.54], shiftLow: [0.12, 0.08], shiftHigh: [-0.10, -0.07] },
    },
  },
  {
    half: 'count', kind: 'exposure', photo: 'skin/freckles-fair-skin', large: false,
    exposure: { moves: [[8, 15, 0.7], [-14, -12, -0.8]], order: [0, 1, 2], noise: 0.43 },
  },

  // Focus Stack (7 count: 2 large, 3..5 focus steps)
  {
    half: 'count', kind: 'focus', photo: 'watch-desk', large: false,
    focus: {
      nearFirst: false, handheld: false, stepBlur: 0.0024,
      objects: [
        { thing: 'steel-bottle', at: [0.30, 0.54], share: 0.13 },
        { thing: 'sneaker', at: [0.66, 0.62], share: 0.15 },
      ],
    },
  },
  {
    half: 'count', kind: 'focus', photo: 'navy-backpack', large: true,
    focus: {
      nearFirst: true, handheld: true, stepBlur: 0.0022,
      objects: [
        { thing: 'ribbed-vase', at: [0.28, 0.50], share: 0.12 },
        { thing: 'green-mug', at: [0.54, 0.64], share: 0.12 },
        { thing: 'cream-headphones', at: [0.74, 0.46], share: 0.13 },
      ],
    },
  },
  {
    half: 'count', kind: 'focus', photo: 'green-mug', large: false,
    focus: {
      nearFirst: false, handheld: true, stepBlur: 0.0023,
      objects: [
        { thing: 'candle-amber', at: [0.28, 0.56], share: 0.11 },
        { thing: 'watch', at: [0.52, 0.64], share: 0.11 },
        { thing: 'cat-mug', at: [0.74, 0.52], share: 0.12 },
      ],
    },
  },
  {
    half: 'count', kind: 'focus', photo: 'sneaker', large: false,
    focus: {
      nearFirst: true, handheld: false, stepBlur: 0.0020,
      objects: [
        { thing: 'cat-lamp', at: [0.24, 0.46], share: 0.10 },
        { thing: 'green-spoon', at: [0.48, 0.66], share: 0.08 },
        { thing: 'box-sneakers', at: [0.62, 0.54], share: 0.12 },
        { thing: 'cat-candle', at: [0.78, 0.64], share: 0.10 },
      ],
    },
  },
  {
    half: 'count', kind: 'focus', photo: 'box-sneakers', large: true,
    focus: {
      nearFirst: false, handheld: false, stepBlur: 0.0025,
      objects: [
        { thing: 'cat-basket', at: [0.36, 0.58], share: 0.15 },
        { thing: 'knit-sneaker', at: [0.66, 0.56], share: 0.14 },
      ],
    },
  },
  {
    half: 'count', kind: 'focus', photo: 'cat-basket', large: false,
    focus: {
      nearFirst: true, handheld: true, stepBlur: 0.0021,
      objects: [
        { thing: 'floor-backpack', at: [0.32, 0.50], share: 0.13 },
        { thing: 'steel-bottle', at: [0.58, 0.58], share: 0.12 },
        { thing: 'candle-amber', at: [0.42, 0.72], share: 0.10 },
      ],
    },
  },
  {
    half: 'count', kind: 'focus', photo: 'cat-candle', large: false,
    focus: {
      nearFirst: false, handheld: true, stepBlur: 0.0019,
      objects: [
        { thing: 'ribbed-vase', at: [0.24, 0.44], share: 0.10 },
        { thing: 'navy-backpack', at: [0.50, 0.52], share: 0.11 },
        { thing: 'sneaker', at: [0.74, 0.64], share: 0.11 },
        { thing: 'green-mug', at: [0.38, 0.72], share: 0.10 },
      ],
    },
  },

  // Night Shots (7 count: 2 large, 6..12 shots, 1 shaken)
  {
    half: 'count', kind: 'night', photo: 'candle-amber', large: false,
    night: { shots: 6, shakenIndex: 3, targetLuma: 0.055, grain: 0.95, shakePx: 12, shakeDeg: 35 },
  },
  {
    half: 'count', kind: 'night', photo: 'ribbed-vase', large: false,
    night: { shots: 7, shakenIndex: 0, targetLuma: 0.060, grain: 1.05, shakePx: 14, shakeDeg: 75 },
  },
  {
    half: 'count', kind: 'night', photo: 'knit-sneaker', large: false,
    night: { shots: 8, shakenIndex: 5, targetLuma: 0.050, grain: 1.00, shakePx: 13, shakeDeg: 125 },
  },
  {
    half: 'count', kind: 'night', photo: 'cat-mug', large: false,
    night: { shots: 9, shakenIndex: 0, targetLuma: 0.048, grain: 1.10, shakePx: 15, shakeDeg: 50 },
  },
  {
    half: 'count', kind: 'night', photo: 'cream-headphones', large: true,
    night: { shots: 10, shakenIndex: 6, targetLuma: 0.060, grain: 1.05, shakePx: 13, shakeDeg: 155 },
  },
  {
    half: 'count', kind: 'night', photo: 'skin/man-dark-skin', large: false,
    night: { shots: 11, shakenIndex: 0, targetLuma: 0.055, grain: 0.95, shakePx: 12, shakeDeg: 15 },
  },
  {
    half: 'count', kind: 'night', photo: 'steel-bottle', large: true,
    night: { shots: 12, shakenIndex: 4, targetLuma: 0.050, grain: 1.15, shakePx: 16, shakeDeg: 95 },
  },
];

export function stackCases(): StackCase[] {
  return RAW_CASES.map((entry, index) => ({
    ...entry,
    index,
    key: `${String(index).padStart(2, '0')}-${entry.kind}-${entry.photo.replace('skin/', '')}${entry.large ? '-24mp' : ''}`,
  }));
}
