/**
 * Forty face-retouch cases, half for work (`portrait-curls`, `portrait-day`, `skin/man-dark-skin`) and half only counted
 * at the end (`skin/freckles-fair-skin`, `skin/woman-dark-skin`) — strictly disjoint people between halves.
 * Covers all six drawn faults plus ten untouched clean faces, light and dark skin, sizes 1,200 to 6,000 px (14 at 24+ MP),
 * and all four tools: Touch Up Portrait, Find Specks, Smooth Skin, and the "level" brush stroke.
 */

export type PortraitId =
  | 'portrait-curls'
  | 'portrait-day'
  | 'skin/man-dark-skin'
  | 'skin/freckles-fair-skin'
  | 'skin/woman-dark-skin';

export type FaultKind =
  | 'pimple'
  | 'scratch'
  | 'red-blotches'
  | 'dark-rings'
  | 'forehead-shine'
  | 'dry-patch'
  | 'clean';

export type FaceTool =
  | 'touch-up-portrait'
  | 'touch-up-eyes'
  | 'find-specks'
  | 'smooth-skin'
  | 'level';

export type Point2 = readonly [number, number];
/** Fractional `[x0, y0, x1, y1]` in 0..1 of photo width/height. */
export type FracBox = readonly [number, number, number, number];

export interface FaceLandmarks {
  readonly skin: 'light' | 'dark';
  /** Face bounding box for crop/measurement. */
  readonly faceBox: FracBox;
  /** Approximate face width as a share of photo width. */
  readonly faceWidth: number;
  /** Under-eye crescent centerlines (left eye, right eye), strictly below lower lashes. */
  readonly underEyes: readonly [readonly Point2[], readonly Point2[]];
  /** Protected anatomical features that must stay intact. */
  readonly features: Readonly<Record<string, FracBox>>;
}

export const FACES: Readonly<Record<PortraitId, FaceLandmarks>> = {
  'portrait-curls': {
    skin: 'light',
    faceBox: [0.515, 0.215, 0.715, 0.595],
    faceWidth: 0.185,
    underEyes: [
      [[0.538, 0.396], [0.553, 0.402], [0.568, 0.396]],
      [[0.610, 0.394], [0.633, 0.401], [0.656, 0.391]],
    ],
    features: {
      leftBrow: [0.532, 0.332, 0.578, 0.352],
      rightBrow: [0.602, 0.324, 0.668, 0.345],
      leftEye: [0.536, 0.362, 0.576, 0.386],
      rightEye: [0.608, 0.356, 0.656, 0.382],
      nostrils: [0.572, 0.436, 0.616, 0.456],
      lips: [0.562, 0.478, 0.646, 0.525],
      marks: [0.624, 0.412, 0.676, 0.474],
    },
  },
  'portrait-day': {
    skin: 'light',
    faceBox: [0.515, 0.215, 0.715, 0.595],
    faceWidth: 0.185,
    underEyes: [
      [[0.538, 0.396], [0.553, 0.402], [0.568, 0.396]],
      [[0.610, 0.394], [0.633, 0.401], [0.656, 0.391]],
    ],
    features: {
      leftBrow: [0.532, 0.332, 0.578, 0.352],
      rightBrow: [0.602, 0.324, 0.668, 0.345],
      leftEye: [0.536, 0.362, 0.576, 0.386],
      rightEye: [0.608, 0.356, 0.656, 0.382],
      nostrils: [0.572, 0.436, 0.616, 0.456],
      lips: [0.562, 0.478, 0.646, 0.525],
      marks: [0.624, 0.412, 0.676, 0.474],
    },
  },
  'skin/man-dark-skin': {
    skin: 'dark',
    faceBox: [0.255, 0.155, 0.775, 0.710],
    faceWidth: 0.50,
    underEyes: [
      [[0.362, 0.404], [0.420, 0.414], [0.476, 0.403]],
      [[0.604, 0.411], [0.662, 0.421], [0.716, 0.411]],
    ],
    features: {
      leftBrow: [0.330, 0.312, 0.498, 0.348],
      rightBrow: [0.592, 0.318, 0.738, 0.354],
      leftEye: [0.355, 0.356, 0.488, 0.392],
      rightEye: [0.600, 0.366, 0.725, 0.400],
      nostrils: [0.470, 0.468, 0.635, 0.502],
      lips: [0.430, 0.548, 0.642, 0.604],
      beard: [0.310, 0.525, 0.700, 0.690],
    },
  },
  'skin/freckles-fair-skin': {
    skin: 'light',
    faceBox: [0.215, 0.155, 0.765, 0.705],
    faceWidth: 0.52,
    underEyes: [
      [[0.264, 0.419], [0.312, 0.429], [0.360, 0.419]],
      [[0.490, 0.409], [0.548, 0.419], [0.606, 0.407]],
    ],
    features: {
      leftBrow: [0.232, 0.326, 0.370, 0.354],
      rightBrow: [0.458, 0.316, 0.618, 0.344],
      leftEye: [0.256, 0.366, 0.364, 0.404],
      rightEye: [0.482, 0.356, 0.604, 0.396],
      nostrils: [0.356, 0.495, 0.478, 0.524],
      lips: [0.342, 0.562, 0.538, 0.608],
      marks: [0.285, 0.220, 0.610, 0.290],
    },
  },
  'skin/woman-dark-skin': {
    skin: 'dark',
    faceBox: [0.265, 0.185, 0.705, 0.655],
    faceWidth: 0.43,
    underEyes: [
      [[0.292, 0.414], [0.335, 0.425], [0.374, 0.413]],
      [[0.470, 0.407], [0.528, 0.419], [0.586, 0.407]],
    ],
    features: {
      leftBrow: [0.280, 0.326, 0.378, 0.354],
      rightBrow: [0.452, 0.316, 0.602, 0.344],
      leftEye: [0.286, 0.366, 0.374, 0.404],
      rightEye: [0.466, 0.360, 0.584, 0.400],
      nostrils: [0.352, 0.460, 0.474, 0.494],
      lips: [0.342, 0.522, 0.514, 0.568],
    },
  },
};

export interface FaceCase {
  readonly id: string;
  readonly half: 'work' | 'count';
  readonly photo: PortraitId;
  readonly kind: FaultKind;
  readonly tool: FaceTool;
  /** Target long edge in pixels (1200 to 6000; 6000 is 24–27 MP). */
  readonly longEdge: number;
  /** Sub-variant label (e.g. 'small' | 'medium' | 'large' | 'pale' | 'dark'). */
  readonly detail: string;
  /** Primary fault anchor(s) in fractional photo coordinates. */
  readonly at?: readonly Point2[];
  /** End point for a scratch, or second corner/radii hint for a patch. */
  readonly to?: Point2;
  /** Fault radius as a share of face width. */
  readonly size?: number;
  /** Optional closed outline hint for the "level" stroke (in fractional coordinates). */
  readonly outline?: readonly Point2[];
}

export const FACE_CASES: readonly FaceCase[] = [
  // ===================== WORK HALF (20 cases: portrait-curls, portrait-day, man-dark-skin) =====================
  {
    id: 'w01-pimple-small-light', half: 'work', photo: 'portrait-curls', kind: 'pimple', tool: 'touch-up-portrait',
    longEdge: 1200, detail: 'small', at: [[0.595, 0.282], [0.652, 0.448]], size: 0.010,
  },
  {
    id: 'w02-pimple-medium-dark', half: 'work', photo: 'skin/man-dark-skin', kind: 'pimple', tool: 'touch-up-portrait',
    longEdge: 2400, detail: 'medium', at: [[0.460, 0.245], [0.675, 0.458]], size: 0.015,
  },
  {
    id: 'w03-pimple-large-light-24mp', half: 'work', photo: 'portrait-curls', kind: 'pimple', tool: 'touch-up-portrait',
    longEdge: 6000, detail: 'large', at: [[0.648, 0.438], [0.598, 0.556]], size: 0.022,
  },
  {
    id: 'w04-scratch-light', half: 'work', photo: 'portrait-curls', kind: 'scratch', tool: 'find-specks',
    longEdge: 1800, detail: 'pale', at: [[0.625, 0.422]], to: [0.678, 0.468],
  },
  {
    id: 'w05-scratch-dark-24mp', half: 'work', photo: 'skin/man-dark-skin', kind: 'scratch', tool: 'find-specks',
    longEdge: 6000, detail: 'pale', at: [[0.435, 0.220]], to: [0.595, 0.262],
  },
  {
    id: 'w06-blotches-smooth-light', half: 'work', photo: 'portrait-curls', kind: 'red-blotches', tool: 'smooth-skin',
    longEdge: 1500, detail: 'cheek', at: [[0.648, 0.448], [0.595, 0.286]], size: 0.075,
  },
  {
    id: 'w07-blotches-smooth-dark-24mp', half: 'work', photo: 'skin/man-dark-skin', kind: 'red-blotches', tool: 'smooth-skin',
    longEdge: 6000, detail: 'forehead-cheek', at: [[0.525, 0.240], [0.380, 0.455]], size: 0.080,
  },
  {
    id: 'w08-blotches-level-light', half: 'work', photo: 'portrait-curls', kind: 'red-blotches', tool: 'level',
    longEdge: 2400, detail: 'forehead', at: [[0.596, 0.285]], size: 0.075,
    outline: [[0.562, 0.256], [0.630, 0.256], [0.636, 0.286], [0.628, 0.314], [0.564, 0.314], [0.556, 0.286]],
  },
  {
    id: 'w09-rings-eyes-light', half: 'work', photo: 'portrait-curls', kind: 'dark-rings', tool: 'touch-up-eyes',
    longEdge: 1600, detail: 'both-eyes',
  },
  {
    id: 'w10-rings-eyes-dark-24mp', half: 'work', photo: 'skin/man-dark-skin', kind: 'dark-rings', tool: 'touch-up-eyes',
    longEdge: 6000, detail: 'both-eyes',
  },
  {
    id: 'w11-rings-level-dark', half: 'work', photo: 'skin/man-dark-skin', kind: 'dark-rings', tool: 'level',
    longEdge: 2200, detail: 'left-under-eye',
    outline: [[0.340, 0.394], [0.420, 0.398], [0.494, 0.394], [0.496, 0.428], [0.420, 0.436], [0.338, 0.424]],
  },
  {
    id: 'w12-shine-portrait-light', half: 'work', photo: 'portrait-day', kind: 'forehead-shine', tool: 'touch-up-portrait',
    longEdge: 2000, detail: 'forehead', at: [[0.594, 0.282]], size: 0.11,
  },
  {
    id: 'w13-shine-smooth-dark-24mp', half: 'work', photo: 'skin/man-dark-skin', kind: 'forehead-shine', tool: 'smooth-skin',
    longEdge: 6000, detail: 'forehead', at: [[0.525, 0.238]], size: 0.10,
  },
  {
    id: 'w14-dry-smooth-dark', half: 'work', photo: 'skin/man-dark-skin', kind: 'dry-patch', tool: 'smooth-skin',
    longEdge: 1800, detail: 'cheek', at: [[0.382, 0.456]], size: 0.068,
  },
  {
    id: 'w15-dry-level-light-24mp', half: 'work', photo: 'portrait-curls', kind: 'dry-patch', tool: 'level',
    longEdge: 6000, detail: 'cheek', at: [[0.652, 0.445]], size: 0.070,
    outline: [[0.624, 0.412], [0.680, 0.412], [0.686, 0.446], [0.678, 0.482], [0.626, 0.482], [0.618, 0.446]],
  },
  {
    id: 'w16-clean-portrait-light', half: 'work', photo: 'portrait-curls', kind: 'clean', tool: 'touch-up-portrait',
    longEdge: 1400, detail: 'untouched',
  },
  {
    id: 'w17-clean-portrait-dark-24mp', half: 'work', photo: 'skin/man-dark-skin', kind: 'clean', tool: 'touch-up-portrait',
    longEdge: 6000, detail: 'untouched',
  },
  {
    id: 'w18-clean-specks-light', half: 'work', photo: 'portrait-day', kind: 'clean', tool: 'find-specks',
    longEdge: 2000, detail: 'untouched',
  },
  {
    id: 'w19-clean-smooth-dark', half: 'work', photo: 'skin/man-dark-skin', kind: 'clean', tool: 'smooth-skin',
    longEdge: 1600, detail: 'untouched',
  },
  {
    id: 'w20-clean-level-light', half: 'work', photo: 'portrait-curls', kind: 'clean', tool: 'level',
    longEdge: 3000, detail: 'untouched',
    outline: [[0.562, 0.258], [0.628, 0.258], [0.634, 0.286], [0.626, 0.312], [0.564, 0.312], [0.558, 0.286]],
  },

  // ===================== COUNT HALF (20 cases: freckles-fair-skin, woman-dark-skin) =====================
  {
    id: 'c01-pimple-small-light', half: 'count', photo: 'skin/freckles-fair-skin', kind: 'pimple', tool: 'touch-up-portrait',
    longEdge: 1200, detail: 'small', at: [[0.435, 0.258], [0.625, 0.482]], size: 0.010,
  },
  {
    id: 'c02-pimple-medium-dark', half: 'count', photo: 'skin/woman-dark-skin', kind: 'pimple', tool: 'touch-up-portrait',
    longEdge: 2400, detail: 'medium', at: [[0.460, 0.262], [0.595, 0.495]], size: 0.015,
  },
  {
    id: 'c03-pimple-large-dark-24mp', half: 'count', photo: 'skin/woman-dark-skin', kind: 'pimple', tool: 'touch-up-portrait',
    longEdge: 6000, detail: 'large', at: [[0.585, 0.492], [0.435, 0.598]], size: 0.022,
  },
  {
    id: 'c04-scratch-light', half: 'count', photo: 'skin/freckles-fair-skin', kind: 'scratch', tool: 'find-specks',
    longEdge: 1800, detail: 'pale', at: [[0.555, 0.462]], to: [0.675, 0.515],
  },
  {
    id: 'c05-scratch-dark-24mp', half: 'count', photo: 'skin/woman-dark-skin', kind: 'scratch', tool: 'find-specks',
    longEdge: 6000, detail: 'pale', at: [[0.385, 0.242]], to: [0.535, 0.282],
  },
  {
    id: 'c06-blotches-smooth-light', half: 'count', photo: 'skin/freckles-fair-skin', kind: 'red-blotches', tool: 'smooth-skin',
    longEdge: 1500, detail: 'forehead-cheek', at: [[0.445, 0.258], [0.618, 0.488]], size: 0.075,
  },
  {
    id: 'c07-blotches-smooth-dark-24mp', half: 'count', photo: 'skin/woman-dark-skin', kind: 'red-blotches', tool: 'smooth-skin',
    longEdge: 6000, detail: 'forehead-cheek', at: [[0.465, 0.264], [0.588, 0.495]], size: 0.080,
  },
  {
    id: 'c08-blotches-level-dark', half: 'count', photo: 'skin/woman-dark-skin', kind: 'red-blotches', tool: 'level',
    longEdge: 2400, detail: 'forehead', at: [[0.462, 0.264]], size: 0.075,
    outline: [[0.372, 0.228], [0.552, 0.228], [0.562, 0.264], [0.548, 0.298], [0.376, 0.298], [0.362, 0.264]],
  },
  {
    id: 'c09-rings-eyes-light', half: 'count', photo: 'skin/freckles-fair-skin', kind: 'dark-rings', tool: 'touch-up-eyes',
    longEdge: 1600, detail: 'both-eyes',
  },
  {
    id: 'c10-rings-eyes-dark-24mp', half: 'count', photo: 'skin/woman-dark-skin', kind: 'dark-rings', tool: 'touch-up-eyes',
    longEdge: 6000, detail: 'both-eyes',
  },
  {
    id: 'c11-rings-level-light', half: 'count', photo: 'skin/freckles-fair-skin', kind: 'dark-rings', tool: 'level',
    longEdge: 2200, detail: 'right-under-eye',
    outline: [[0.474, 0.398], [0.548, 0.402], [0.622, 0.396], [0.624, 0.436], [0.548, 0.444], [0.472, 0.432]],
  },
  {
    id: 'c12-shine-portrait-light', half: 'count', photo: 'skin/freckles-fair-skin', kind: 'forehead-shine', tool: 'touch-up-portrait',
    longEdge: 2000, detail: 'forehead', at: [[0.445, 0.255]], size: 0.11,
  },
  {
    id: 'c13-shine-smooth-dark-24mp', half: 'count', photo: 'skin/woman-dark-skin', kind: 'forehead-shine', tool: 'smooth-skin',
    longEdge: 6000, detail: 'forehead', at: [[0.468, 0.262]], size: 0.10,
  },
  {
    id: 'c14-dry-smooth-light', half: 'count', photo: 'skin/freckles-fair-skin', kind: 'dry-patch', tool: 'smooth-skin',
    longEdge: 1800, detail: 'cheek', at: [[0.620, 0.490]], size: 0.068,
  },
  {
    id: 'c15-dry-level-dark-24mp', half: 'count', photo: 'skin/woman-dark-skin', kind: 'dry-patch', tool: 'level',
    longEdge: 6000, detail: 'cheek', at: [[0.585, 0.495]], size: 0.070,
    outline: [[0.518, 0.448], [0.650, 0.448], [0.658, 0.495], [0.646, 0.540], [0.522, 0.540], [0.512, 0.495]],
  },
  {
    id: 'c16-clean-portrait-light', half: 'count', photo: 'skin/freckles-fair-skin', kind: 'clean', tool: 'touch-up-portrait',
    longEdge: 1400, detail: 'untouched',
  },
  {
    id: 'c17-clean-portrait-dark-24mp', half: 'count', photo: 'skin/woman-dark-skin', kind: 'clean', tool: 'touch-up-portrait',
    longEdge: 6000, detail: 'untouched',
  },
  {
    id: 'c18-clean-specks-dark', half: 'count', photo: 'skin/woman-dark-skin', kind: 'clean', tool: 'find-specks',
    longEdge: 2000, detail: 'untouched',
  },
  {
    id: 'c19-clean-smooth-light', half: 'count', photo: 'skin/freckles-fair-skin', kind: 'clean', tool: 'smooth-skin',
    longEdge: 1600, detail: 'untouched',
  },
  {
    id: 'c20-clean-level-dark', half: 'count', photo: 'skin/woman-dark-skin', kind: 'clean', tool: 'level',
    longEdge: 3000, detail: 'untouched',
    outline: [[0.376, 0.232], [0.548, 0.232], [0.556, 0.264], [0.544, 0.296], [0.380, 0.296], [0.368, 0.264]],
  },
];
