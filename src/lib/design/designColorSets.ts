import { clamp01, hexToRgba, hsvToRgb, rgbaToHex, rgbToHsv } from '@/lib/color/color';
import { colorContrastRatio } from '@/lib/color/colorContrast';
import { inkThatReadsOn } from '@/lib/color/inkThatReads';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { keepTextLinesInPlace } from '@/lib/text/textLinePlace';
import { wholeTextStyle } from '@/lib/text/textRunFormatting';
import { pathFillPaints } from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import type { Layer, TextContent } from '@/model/Layer';
import { cloneVectorContent } from '@/model/VectorContent';
import { layerWithReadableRefit } from '@/state/textStyleLayer';

import { designLayerRole, type DesignColorRole } from './designLayerRoles';

export interface DesignPalette {
  readonly ground: string;
  readonly surface: string;
  readonly ink: string;
  readonly muted: string;
  readonly accent: string;
  readonly accentInk: string;
  readonly rule: string;
  readonly frame: string;
}

export type CuratedDesignColorSetId =
  | 'warm-paper'
  | 'gallery-white'
  | 'espresso'
  | 'sage-linen'
  | 'terracotta-sand';

export type DesignColorSetId = CuratedDesignColorSetId | 'from-photo';

export interface DesignColorSet {
  readonly id: DesignColorSetId;
  readonly name: string;
  readonly palette: DesignPalette;
}

/** Five restrained print-inspired paper-and-ink sets; the sixth is derived live from the photo. */
export const CURATED_DESIGN_COLOR_SETS: readonly DesignColorSet[] = [
  {
    id: 'warm-paper',
    name: 'Warm Paper',
    palette: {
      ground: '#f6f3ee',
      surface: '#ebe4da',
      ink: '#1d1b18',
      muted: '#615950',
      accent: '#ad4f36',
      accentInk: '#faf7f2',
      rule: '#cfc6ba',
      frame: '#e5ddd1',
    },
  },
  {
    id: 'gallery-white',
    name: 'Gallery White',
    palette: {
      ground: '#ffffff',
      surface: '#f2f1ee',
      ink: '#151515',
      muted: '#5f5e5a',
      accent: '#242424',
      accentInk: '#ffffff',
      rule: '#d8d6d0',
      frame: '#ecebe7',
    },
  },
  {
    id: 'espresso',
    name: 'Espresso',
    palette: {
      ground: '#181614',
      surface: '#24201d',
      ink: '#f3eee7',
      muted: '#afa69c',
      accent: '#c87256',
      accentInk: '#181614',
      rule: '#3f3833',
      frame: '#2b2622',
    },
  },
  {
    id: 'sage-linen',
    name: 'Sage Linen',
    palette: {
      ground: '#eef1ec',
      surface: '#e0e6dd',
      ink: '#1c2620',
      muted: '#526157',
      accent: '#395244',
      accentInk: '#f4f7f2',
      rule: '#c3cdc0',
      frame: '#d7dfd4',
    },
  },
  {
    id: 'terracotta-sand',
    name: 'Terracotta Sand',
    palette: {
      ground: '#f3ebe3',
      surface: '#e7dacd',
      ink: '#261c17',
      muted: '#6c584c',
      accent: '#9c4a32',
      accentInk: '#faf4ee',
      rule: '#d0bfb0',
      frame: '#e0d1c2',
    },
  },
];

const FALLBACK_PHOTO_PALETTE: DesignPalette = {
  ground: '#efede9',
  surface: '#e2ded8',
  ink: '#1b1a18',
  muted: '#5d5953',
  accent: '#4a4640',
  accentInk: '#f7f5f2',
  rule: '#cac4bc',
  frame: '#dbd6cf',
};

export function curatedDesignColorSet(id: CuratedDesignColorSetId): DesignColorSet {
  return CURATED_DESIGN_COLOR_SETS.find((entry) => entry.id === id) ?? CURATED_DESIGN_COLOR_SETS[0]!;
}

function hslToHex(h: number, s: number, l: number): string {
  const cl = clamp01(l);
  const cs = clamp01(s);
  const v = cl + cs * Math.min(cl, 1 - cl);
  const sv = v <= 1e-6 ? 0 : 2 * (1 - cl / v);
  return rgbaToHex(hsvToRgb(h, sv, v)).slice(0, 7).toLowerCase();
}

function hexToHsl(hex: string): { readonly h: number; readonly s: number; readonly l: number } {
  const { r, g, b } = hexToRgba(hex);
  const { h, s, v } = rgbToHsv(r, g, b);
  const l = v * (1 - s / 2);
  const room = Math.min(l, 1 - l);
  return { h, s: room <= 1e-6 ? 0 : (v - l) / room, l };
}

function mixHex(a: string, b: string, share: number): string {
  const t = clamp01(share);
  const x = hexToRgba(a);
  const y = hexToRgba(b);
  return rgbaToHex({
    r: x.r + (y.r - x.r) * t,
    g: x.g + (y.g - x.g) * t,
    b: x.b + (y.b - x.b) * t,
    a: 1,
  }).slice(0, 7).toLowerCase();
}

/**
 * Turns a photo's main colors (dark to light) into a print-ready paper-and-ink color set:
 * a whisper-tinted light ground pulled from the photo, deep legible ink, a calm secondary tone,
 * and one characterful accent from the photo's strongest mid-tone.
 */
export function derivePhotoColorSet(mainColors: readonly string[]): DesignColorSet {
  const parsed = mainColors.map((hex) => ({ hex, ...hexToHsl(hex) }));
  if (parsed.length === 0) {
    return { id: 'from-photo', name: 'From Photo', palette: FALLBACK_PHOTO_PALETTE };
  }

  // Pick the most expressive color that isn't near-black or near-white as the accent seed.
  const accentSeed = [...parsed].sort((a, b) => {
    const score = (entry: { readonly s: number; readonly l: number }) =>
      entry.s * (1 - Math.abs(entry.l - 0.46) * 1.4);
    return score(b) - score(a);
  })[0]!;

  // Pick a calm light/mid hue for the tinted paper, falling back to the accent hue.
  const paperSeed = parsed.find((entry) => entry.l >= 0.45 && entry.l <= 0.9 && entry.s >= 0.08) ?? accentSeed;
  const darkSeed = parsed[0]!;

  const paperSat = Math.min(0.24, Math.max(0.05, paperSeed.s * 0.34));
  const ground = hslToHex(paperSeed.h, paperSat, 0.955);
  const surface = hslToHex(paperSeed.h, Math.min(0.28, paperSat + 0.04), 0.905);
  const frame = hslToHex(paperSeed.h, Math.min(0.26, paperSat + 0.03), 0.875);
  const ink = hslToHex(darkSeed.h, Math.min(0.2, darkSeed.s * 0.4), 0.11);

  // Step muted darker until it holds WCAG AA (4.6:1) against both ground and surface.
  let mutedL = 0.38;
  let muted = hslToHex(paperSeed.h, Math.min(0.18, paperSat + 0.04), mutedL);
  while (mutedL > 0.16 && (colorContrastRatio(surface, muted) < 4.6 || colorContrastRatio(ground, muted) < 4.6)) {
    mutedL -= 0.025;
    muted = hslToHex(paperSeed.h, Math.min(0.18, paperSat + 0.04), mutedL);
  }

  // Keep the photo's character in the accent while holding clean contrast against ground and its own ink.
  const accentSat = clamp01(Math.min(0.62, Math.max(0.18, accentSeed.s * 0.85)));
  let accentL = clamp01(Math.min(0.44, Math.max(0.24, accentSeed.l)));
  let accent = hslToHex(accentSeed.h, accentSat, accentL);
  while (accentL > 0.2 && colorContrastRatio(ground, accent) < 4.5) {
    accentL -= 0.025;
    accent = hslToHex(accentSeed.h, accentSat, accentL);
  }
  const accentInk = inkThatReadsOn(accent);
  const rule = mixHex(ground, ink, 0.18);

  return {
    id: 'from-photo',
    name: 'From Photo',
    palette: { ground, surface, ink, muted, accent, accentInk, rule, frame },
  };
}

export function roleColor(palette: DesignPalette, role: DesignColorRole): string {
  return palette[role];
}

/** One layer in `color`: text changes its ink, shapes change their enabled fill and/or stroke. */
function recoloredLayer(layer: Layer, color: string): Layer {
  if (layer.text) {
    const patch = wholeTextStyle(layer.text, { color });
    const text: TextContent = { ...layer.text, ...patch };
    if (!text.runs) delete text.runs;
    return layerWithReadableRefit(layer, { ...layer, text: 'runs' in patch ? keepTextLinesInPlace(layer.text, text) : text });
  }
  if (!layer.vector) return layer;
  const vector = cloneVectorContent(layer.vector);
  for (const { fill, path, stroke } of vector.shapes) {
    const fills = fill.enabled && pathFillPaints(path);
    if (fills) {
      fill.color = color;
      delete fill.gradient;
    }
    if (stroke.enabled) {
      stroke.color = color;
    }
    if (!fills && !stroke.enabled) {
      fill.color = color;
      fill.enabled = true;
    }
  }
  return { ...layer, vector };
}

/** Every unlocked design color-role layer updated to `palette`, for one-step commit via `recolorTogether`. */
export function recolorDesignLayers(document: Document, palette: DesignPalette): Map<string, Layer> {
  const changed = new Map<string, Layer>();
  for (const layer of document.layers) {
    if (layerHasLockedAncestry(document, layer)) continue;
    const role = designLayerRole(layer);
    if (!role) continue;
    const next = recoloredLayer(layer, roleColor(palette, role));
    if (JSON.stringify([layer.text, layer.vector, layer.styles]) !== JSON.stringify([next.text, next.vector, next.styles])) {
      changed.set(layer.id, next);
    }
  }
  return changed;
}

function layerOwnColor(layer: Layer): string | null {
  if (layer.text) return layer.text.color.toLowerCase();
  const shape = layer.vector?.shapes[0];
  if (!shape) return null;
  if (shape.fill.enabled && pathFillPaints(shape.path)) return shape.fill.color.toLowerCase();
  if (shape.stroke.enabled) return shape.stroke.color.toLowerCase();
  return null;
}

/** Which color set in `sets` matches the document's current design layers, or null if customized. */
export function matchingDesignColorSetId(document: Document | null, sets: readonly DesignColorSet[]): DesignColorSetId | null {
  if (!document) return null;
  const present = document.layers
    .map((layer) => ({ role: designLayerRole(layer), color: layerOwnColor(layer) }))
    .filter((entry): entry is { readonly role: DesignColorRole; readonly color: string } => entry.role !== null && entry.color !== null);
  if (present.length === 0) return null;
  const match = sets.find((set) => present.every(({ color, role }) => roleColor(set.palette, role).toLowerCase() === color));
  return match?.id ?? null;
}
