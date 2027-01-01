/**
 * What a PSD layer loses where this editor has no counterpart for a mask or an effect: `look` when it is drawn otherwise than
 * in Photoshop, `editing` when that is switched off or came as pixels, nothing when the file only says what is drawn anyway.
 */
import type { BlendMode, Color, EffectContour, Layer, LayerEffectBevel, LayerEffectGradientOverlay, LayerEffectInnerGlow, LayerEffectShadow, LayerEffectsInfo, LayerMaskData, UnitsValue } from 'ag-psd';

import type { MaskProperties } from '@/lib/layer/maskProperties';

import type { ReadingLoss } from './layersLeftOut';

export const photoshopExportCopy = {
  drawnAsShown: 'Written the way it looks here. Its size, turn and adjustments can no longer be changed on their own in Photoshop.',
  mixedOtherwise: 'Photoshop mixes this layer with the ones below in its own way, so it can look different there.',
  textDrawnAsShown: 'Text on a layer that is written the way it looks here becomes a picture and can no longer be edited.',
  smartObjectRasterized: 'The layer’s raster preview is exported. Smart Object structure is omitted from the PSD, and the embedded source is unavailable.',
} as const;

export const photoshopImportCopy = {
  boxBreaksOtherwise: 'This text stays a picture: its lines would break at other words here, or its font is not on this device.',
  fillInOpacity: 'Photoshop’s Fill became part of the layer’s Opacity, which looks the same.',
  fillPainted: 'This color fill came in as a painted layer. To change its color, fill it again.',
} as const;

interface Switchable { readonly present?: boolean; readonly enabled?: boolean }

const amount = (value: UnitsValue | number | undefined): number => (typeof value === 'object' ? value.value : value ?? 0);

/** Photoshop writes a contour with every effect; a straight one changes nothing. */
const isStraight = (contour: EffectContour | undefined): boolean => !contour || contour.curve.every(({ x, y }) => x === y);

/** Effects are painted on in plain color here. Black in Multiply and white in Screen come out the same. */
function paintsAlike(mode: string | undefined, color?: Color): boolean {
  if (mode === undefined || mode === 'normal') return true;
  const channels = !color ? [] : 'r' in color ? [color.r, color.g, color.b] : 'fr' in color ? [color.fr * 255, color.fg * 255, color.fb * 255] : [];
  return channels.length > 0
    && ((mode === 'multiply' && channels.every((value) => value <= 8)) || (mode === 'screen' && channels.every((value) => value >= 247)));
}

const isShadowAlike = ({ blendMode, choke, color, contour }: LayerEffectShadow): boolean => (
  paintsAlike(blendMode, color) && isStraight(contour) && amount(choke) === 0
);

const isGlowAlike = (glow: LayerEffectInnerGlow): boolean => (
  // A glow made of a gradient has one in place of its color.
  glow.color !== undefined && paintsAlike(glow.blendMode, glow.color) && isStraight(glow.contour) && (glow.range ?? 0.5) === 0.5
  && [glow.choke, glow.noise, glow.jitter].every((value) => amount(value) === 0) && glow.technique !== 'precise' && glow.source !== 'center'
);

const isBevelAlike = (bevel: LayerEffectBevel): boolean => (
  (bevel.highlightBlendMode ?? 'screen') === 'screen' && (bevel.shadowBlendMode ?? 'multiply') === 'multiply'
  && bevel.highlightOpacity === bevel.shadowOpacity && (bevel.style ?? 'inner bevel') === 'inner bevel' && (bevel.technique ?? 'smooth') === 'smooth'
  && bevel.direction !== 'down' && amount(bevel.soften) === 0 && (bevel.altitude ?? 30) === 30 && isStraight(bevel.contour)
  && !bevel.useShape && !bevel.useTexture
);

function isGradientAlike({ align, blendMode, gradient, offset, reverse, scale, type }: LayerEffectGradientOverlay): boolean {
  if (gradient?.type !== 'solid' || (type ?? 'linear') !== 'linear' || !paintsAlike(blendMode)) return false;
  const { colorStops, opacityStops } = gradient;
  return colorStops.length === 2 && colorStops[0]!.location === 0 && colorStops[1]!.location === 1 && colorStops.every(({ midpoint }) => midpoint === 0.5)
    && opacityStops.every(({ opacity }) => opacity === 1) && !reverse && align !== false && (scale ?? 1) === 1 && !offset?.x && !offset?.y;
}

/** `gone`: none is drawn as it was, because a group draws no effects or the reader had to replace a color, a size or a unit. */
export function effectsLoss(effects: LayerEffectsInfo, gone: boolean): ReadingLoss | undefined {
  const lost: Switchable[] = [];
  const compare = <T extends Switchable>(list: readonly (T | undefined)[] | undefined, isAlike: (effect: T) => boolean): void => {
    for (const effect of list ?? []) if (effect && effect.present !== false && (gone || !isAlike(effect))) lost.push(effect);
  };
  compare(effects.dropShadow, isShadowAlike);
  compare(effects.innerShadow, isShadowAlike);
  compare([effects.outerGlow, effects.innerGlow], isGlowAlike);
  compare([effects.bevel], isBevelAlike);
  compare(effects.solidFill, ({ blendMode, color }) => paintsAlike(blendMode, color));
  compare(effects.gradientOverlay, isGradientAlike);
  compare(effects.stroke, ({ blendMode, color, fillType }) => (fillType ?? 'color') === 'color' && paintsAlike(blendMode, color));
  compare([effects.satin, effects.patternOverlay], () => false);
  if (lost.length === 0) return undefined;
  return effects.disabled !== true && lost.some(({ enabled }) => enabled !== false) ? 'look' : 'editing';
}

/** Of a mask without pixels, and of a vector mask: Photoshop stores the pixels it made of that one, and in a shape they are the layer itself. */
export function maskLoss({ mask: painted, realMask, vectorFill, vectorMask }: Layer): ReadingLoss {
  const mask = painted ?? realMask;
  const isFromVector = mask?.fromVectorData ?? true;
  return mask?.disabled || vectorMask?.disable || (isFromVector && (vectorFill || mask?.imageData)) ? 'editing' : 'look';
}

/** Photoshop weighs Fill into the colors of these modes, not into how much of the layer shows. */
const MODES_WITH_THEIR_OWN_FILL: ReadonlySet<BlendMode | undefined> = new Set<BlendMode>([
  'color burn', 'linear burn', 'color dodge', 'linear dodge', 'vivid light', 'linear light', 'hard mix', 'difference',
]);

/** Fill leaves the effects of a layer at full strength. Without any it is a second opacity. */
export function isFillLikeOpacity({ blendClippendElements, blendMode, effects, fillOpacity, knockout }: Layer): boolean {
  const hasEffect = effects !== undefined && effects.disabled !== true
    && Object.values(effects).flat().some((effect: unknown) => typeof effect === 'object' && effect !== null && (effect as Switchable).present !== false && (effect as Switchable).enabled !== false);
  return fillOpacity !== undefined && fillOpacity >= 0 && fillOpacity <= 1 && !hasEffect && !knockout && blendClippendElements !== false
    && !MODES_WITH_THEIR_OWN_FILL.has(blendMode);
}

/**
 * Nothing for a mask made from a path: its pixels were stored with these settings worked in. Feather is not taken over: a mask
 * ends with its layer here, so a feather finds nothing past that edge to soften into, and Photoshop does.
 */
export function importedMaskProperties(mask: LayerMaskData | undefined): MaskProperties | undefined {
  const density = mask?.fromVectorData ? 1 : mask?.userMaskDensity ?? 1;
  return density === 1 ? undefined : { density };
}

/** What such a mask still shows where it hides: like opacity, it leaves the layer half see-through there. */
export const shareOfThinMask = (mask: LayerMaskData | undefined): number => (mask?.disabled ? 1 : importedMaskProperties(mask)?.density ?? 1);

export function maskSettingsLoss(mask: LayerMaskData): ReadingLoss | undefined {
  const isAlike = [mask.fromVectorData ? mask.userMaskDensity : 1, mask.vectorMaskDensity].every((density) => (density ?? 1) === 1)
    && [mask.userMaskFeather, mask.vectorMaskFeather].every((feather) => (feather ?? 0) === 0);
  return isAlike ? undefined : mask.disabled ? 'editing' : 'look';
}
