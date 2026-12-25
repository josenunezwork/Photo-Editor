import type { AdjustmentOpType, CurveMap, LevelsMap } from '@/model/AdjustmentNode';
import type { AdjustmentNodeValue } from './layerProgramTypes';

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
  'smooth-skin': false,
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

/** Curves and Levels can edit transparency in the editor; the CPU's tone kernels write colour only. */
function editsAlpha({ type, params }: Pick<AdjustmentNodeValue, 'type' | 'params'>): boolean {
  if (type === 'curves') {
    const points = (params.curves as Partial<CurveMap> | undefined)?.alpha ?? [];
    // A curve holds its first and last heights outwards, so one that stops short of 0 or 1 is not neutral either.
    return points.length > 0 && (points.some(point => Math.abs(point.x - point.y) > 1e-6)
      || Math.min(...points.map(point => point.x)) > 1e-6 || Math.max(...points.map(point => point.x)) < 1 - 1e-6);
  }
  if (type !== 'levels') return false;
  const alpha = (params.levels as Partial<LevelsMap> | undefined)?.alpha;
  return alpha !== undefined
    && (alpha.lowInput !== 0 || alpha.highInput !== 1 || alpha.gamma !== 1 || alpha.lowOutput !== 0 || alpha.highOutput !== 1);
}

/**
 * Whether the CPU path draws this node. `isCpuAdjustmentOp` alone is not enough: an alpha curve on an opaque photo would
 * come back unchanged. Every other setting is drawn as the editor draws it (`layerProgramAdjustments.parity.test.ts`).
 */
export function cpuDrawsAdjustment<T extends Pick<AdjustmentNodeValue, 'type' | 'params'>>(node: T): node is T & { type: CpuAdjustmentOpType } {
  // Ask's subject-safe fill and blur follow the layer's own mask, which no caller here has.
  return isCpuAdjustmentOp(node.type) && !editsAlpha(node) && node.params.subjectSafeMask !== true;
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
