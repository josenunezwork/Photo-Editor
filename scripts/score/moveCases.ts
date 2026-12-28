/**
 * The first 36 Move-a-Thing cases: 18 in `work` (for calibrating the bar and finding causes) and 18 in `count` (held back until
 * the bar is written down and only counted before and after cures). Ground photos and moved things are completely disjoint
 * between the two halves; photos of the same place stay in one half. The 16 of `count 2` came later, on ten grounds none of
 * the 36 uses, chosen by the bare photo alone and counted once; the 16 of `count 3` in the same way, on grounds or places not used before.
 */

export type SurfaceKind = 'table' | 'wall' | 'floor';
export type GroundKind = 'even' | 'patterned';
export type LightKind = 'side' | 'above';
export type MountKind = 'stand' | 'hang';
export type MoveThingKind = 'mug' | 'shoe' | 'flask' | 'sign' | 'cup' | 'bag' | 'vase' | 'frame';

export type MoveHalf = 'work' | 'count' | 'count 2' | 'count 3' | 'count 4';

export interface MoveCase {
  readonly half: MoveHalf;
  readonly photo: string;
  readonly surface: SurfaceKind;
  readonly ground: GroundKind;
  readonly light: LightKind;
  /** Direction of a side shadow (+1 = shadow falls right, -1 = shadow falls left). Ignored when `light === 'above'`. */
  readonly lightDir: 1 | -1;
  readonly mount: MountKind;
  readonly thing: MoveThingKind;
  /** Center of the thing in Scene A, in shares of the photo width/height. */
  readonly from: readonly [number, number];
  /**
   * Center of the thing in Scene B, in shares of the photo, OR `'overlap-right'` / `'overlap-left'` to move exactly
   * half the thing's own width horizontally so old and new places overlap.
   */
  readonly to: readonly [number, number] | 'overlap-right' | 'overlap-left';
  /** Share of the photo's area covered by the thing at Place A. */
  readonly share: number;
  /** Scale factor applied at Place B (1 = unchanged, < 1 smaller, > 1 bigger). */
  readonly scale?: number;
  /** True for 24-megapixel (~6000x4000) cases (12 of 36). */
  readonly large?: boolean;
  /** A low side light: the shade is nearly twice as long as the thing is wide, widens and runs out softly, often over the photo's edge. */
  readonly long?: boolean;
  /** True for the overlap cases (moves half the thing's own width). */
  readonly overlap?: boolean;
}

type Extra = Partial<Pick<MoveCase, 'scale' | 'large' | 'lightDir' | 'long'>>;

function makeCase(
  half: MoveHalf,
  photo: string,
  surface: SurfaceKind,
  ground: GroundKind,
  light: LightKind,
  mount: MountKind,
  thing: MoveThingKind,
  from: readonly [number, number],
  to: readonly [number, number] | 'overlap-right' | 'overlap-left',
  share: number,
  extra: Extra = {},
): MoveCase {
  return {
    half,
    photo,
    surface,
    ground,
    light,
    lightDir: extra.lightDir ?? 1,
    mount,
    thing,
    from,
    to,
    share,
    ...(extra.scale !== undefined ? { scale: extra.scale } : {}),
    ...(extra.large ? { large: true } : {}),
    ...(extra.long ? { long: true } : {}),
    ...(typeof to === 'string' ? { overlap: true } : {}),
  };
}

/**
 * 36 cases (18 work, 18 count):
 * - 12 table, 12 wall, 12 floor (6 each per half)
 * - 18 even ground, 18 patterned ground (9 each per half)
 * - 18 side light, 18 overhead light (9 each per half)
 * - 24 standing, 12 hanging (12 + 6 per half)
 * - 12 at 24 megapixels (6 per half)
 * - 6 overlapping moves by half the thing's width (3 per half)
 * - 8 scaled moves (4 per half: smaller and bigger)
 */
export const MOVE_CASES: readonly MoveCase[] = [
  // ── WORK HALF (0..17): photos {brunch, bath-bottle, cat-bowl, blue-candle, desk-lamp2, desk-lamp3, portrait-curls, cat-basket, floor-backpack, candle-fur}
  // ── WORK things: {mug, shoe, flask, sign}

  // Work — Table (6: 3 patterned, 3 even; 2 large; 1 overlap; 2 scaled; 3 side, 3 above)
  makeCase('work', 'brunch', 'table', 'patterned', 'side', 'stand', 'mug', [0.18, 0.34], [0.18, 0.68], 0.03, { lightDir: 1 }),
  makeCase('work', 'brunch', 'table', 'patterned', 'above', 'stand', 'mug', [0.14, 0.56], 'overlap-right', 0.032, { large: true }),
  makeCase('work', 'desk-lamp', 'table', 'patterned', 'above', 'stand', 'flask', [0.38, 0.82], [0.64, 0.82], 0.018, { scale: 0.82 }),
  makeCase('work', 'cat-bowl', 'table', 'even', 'side', 'stand', 'mug', [0.24, 0.80], [0.68, 0.80], 0.025, { lightDir: 1 }),
  makeCase('work', 'cat-bowl', 'table', 'even', 'above', 'stand', 'shoe', [0.26, 0.82], [0.70, 0.80], 0.022, { large: true, scale: 1.22 }),
  makeCase('work', 'blue-candle', 'table', 'even', 'side', 'stand', 'flask', [0.16, 0.68], [0.82, 0.68], 0.022, { lightDir: 1 }),

  // Work — Wall (6: 3 even, 3 patterned; 2 large; 1 overlap; 2 scaled; 3 side, 3 above; all hanging)
  makeCase('work', 'desk-lamp2', 'wall', 'even', 'side', 'hang', 'sign', [0.64, 0.28], [0.86, 0.28], 0.02, { lightDir: 1 }),
  makeCase('work', 'portrait-curls', 'wall', 'even', 'above', 'hang', 'sign', [0.14, 0.38], 'overlap-right', 0.024, { large: true }),
  makeCase('work', 'desk-lamp3', 'wall', 'even', 'side', 'hang', 'mug', [0.64, 0.30], [0.86, 0.30], 0.02, { lightDir: -1, scale: 0.8 }),
  makeCase('work', 'cat-basket', 'wall', 'patterned', 'above', 'hang', 'sign', [0.24, 0.20], [0.74, 0.20], 0.022),
  makeCase('work', 'cat-bowl', 'wall', 'patterned', 'side', 'hang', 'sign', [0.24, 0.18], [0.72, 0.18], 0.022, { large: true, lightDir: 1 }),
  makeCase('work', 'cat-basket', 'wall', 'patterned', 'above', 'hang', 'flask', [0.22, 0.16], [0.78, 0.16], 0.014, { scale: 1.2 }),

  // Work — Floor (6: 3 even, 3 patterned; 2 large; 1 overlap; 3 side, 3 above; all standing)
  makeCase('work', 'floor-backpack', 'floor', 'even', 'side', 'stand', 'shoe', [0.22, 0.78], [0.74, 0.78], 0.028, { lightDir: 1 }),
  makeCase('work', 'floor-backpack', 'floor', 'even', 'above', 'stand', 'mug', [0.74, 0.56], [0.84, 0.76], 0.025, { large: true }),
  makeCase('work', 'floor-backpack', 'floor', 'even', 'side', 'stand', 'flask', [0.25, 0.68], 'overlap-left', 0.022, { lightDir: -1 }),
  makeCase('work', 'cat-basket', 'floor', 'patterned', 'side', 'stand', 'mug', [0.24, 0.85], [0.74, 0.85], 0.022, { lightDir: 1 }),
  makeCase('work', 'candle-fur', 'floor', 'patterned', 'above', 'stand', 'shoe', [0.72, 0.30], [0.72, 0.74], 0.03, { large: true }),
  makeCase('work', 'candle-fur', 'floor', 'patterned', 'above', 'stand', 'mug', [0.70, 0.30], [0.74, 0.74], 0.028),

  // ── COUNT HALF (18..35): photos {mug-spoon, watch-desk, dark-headphones, cat-candle, cat-lamp, green-sofa, beach-dog, seaside-1960s, box-sneakers, city-rain}
  // ── COUNT things: {cup, bag, vase, frame}

  // Count — Table (6: 3 patterned, 3 even; 2 large; 1 overlap; 2 scaled; 3 side, 3 above)
  makeCase('count', 'mug-spoon', 'table', 'patterned', 'side', 'stand', 'cup', [0.18, 0.72], [0.80, 0.68], 0.025, { lightDir: 1 }),
  makeCase('count', 'watch-desk', 'table', 'patterned', 'above', 'stand', 'cup', [0.15, 0.62], 'overlap-right', 0.028, { large: true }),
  makeCase('count', 'dark-headphones', 'table', 'patterned', 'above', 'stand', 'vase', [0.16, 0.54], [0.84, 0.54], 0.024, { scale: 0.82 }),
  makeCase('count', 'cat-candle', 'table', 'even', 'side', 'stand', 'cup', [0.24, 0.84], [0.74, 0.84], 0.022, { lightDir: 1 }),
  makeCase('count', 'cat-candle', 'table', 'even', 'above', 'stand', 'bag', [0.22, 0.85], [0.76, 0.85], 0.019, { large: true, scale: 1.22 }),
  makeCase('count', 'cat-lamp', 'table', 'even', 'side', 'stand', 'vase', [0.16, 0.78], [0.84, 0.78], 0.022, { lightDir: -1 }),

  // Count — Wall (6: 3 even, 3 patterned; 2 large; 1 overlap; 2 scaled; 3 side, 3 above; all hanging)
  makeCase('count', 'green-sofa', 'wall', 'even', 'side', 'hang', 'frame', [0.28, 0.26], [0.74, 0.22], 0.016, { lightDir: 1 }),
  makeCase('count', 'cat-lamp', 'wall', 'even', 'above', 'hang', 'frame', [0.36, 0.18], 'overlap-right', 0.024, { large: true }),
  makeCase('count', 'green-sofa', 'wall', 'even', 'side', 'hang', 'cup', [0.28, 0.26], [0.73, 0.22], 0.015, { lightDir: -1, scale: 0.8 }),
  makeCase('count', 'cat-candle', 'wall', 'patterned', 'above', 'hang', 'frame', [0.26, 0.19], [0.74, 0.19], 0.022),
  makeCase('count', 'cat-candle', 'wall', 'patterned', 'side', 'hang', 'frame', [0.26, 0.19], [0.74, 0.19], 0.022, { large: true, lightDir: 1 }),
  makeCase('count', 'dark-headphones', 'wall', 'patterned', 'above', 'hang', 'bag', [0.16, 0.44], [0.84, 0.44], 0.02, { scale: 1.2 }),

  // Count — Floor (6: 3 even, 3 patterned; 2 large; 1 overlap; 3 side, 3 above; all standing)
  makeCase('count', 'beach-dog', 'floor', 'even', 'side', 'stand', 'bag', [0.22, 0.84], [0.76, 0.84], 0.028, { lightDir: 1 }),
  makeCase('count', 'beach-dog', 'floor', 'even', 'above', 'stand', 'cup', [0.24, 0.84], [0.74, 0.84], 0.025, { large: true }),
  makeCase('count', 'seaside-1960s', 'floor', 'even', 'side', 'stand', 'vase', [0.26, 0.84], 'overlap-left', 0.02, { lightDir: -1 }),
  makeCase('count', 'box-sneakers', 'floor', 'patterned', 'side', 'stand', 'cup', [0.15, 0.74], [0.84, 0.74], 0.024, { lightDir: 1 }),
  makeCase('count', 'city-rain', 'floor', 'patterned', 'above', 'stand', 'bag', [0.16, 0.84], [0.42, 0.84], 0.024, { large: true }),
  makeCase('count', 'box-sneakers', 'floor', 'patterned', 'above', 'stand', 'vase', [0.15, 0.72], [0.84, 0.72], 0.022),

  // ── COUNT 2 (36..51), even ground
  makeCase('count 2', 'linen-lamp', 'wall', 'even', 'side', 'hang', 'sign', [0.15, 0.30], [0.85, 0.30], 0.018, { lightDir: 1 }),
  makeCase('count 2', 'portrait-day', 'wall', 'even', 'side', 'hang', 'frame', [0.20, 0.28], [0.20, 0.72], 0.022, { large: true, lightDir: -1 }),
  makeCase('count 2', 'cat-mug', 'wall', 'even', 'above', 'hang', 'bag', [0.22, 0.14], [0.72, 0.14], 0.013),
  makeCase('count 2', 'cat-vase', 'table', 'even', 'side', 'stand', 'shoe', [0.19, 0.80], [0.60, 0.93], 0.014, { lightDir: -1, long: true }),
  makeCase('count 2', 'coral-shoe', 'table', 'even', 'side', 'stand', 'flask', [0.13, 0.48], [0.80, 0.80], 0.018, { large: true, lightDir: -1, long: true }),
  makeCase('count 2', 'cat-sneaker', 'floor', 'even', 'above', 'stand', 'mug', [0.20, 0.88], [0.76, 0.90], 0.018),
  makeCase('count 2', 'navy-backpack', 'floor', 'even', 'side', 'stand', 'mug', [0.17, 0.72], [0.86, 0.72], 0.024, { lightDir: -1, long: true }),
  makeCase('count 2', 'knit-sneaker', 'table', 'even', 'side', 'stand', 'cup', [0.12, 0.30], [0.28, 0.26], 0.014, { lightDir: 1, long: true }),

  // ── COUNT 2, patterned ground
  makeCase('count 2', 'candle-amber', 'floor', 'patterned', 'above', 'stand', 'mug', [0.20, 0.76], [0.34, 0.60], 0.026),
  makeCase('count 2', 'green-mug', 'table', 'patterned', 'side', 'stand', 'flask', [0.30, 0.74], [0.80, 0.62], 0.016, { lightDir: 1 }),
  makeCase('count 2', 'new-sneaker', 'floor', 'patterned', 'above', 'stand', 'mug', [0.09, 0.84], [0.90, 0.88], 0.018),
  makeCase('count 2', 'sneaker', 'floor', 'patterned', 'side', 'stand', 'shoe', [0.24, 0.92], [0.74, 0.92], 0.014, { large: true, lightDir: 1 }),
  makeCase('count 2', 'cat-cushion', 'floor', 'patterned', 'side', 'stand', 'cup', [0.24, 0.90], [0.62, 0.90], 0.02, { lightDir: 1 }),
  makeCase('count 2', 'alpine-lake', 'floor', 'patterned', 'above', 'stand', 'bag', [0.20, 0.88], [0.74, 0.90], 0.016, { large: true }),
  makeCase('count 2', 'steel-bottle', 'wall', 'patterned', 'above', 'hang', 'sign', [0.24, 0.14], [0.74, 0.12], 0.022),
  makeCase('count 2', 'steel-bottle', 'floor', 'patterned', 'side', 'stand', 'cup', [0.17, 0.82], [0.80, 0.80], 0.02, { lightDir: 1 }),

  // ── COUNT 3 (52..67), even ground
  makeCase('count 3', 'clay-mug', 'table', 'even', 'side', 'stand', 'bag', [0.14, 0.82], [0.55, 0.90], 0.012, { lightDir: 1, long: true }),
  makeCase('count 3', 'clay-mug', 'wall', 'even', 'side', 'hang', 'flask', [0.15, 0.16], [0.72, 0.12], 0.012, { lightDir: -1 }),
  makeCase('count 3', 'ribbed-vase', 'wall', 'even', 'above', 'hang', 'frame', [0.17, 0.32], [0.83, 0.32], 0.014, { large: true }),
  makeCase('count 3', 'ribbed-vase', 'table', 'even', 'side', 'stand', 'mug', [0.17, 0.84], [0.46, 0.94], 0.012, { lightDir: -1, long: true }),
  makeCase('count 3', 'cream-headphones', 'wall', 'even', 'above', 'hang', 'sign', [0.26, 0.10], [0.72, 0.10], 0.014),
  makeCase('count 3', 'cream-headphones', 'table', 'even', 'side', 'stand', 'shoe', [0.28, 0.92], [0.72, 0.92], 0.014, { large: true, lightDir: 1 }),
  makeCase('count 3', 'cat-mug', 'table', 'even', 'side', 'stand', 'cup', [0.18, 0.92], [0.74, 0.93], 0.012, { lightDir: 1, long: true }),
  makeCase('count 3', 'navy-backpack', 'wall', 'even', 'side', 'hang', 'sign', [0.16, 0.26], [0.86, 0.26], 0.018, { lightDir: 1 }),

  // ── COUNT 3, patterned ground
  makeCase('count 3', 'bath-bottle', 'table', 'patterned', 'side', 'stand', 'flask', [0.20, 0.80], [0.84, 0.76], 0.016, { lightDir: 1 }),
  makeCase('count 3', 'bath-bottle', 'table', 'patterned', 'above', 'stand', 'shoe', [0.84, 0.76], [0.20, 0.80], 0.014, { large: true }),
  makeCase('count 3', 'watch-desk', 'table', 'patterned', 'side', 'stand', 'shoe', [0.82, 0.80], [0.18, 0.80], 0.018, { lightDir: -1 }),
  makeCase('count 3', 'mug-spoon', 'table', 'patterned', 'above', 'stand', 'bag', [0.66, 0.90], [0.28, 0.88], 0.012),
  makeCase('count 3', 'box-sneakers', 'floor', 'patterned', 'side', 'stand', 'flask', [0.14, 0.45], [0.88, 0.86], 0.014, { lightDir: -1 }),
  makeCase('count 3', 'new-sneaker', 'floor', 'patterned', 'side', 'stand', 'bag', [0.30, 0.91], [0.90, 0.88], 0.012, { large: true, lightDir: 1 }),
  makeCase('count 3', 'candle-amber', 'floor', 'patterned', 'side', 'stand', 'shoe', [0.90, 0.40], [0.30, 0.55], 0.016, { lightDir: 1 }),
  makeCase('count 3', 'dark-headphones', 'floor', 'patterned', 'above', 'stand', 'mug', [0.84, 0.22], [0.14, 0.80], 0.018),

  // ── COUNT 4 (68..87), sealed before movefloor: 16 patterned (wood, carpet, cloth, tiles, stone), 4 plain ground, 7 at 24 MP
  makeCase('count 4', 'desk-lamp2', 'table', 'patterned', 'side', 'stand', 'shoe', [0.16, 0.82], [0.84, 0.82], 0.016, { large: true, lightDir: 1 }),
  makeCase('count 4', 'desk-lamp3', 'table', 'patterned', 'side', 'stand', 'mug', [0.16, 0.82], [0.82, 0.82], 0.018, { lightDir: -1 }),
  makeCase('count 4', 'brunch', 'table', 'patterned', 'side', 'stand', 'flask', [0.16, 0.26], [0.18, 0.78], 0.018, { lightDir: 1 }),
  makeCase('count 4', 'desk-lamp', 'table', 'patterned', 'above', 'stand', 'cup', [0.14, 0.84], [0.84, 0.84], 0.016, { large: true }),
  makeCase('count 4', 'watch-desk', 'table', 'patterned', 'side', 'stand', 'mug', [0.16, 0.42], [0.16, 0.78], 0.018, { lightDir: 1 }),
  makeCase('count 4', 'box-sneakers', 'floor', 'patterned', 'side', 'stand', 'shoe', [0.14, 0.88], [0.86, 0.88], 0.015, { lightDir: 1 }),
  makeCase('count 4', 'sneaker', 'floor', 'patterned', 'above', 'stand', 'flask', [0.16, 0.90], [0.82, 0.90], 0.014, { large: true }),
  makeCase('count 4', 'new-sneaker', 'floor', 'patterned', 'side', 'stand', 'cup', [0.14, 0.91], [0.86, 0.91], 0.011, { lightDir: -1 }),
  makeCase('count 4', 'candle-amber', 'floor', 'patterned', 'above', 'stand', 'vase', [0.16, 0.76], [0.86, 0.74], 0.018),
  makeCase('count 4', 'dark-headphones', 'table', 'patterned', 'side', 'stand', 'shoe', [0.16, 0.34], [0.84, 0.34], 0.018, { lightDir: 1 }),
  makeCase('count 4', 'dark-headphones', 'table', 'patterned', 'above', 'stand', 'flask', [0.16, 0.74], [0.84, 0.74], 0.018, { large: true }),
  makeCase('count 4', 'cat-cushion', 'floor', 'patterned', 'above', 'stand', 'mug', [0.22, 0.90], [0.76, 0.90], 0.014),
  makeCase('count 4', 'bath-bottle', 'table', 'patterned', 'side', 'stand', 'mug', [0.16, 0.84], [0.82, 0.80], 0.015, { lightDir: 1 }),
  makeCase('count 4', 'old-print', 'floor', 'patterned', 'side', 'stand', 'shoe', [0.18, 0.82], [0.82, 0.82], 0.018, { large: true, lightDir: -1 }),
  makeCase('count 4', 'cat-basket', 'wall', 'patterned', 'side', 'hang', 'frame', [0.22, 0.16], [0.78, 0.16], 0.018, { lightDir: 1 }),
  makeCase('count 4', 'city-rain', 'floor', 'patterned', 'above', 'stand', 'flask', [0.20, 0.84], [0.80, 0.84], 0.016, { large: true }),
  makeCase('count 4', 'linen-lamp', 'table', 'even', 'side', 'stand', 'shoe', [0.16, 0.80], [0.84, 0.80], 0.014, { lightDir: 1 }),
  makeCase('count 4', 'coral-shoe', 'table', 'even', 'side', 'stand', 'mug', [0.16, 0.80], [0.84, 0.80], 0.018, { large: true, lightDir: -1 }),
  makeCase('count 4', 'cat-lamp', 'wall', 'even', 'above', 'hang', 'sign', [0.18, 0.24], [0.82, 0.24], 0.014),
  makeCase('count 4', 'cat-vase', 'wall', 'even', 'side', 'hang', 'flask', [0.18, 0.24], [0.82, 0.24], 0.014, { lightDir: 1 }),
];
