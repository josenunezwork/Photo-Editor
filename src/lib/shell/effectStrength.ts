import { getOpDefinition, OIL_PAINT_MAX_RADIUS } from '@/engine/ops/registry';
import { effectParamDisplayLabel, readsAsPercent } from '@/lib/effect/effectParamLabels';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';

export interface EffectStrengthControl {
  readonly params: readonly string[];
  /** One word for several parameters together; a single parameter is called what its panel row is called. */
  readonly label?: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly suffix?: string;
  /** Step the magnitude away from neutral in the direction the person chose. */
  readonly preserveSign?: boolean;
  readonly inverse?: boolean;
}

/** Each entry chooses a meaningful strength rather than an arbitrary first slider. */
export const EFFECT_STRENGTH_CONTROLS: Partial<Record<AdjustmentOpType, EffectStrengthControl>> = {
  'gaussian-blur': { params: ['stdDevX', 'stdDevY'], label: 'Radius', min: 0, max: 300, step: 0.5, suffix: ' px' },
  'box-blur': { params: ['radiusX', 'radiusY'], label: 'Radius', min: 0, max: 50, step: 1, suffix: ' px' },
  'motion-blur': { params: ['distance'], min: 0, max: 100, step: 5, suffix: ' px' },
  'radial-blur': { params: ['amount'], min: 0, max: 100, step: 5 },
  'unsharp-mask': { params: ['scale'], min: 0, max: 10, step: 0.1 },
  sharpen: { params: ['scale'], min: 0, max: 3, step: 0.1 },
  exposure: { params: ['exposure'], min: -8, max: 8, step: 0.25, suffix: ' stops' },
  'brightness-contrast': { params: ['brightness'], min: 0, max: 1, step: 0.1, preserveSign: true },
  vibrance: { params: ['vibrance'], min: 0, max: 1, step: 0.1, preserveSign: true },
  clarity: { params: ['amount'], min: 0, max: 1, step: 0.1, preserveSign: true },
  'smooth-skin': { params: ['amount'], min: 0, max: 1, step: 0.1 },
  'noise-rgb': { params: ['red', 'green', 'blue'], label: 'Amount', min: 0, max: 1, step: 0.05 },
  'noise-hsv': { params: ['valueDistance'], min: 0, max: 1, step: 0.05 },
  spread: { params: ['amountX', 'amountY'], label: 'Amount', min: 0, max: 50, step: 1, suffix: ' px' },
  pixelize: { params: ['sizeX', 'sizeY'], label: 'Size', min: 1, max: 96, step: 2, suffix: ' px' },
  vignette: { params: ['amount'], min: 0, max: 1, step: 0.1, preserveSign: true },
  emboss: { params: ['depth'], min: 1, max: 10, step: 0.5 },
  'edge-detect': { params: ['amount'], min: 0.1, max: 6, step: 0.2 },
  glow: { params: ['strength'], min: 0, max: 2, step: 0.1 },
  halftone: { params: ['dotSize'], min: 2, max: 30, step: 1, suffix: ' px' },
  twirl: { params: ['angle'], min: 0, max: 720, step: 15, suffix: '°', preserveSign: true },
  ripple: { params: ['amplitude'], min: 0, max: 50, step: 2, suffix: ' px' },
  waves: { params: ['amplitude'], min: 0, max: 50, step: 2, suffix: ' px' },
  pinch: { params: ['amount'], min: 0, max: 1, step: 0.1, preserveSign: true },
  'lens-distortion': { params: ['main'], min: 0, max: 1, step: 0.1, preserveSign: true },
  tritone: { params: ['amount'], min: 0, max: 1, step: 0.1 },
  sepia: { params: ['amount'], min: 0, max: 1, step: 0.1 },
  'photo-filter': { params: ['density'], min: 0, max: 1, step: 0.1 },
  'color-fill': { params: ['opacity'], min: 0, max: 1, step: 0.1 },
  'split-toning': { params: ['amount'], min: 0, max: 1, step: 0.1 },
  'chromatic-aberration': { params: ['amount'], min: 0, max: 30, step: 1, suffix: ' px' },
  'film-grain': { params: ['intensity'], min: 0, max: 1, step: 0.05 },
  'oil-paint': { params: ['radius'], min: 1, max: OIL_PAINT_MAX_RADIUS, step: 1, suffix: ' px' },
  'tilt-shift': { params: ['blur'], min: 0, max: 40, step: 2, suffix: ' px' },
  scanlines: { params: ['intensity'], min: 0, max: 1, step: 0.1 },
  'high-pass': { params: ['radius'], min: 1, max: 50, step: 1, suffix: ' px' },
  comic: { params: ['edge'], min: 0, max: 4, step: 0.2 },
  sketch: { params: ['strength'], min: 0.2, max: 5, step: 0.2 },
  'lens-flare': { params: ['intensity'], min: 0, max: 2, step: 0.1 },
  'light-leak': { params: ['intensity'], min: 0, max: 2, step: 0.1 },
  clouds: { params: ['amount'], min: 0, max: 1, step: 0.1 },
  glitch: { params: ['amount'], min: 0, max: 1, step: 0.1 },
  posterize: { params: ['levels'], min: 1, max: 64, step: 1, inverse: true },
  dither: { params: ['levels'], min: 2, max: 8, step: 1, inverse: true },
};

export function effectStrengthControl(node: AdjustmentNode, lockedParams?: readonly string[]): EffectStrengthControl | null {
  const base = EFFECT_STRENGTH_CONTROLS[node.type];
  const control = !base ? undefined
    : lockedParams ? { ...base, params: lockedParams }
      : node.type === 'brightness-contrast'
        && node.params.brightness === 0 && typeof node.params.contrast === 'number' && node.params.contrast !== 0
        ? { ...base, params: ['contrast'] } : base;
  return control && control.params.every((name) => {
    const value = node.params[name];
    return typeof value === 'number' && Number.isFinite(value)
      && (control.preserveSign ? Math.abs(value) : value) >= control.min
      && (control.preserveSign ? Math.abs(value) : value) <= control.max;
  }) ? control : null;
}

/** `growth`: how much larger sizes in pixels are on this photo (`patternGrowth`), so a press shows there too. A short range keeps small steps. */
export function steppedEffectParams(node: AdjustmentNode, control: EffectStrengthControl, direction: 'less' | 'more', directions: Readonly<Record<string, number>> = {}, growth = 1): Record<string, number> {
  const steps = control.suffix === ' px' ? Math.max(1, Math.round(Math.min(growth, (control.max - control.min) / control.step / 8))) : 1;
  const delta = (direction === 'more' ? 1 : -1) * (control.inverse ? -1 : 1) * control.step * steps;
  return Object.fromEntries(control.params.map((name) => {
    const value = node.params[name] as number;
    const sign = control.preserveSign ? directions[name] ?? (value < 0 ? -1 : 1) : 1;
    const current = control.preserveSign ? Math.abs(value) : value;
    return [name, sign * Number(Math.min(control.max, Math.max(control.min, current + delta)).toFixed(6))];
  }));
}

/** "Amount 40%": the words and units of the panel row the value belongs to. */
export function effectStrengthText(node: AdjustmentNode, control: EffectStrengthControl): string {
  const specs = getOpDefinition(node.type).params;
  const values = control.params.map((name) => {
    const spec = specs.find((candidate) => candidate.name === name);
    const value = node.params[name] as number;
    return spec && readsAsPercent(spec) ? Number((value * 100).toFixed(1)) + '%' : Number(value.toFixed(2)).toString();
  });
  const lead = specs.find((candidate) => candidate.name === control.params[0]);
  const label = control.label ?? (lead ? effectParamDisplayLabel(node.type, lead) : '');
  return (label ? label + ' ' : '') + [...new Set(values)].join(' / ') + (control.suffix ?? '');
}
