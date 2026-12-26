import { effectParamDisplayLabel } from '@/lib/effect/effectParamLabels';
import { opDisplayLabel, type OpCategory, type OpDefinition } from '@/engine/ops/registry';

export interface OpCategoryGroup {
  category: OpCategory;
  ops: OpDefinition[];
}

export interface AdjustmentSearchEmptyState {
  actionLabel: string;
  body: string;
  title: string;
}

interface AdjustmentSearchMetadata {
  description: string;
  keywords: readonly string[];
}

const ADJUSTMENT_SEARCH_METADATA = {
  'brightness-contrast': {
    description: 'Quickly rebalance overall lightness and punch with two familiar tone controls.',
    keywords: ['brighten', 'brighter', 'lighten', 'lighter', 'darken', 'darker', 'contrast', 'punch', 'basic', 'dull', 'flat', 'faded'],
  },
  levels: {
    description: 'Set black, white, gamma, and output points against the image histogram.',
    keywords: ['histogram', 'black point', 'white point', 'gamma', 'input', 'output', 'auto levels', 'dull', 'flat', 'haze'],
  },
  curves: {
    description: 'Shape tonal response with editable points per value, RGB, or alpha channel.',
    keywords: ['tone curve', 'rgb curve', 's curve', 'contrast', 'channel', 'brighten', 'darken'],
  },
  'shadows-highlights': {
    description: 'Lift dark areas or recover bright areas with a local luminance mask.',
    keywords: ['shadow', 'highlight', 'recover', 'lift', 'sky', 'backlit', 'local tone', 'too dark', 'too bright'],
  },
  exposure: {
    description: 'Adjust scene exposure in stops while keeping black-level control close at hand.',
    keywords: ['stops', 'light', 'ev', 'black level', 'brightness', 'brighten', 'brighter', 'lighten', 'darken', 'darker', 'underexposed', 'overexposed', 'too dark', 'too bright'],
  },
  threshold: {
    description: 'Convert tones into hard black and white using low and high cutoff points.',
    keywords: ['binary', 'black white', 'cutoff', 'mask', 'poster'],
  },
  'invert-perceptual': {
    description: 'Invert colors in perceptual space for a classic photographic negative.',
    keywords: ['negative', 'reverse', 'opposite', 'gamma'],
  },
  'invert-linear': {
    description: 'Invert colors in linear light for physically consistent value reversal.',
    keywords: ['negative', 'reverse', 'linear', 'light'],
  },
  desaturate: {
    description: 'Remove color using GIMP-style luminance, luma, lightness, average, or value modes.',
    keywords: ['grayscale', 'greyscale', 'black white', 'monochrome', 'bw'],
  },
  posterize: {
    description: 'Reduce tonal levels for banded graphic color and poster-style looks.',
    keywords: ['banding', 'levels', 'flat', 'graphic', 'poster'],
  },
  'hue-saturation': {
    description: 'Tune hue, saturation, and lightness globally or by individual color range.',
    keywords: ['hsl', 'color mixer', 'hsl mixer', 'per color', 'single color', 'one color', 'boost color', 'colorize', 'range', 'vibrance', 'saturation'],
  },
  'color-balance': {
    description: 'Push shadows, midtones, and highlights along cyan-red, magenta-green, and yellow-blue axes.',
    keywords: ['cast', 'tint', 'shadows', 'midtones', 'highlights', 'grade'],
  },
  'selective-color': {
    description: 'Shift CMYK ink balance within individual color and tonal ranges.',
    keywords: ['selective color', 'color mixer', 'cmyk', 'ink', 'range', 'grade', 'color correction'],
  },
  'gaussian-blur': {
    description: 'Soften detail with a smooth Gaussian radius on X and Y axes.',
    keywords: ['soften', 'smooth', 'defocus', 'blur', 'bokeh', 'heavy', 'large'],
  },
  'unsharp-mask': {
    description: 'Sharpen edges with radius, amount, and threshold controls.',
    keywords: ['usm', 'crisp', 'detail', 'edge', 'clarity'],
  },
  sharpen: {
    description: 'Apply direct detail sharpening with radius, strength, and threshold.',
    keywords: ['crisp', 'detail', 'edge', 'clarity'],
  },
  'noise-rgb': {
    description: 'Add channel-specific RGB noise with seed and distribution controls.',
    keywords: ['grain', 'static', 'speckle', 'texture', 'random'],
  },
  'noise-hsv': {
    description: 'Perturb hue, saturation, and value for colorful texture and variation.',
    keywords: ['grain', 'static', 'speckle', 'color noise', 'random'],
  },
  spread: {
    description: 'Randomly displace each pixel within a radius to scatter and roughen detail.',
    keywords: ['spread', 'scatter', 'diffuse', 'jitter', 'displace', 'noise'],
  },
  pixelize: {
    description: 'Block pixels into configurable mosaic cells with offset and aspect controls.',
    keywords: ['mosaic', 'pixelate', 'censor', 'blocks', 'retro'],
  },
  vibrance: {
    description: 'Boost muted colors while protecting already saturated areas.',
    keywords: ['saturation', 'color pop', 'vivid', 'muted', 'boost', 'colorful', 'dull colors', 'faded'],
  },
  'color-temperature': {
    description: 'Warm, cool, or tint the image for white-balance correction.',
    keywords: ['white balance', 'kelvin', 'warm', 'warmer', 'warmth', 'cool', 'cooler', 'tint', 'yellow cast', 'yellowish', 'blue cast', 'color cast', 'orange', 'grey card', 'gray card'],
  },
  'black-white': {
    description: 'Build a monochrome mix from individual color-channel contributions.',
    keywords: ['grayscale', 'greyscale', 'monochrome', 'bw', 'b&w', 'deep sky', 'channel mix'],
  },
  'channel-mixer': {
    description: 'Remap RGB channels into each output channel, with optional monochrome output.',
    keywords: ['rgb', 'channels', 'color mixer', 'monochrome', 'mix', 'matrix'],
  },
  solarize: {
    description: 'Partially invert tones above a threshold for darkroom-style solarization.',
    keywords: ['negative', 'darkroom', 'invert', 'threshold', 'surreal'],
  },
  'box-blur': {
    description: 'Apply a fast rectangular blur with independent horizontal and vertical radius.',
    keywords: ['soften', 'smooth', 'blur', 'fast'],
  },
  'motion-blur': {
    description: 'Smear detail along an angle to suggest camera movement or speed.',
    keywords: ['speed', 'streak', 'directional', 'movement', 'blur'],
  },
  'radial-blur': {
    description: 'Blur around a center point with spin or zoom for rotation or dolly motion.',
    keywords: ['radial', 'spin', 'zoom blur', 'circular', 'rotational', 'blur'],
  },
  vignette: {
    description: 'Darken or lighten image edges with midpoint, roundness, and feather controls.',
    keywords: ['edges', 'corners', 'frame', 'focus', 'lomo'],
  },
  emboss: {
    description: 'Convert luminance into raised relief using azimuth, elevation, and depth.',
    keywords: ['relief', '3d', 'engrave', 'raised', 'surface'],
  },
  'edge-detect': {
    description: 'Find high-contrast contours and turn them into an outline-style layer.',
    keywords: ['outline', 'contour', 'sobel', 'lines', 'edges'],
  },
  glow: {
    description: 'Bloom bright areas with soft radius, strength, and threshold controls.',
    keywords: ['bloom', 'halo', 'dreamy', 'light', 'soft'],
  },
  halftone: {
    description: 'Translate tones into angled print-style dots with adjustable dot size.',
    keywords: ['dots', 'comic', 'newspaper', 'print', 'screen'],
  },
  twirl: {
    description: 'Spin pixels around the center with controllable angle and radius.',
    keywords: ['swirl', 'spin', 'rotate', 'distort', 'warp'],
  },
  ripple: {
    description: 'Wave pixels horizontally, vertically, or both with amplitude and wavelength.',
    keywords: ['wave', 'water', 'distort', 'wobble', 'sine'],
  },
  waves: {
    description: 'Ripple pixels outward in concentric rings from a center point.',
    keywords: ['waves', 'concentric', 'ripple rings', 'water', 'pond', 'radial', 'distort'],
  },
  pinch: {
    description: 'Pull pixels inward or push them outward for pinch and bulge distortion.',
    keywords: ['bulge', 'spherize', 'warp', 'punch', 'lens'],
  },
  'lens-distortion': {
    description: 'Correct or add barrel and pincushion lens curvature with main, edge, and zoom controls.',
    keywords: ['lens', 'barrel', 'pincushion', 'distortion', 'fisheye', 'geometry', 'warp'],
  },
  'lens-correction': {
    description: 'Fix barrel or pincushion curvature, dark corners, and color fringing. You set each amount by eye.',
    keywords: ['lens', 'correction', 'fix', 'barrel', 'pincushion', 'profile', 'de-fringe', 'defringe', 'purple fringing', 'chromatic aberration', 'vignette', 'fall-off', 'optical centre', 'photography'],
  },
  'polar-coords': {
    description: 'Convert rectangular coordinates to polar space or unwrap polar imagery back.',
    keywords: ['wrap', 'unwrap', 'panorama', 'circle', 'distort'],
  },
  'gradient-map': {
    description: 'Map shadows and highlights through custom colors for duotone grading.',
    keywords: ['duotone', 'color grade', 'tone map', 'gradient', 'tint'],
  },
  '3d-lut': {
    description: 'Apply a locally imported 3D color lookup table non-destructively in the linear working space.',
    keywords: ['cube', 'lut', 'grade', 'color grade', 'lookup table', 'film look'],
  },
  tritone: {
    description: 'Map shadows, midtones, and highlights through three ink colors for a tritone print look.',
    keywords: ['tritone', 'duotone', 'quadtone', 'ink', 'print', 'tone map', 'color grade', 'risograph'],
  },
  sepia: {
    description: 'Apply a classic warm sepia monochrome tone with adjustable strength.',
    keywords: ['sepia', 'vintage', 'antique', 'brown', 'old photo', 'monochrome', 'toner'],
  },
  'photo-filter': {
    description: 'Apply a color filter with density while optionally preserving luminosity.',
    keywords: ['warming', 'cooling', 'tint', 'cast', 'gel'],
  },
  'color-fill': {
    description: 'Overlay a solid color at adjustable opacity as a live fill effect.',
    keywords: ['solid', 'tint', 'overlay', 'fill', 'wash'],
  },
  clarity: {
    description: 'Increase or soften local midtone contrast for texture and presence.',
    keywords: ['midtone', 'texture', 'local contrast', 'punch', 'detail'],
  },
  'split-toning': {
    description: 'Tint shadows and highlights separately with balance and amount controls.',
    keywords: ['duotone', 'grade', 'shadows', 'highlights', 'teal orange'],
  },
  'chromatic-aberration': {
    description: 'Offset RGB channels for lens fringe, glitch, and dispersion looks.',
    keywords: ['rgb shift', 'fringe', 'lens', 'dispersion', 'glitch'],
  },
  'film-grain': {
    description: 'Layer realistic grain with size, intensity, and monochrome controls.',
    keywords: ['analog', 'texture', 'noise', 'grain', 'film'],
  },
  kaleidoscope: {
    description: 'Mirror the image into repeated radial segments for symmetrical patterns.',
    keywords: ['mirror', 'symmetry', 'repeat', 'mandala', 'distort'],
  },
  'oil-paint': {
    description: 'Smooth pixels into painterly strokes with a controllable sampling radius.',
    keywords: ['painterly', 'brush', 'artistic', 'smear', 'paint'],
  },
  'smooth-skin': {
    description: 'Even out blotches, redness and shine on the skin alone, and keep its pores.',
    keywords: ['skin', 'smooth', 'soften', 'face', 'portrait', 'retouch', 'blotches', 'blemish', 'pimple', 'acne', 'redness', 'shine', 'shiny', 'wrinkles', 'beauty', 'airbrush'],
  },
  'tilt-shift': {
    description: 'Blur outside a focus band for miniature and depth-of-field looks.',
    keywords: ['miniature', 'dof', 'depth of field', 'focus', 'bokeh'],
  },
  scanlines: {
    description: 'Add CRT-style horizontal lines with RGB shift and intensity controls.',
    keywords: ['crt', 'retro', 'tv', 'monitor', 'screen'],
  },
  'high-pass': {
    description: 'Isolate high-frequency detail for sharpening and texture workflows.',
    keywords: ['frequency', 'detail', 'sharpen', 'texture', 'edges'],
  },
  comic: {
    description: 'Flatten color levels and emphasize edges for a comic-book treatment.',
    keywords: ['cartoon', 'toon', 'ink', 'posterize', 'graphic'],
  },
  sketch: {
    description: 'Turn luminance detail into a pencil-like drawn line treatment.',
    keywords: ['pencil', 'drawing', 'line art', 'hand drawn'],
  },
  dither: {
    description: 'Reduce tones into patterned steps for retro ordered-dither output.',
    keywords: ['retro', 'bayer', 'pixel art', 'reduced color', 'pattern'],
  },
  'lens-flare': {
    description: 'Place a colored flare highlight with position, intensity, and size.',
    keywords: ['sun', 'glare', 'light', 'bloom', 'cinematic'],
  },
  'light-leak': {
    description: 'Wash the frame with an angled analog color leak.',
    keywords: ['film', 'analog', 'flare', 'warm', 'lomo'],
  },
  clouds: {
    description: 'Generate layered cloud texture between two colors with scale and detail.',
    keywords: ['render', 'fog', 'noise', 'texture', 'generate'],
  },
  glitch: {
    description: 'Break the image into digital blocks with RGB shift and displacement.',
    keywords: ['datamosh', 'digital', 'rgb shift', 'blocks', 'distort'],
  },
} satisfies Record<OpDefinition['type'], AdjustmentSearchMetadata>;

function adjustmentSearchMetadata(op: OpDefinition): AdjustmentSearchMetadata {
  return ADJUSTMENT_SEARCH_METADATA[op.type];
}

function matchesOp(op: OpDefinition, normalizedQuery: string): boolean {
  const metadata = adjustmentSearchMetadata(op);

  const query = plainWords(normalizedQuery);
  if ([op.label, opDisplayLabel(op.type)].some((label) => label.toLowerCase().includes(normalizedQuery) || (query && plainWords(label).includes(query)))) {
    return true;
  }

  if (op.category.toLowerCase().includes(normalizedQuery)) {
    return true;
  }

  if (metadata.description.toLowerCase().includes(normalizedQuery)) {
    return true;
  }

  if (op.params.some((param) => param.label.toLowerCase().includes(normalizedQuery) || effectParamDisplayLabel(op.type, param).toLowerCase().includes(normalizedQuery))) {
    return true;
  }

  return metadata.keywords.some((keyword) => keyword.toLowerCase().includes(normalizedQuery));
}

/** "Black & White", "black and white" and "black white" read alike, as do "Hue-Saturation" and "hue saturation". */
function plainWords(text: string): string {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word && word !== 'and').join(' ');
}

/** How well a match fits, best first: Enter in the picker adds the first row, so a typed name must win over a mention. */
function opMatchRank(op: OpDefinition, normalizedQuery: string): number {
  // The name on the row, and the registered one it may stand for ("color temperature" for White Balance).
  const labels = [op.label, opDisplayLabel(op.type)].map(plainWords);
  const query = plainWords(normalizedQuery);
  if (query && labels.includes(query)) return 0;
  if (query && labels.some((label) => label.startsWith(query))) return 1;
  if (query && labels.some((label) => (' ' + label).includes(' ' + query))) return 2;
  if (op.label.toLowerCase().includes(normalizedQuery)) return 3;
  return adjustmentSearchMetadata(op).keywords.some((keyword) => keyword.toLowerCase().startsWith(normalizedQuery)) ? 4 : 5;
}

/** The categories that hold a match, best match first; equal matches keep the catalog order. */
export function filterOpCategories(categories: readonly OpCategoryGroup[], query: string): OpCategoryGroup[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return categories.map((category) => ({ ...category, ops: [...category.ops] }));
  }

  return categories
    .map((category) => {
      const ranked = category.ops.filter((op) => matchesOp(op, normalizedQuery))
        .map((op) => ({ op, rank: opMatchRank(op, normalizedQuery) }))
        .sort((a, b) => a.rank - b.rank);
      return { best: ranked[0]?.rank ?? Infinity, group: { ...category, ops: ranked.map(({ op }) => op) } };
    })
    .filter(({ group }) => group.ops.length > 0)
    .sort((a, b) => a.best - b.best)
    .map(({ group }) => group);
}

export function opDescription(op: OpDefinition): string {
  return adjustmentSearchMetadata(op).description;
}

export function adjustmentSearchEmptyState(query: string): AdjustmentSearchEmptyState | null {
  const trimmed = query.trim();

  if (!trimmed) {
    return null;
  }

  return {
    actionLabel: 'Clear Search',
    body: 'No adjustments or filters match “' + trimmed + '”. Clear Search to see the full list.',
    title: 'No matching adjustments',
  };
}

export function countOps(categories: readonly OpCategoryGroup[]): number {
  return categories.reduce((count, category) => count + category.ops.length, 0);
}

export function flattenOps(categories: readonly OpCategoryGroup[]): OpDefinition[] {
  const ops: OpDefinition[] = [];

  for (const category of categories) {
    ops.push(...category.ops);
  }

  return ops;
}

export function firstOp(categories: readonly OpCategoryGroup[]): OpDefinition | null {
  for (const category of categories) {
    const op = category.ops[0];
    if (op) {
      return op;
    }
  }

  return null;
}
