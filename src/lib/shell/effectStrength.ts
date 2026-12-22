import { getOpDefinition } from '@/engine/ops/registry';
import { readsAsPercent } from '@/lib/effect/effectParamLabels';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';

export interface EffectStrengthControl {
  readonly params: readonly string[];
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
  'motion-blur': { params: ['distance'], label: 'Distance', min: 0, max: 100, step: 5, suffix: ' px' },
  'radial-blur': { params: ['amount'], label: 'Amount', min: 0, max: 100, step: 5 },
  'unsharp-mask': { params: ['scale'], label: 'Amount', min: 0, max: 10, step: 0.1 },
  sharpen: { params: ['scale'], label: 'Strength', min: 0, max: 3, step: 0.1 },
  exposure: { params: ['exposure'], min: -8, max: 8, step: 0.25, suffix: ' stops' },
  'brightness-contrast': { params: ['contrast'], label: 'Contrast', min: 0, max: 1, step: 0.1, preserveSign: true },
  vibrance: { params: ['vibrance'], label: 'Vibrance', min: 0, max: 1, step: 0.1, preserveSign: true },
  clarity: { params: ['amount'], label: 'Amount', min: 0, max: 1, step: 0.1, preserveSign: true },
  'noise-rgb': { params: ['red', 'green', 'blue'], label: 'Noise', min: 0, max: 1, step: 0.05 },
  'noise-hsv': { params: ['valueDistance'], label: 'Noise', min: 0, max: 1, step: 0.05 },
  spread: { params: ['amountX', 'amountY'], label: 'Spread', min: 0, max: 50, step: 1, suffix: ' px' },
  pixelize: { params: ['sizeX', 'sizeY'], label: 'Size', min: 1, max: 96, step: 2, suffix: ' px' },
  vignette: { params: ['amount'], label: 'Amount', min: 0, max: 1, step: 0.1, preserveSign: true },
  emboss: { params: ['depth'], label: 'Depth', min: 1, max: 10, step: 0.5 },
  'edge-detect': { params: ['amount'], label: 'Strength', min: 0.1, max: 6, step: 0.2 },
  glow: { params: ['strength'], label: 'Strength', min: 0, max: 2, step: 0.1 },
  halftone: { params: ['dotSize'], label: 'Dot size', min: 2, max: 30, step: 1, suffix: ' px' },
  twirl: { params: ['angle'], label: 'Angle', min: 0, max: 720, step: 15, suffix: '°', preserveSign: true },
  ripple: { params: ['amplitude'], label: 'Amplitude', min: 0, max: 50, step: 2, suffix: ' px' },
  waves: { params: ['amplitude'], label: 'Amplitude', min: 0, max: 50, step: 2, suffix: ' px' },
  pinch: { params: ['amount'], label: 'Amount', min: 0, max: 1, step: 0.1, preserveSign: true },
  'lens-distortion': { params: ['main'], label: 'Amount', min: 0, max: 1, step: 0.1, preserveSign: true },
  tritone: { params: ['amount'], label: 'Amount', min: 0, max: 1, step: 0.1 },
  sepia: { params: ['amount'], label: 'Amount', min: 0, max: 1, step: 0.1 },
  'photo-filter': { params: ['density'], label: 'Density', min: 0, max: 1, step: 0.1 },
  'color-fill': { params: ['opacity'], label: 'Opacity', min: 0, max: 1, step: 0.1 },
  'split-toning': { params: ['amount'], label: 'Amount', min: 0, max: 1, step: 0.1 },
  'chromatic-aberration': { params: ['amount'], label: 'Amount', min: 0, max: 30, step: 1, suffix: ' px' },
  'film-grain': { params: ['intensity'], label: 'Intensity', min: 0, max: 1, step: 0.05 },
  'oil-paint': { params: ['radius'], label: 'Radius', min: 1, max: 6, step: 1, suffix: ' px' },
  'tilt-shift': { params: ['blur'], label: 'Blur', min: 0, max: 40, step: 2, suffix: ' px' },
  scanlines: { params: ['intensity'], label: 'Intensity', min: 0, max: 1, step: 0.1 },
  'high-pass': { params: ['radius'], label: 'Radius', min: 1, max: 50, step: 1, suffix: ' px' },
  comic: { params: ['edge'], label: 'Edge strength', min: 0, max: 4, step: 0.2 },
  sketch: { params: ['strength'], label: 'Strength', min: 0.2, max: 5, step: 0.2 },
  'lens-flare': { params: ['intensity'], label: 'Intensity', min: 0, max: 2, step: 0.1 },
  'light-leak': { params: ['intensity'], label: 'Intensity', min: 0, max: 2, step: 0.1 },
  clouds: { params: ['amount'], label: 'Amount', min: 0, max: 1, step: 0.1 },
  glitch: { params: ['amount'], label: 'Amount', min: 0, max: 1, step: 0.1 },
  posterize: { params: ['levels'], label: 'Levels', min: 1, max: 64, step: 1, inverse: true },
  dither: { params: ['levels'], label: 'Levels', min: 2, max: 8, step: 1, inverse: true },
};

export function effectStrengthControl(node: AdjustmentNode): EffectStrengthControl | null {
  const control = EFFECT_STRENGTH_CONTROLS[node.type];
  return control && control.params.every((name) => {
    const value = node.params[name];
    return typeof value === 'number' && Number.isFinite(value)
      && (control.preserveSign ? Math.abs(value) : value) >= control.min
      && (control.preserveSign ? Math.abs(value) : value) <= control.max;
  }) ? control : null;
}

export function steppedEffectParams(node: AdjustmentNode, control: EffectStrengthControl, direction: 'less' | 'more', directions: Readonly<Record<string, number>> = {}): Record<string, number> {
  const delta = (direction === 'more' ? 1 : -1) * (control.inverse ? -1 : 1) * control.step;
  return Object.fromEntries(control.params.map((name) => {
    const value = node.params[name] as number;
    const sign = control.preserveSign ? directions[name] ?? (value < 0 ? -1 : 1) : 1;
    const current = control.preserveSign ? Math.abs(value) : value;
    return [name, sign * Number(Math.min(control.max, Math.max(control.min, current + delta)).toFixed(6))];
  }));
}

export function effectStrengthText(node: AdjustmentNode, control: EffectStrengthControl): string {
  // The on-photo figure reads like the panel's: a share is a percentage in both.
  const specs = getOpDefinition(node.type).params;
  const values = control.params.map((name) => {
    const spec = specs.find((candidate) => candidate.name === name);
    const value = node.params[name] as number;
    return spec && readsAsPercent(spec) ? Number((value * 100).toFixed(1)) + '%' : Number(value.toFixed(2)).toString();
  });
  return (control.label ? control.label + ' ' : '') + [...new Set(values)].join(' / ') + (control.suffix ?? '');
}
