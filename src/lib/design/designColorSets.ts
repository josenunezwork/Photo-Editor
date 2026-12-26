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

export type DesignPalette = Readonly<Record<DesignColorRole, string>>;
export type CuratedDesignColorSetId = 'warm-paper' | 'gallery-white' | 'espresso' | 'sage-linen' | 'terracotta-sand';
export type DesignColorSetId = CuratedDesignColorSetId | 'from-photo';
export interface DesignColorSet { readonly id: DesignColorSetId; readonly name: string; readonly palette: DesignPalette }

const setOf = (id: CuratedDesignColorSetId, name: string, [ground, surface, ink, muted, accent, accentInk, rule, frame]: readonly [string, string, string, string, string, string, string, string]): DesignColorSet =>
  ({ id, name, palette: { ground, surface, ink, muted, accent, accentInk, rule, frame } });

/** Five restrained print-inspired paper-and-ink sets; the sixth is derived live from the photo. */
export const CURATED_DESIGN_COLOR_SETS: readonly DesignColorSet[] = [
  setOf('warm-paper', 'Warm Paper', ['#f6f3ee', '#ebe4da', '#1d1b18', '#615950', '#ad4f36', '#faf7f2', '#cfc6ba', '#e5ddd1']),
  setOf('gallery-white', 'Gallery White', ['#ffffff', '#f2f1ee', '#151515', '#5f5e5a', '#242424', '#ffffff', '#d8d6d0', '#ecebe7']),
  setOf('espresso', 'Espresso', ['#181614', '#24201d', '#f3eee7', '#afa69c', '#c87256', '#181614', '#3f3833', '#2b2622']),
  setOf('sage-linen', 'Sage Linen', ['#e2eae0', '#d4dfd1', '#18241d', '#425348', '#2c523e', '#f4f7f2', '#b6c4b3', '#cad7c6']),
  setOf('terracotta-sand', 'Warm Sand', ['#e6d8c7', '#d9c6b1', '#241a14', '#5c483a', '#8d3f28', '#faf4ee', '#c1ad97', '#d3bfaa']),
];
const FALLBACK_PHOTO_PALETTE: DesignPalette = { ground: '#efede9', surface: '#e2ded8', ink: '#1b1a18', muted: '#5d5953', accent: '#4a4640', accentInk: '#f7f5f2', rule: '#cac4bc', frame: '#dbd6cf' };
export const curatedDesignColorSet = (id: CuratedDesignColorSetId): DesignColorSet => CURATED_DESIGN_COLOR_SETS.find((e) => e.id === id) ?? CURATED_DESIGN_COLOR_SETS[0]!;

const hslToHex = (h: number, s: number, l: number) => {
  const cl = clamp01(l), v = cl + clamp01(s) * Math.min(cl, 1 - cl);
  return rgbaToHex(hsvToRgb(h, v <= 1e-6 ? 0 : 2 * (1 - cl / v), v)).slice(0, 7).toLowerCase();
};
const hexToHsl = (hex: string) => {
  const { r, g, b } = hexToRgba(hex), { h, s, v } = rgbToHsv(r, g, b), l = v * (1 - s / 2), room = Math.min(l, 1 - l);
  return { h, s: room <= 1e-6 ? 0 : (v - l) / room, l };
};
const mixHex = (a: string, b: string, t: number) => {
  const x = hexToRgba(a), y = hexToRgba(b), s = clamp01(t);
  return rgbaToHex({ r: x.r + (y.r - x.r) * s, g: x.g + (y.g - x.g) * s, b: x.b + (y.b - x.b) * s, a: 1 }).slice(0, 7).toLowerCase();
};

/** Turns a photo's main colors (dark to light) into a print-ready paper-and-ink color set holding WCAG AA contrast. */
export function derivePhotoColorSet(mainColors: readonly string[]): DesignColorSet {
  const parsed = mainColors.map(hexToHsl);
  if (parsed.length === 0) return { id: 'from-photo', name: 'From Photo', palette: FALLBACK_PHOTO_PALETTE };
  const accentSeed = [...parsed].sort((a, b) => b.s * (1 - Math.abs(b.l - 0.46) * 1.4) - a.s * (1 - Math.abs(a.l - 0.46) * 1.4))[0]!;
  const paperSeed = parsed.find((e) => e.l >= 0.45 && e.l <= 0.9 && e.s >= 0.08) ?? accentSeed;
  const pSat = Math.min(0.24, Math.max(0.05, paperSeed.s * 0.34));
  const ground = hslToHex(paperSeed.h, pSat, 0.955), surface = hslToHex(paperSeed.h, Math.min(0.28, pSat + 0.04), 0.905);
  const frame = hslToHex(paperSeed.h, Math.min(0.26, pSat + 0.03), 0.875), ink = hslToHex(parsed[0]!.h, Math.min(0.2, parsed[0]!.s * 0.4), 0.11);
  let mL = 0.38, muted = hslToHex(paperSeed.h, Math.min(0.18, pSat + 0.04), mL);
  while (mL > 0.16 && (colorContrastRatio(surface, muted) < 4.6 || colorContrastRatio(ground, muted) < 4.6)) { mL -= 0.025; muted = hslToHex(paperSeed.h, Math.min(0.18, pSat + 0.04), mL); }
  const aSat = clamp01(Math.min(0.62, Math.max(0.18, accentSeed.s * 0.85)));
  let aL = clamp01(Math.min(0.44, Math.max(0.24, accentSeed.l))), accent = hslToHex(accentSeed.h, aSat, aL);
  while (aL > 0.2 && colorContrastRatio(ground, accent) < 4.5) { aL -= 0.025; accent = hslToHex(accentSeed.h, aSat, aL); }
  return { id: 'from-photo', name: 'From Photo', palette: { ground, surface, ink, muted, accent, accentInk: inkThatReadsOn(accent), rule: mixHex(ground, ink, 0.18), frame } };
}

/** Every unlocked design color-role layer updated to `palette`, for one-step commit via `recolorTogether`. */
export function recolorDesignLayers(document: Document, palette: DesignPalette): Map<string, Layer> {
  const changed = new Map<string, Layer>();
  for (const layer of document.layers) {
    const role = layerHasLockedAncestry(document, layer) ? null : designLayerRole(layer);
    if (!role) continue;
    const color = palette[role];
    let next = layer;
    if (layer.text) {
      const patch = wholeTextStyle(layer.text, { color }), text: TextContent = { ...layer.text, ...patch };
      if (!text.runs) delete text.runs;
      next = layerWithReadableRefit(layer, { ...layer, text: 'runs' in patch ? keepTextLinesInPlace(layer.text, text) : text });
    } else if (layer.vector) {
      const vector = cloneVectorContent(layer.vector);
      for (const { fill, path, stroke } of vector.shapes) {
        const fills = fill.enabled && pathFillPaints(path);
        if (fills) { fill.color = color; delete fill.gradient; }
        if (stroke.enabled) stroke.color = color;
        if (!fills && !stroke.enabled) { fill.color = color; fill.enabled = true; }
      }
      next = { ...layer, vector };
    }
    if (JSON.stringify([layer.text, layer.vector, layer.styles]) !== JSON.stringify([next.text, next.vector, next.styles])) changed.set(layer.id, next);
  }
  return changed;
}

export function matchingDesignColorSetId(document: Document | null, sets: readonly DesignColorSet[]): DesignColorSetId | null {
  if (!document) return null;
  const present: { readonly role: DesignColorRole; readonly colors: readonly string[] }[] = [];
  for (const layer of document.layers) {
    const role = designLayerRole(layer);
    if (!role) continue;
    if (layer.text) {
      const colors = [layer.text.color.toLowerCase(), ...(layer.text.runs ?? []).flatMap((run) => (run.style.color ? [run.style.color.toLowerCase()] : []))];
      present.push({ role, colors });
    } else {
      const shape = layer.vector?.shapes[0];
      const color = shape?.fill.enabled && pathFillPaints(shape.path) ? shape.fill.color : shape?.stroke.enabled ? shape.stroke.color : null;
      if (color) present.push({ role, colors: [color.toLowerCase()] });
    }
  }
  return present.length ? (sets.find((s) => present.every(({ colors, role }) => colors.every((c) => c === s.palette[role].toLowerCase())))?.id ?? null) : null;
}
