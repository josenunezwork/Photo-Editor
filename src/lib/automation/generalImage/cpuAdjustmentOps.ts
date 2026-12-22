import type { AdjustmentOpType } from '@/model/AdjustmentNode';

/**
 * Which editor operations `applyAdjustmentNodeToRaster` draws. The editor draws all of them on the GPU; Ask drafts,
 * recorded automations and project methods draw on the CPU and have only the `true` ones. The record names every
 * operation, so a new one does not typecheck until someone decides. `false` is refused before a run and never skipped:
 * a skipped step would leave a photo marked done without the edit.
 */
const CPU_ADJUSTMENT_OPS = {
  'brightness-contrast': true,
  levels: true,
  curves: true,
  'shadows-highlights': true,
  exposure: true,
  threshold: true,
  'invert-perceptual': true,
  'invert-linear': true,
  desaturate: true,
  posterize: true,
  'hue-saturation': true,
  'color-balance': true,
  'selective-color': false,
  'gaussian-blur': true,
  'unsharp-mask': true,
  sharpen: true,
  'noise-rgb': false,
  'noise-hsv': false,
  spread: false,
  pixelize: false,
  vibrance: true,
  'color-temperature': true,
  'black-white': true,
  'channel-mixer': false,
  solarize: false,
  'box-blur': false,
  'motion-blur': false,
  'radial-blur': false,
  vignette: true,
  emboss: false,
  'edge-detect': false,
  glow: false,
  halftone: false,
  twirl: false,
  ripple: false,
  waves: false,
  pinch: false,
  'lens-distortion': false,
  'lens-correction': false,
  'polar-coords': false,
  'gradient-map': false,
  '3d-lut': false,
  tritone: false,
  sepia: true,
  'photo-filter': true,
  'color-fill': true,
  clarity: true,
  'split-toning': true,
  'chromatic-aberration': false,
  'film-grain': false,
  kaleidoscope: false,
  'oil-paint': false,
  'tilt-shift': false,
  scanlines: false,
  'high-pass': false,
  comic: false,
  sketch: false,
  dither: false,
  'lens-flare': false,
  'light-leak': false,
  clouds: false,
  glitch: false,
} as const satisfies Record<AdjustmentOpType, boolean>;

type CpuOps = typeof CPU_ADJUSTMENT_OPS;
export type CpuAdjustmentOpType = { [K in keyof CpuOps]: CpuOps[K] extends true ? K : never }[keyof CpuOps];

/** False also for a type name this version does not know: a stored program may carry any well-formed name. */
export function isCpuAdjustmentOp(type: string): type is CpuAdjustmentOpType {
  return Object.hasOwn(CPU_ADJUSTMENT_OPS, type) && CPU_ADJUSTMENT_OPS[type as AdjustmentOpType];
}

/** The CPU path has no kernel for this operation. Callers hold the photo; they never carry on without the step. */
export class AdjustmentUnavailableOnDeviceError extends Error {
  readonly operation: string;
  constructor(operation: string) {
    super(`Operation not available on device: ${operation}`);
    this.name = 'AdjustmentUnavailableOnDeviceError';
    this.operation = operation;
  }
}
