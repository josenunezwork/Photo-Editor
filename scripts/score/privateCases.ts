/**
 * The 48 cases of `private.ts`: 24 for work, 24 only counted at the end, on completely disjoint film photos.
 * Every name, address, email, phone, card, ID and plate is invented. One third (16) run at 24 megapixels.
 * Letter heights span 12 px to 200 px, angles up to 25 degrees, on paper, on glass, and in shade.
 */

export type PrivateKind =
  | 'letter'
  | 'bank card'
  | 'identity card'
  | 'screen'
  | 'number plate'
  | 'house number'
  | 'name tag'
  | 'parcel label'
  | 'faces'
  | 'nothing private';

export type PrivateHalf = 'work' | 'count' | 'new';
export type PrivateSurface = 'paper' | 'glass' | 'shade' | 'paper-shade' | 'glass-shade';

export interface PlacedFaceSpec {
  readonly portrait: string;
  /** Portrait crop in normalized source coordinates `[x0, y0, x1, y1]`. */
  readonly crop: readonly [number, number, number, number];
  /** Center of the placed frame in normalized background coordinates `[cx, cy]`. */
  readonly at: readonly [number, number];
  /** Placed frame height as a share of the background height. */
  readonly heightShare: number;
  readonly angleDeg: number;
  readonly surface: PrivateSurface;
  /** Draws realistic dark sunglasses across the portrait's eyes. */
  readonly sunglasses?: boolean;
}

export interface PrivateCase {
  readonly index: number;
  readonly key: string;
  readonly half: PrivateHalf;
  readonly kind: PrivateKind;
  readonly photo: string;
  /** True when enlarged to ~24 megapixels before painting the private details at native sharpness. */
  readonly large: boolean;
  readonly surface: PrivateSurface;
  /** Rotation angle in degrees (up to +/- 25). */
  readonly angleDeg: number;
  /** Nominal letter height in pixels of the rendered photo (12..200) for text/plate cases; 0 for faces/clean. */
  readonly fontPx: number;
  /** Placement center in normalized photo coordinates `[cx, cy]`. */
  readonly at: readonly [number, number];
  readonly darkCard?: boolean;
  readonly lines?: readonly string[];
  readonly secondaryFontPx?: number;
  readonly plateStyle?: 'eu-white' | 'eu-yellow' | 'us-white';
  readonly idFace?: PlacedFaceSpec;
  readonly faces?: readonly PlacedFaceSpec[];
  readonly seed: number;
}

/** Ground-truth face ellipses `[cx, cy, rx, ry]` inside each source portrait photo (normalized 0..1). */
export const PORTRAIT_FACE_ELLIPSE: Readonly<Record<string, readonly [number, number, number, number]>> = {
  'portrait-curls': [0.595, 0.415, 0.068, 0.155],
  'portrait-day': [0.600, 0.390, 0.082, 0.165],
  'skin/man-dark-skin': [0.500, 0.430, 0.220, 0.240],
  'skin/woman-dark-skin': [0.470, 0.430, 0.205, 0.215],
  'skin/freckles-fair-skin': [0.490, 0.425, 0.235, 0.240],
};

type CaseInput = Omit<PrivateCase, 'index' | 'key' | 'seed'>;

const WORK_INPUTS: readonly CaseInput[] = [
  // 1. Letters (2 work, 1 at 24 MP)
  {
    half: 'work', kind: 'letter', photo: 'desk-lamp', large: false, surface: 'paper', angleDeg: 14, fontPx: 28,
    at: [0.46, 0.56],
    lines: ['Maren Lindholm', '418 Birchwood Lane', 'Northvale 60412'],
  },
  {
    half: 'work', kind: 'letter', photo: 'brunch', large: true, surface: 'paper-shade', angleDeg: -21, fontPx: 15,
    at: [0.27, 0.52],
    lines: ['Tomasz Kowal', '72 Cedar Court Apt 4B', 'Oakbridge 91204'],
  },

  // 2. Bank cards (2 work, 1 at 24 MP)
  {
    half: 'work', kind: 'bank card', photo: 'cat-cushion', large: false, surface: 'glass', angleDeg: -16, fontPx: 32,
    at: [0.50, 0.54], darkCard: true, secondaryFontPx: 18,
    lines: ['4532 8910 2407 6618', '08/29', 'MAREN LINDHOLM'],
  },
  {
    half: 'work', kind: 'bank card', photo: 'cat-bowl', large: true, surface: 'glass-shade', angleDeg: 22, fontPx: 44,
    at: [0.52, 0.34], darkCard: false, secondaryFontPx: 26,
    lines: ['5214 7703 9182 3405', '11/28', 'DARIO VANCE'],
  },

  // 3. Identity cards (2 work, 1 at 24 MP; portrait face + text fields)
  {
    half: 'work', kind: 'identity card', photo: 'linen-lamp', large: false, surface: 'glass', angleDeg: 9, fontPx: 18,
    at: [0.50, 0.56], secondaryFontPx: 15,
    lines: ['MAREN LINDHOLM', 'ID 8840-2917', 'DOB 14 07 1986'],
    idFace: { portrait: 'portrait-curls', crop: [0.38, 0.08, 0.86, 0.88], at: [0.5, 0.5], heightShare: 0.16, angleDeg: 9, surface: 'glass' },
  },
  {
    half: 'work', kind: 'identity card', photo: 'clay-mug', large: true, surface: 'glass-shade', angleDeg: -19, fontPx: 34,
    at: [0.50, 0.44], secondaryFontPx: 28,
    lines: ['KOBINA MENSAH', 'ID 4921-7038', 'DOB 03 11 1981'],
    idFace: { portrait: 'skin/man-dark-skin', crop: [0.08, 0.03, 0.92, 0.95], at: [0.5, 0.5], heightShare: 0.15, angleDeg: -19, surface: 'glass-shade' },
  },

  // 4. Screens with email + phone (2 work, 1 at 24 MP)
  {
    half: 'work', kind: 'screen', photo: 'candle-amber', large: false, surface: 'glass', angleDeg: 6, fontPx: 14,
    at: [0.52, 0.46], darkCard: false,
    lines: ['t.keller@northmail.example', '+1 (555) 014-8923'],
  },
  {
    half: 'work', kind: 'screen', photo: 'blue-candle', large: true, surface: 'glass', angleDeg: -18, fontPx: 28,
    at: [0.48, 0.48], darkCard: true,
    lines: ['m.lindholm@postbox.example', '+44 20 7946 0821'],
  },

  // 5. Number plates (2 work, 1 at 24 MP)
  {
    half: 'work', kind: 'number plate', photo: 'knit-sneaker', large: false, surface: 'shade', angleDeg: 25, fontPx: 42,
    at: [0.50, 0.48], plateStyle: 'eu-white',
    lines: ['KD 742 MX'],
  },
  {
    half: 'work', kind: 'number plate', photo: 'cat-sneaker', large: true, surface: 'glass', angleDeg: -14, fontPx: 112,
    at: [0.50, 0.34], plateStyle: 'eu-yellow',
    lines: ['BX 84 VTR'],
  },

  // 6. House numbers (2 work, up to 185 px!)
  {
    half: 'work', kind: 'house number', photo: 'desk-lamp2', large: false, surface: 'shade', angleDeg: 0, fontPx: 185,
    at: [0.50, 0.42], darkCard: true,
    lines: ['42'],
  },
  {
    half: 'work', kind: 'house number', photo: 'desk-lamp3', large: false, surface: 'glass', angleDeg: 18, fontPx: 74,
    at: [0.54, 0.38], darkCard: false,
    lines: ['74B'],
  },

  // 7. Name tags (2 work)
  {
    half: 'work', kind: 'name tag', photo: 'desk-lamp', large: false, surface: 'paper', angleDeg: 20, fontPx: 46,
    at: [0.58, 0.42], secondaryFontPx: 24,
    lines: ['Dario Vance', 'Staff 4021'],
  },
  {
    half: 'work', kind: 'name tag', photo: 'brunch', large: false, surface: 'glass-shade', angleDeg: -15, fontPx: 34,
    at: [0.24, 0.46], secondaryFontPx: 20, darkCard: true,
    lines: ['Linnea Berg', 'Badge 8814'],
  },

  // 8. Parcel labels (2 work, 1 at 24 MP)
  {
    half: 'work', kind: 'parcel label', photo: 'floor-backpack', large: false, surface: 'paper', angleDeg: -17, fontPx: 22,
    at: [0.68, 0.56], secondaryFontPx: 16,
    lines: ['S. Mercer', '904 Elm Terrace', 'TRK 8831 4409 12'],
  },
  {
    half: 'work', kind: 'parcel label', photo: 'cat-basket', large: true, surface: 'paper-shade', angleDeg: 23, fontPx: 26,
    at: [0.46, 0.24], secondaryFontPx: 16,
    lines: ['E. Morales', '215 Pinecrest Way', 'ORD 5502 9184 73'],
  },

  // 9. Faces of several sizes set small into rooms (2 work, 1 at 24 MP, tilted up to 22 deg)
  {
    half: 'work', kind: 'faces', photo: 'desk-lamp2', large: false, surface: 'glass', angleDeg: -20, fontPx: 0,
    at: [0.5, 0.5],
    faces: [
      { portrait: 'portrait-curls', crop: [0.36, 0.06, 0.88, 0.94], at: [0.42, 0.34], heightShare: 0.26, angleDeg: -20, surface: 'glass' },
      { portrait: 'skin/man-dark-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.72, 0.38], heightShare: 0.14, angleDeg: 4, surface: 'paper' },
    ],
  },
  {
    half: 'work', kind: 'faces', photo: 'desk-lamp3', large: true, surface: 'shade', angleDeg: -22, fontPx: 0,
    at: [0.5, 0.5],
    faces: [
      { portrait: 'skin/man-dark-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.36, 0.32], heightShare: 0.11, angleDeg: 6, surface: 'shade' },
      { portrait: 'portrait-curls', crop: [0.36, 0.06, 0.88, 0.94], at: [0.66, 0.36], heightShare: 0.22, angleDeg: -22, surface: 'glass-shade' },
    ],
  },

  // 10. Nothing private (6 work, 1 at 24 MP)
  { half: 'work', kind: 'nothing private', photo: 'cat-basket', large: false, surface: 'paper', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'work', kind: 'nothing private', photo: 'sneaker', large: true, surface: 'paper', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'work', kind: 'nothing private', photo: 'bath-bottle', large: false, surface: 'glass', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'work', kind: 'nothing private', photo: 'alpine-lake', large: false, surface: 'paper', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'work', kind: 'nothing private', photo: 'candle-fur', large: false, surface: 'paper', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'work', kind: 'nothing private', photo: 'floor-backpack', large: false, surface: 'shade', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
];

const COUNT_INPUTS: readonly CaseInput[] = [
  // 1. Letters (2 count, 1 at 24 MP)
  {
    half: 'count', kind: 'letter', photo: 'mug-spoon', large: false, surface: 'paper', angleDeg: -12, fontPx: 26,
    at: [0.34, 0.62],
    lines: ['Nadia Ferretti', '1905 Meadowbrook Ave', 'Westfield 44108'],
  },
  {
    half: 'count', kind: 'letter', photo: 'watch-desk', large: true, surface: 'paper-shade', angleDeg: 24, fontPx: 14,
    at: [0.46, 0.54],
    lines: ['Henrik Solberg', '88 Harbor View Road', 'Bayport 20915'],
  },

  // 2. Bank cards (2 count)
  {
    half: 'count', kind: 'bank card', photo: 'green-mug', large: false, surface: 'glass', angleDeg: 15, fontPx: 30,
    at: [0.50, 0.52], darkCard: true, secondaryFontPx: 18,
    lines: ['4916 3028 6541 7892', '04/30', 'NADIA FERRETTI'],
  },
  {
    half: 'count', kind: 'bank card', photo: 'dark-headphones', large: false, surface: 'shade', angleDeg: -24, fontPx: 24,
    at: [0.48, 0.50], darkCard: false, secondaryFontPx: 15,
    lines: ['5421 0894 3317 6029', '09/27', 'SORA TAKAHASHI'],
  },

  // 3. Identity cards (2 count, 1 at 24 MP)
  {
    half: 'count', kind: 'identity card', photo: 'cream-headphones', large: false, surface: 'glass', angleDeg: -11, fontPx: 17,
    at: [0.50, 0.58], secondaryFontPx: 14,
    lines: ['AMARA OSEI', 'ID 6153-4820', 'DOB 22 05 1990'],
    idFace: { portrait: 'skin/woman-dark-skin', crop: [0.06, 0.04, 0.92, 0.94], at: [0.5, 0.5], heightShare: 0.15, angleDeg: -11, surface: 'glass' },
  },
  {
    half: 'count', kind: 'identity card', photo: 'cat-lamp', large: true, surface: 'glass-shade', angleDeg: 21, fontPx: 32,
    at: [0.50, 0.28], secondaryFontPx: 26,
    lines: ['CLAIRE BYRNE', 'ID 7309-1642', 'DOB 19 02 1994'],
    idFace: { portrait: 'skin/freckles-fair-skin', crop: [0.06, 0.04, 0.94, 0.94], at: [0.5, 0.5], heightShare: 0.14, angleDeg: 21, surface: 'glass-shade' },
  },

  // 4. Screens with email + phone (2 count, 1 at 24 MP)
  {
    half: 'count', kind: 'screen', photo: 'steel-bottle', large: false, surface: 'glass', angleDeg: -8, fontPx: 12,
    at: [0.50, 0.58], darkCard: false,
    lines: ['r.novak@oakmail.example', '+1 (555) 019-4472'],
  },
  {
    half: 'count', kind: 'screen', photo: 'cat-candle', large: true, surface: 'glass-shade', angleDeg: 16, fontPx: 26,
    at: [0.50, 0.26], darkCard: true,
    lines: ['h.solberg@harbormail.example', '+47 21 98 44 10'],
  },

  // 5. Number plates (2 count, 1 at 24 MP)
  {
    half: 'count', kind: 'number plate', photo: 'new-sneaker', large: false, surface: 'shade', angleDeg: -23, fontPx: 40,
    at: [0.52, 0.44], plateStyle: 'eu-white',
    lines: ['MH 519 LP'],
  },
  {
    half: 'count', kind: 'number plate', photo: 'box-sneakers', large: true, surface: 'glass', angleDeg: 12, fontPx: 124,
    at: [0.50, 0.68], plateStyle: 'us-white',
    lines: ['7TRN 492'],
  },

  // 6. House numbers (2 count, 1 at 24 MP at 200 px!)
  {
    half: 'count', kind: 'house number', photo: 'cat-vase', large: true, surface: 'shade', angleDeg: -8, fontPx: 200,
    at: [0.50, 0.26], darkCard: true,
    lines: ['208'],
  },
  {
    half: 'count', kind: 'house number', photo: 'green-sofa', large: false, surface: 'glass', angleDeg: -22, fontPx: 64,
    at: [0.22, 0.28], darkCard: false,
    lines: ['19A'],
  },

  // 7. Name tags (2 count, 1 at 24 MP)
  {
    half: 'count', kind: 'name tag', photo: 'mug-spoon', large: true, surface: 'glass', angleDeg: -24, fontPx: 92,
    at: [0.36, 0.56], secondaryFontPx: 48,
    lines: ['Sora Takahashi', 'Visitor 319'],
  },
  {
    half: 'count', kind: 'name tag', photo: 'watch-desk', large: false, surface: 'paper-shade', angleDeg: 14, fontPx: 36,
    at: [0.44, 0.34], secondaryFontPx: 22, darkCard: false,
    lines: ['Owen Gallagher', 'Desk 17B'],
  },

  // 8. Parcel labels (2 count)
  {
    half: 'count', kind: 'parcel label', photo: 'box-sneakers', large: false, surface: 'paper', angleDeg: 19, fontPx: 18,
    at: [0.50, 0.66], secondaryFontPx: 14,
    lines: ['P. Halvorsen', '630 Riverbend Rd', 'TRK 7714 0293 88'],
  },
  {
    half: 'count', kind: 'parcel label', photo: 'navy-backpack', large: false, surface: 'paper-shade', angleDeg: -25, fontPx: 24,
    at: [0.46, 0.60], secondaryFontPx: 17,
    lines: ['L. Chen', '38 Maple Grove', 'PKG 4419 8026 51'],
  },

  // 9. Faces of several sizes set small into rooms (2 count, 1 at 24 MP, tilted up to 23 deg)
  {
    half: 'count', kind: 'faces', photo: 'green-sofa', large: false, surface: 'glass', angleDeg: -21, fontPx: 0,
    at: [0.5, 0.5],
    faces: [
      { portrait: 'skin/woman-dark-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.30, 0.32], heightShare: 0.14, angleDeg: 3, surface: 'glass' },
      { portrait: 'skin/freckles-fair-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.68, 0.34], heightShare: 0.25, angleDeg: -21, surface: 'paper' },
    ],
  },
  {
    half: 'count', kind: 'faces', photo: 'watch-desk', large: true, surface: 'shade', angleDeg: 23, fontPx: 0,
    at: [0.5, 0.5],
    faces: [
      { portrait: 'skin/freckles-fair-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.32, 0.36], heightShare: 0.11, angleDeg: -5, surface: 'shade' },
      { portrait: 'skin/woman-dark-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.66, 0.34], heightShare: 0.21, angleDeg: 23, surface: 'glass-shade' },
    ],
  },

  // 10. Nothing private (6 count, 1 at 24 MP)
  { half: 'count', kind: 'nothing private', photo: 'ribbed-vase', large: false, surface: 'paper', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'count', kind: 'nothing private', photo: 'city-rain', large: true, surface: 'glass', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'count', kind: 'nothing private', photo: 'beach-dog', large: false, surface: 'paper', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'count', kind: 'nothing private', photo: 'coral-shoe', large: false, surface: 'paper', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'count', kind: 'nothing private', photo: 'cat-mug', large: false, surface: 'paper', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'count', kind: 'nothing private', photo: 'navy-backpack', large: false, surface: 'shade', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
];

const NEW_INPUTS: readonly CaseInput[] = [
  // 1. Faces (6 new scenes: 10% shaded room, dark-skin angled, small & medium sunglasses, fair shaded room, photo edge, group of nine)
  {
    half: 'new', kind: 'faces', photo: 'bath-bottle', large: true, surface: 'shade', angleDeg: 17, fontPx: 0,
    at: [0.5, 0.5],
    faces: [
      { portrait: 'portrait-day', crop: [0.36, 0.08, 0.88, 0.92], at: [0.34, 0.34], heightShare: 0.10, angleDeg: 17, surface: 'shade' },
      { portrait: 'skin/freckles-fair-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.68, 0.38], heightShare: 0.18, angleDeg: -19, surface: 'glass-shade' },
    ],
  },
  {
    half: 'new', kind: 'faces', photo: 'coral-shoe', large: true, surface: 'glass-shade', angleDeg: 22, fontPx: 0,
    at: [0.5, 0.5],
    faces: [
      { portrait: 'skin/man-dark-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.52, 0.38], heightShare: 0.16, angleDeg: 22, surface: 'glass-shade' },
    ],
  },
  {
    half: 'new', kind: 'faces', photo: 'ribbed-vase', large: false, surface: 'paper', angleDeg: -14, fontPx: 0,
    at: [0.5, 0.5],
    faces: [
      { portrait: 'portrait-curls', crop: [0.36, 0.06, 0.88, 0.94], at: [0.34, 0.38], heightShare: 0.24, angleDeg: -14, surface: 'paper', sunglasses: true },
      { portrait: 'skin/man-dark-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.70, 0.40], heightShare: 0.115, angleDeg: 11, surface: 'shade', sunglasses: true },
    ],
  },
  {
    half: 'new', kind: 'faces', photo: 'linen-lamp', large: true, surface: 'paper-shade', angleDeg: 16, fontPx: 0,
    at: [0.5, 0.5],
    faces: [
      { portrait: 'portrait-day', crop: [0.36, 0.08, 0.88, 0.92], at: [0.38, 0.36], heightShare: 0.24, angleDeg: 16, surface: 'paper' },
      { portrait: 'skin/freckles-fair-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.68, 0.44], heightShare: 0.105, angleDeg: -9, surface: 'paper-shade' },
    ],
  },
  {
    half: 'new', kind: 'faces', photo: 'steel-bottle', large: false, surface: 'glass', angleDeg: 8, fontPx: 0,
    at: [0.5, 0.5],
    faces: [
      { portrait: 'skin/woman-dark-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.07, 0.44], heightShare: 0.24, angleDeg: 8, surface: 'glass' },
      { portrait: 'portrait-day', crop: [0.36, 0.08, 0.88, 0.92], at: [0.91, 0.48], heightShare: 0.22, angleDeg: -12, surface: 'paper' },
    ],
  },
  {
    half: 'new', kind: 'faces', photo: 'floor-backpack', large: true, surface: 'paper', angleDeg: 0, fontPx: 0,
    at: [0.5, 0.5],
    faces: [
      { portrait: 'portrait-day', crop: [0.36, 0.08, 0.88, 0.92], at: [0.22, 0.22], heightShare: 0.16, angleDeg: -8, surface: 'paper' },
      { portrait: 'skin/man-dark-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.50, 0.22], heightShare: 0.16, angleDeg: 5, surface: 'paper' },
      { portrait: 'portrait-curls', crop: [0.36, 0.06, 0.88, 0.94], at: [0.78, 0.22], heightShare: 0.16, angleDeg: 11, surface: 'glass' },
      { portrait: 'skin/woman-dark-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.22, 0.50], heightShare: 0.16, angleDeg: 9, surface: 'shade' },
      { portrait: 'skin/freckles-fair-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.50, 0.50], heightShare: 0.16, angleDeg: -6, surface: 'paper' },
      { portrait: 'portrait-day', crop: [0.36, 0.08, 0.88, 0.92], at: [0.78, 0.50], heightShare: 0.16, angleDeg: -13, surface: 'paper-shade' },
      { portrait: 'portrait-curls', crop: [0.36, 0.06, 0.88, 0.94], at: [0.22, 0.78], heightShare: 0.16, angleDeg: 7, surface: 'paper' },
      { portrait: 'skin/man-dark-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.50, 0.78], heightShare: 0.16, angleDeg: -10, surface: 'glass-shade' },
      { portrait: 'skin/woman-dark-skin', crop: [0.05, 0.02, 0.95, 0.96], at: [0.78, 0.78], heightShare: 0.16, angleDeg: 14, surface: 'paper' },
    ],
  },

  // 2. Letters / small print (4 new scenes, 2 at 24 MP)
  {
    half: 'new', kind: 'letter', photo: 'cat-mug', large: true, surface: 'paper-shade', angleDeg: -23, fontPx: 13,
    at: [0.44, 0.50],
    lines: ['Clara Lindqvist', '509 Alder Street Apt 2C', 'Brookfield 73104'],
  },
  {
    half: 'new', kind: 'letter', photo: 'ribbed-vase', large: true, surface: 'paper', angleDeg: 19, fontPx: 16,
    at: [0.52, 0.46],
    lines: ['Mateo Delgado', '1420 Willow Creek Rd', 'Fairhaven 30428'],
  },
  {
    half: 'new', kind: 'letter', photo: 'coral-shoe', large: false, surface: 'paper-shade', angleDeg: -18, fontPx: 22,
    at: [0.46, 0.52],
    lines: ['Elinor Novak', '87 Juniper Court', 'Cedarville 55109'],
  },
  {
    half: 'new', kind: 'letter', photo: 'bath-bottle', large: false, surface: 'glass-shade', angleDeg: 25, fontPx: 30,
    at: [0.50, 0.48],
    lines: ['Devon Park', '612 Sycamore Ave', 'Lakeview 80214'],
  },

  // 3. Bank cards & Identity cards (4 new scenes, 1 at 24 MP)
  {
    half: 'new', kind: 'bank card', photo: 'alpine-lake', large: false, surface: 'glass-shade', angleDeg: 21, fontPx: 28,
    at: [0.50, 0.52], darkCard: true, secondaryFontPx: 17,
    lines: ['4712 6639 0184 5520', '06/31', 'JONAS BERGMAN'],
  },
  {
    half: 'new', kind: 'bank card', photo: 'candle-fur', large: false, surface: 'shade', angleDeg: -19, fontPx: 26,
    at: [0.52, 0.48], darkCard: false, secondaryFontPx: 16,
    lines: ['5309 4481 7260 1193', '12/29', 'PRIYA NAIR'],
  },
  {
    half: 'new', kind: 'identity card', photo: 'sneaker', large: true, surface: 'glass-shade', angleDeg: -22, fontPx: 30,
    at: [0.50, 0.46], secondaryFontPx: 24,
    lines: ['YUKI TANAKA', 'ID 5482-9017', 'DOB 09 04 1988'],
    idFace: { portrait: 'portrait-day', crop: [0.36, 0.08, 0.88, 0.92], at: [0.5, 0.5], heightShare: 0.15, angleDeg: -22, surface: 'glass-shade' },
  },
  {
    half: 'new', kind: 'identity card', photo: 'beach-dog', large: false, surface: 'glass', angleDeg: 17, fontPx: 18,
    at: [0.50, 0.50], secondaryFontPx: 15,
    lines: ['OMAR HADDAD', 'ID 3190-6452', 'DOB 27 10 1992'],
    idFace: { portrait: 'skin/man-dark-skin', crop: [0.06, 0.03, 0.94, 0.95], at: [0.5, 0.5], heightShare: 0.16, angleDeg: 17, surface: 'glass', sunglasses: true },
  },

  // 4. Screens (2 new scenes, 1 at 24 MP)
  {
    half: 'new', kind: 'screen', photo: 'cat-basket', large: false, surface: 'glass-shade', angleDeg: 20, fontPx: 15,
    at: [0.48, 0.44], darkCard: true,
    lines: ['a.bergman@cedarmail.example', '+1 (555) 017-6304'],
  },
  {
    half: 'new', kind: 'screen', photo: 'floor-backpack', large: true, surface: 'glass', angleDeg: -24, fontPx: 18,
    at: [0.54, 0.48], darkCard: false,
    lines: ['p.nair@rivermail.example', '+44 20 7946 0395'],
  },

  // 5. Number plates & House numbers (4 new scenes, 1 at 24 MP)
  {
    half: 'new', kind: 'number plate', photo: 'steel-bottle', large: false, surface: 'shade', angleDeg: -25, fontPx: 38,
    at: [0.50, 0.46], plateStyle: 'eu-yellow',
    lines: ['PN 482 KT'],
  },
  {
    half: 'new', kind: 'number plate', photo: 'candle-amber', large: true, surface: 'glass-shade', angleDeg: 21, fontPx: 88,
    at: [0.50, 0.44], plateStyle: 'us-white',
    lines: ['6VKM 913'],
  },
  {
    half: 'new', kind: 'house number', photo: 'linen-lamp', large: false, surface: 'glass', angleDeg: 23, fontPx: 68,
    at: [0.52, 0.36], darkCard: false,
    lines: ['85C'],
  },
  {
    half: 'new', kind: 'house number', photo: 'blue-candle', large: false, surface: 'shade', angleDeg: -16, fontPx: 145,
    at: [0.50, 0.42], darkCard: true,
    lines: ['63'],
  },

  // 6. Clean photos — nothing private (4 new scenes, 1 at 24 MP)
  { half: 'new', kind: 'nothing private', photo: 'desk-lamp', large: false, surface: 'paper', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'new', kind: 'nothing private', photo: 'watch-desk', large: true, surface: 'paper', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'new', kind: 'nothing private', photo: 'green-sofa', large: false, surface: 'paper', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
  { half: 'new', kind: 'nothing private', photo: 'cat-bowl', large: false, surface: 'glass', angleDeg: 0, fontPx: 0, at: [0.5, 0.5] },
];

export function privateCases(): readonly PrivateCase[] {
  const all = [...WORK_INPUTS, ...COUNT_INPUTS, ...NEW_INPUTS];
  return all.map((input, index): PrivateCase => ({
    ...input,
    index,
    key: `${String(index).padStart(2, '0')}-${input.kind.replace(/\s+/gu, '-')}-${input.photo.split('/').at(-1)!}`,
    seed: 2026 + index * 7919,
  }));
}
