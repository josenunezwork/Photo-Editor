/**
 * The 40 cases of `panorama.ts`: 20 for work, 20 only counted at the end, with completely disjoint film photos.
 * Covers 2 to 6 views, 24 to 50 mm lenses (with and without EXIF), 25 to 45 % overlap, camera tilt/roll up to 3 deg,
 * exposure up to 0.7 stops apart, white balance up to 600 K apart, lens vignetting, sensor noise, upright and landscape
 * views, moving objects in the overlap, two-row grids, low-texture walls/skies, and 4 sets with an unrelated photo.
 */

export type Half = 'work' | 'count' | 'new' | 'count 2';
export type Kind = 'narrow' | 'wide' | 'moving' | 'two rows' | 'plain' | 'stranger' | 'dim' | 'lines';
export type Orientation = 'landscape' | 'upright';

export interface PanoramaCase {
  readonly id: string;
  readonly half: Half;
  readonly kind: Kind;
  /** Source film photo name (without `.jpg`), disjoint between `work` and `count`. */
  readonly photo: string;
  /** Grid dimensions: `rows = 1` for single-row panoramas, `rows = 2` for two-row mosaics. */
  readonly rows: 1 | 2;
  readonly cols: number;
  readonly orientation: Orientation;
  /** 35mm-equivalent focal length in mm (24..50). */
  readonly focalMm: number;
  /** Whether the synthetic JPEG carries EXIF `FocalLengthIn35mmFilm`. */
  readonly withExif: boolean;
  /** Target horizontal overlap fraction between adjacent views (0.25..0.45). */
  readonly overlap: number;
  /** Vertical overlap fraction for two-row grids (0.28..0.40). */
  readonly rowOverlap?: number;
  /** Uniform horizon roll applied to all views (degrees, -3..+3). */
  readonly baseRollDeg: number;
  /** Per-view random roll/pitch jitter amplitude (degrees, keeping total |roll| <= 3). */
  readonly jitterDeg: number;
  /** Total exposure spread across views in stops (<= 0.7). */
  readonly exposureStops: number;
  /** Total white-balance spread across views in Kelvin (<= 600). */
  readonly wbSpreadK: number;
  /** Linear corner darkening `1 - vignette * r^2` at corners (0.10..0.26). */
  readonly vignette: number;
  /** Per-channel sRGB Gaussian noise std in [0..1] (0.005..0.014). */
  readonly noise: number;
  /** True for large cases (~24 MP stitched panorama or 24 MP views). */
  readonly large: boolean;
  /** Shuffle input file order before handing them to the window. */
  readonly shuffle: boolean;
  /** Optional vertical bias on the source photo (-0.18 = upper sky/wall strip, 0 = centered). */
  readonly bandBiasY?: number;
  /** For `moving`: film photo from the same half used to cut a moving object into an overlap. */
  readonly moverPhoto?: string;
  /** For `stranger`: unrelated film photo from the same half mixed into the input set. */
  readonly strangerPhoto?: string;
  /** Optional global exposure offset in stops (e.g. -1.4 for dim rooms). */
  readonly dimStops?: number;
  /** Deterministic seed for view jitter, exposure/WB variation, noise, and order shuffle. */
  readonly seed: number;
}

/**
 * Dedicated 6-view x 24 MP (6000x4000 each) benchmark case requested by the spec
 * ("Time for six views of 24 megapixels before and after; the window must stay awake").
 */
export const BENCH_6X24MP_CASE: PanoramaCase = {
  id: 'bench-6x24mp',
  half: 'work',
  kind: 'wide',
  photo: 'city-rain',
  rows: 1,
  cols: 6,
  orientation: 'upright',
  focalMm: 35,
  withExif: true,
  overlap: 0.36,
  baseRollDeg: 1.4,
  jitterDeg: 1.2,
  exposureStops: 0.55,
  wbSpreadK: 420,
  vignette: 0.18,
  noise: 0.008,
  large: true,
  shuffle: true,
  seed: 9001,
};

export function panoramaCases(): readonly PanoramaCase[] {
  return [
    // ── WORK HALF (20 cases; photos never appear in `count`) ────────────────
    // Narrow (4): 2–3 views, 35–50 mm
    {
      id: 'w01-narrow-2v-50mm', half: 'work', kind: 'narrow', photo: 'city-rain',
      rows: 1, cols: 2, orientation: 'landscape', focalMm: 50, withExif: true,
      overlap: 0.35, baseRollDeg: 2.2, jitterDeg: 0.8, exposureStops: 0.55, wbSpreadK: 450,
      vignette: 0.18, noise: 0.008, large: true, shuffle: false, seed: 101,
    },
    {
      id: 'w02-narrow-3v-40mm', half: 'work', kind: 'narrow', photo: 'brunch',
      rows: 1, cols: 3, orientation: 'upright', focalMm: 40, withExif: false,
      overlap: 0.30, baseRollDeg: -1.8, jitterDeg: 1.0, exposureStops: 0.65, wbSpreadK: 520,
      vignette: 0.22, noise: 0.010, large: false, shuffle: true, seed: 102,
    },
    {
      id: 'w03-narrow-2v-35mm', half: 'work', kind: 'narrow', photo: 'desk-lamp',
      rows: 1, cols: 2, orientation: 'upright', focalMm: 35, withExif: true,
      overlap: 0.26, baseRollDeg: 0.4, jitterDeg: 2.2, exposureStops: 0.45, wbSpreadK: 360,
      vignette: 0.16, noise: 0.009, large: false, shuffle: false, seed: 103,
    },
    {
      id: 'w04-narrow-3v-45mm', half: 'work', kind: 'narrow', photo: 'box-sneakers',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 45, withExif: false,
      overlap: 0.40, baseRollDeg: -2.4, jitterDeg: 0.6, exposureStops: 0.60, wbSpreadK: 580,
      vignette: 0.20, noise: 0.011, large: true, shuffle: true, seed: 104,
    },

    // Wide (5): 4–6 views, 24–35 mm
    {
      id: 'w05-wide-4v-28mm', half: 'work', kind: 'wide', photo: 'old-print',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 28, withExif: true,
      overlap: 0.34, baseRollDeg: 2.5, jitterDeg: 0.5, exposureStops: 0.68, wbSpreadK: 560,
      vignette: 0.24, noise: 0.009, large: true, shuffle: true, seed: 105,
    },
    {
      id: 'w06-wide-5v-24mm', half: 'work', kind: 'wide', photo: 'cat-cushion',
      rows: 1, cols: 5, orientation: 'upright', focalMm: 24, withExif: false,
      overlap: 0.36, baseRollDeg: -1.5, jitterDeg: 1.4, exposureStops: 0.50, wbSpreadK: 420,
      vignette: 0.25, noise: 0.010, large: false, shuffle: true, seed: 106,
    },
    {
      id: 'w07-wide-6v-35mm', half: 'work', kind: 'wide', photo: 'sneaker',
      rows: 1, cols: 6, orientation: 'upright', focalMm: 35, withExif: true,
      overlap: 0.42, baseRollDeg: 1.8, jitterDeg: 1.1, exposureStops: 0.70, wbSpreadK: 600,
      vignette: 0.20, noise: 0.008, large: true, shuffle: true, seed: 107,
    },
    {
      id: 'w08-wide-4v-24mm-land', half: 'work', kind: 'wide', photo: 'portrait-curls',
      rows: 1, cols: 4, orientation: 'landscape', focalMm: 24, withExif: true,
      overlap: 0.44, baseRollDeg: -2.0, jitterDeg: 0.9, exposureStops: 0.48, wbSpreadK: 380,
      vignette: 0.22, noise: 0.007, large: false, shuffle: false, seed: 108,
    },
    {
      id: 'w09-wide-5v-32mm', half: 'work', kind: 'wide', photo: 'dark-headphones',
      rows: 1, cols: 5, orientation: 'upright', focalMm: 32, withExif: false,
      overlap: 0.28, baseRollDeg: 0.6, jitterDeg: 2.1, exposureStops: 0.62, wbSpreadK: 500,
      vignette: 0.19, noise: 0.012, large: false, shuffle: true, seed: 109,
    },

    // Moving object in overlap (3)
    {
      id: 'w10-moving-3v-35mm', half: 'work', kind: 'moving', photo: 'new-sneaker',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.38, baseRollDeg: 1.0, jitterDeg: 1.2, exposureStops: 0.45, wbSpreadK: 320,
      vignette: 0.16, noise: 0.008, large: false, shuffle: false, moverPhoto: 'coral-shoe', seed: 110,
    },
    {
      id: 'w11-moving-4v-28mm', half: 'work', kind: 'moving', photo: 'desk-lamp3',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 28, withExif: true,
      overlap: 0.35, baseRollDeg: -1.4, jitterDeg: 1.0, exposureStops: 0.58, wbSpreadK: 460,
      vignette: 0.18, noise: 0.009, large: true, shuffle: true, moverPhoto: 'knit-sneaker', seed: 111,
    },
    {
      id: 'w12-moving-3v-50mm', half: 'work', kind: 'moving', photo: 'cat-basket',
      rows: 1, cols: 3, orientation: 'upright', focalMm: 50, withExif: false,
      overlap: 0.42, baseRollDeg: 0.8, jitterDeg: 1.5, exposureStops: 0.38, wbSpreadK: 280,
      vignette: 0.15, noise: 0.007, large: false, shuffle: false, moverPhoto: 'candle-amber', seed: 112,
    },

    // Two rows (3): 2x2 and 2x3 grids
    {
      id: 'w13-tworows-2x2-35mm', half: 'work', kind: 'two rows', photo: 'skin/man-dark-skin',
      rows: 2, cols: 2, orientation: 'upright', focalMm: 35, withExif: true,
      overlap: 0.36, rowOverlap: 0.36, baseRollDeg: 1.2, jitterDeg: 1.2, exposureStops: 0.50, wbSpreadK: 400,
      vignette: 0.18, noise: 0.008, large: true, shuffle: true, seed: 113,
    },
    {
      id: 'w14-tworows-2x3-40mm', half: 'work', kind: 'two rows', photo: 'coral-shoe',
      rows: 2, cols: 3, orientation: 'landscape', focalMm: 40, withExif: true,
      overlap: 0.35, rowOverlap: 0.34, baseRollDeg: -1.6, jitterDeg: 1.0, exposureStops: 0.55, wbSpreadK: 440,
      vignette: 0.20, noise: 0.009, large: false, shuffle: true, seed: 114,
    },
    {
      id: 'w15-tworows-2x2-28mm', half: 'work', kind: 'two rows', photo: 'cat-sneaker',
      rows: 2, cols: 2, orientation: 'landscape', focalMm: 28, withExif: false,
      overlap: 0.38, rowOverlap: 0.38, baseRollDeg: 0.5, jitterDeg: 1.8, exposureStops: 0.42, wbSpreadK: 350,
      vignette: 0.22, noise: 0.010, large: false, shuffle: false, seed: 115,
    },

    // Plain / low-texture wall & sky (3)
    {
      id: 'w16-plain-sky-3v', half: 'work', kind: 'plain', photo: 'beach-dog',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.34, baseRollDeg: 1.6, jitterDeg: 1.0, exposureStops: 0.52, wbSpreadK: 480,
      vignette: 0.22, noise: 0.009, large: true, shuffle: false, bandBiasY: -0.14, seed: 116,
    },
    {
      id: 'w17-plain-wall-3v', half: 'work', kind: 'plain', photo: 'desk-lamp2',
      rows: 1, cols: 3, orientation: 'upright', focalMm: 40, withExif: true,
      overlap: 0.32, baseRollDeg: -1.2, jitterDeg: 1.2, exposureStops: 0.60, wbSpreadK: 500,
      vignette: 0.20, noise: 0.010, large: false, shuffle: true, bandBiasY: -0.08, seed: 117,
    },
    {
      id: 'w18-plain-backdrop-2v', half: 'work', kind: 'plain', photo: 'blue-candle',
      rows: 1, cols: 2, orientation: 'landscape', focalMm: 45, withExif: false,
      overlap: 0.38, baseRollDeg: 1.0, jitterDeg: 1.0, exposureStops: 0.40, wbSpreadK: 360,
      vignette: 0.16, noise: 0.008, large: false, shuffle: false, bandBiasY: -0.05, seed: 118,
    },

    // Stranger / one photo does not belong (2)
    {
      id: 'w19-stranger-4plus1', half: 'work', kind: 'stranger', photo: 'cat-lamp',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 35, withExif: true,
      overlap: 0.34, baseRollDeg: 1.5, jitterDeg: 1.0, exposureStops: 0.45, wbSpreadK: 340,
      vignette: 0.16, noise: 0.008, large: false, shuffle: true, strangerPhoto: 'bath-bottle', seed: 119,
    },
    {
      id: 'w20-stranger-3plus1', half: 'work', kind: 'stranger', photo: 'knit-sneaker',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 32, withExif: false,
      overlap: 0.36, baseRollDeg: -1.2, jitterDeg: 1.1, exposureStops: 0.50, wbSpreadK: 400,
      vignette: 0.18, noise: 0.009, large: false, shuffle: true, strangerPhoto: 'candle-amber', seed: 120,
    },

    // ── COUNT HALF (20 cases; photos completely disjoint from `work`) ───────
    // Narrow (4): 2–3 views, 35–50 mm
    {
      id: 'c01-narrow-2v-50mm', half: 'count', kind: 'narrow', photo: 'alpine-lake',
      rows: 1, cols: 2, orientation: 'landscape', focalMm: 50, withExif: true,
      overlap: 0.36, baseRollDeg: -2.1, jitterDeg: 0.8, exposureStops: 0.52, wbSpreadK: 460,
      vignette: 0.18, noise: 0.008, large: true, shuffle: false, seed: 201,
    },
    {
      id: 'c02-narrow-3v-40mm', half: 'count', kind: 'narrow', photo: 'green-sofa',
      rows: 1, cols: 3, orientation: 'upright', focalMm: 40, withExif: false,
      overlap: 0.31, baseRollDeg: 1.9, jitterDeg: 0.9, exposureStops: 0.64, wbSpreadK: 500,
      vignette: 0.21, noise: 0.010, large: false, shuffle: true, seed: 202,
    },
    {
      id: 'c03-narrow-2v-35mm', half: 'count', kind: 'narrow', photo: 'floor-backpack',
      rows: 1, cols: 2, orientation: 'upright', focalMm: 35, withExif: true,
      overlap: 0.25, baseRollDeg: -0.5, jitterDeg: 2.1, exposureStops: 0.44, wbSpreadK: 340,
      vignette: 0.16, noise: 0.009, large: false, shuffle: false, seed: 203,
    },
    {
      id: 'c04-narrow-3v-45mm', half: 'count', kind: 'narrow', photo: 'watch-desk',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 45, withExif: false,
      overlap: 0.41, baseRollDeg: 2.3, jitterDeg: 0.6, exposureStops: 0.58, wbSpreadK: 560,
      vignette: 0.20, noise: 0.011, large: true, shuffle: true, seed: 204,
    },

    // Wide (5): 4–6 views, 24–35 mm
    {
      id: 'c05-wide-4v-28mm', half: 'count', kind: 'wide', photo: 'portrait-day',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 28, withExif: true,
      overlap: 0.33, baseRollDeg: -2.4, jitterDeg: 0.5, exposureStops: 0.66, wbSpreadK: 540,
      vignette: 0.23, noise: 0.009, large: true, shuffle: true, seed: 205,
    },
    {
      id: 'c06-wide-5v-24mm', half: 'count', kind: 'wide', photo: 'skin/woman-dark-skin',
      rows: 1, cols: 5, orientation: 'upright', focalMm: 24, withExif: false,
      overlap: 0.37, baseRollDeg: 1.6, jitterDeg: 1.3, exposureStops: 0.48, wbSpreadK: 410,
      vignette: 0.24, noise: 0.010, large: false, shuffle: true, seed: 206,
    },
    {
      id: 'c07-wide-6v-35mm', half: 'count', kind: 'wide', photo: 'mug-spoon',
      rows: 1, cols: 6, orientation: 'upright', focalMm: 35, withExif: true,
      overlap: 0.43, baseRollDeg: -1.7, jitterDeg: 1.1, exposureStops: 0.68, wbSpreadK: 590,
      vignette: 0.20, noise: 0.008, large: true, shuffle: true, seed: 207,
    },
    {
      id: 'c08-wide-4v-24mm-land', half: 'count', kind: 'wide', photo: 'candle-fur',
      rows: 1, cols: 4, orientation: 'landscape', focalMm: 24, withExif: true,
      overlap: 0.44, baseRollDeg: 2.0, jitterDeg: 0.9, exposureStops: 0.46, wbSpreadK: 390,
      vignette: 0.22, noise: 0.007, large: false, shuffle: false, seed: 208,
    },
    {
      id: 'c09-wide-5v-32mm', half: 'count', kind: 'wide', photo: 'navy-backpack',
      rows: 1, cols: 5, orientation: 'upright', focalMm: 32, withExif: false,
      overlap: 0.29, baseRollDeg: -0.7, jitterDeg: 2.0, exposureStops: 0.60, wbSpreadK: 490,
      vignette: 0.19, noise: 0.012, large: false, shuffle: true, seed: 209,
    },

    // Moving object in overlap (3)
    {
      id: 'c10-moving-3v-35mm', half: 'count', kind: 'moving', photo: 'green-mug',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.38, baseRollDeg: -1.1, jitterDeg: 1.2, exposureStops: 0.46, wbSpreadK: 330,
      vignette: 0.16, noise: 0.008, large: false, shuffle: false, moverPhoto: 'steel-bottle', seed: 210,
    },
    {
      id: 'c11-moving-4v-28mm', half: 'count', kind: 'moving', photo: 'cat-bowl',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 28, withExif: true,
      overlap: 0.35, baseRollDeg: 1.3, jitterDeg: 1.1, exposureStops: 0.56, wbSpreadK: 450,
      vignette: 0.18, noise: 0.009, large: true, shuffle: true, moverPhoto: 'linen-lamp', seed: 211,
    },
    {
      id: 'c12-moving-3v-50mm', half: 'count', kind: 'moving', photo: 'cat-candle',
      rows: 1, cols: 3, orientation: 'upright', focalMm: 50, withExif: false,
      overlap: 0.42, baseRollDeg: -0.9, jitterDeg: 1.4, exposureStops: 0.36, wbSpreadK: 290,
      vignette: 0.15, noise: 0.007, large: false, shuffle: false, moverPhoto: 'clay-mug', seed: 212,
    },

    // Two rows (3): 2x2 and 2x3 grids
    {
      id: 'c13-tworows-2x2-35mm', half: 'count', kind: 'two rows', photo: 'skin/freckles-fair-skin',
      rows: 2, cols: 2, orientation: 'upright', focalMm: 35, withExif: true,
      overlap: 0.36, rowOverlap: 0.36, baseRollDeg: -1.3, jitterDeg: 1.2, exposureStops: 0.48, wbSpreadK: 390,
      vignette: 0.18, noise: 0.008, large: true, shuffle: true, seed: 213,
    },
    {
      id: 'c14-tworows-2x3-40mm', half: 'count', kind: 'two rows', photo: 'cat-mug',
      rows: 2, cols: 3, orientation: 'landscape', focalMm: 40, withExif: true,
      overlap: 0.35, rowOverlap: 0.34, baseRollDeg: 1.5, jitterDeg: 1.0, exposureStops: 0.54, wbSpreadK: 430,
      vignette: 0.20, noise: 0.009, large: false, shuffle: true, seed: 214,
    },
    {
      id: 'c15-tworows-2x2-28mm', half: 'count', kind: 'two rows', photo: 'linen-lamp',
      rows: 2, cols: 2, orientation: 'landscape', focalMm: 28, withExif: false,
      overlap: 0.38, rowOverlap: 0.38, baseRollDeg: -0.6, jitterDeg: 1.7, exposureStops: 0.44, wbSpreadK: 360,
      vignette: 0.21, noise: 0.010, large: false, shuffle: false, seed: 215,
    },

    // Plain / low-texture wall & sky (3)
    {
      id: 'c16-plain-sky-3v', half: 'count', kind: 'plain', photo: 'seaside-1960s',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.34, baseRollDeg: -1.5, jitterDeg: 1.0, exposureStops: 0.50, wbSpreadK: 470,
      vignette: 0.21, noise: 0.009, large: true, shuffle: false, bandBiasY: -0.14, seed: 216,
    },
    {
      id: 'c17-plain-wall-3v', half: 'count', kind: 'plain', photo: 'cat-vase',
      rows: 1, cols: 3, orientation: 'upright', focalMm: 40, withExif: true,
      overlap: 0.33, baseRollDeg: 1.2, jitterDeg: 1.2, exposureStops: 0.58, wbSpreadK: 490,
      vignette: 0.20, noise: 0.010, large: false, shuffle: true, bandBiasY: -0.06, seed: 217,
    },
    {
      id: 'c18-plain-backdrop-2v', half: 'count', kind: 'plain', photo: 'ribbed-vase',
      rows: 1, cols: 2, orientation: 'upright', focalMm: 45, withExif: false,
      overlap: 0.38, baseRollDeg: -1.1, jitterDeg: 1.0, exposureStops: 0.42, wbSpreadK: 350,
      vignette: 0.16, noise: 0.008, large: false, shuffle: false, bandBiasY: -0.04, seed: 218,
    },

    // Stranger / one photo does not belong (2)
    {
      id: 'c19-stranger-4plus1', half: 'count', kind: 'stranger', photo: 'steel-bottle',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 35, withExif: true,
      overlap: 0.34, baseRollDeg: -1.4, jitterDeg: 1.0, exposureStops: 0.46, wbSpreadK: 350,
      vignette: 0.16, noise: 0.008, large: false, shuffle: true, strangerPhoto: 'cream-headphones', seed: 219,
    },
    {
      id: 'c20-stranger-3plus1', half: 'count', kind: 'stranger', photo: 'clay-mug',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 32, withExif: false,
      overlap: 0.36, baseRollDeg: 1.3, jitterDeg: 1.1, exposureStops: 0.50, wbSpreadK: 410,
      vignette: 0.18, noise: 0.009, large: false, shuffle: true, strangerPhoto: 'cream-headphones', seed: 220,
    },

    // ── NEW BLIND HALF (16 fresh sets: 2 two-view, 2 dim rooms, 2 walking, 3 wide, 2 two-row, 3 plain, 2 stranger) ─
    {
      id: 'n01-two-50mm-land', half: 'new', kind: 'narrow', photo: 'bath-bottle',
      rows: 1, cols: 2, orientation: 'landscape', focalMm: 50, withExif: true,
      overlap: 0.35, baseRollDeg: 2.0, jitterDeg: 0.7, exposureStops: 0.50, wbSpreadK: 420,
      vignette: 0.18, noise: 0.008, large: false, shuffle: false, seed: 301,
    },
    {
      id: 'n02-two-35mm-upright', half: 'new', kind: 'narrow', photo: 'cream-headphones',
      rows: 1, cols: 2, orientation: 'upright', focalMm: 35, withExif: false,
      overlap: 0.34, baseRollDeg: -1.8, jitterDeg: 0.9, exposureStops: 0.48, wbSpreadK: 380,
      vignette: 0.16, noise: 0.009, large: false, shuffle: true, seed: 302,
    },
    {
      id: 'n03-dim-room-3v-35mm', half: 'new', kind: 'dim', photo: 'candle-amber',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.36, baseRollDeg: 1.3, jitterDeg: 1.0, exposureStops: 0.62, wbSpreadK: 540,
      vignette: 0.22, noise: 0.022, large: false, shuffle: true, dimStops: -1.4, seed: 303,
    },
    {
      id: 'n04-dim-room-4v-28mm', half: 'new', kind: 'dim', photo: 'desk-lamp',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 28, withExif: false,
      overlap: 0.35, baseRollDeg: -1.5, jitterDeg: 1.1, exposureStops: 0.58, wbSpreadK: 560,
      vignette: 0.24, noise: 0.024, large: false, shuffle: true, dimStops: -1.5, seed: 304,
    },
    {
      id: 'n05-walking-3v-35mm', half: 'new', kind: 'moving', photo: 'alpine-lake',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.38, baseRollDeg: 1.1, jitterDeg: 1.0, exposureStops: 0.48, wbSpreadK: 360,
      vignette: 0.18, noise: 0.008, large: false, shuffle: false, moverPhoto: 'portrait-day', seed: 305,
    },
    {
      id: 'n06-walking-4v-28mm', half: 'new', kind: 'moving', photo: 'city-rain',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 28, withExif: true,
      overlap: 0.36, baseRollDeg: -1.2, jitterDeg: 1.0, exposureStops: 0.56, wbSpreadK: 440,
      vignette: 0.20, noise: 0.009, large: true, shuffle: true, moverPhoto: 'portrait-curls', seed: 306,
    },
    {
      id: 'n07-wide-4v-24mm', half: 'new', kind: 'wide', photo: 'brunch',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 24, withExif: true,
      overlap: 0.36, baseRollDeg: 2.1, jitterDeg: 0.9, exposureStops: 0.64, wbSpreadK: 520,
      vignette: 0.24, noise: 0.009, large: true, shuffle: true, seed: 307,
    },
    {
      id: 'n08-wide-5v-28mm', half: 'new', kind: 'wide', photo: 'green-sofa',
      rows: 1, cols: 5, orientation: 'upright', focalMm: 28, withExif: false,
      overlap: 0.35, baseRollDeg: -1.7, jitterDeg: 1.2, exposureStops: 0.54, wbSpreadK: 460,
      vignette: 0.22, noise: 0.010, large: false, shuffle: true, seed: 308,
    },
    {
      id: 'n09-wide-4v-24mm-land', half: 'new', kind: 'wide', photo: 'watch-desk',
      rows: 1, cols: 4, orientation: 'landscape', focalMm: 24, withExif: true,
      overlap: 0.42, baseRollDeg: 1.8, jitterDeg: 0.8, exposureStops: 0.52, wbSpreadK: 400,
      vignette: 0.22, noise: 0.008, large: false, shuffle: false, seed: 309,
    },
    {
      id: 'n10-tworows-2x2-35mm', half: 'new', kind: 'two rows', photo: 'old-print',
      rows: 2, cols: 2, orientation: 'upright', focalMm: 35, withExif: true,
      overlap: 0.36, rowOverlap: 0.36, baseRollDeg: 1.4, jitterDeg: 1.0, exposureStops: 0.48, wbSpreadK: 380,
      vignette: 0.18, noise: 0.008, large: false, shuffle: true, seed: 310,
    },
    {
      id: 'n11-tworows-2x3-40mm', half: 'new', kind: 'two rows', photo: 'mug-spoon',
      rows: 2, cols: 3, orientation: 'landscape', focalMm: 40, withExif: false,
      overlap: 0.36, rowOverlap: 0.34, baseRollDeg: -1.4, jitterDeg: 0.9, exposureStops: 0.52, wbSpreadK: 420,
      vignette: 0.20, noise: 0.009, large: false, shuffle: true, seed: 311,
    },
    {
      id: 'n12-plain-wall-3v', half: 'new', kind: 'plain', photo: 'linen-lamp',
      rows: 1, cols: 3, orientation: 'upright', focalMm: 40, withExif: true,
      overlap: 0.34, baseRollDeg: 1.2, jitterDeg: 1.0, exposureStops: 0.54, wbSpreadK: 460,
      vignette: 0.20, noise: 0.010, large: false, shuffle: true, bandBiasY: -0.06, seed: 312,
    },
    {
      id: 'n13-plain-sky-3v', half: 'new', kind: 'plain', photo: 'beach-dog',
      rows: 1, cols: 3, orientation: 'upright', focalMm: 32, withExif: false,
      overlap: 0.36, baseRollDeg: -1.3, jitterDeg: 1.0, exposureStops: 0.50, wbSpreadK: 440,
      vignette: 0.20, noise: 0.009, large: false, shuffle: false, bandBiasY: -0.12, seed: 313,
    },
    {
      id: 'n14-plain-bokeh-4v', half: 'new', kind: 'plain', photo: 'skin/woman-dark-skin',
      rows: 1, cols: 4, orientation: 'landscape', focalMm: 28, withExif: true,
      overlap: 0.42, baseRollDeg: 1.5, jitterDeg: 0.9, exposureStops: 0.46, wbSpreadK: 360,
      vignette: 0.20, noise: 0.008, large: false, shuffle: true, seed: 314,
    },
    {
      id: 'n15-stranger-3plus1', half: 'new', kind: 'stranger', photo: 'cat-cushion',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.36, baseRollDeg: -1.1, jitterDeg: 1.0, exposureStops: 0.46, wbSpreadK: 360,
      vignette: 0.17, noise: 0.008, large: false, shuffle: true, strangerPhoto: 'steel-bottle', seed: 315,
    },
    {
      id: 'n16-stranger-4plus1', half: 'new', kind: 'stranger', photo: 'box-sneakers',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 32, withExif: false,
      overlap: 0.35, baseRollDeg: 1.4, jitterDeg: 1.0, exposureStops: 0.50, wbSpreadK: 400,
      vignette: 0.18, noise: 0.009, large: false, shuffle: true, strangerPhoto: 'blue-candle', seed: 316,
    },

    // ── SEALED 20 NEW SETS (`count 2`: 6 straight lines, 5 moving, 4 plain, 3 two rows, 2 stranger) ──
    // Straight lines across the join (6)
    {
      id: 's01-lines-sofa-3v', half: 'count 2', kind: 'lines', photo: 'green-sofa',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.34, baseRollDeg: 2.2, jitterDeg: 0.9, exposureStops: 0.60, wbSpreadK: 500,
      vignette: 0.22, noise: 0.009, large: true, shuffle: true, seed: 401,
    },
    {
      id: 's02-lines-garage-2v', half: 'count 2', kind: 'lines', photo: 'floor-backpack',
      rows: 1, cols: 2, orientation: 'landscape', focalMm: 45, withExif: true,
      overlap: 0.36, baseRollDeg: -2.3, jitterDeg: 0.7, exposureStops: 0.55, wbSpreadK: 440,
      vignette: 0.20, noise: 0.009, large: false, shuffle: false, seed: 402,
    },
    {
      id: 's03-lines-bath-4v', half: 'count 2', kind: 'lines', photo: 'bath-bottle',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 28, withExif: true,
      overlap: 0.35, baseRollDeg: 1.9, jitterDeg: 1.0, exposureStops: 0.64, wbSpreadK: 520,
      vignette: 0.24, noise: 0.009, large: false, shuffle: true, seed: 403,
    },
    {
      id: 's04-lines-railing-3v', half: 'count 2', kind: 'lines', photo: 'seaside-1960s',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.36, baseRollDeg: -2.0, jitterDeg: 0.8, exposureStops: 0.58, wbSpreadK: 480,
      vignette: 0.21, noise: 0.008, large: true, shuffle: false, seed: 404,
    },
    {
      id: 's05-lines-street-4v', half: 'count 2', kind: 'lines', photo: 'city-rain',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 28, withExif: false,
      overlap: 0.35, baseRollDeg: 2.4, jitterDeg: 1.0, exposureStops: 0.66, wbSpreadK: 560,
      vignette: 0.23, noise: 0.010, large: true, shuffle: true, seed: 405,
    },
    {
      id: 's06-lines-desk-2v', half: 'count 2', kind: 'lines', photo: 'desk-lamp2',
      rows: 1, cols: 2, orientation: 'landscape', focalMm: 50, withExif: false,
      overlap: 0.35, baseRollDeg: -2.1, jitterDeg: 0.8, exposureStops: 0.52, wbSpreadK: 420,
      vignette: 0.18, noise: 0.009, large: false, shuffle: false, seed: 406,
    },

    // Something near or moving (5)
    {
      id: 's07-moving-seaside-3v', half: 'count 2', kind: 'moving', photo: 'seaside-1960s',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.38, baseRollDeg: 1.5, jitterDeg: 1.0, exposureStops: 0.50, wbSpreadK: 380,
      vignette: 0.18, noise: 0.008, large: true, shuffle: false, moverPhoto: 'beach-dog', seed: 407,
    },
    {
      id: 's08-moving-sofa-2v', half: 'count 2', kind: 'moving', photo: 'green-sofa',
      rows: 1, cols: 2, orientation: 'landscape', focalMm: 40, withExif: true,
      overlap: 0.40, baseRollDeg: -1.8, jitterDeg: 0.9, exposureStops: 0.52, wbSpreadK: 400,
      vignette: 0.18, noise: 0.009, large: false, shuffle: false, moverPhoto: 'cat-cushion', seed: 408,
    },
    {
      id: 's09-moving-garage-4v', half: 'count 2', kind: 'moving', photo: 'floor-backpack',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 28, withExif: false,
      overlap: 0.36, baseRollDeg: 1.6, jitterDeg: 1.1, exposureStops: 0.60, wbSpreadK: 480,
      vignette: 0.20, noise: 0.010, large: false, shuffle: true, moverPhoto: 'box-sneakers', seed: 409,
    },
    {
      id: 's10-moving-brunch-3v', half: 'count 2', kind: 'moving', photo: 'brunch',
      rows: 1, cols: 3, orientation: 'upright', focalMm: 50, withExif: true,
      overlap: 0.40, baseRollDeg: -1.2, jitterDeg: 1.2, exposureStops: 0.45, wbSpreadK: 340,
      vignette: 0.16, noise: 0.008, large: false, shuffle: true, moverPhoto: 'green-mug', seed: 410,
    },
    {
      id: 's11-moving-print-5v', half: 'count 2', kind: 'moving', photo: 'old-print',
      rows: 1, cols: 5, orientation: 'upright', focalMm: 24, withExif: false,
      overlap: 0.38, baseRollDeg: 1.4, jitterDeg: 1.1, exposureStops: 0.62, wbSpreadK: 500,
      vignette: 0.22, noise: 0.009, large: true, shuffle: true, moverPhoto: 'coral-shoe', seed: 411,
    },

    // Skies or walls with little to hold on to (4)
    {
      id: 's12-plain-terracotta-4v', half: 'count 2', kind: 'plain', photo: 'portrait-curls',
      rows: 1, cols: 4, orientation: 'landscape', focalMm: 28, withExif: true,
      overlap: 0.42, baseRollDeg: -1.6, jitterDeg: 0.9, exposureStops: 0.50, wbSpreadK: 400,
      vignette: 0.22, noise: 0.008, large: false, shuffle: false, seed: 412,
    },
    {
      id: 's13-plain-wall-3v', half: 'count 2', kind: 'plain', photo: 'portrait-day',
      rows: 1, cols: 3, orientation: 'upright', focalMm: 35, withExif: false,
      overlap: 0.36, baseRollDeg: 1.4, jitterDeg: 1.0, exposureStops: 0.55, wbSpreadK: 440,
      vignette: 0.20, noise: 0.009, large: false, shuffle: true, seed: 413,
    },
    {
      id: 's14-plain-studio-3v', half: 'count 2', kind: 'plain', photo: 'cat-mug',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 40, withExif: true,
      overlap: 0.38, baseRollDeg: -1.3, jitterDeg: 0.9, exposureStops: 0.48, wbSpreadK: 380,
      vignette: 0.18, noise: 0.008, large: false, shuffle: false, bandBiasY: -0.06, seed: 414,
    },
    {
      id: 's15-plain-sky-4v', half: 'count 2', kind: 'plain', photo: 'alpine-lake',
      rows: 1, cols: 4, orientation: 'landscape', focalMm: 28, withExif: true,
      overlap: 0.36, baseRollDeg: 1.8, jitterDeg: 0.9, exposureStops: 0.64, wbSpreadK: 520,
      vignette: 0.22, noise: 0.009, large: true, shuffle: true, bandBiasY: -0.15, seed: 415,
    },

    // Two rows (3)
    {
      id: 's16-tworows-sofa-2x2', half: 'count 2', kind: 'two rows', photo: 'green-sofa',
      rows: 2, cols: 2, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.36, rowOverlap: 0.36, baseRollDeg: -2.0, jitterDeg: 1.2, exposureStops: 0.54, wbSpreadK: 440,
      vignette: 0.20, noise: 0.009, large: true, shuffle: true, seed: 416,
    },
    {
      id: 's17-tworows-street-2x3', half: 'count 2', kind: 'two rows', photo: 'city-rain',
      rows: 2, cols: 3, orientation: 'upright', focalMm: 28, withExif: false,
      overlap: 0.36, rowOverlap: 0.34, baseRollDeg: 1.8, jitterDeg: 1.1, exposureStops: 0.60, wbSpreadK: 500,
      vignette: 0.22, noise: 0.010, large: false, shuffle: true, seed: 417,
    },
    {
      id: 's18-tworows-lake-2x2', half: 'count 2', kind: 'two rows', photo: 'alpine-lake',
      rows: 2, cols: 2, orientation: 'upright', focalMm: 40, withExif: true,
      overlap: 0.36, rowOverlap: 0.36, baseRollDeg: -1.5, jitterDeg: 1.3, exposureStops: 0.52, wbSpreadK: 420,
      vignette: 0.19, noise: 0.008, large: true, shuffle: true, seed: 418,
    },

    // Two that do not belong together (2)
    {
      id: 's19-stranger-beach-3plus1', half: 'count 2', kind: 'stranger', photo: 'beach-dog',
      rows: 1, cols: 3, orientation: 'landscape', focalMm: 35, withExif: true,
      overlap: 0.36, baseRollDeg: 1.5, jitterDeg: 1.0, exposureStops: 0.48, wbSpreadK: 380,
      vignette: 0.18, noise: 0.008, large: false, shuffle: true, strangerPhoto: 'dark-headphones', seed: 419,
    },
    {
      id: 's20-stranger-watch-4plus1', half: 'count 2', kind: 'stranger', photo: 'watch-desk',
      rows: 1, cols: 4, orientation: 'upright', focalMm: 32, withExif: false,
      overlap: 0.36, baseRollDeg: -1.4, jitterDeg: 1.0, exposureStops: 0.52, wbSpreadK: 420,
      vignette: 0.19, noise: 0.009, large: false, shuffle: true, strangerPhoto: 'coral-shoe', seed: 420,
    },
  ];
}
