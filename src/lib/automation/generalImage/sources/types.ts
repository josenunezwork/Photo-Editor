import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { OperationKind, Rgb, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import type { PaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModelTypes';
import type { ROLE_PROGRAM_SCHEMA } from '@/lib/automation/generalImage/roleProgramTypes';

/** Typed error thrown when a Source requires a paired worker or consent-gated provider that is not attached. */
export class SourceUnavailableError extends Error {
  readonly sourceKind: string;

  constructor(sourceKind: string, message: string) {
    super(message);
    this.name = 'SourceUnavailableError';
    this.sourceKind = sourceKind;
  }
}

export interface WorkerRecolorRequest {
  readonly rgbCrop: RgbCrop;
  readonly alpha: Uint8Array;
  readonly targetRgb: Rgb;
  readonly protect?: Uint8Array | null;
  readonly strength?: number;
  readonly featherPx?: number;
  readonly protectHardware?: boolean;
  readonly unmixEdges?: boolean;
}

export interface WorkerMarkRemovalRequest {
  readonly rgbCrop: RgbCrop;
  readonly alpha: Uint8Array;
  readonly ring: Uint8Array;
  readonly inpaintQualified?: boolean;
  readonly ventGuard?: boolean;
}

export interface WorkerDonorInpaintRequest {
  readonly rgbCrop: RgbCrop;
  readonly alpha: Uint8Array;
  readonly ring: Uint8Array;
  readonly fullPhoto?: RgbaImage;
}

export interface WorkerLamaInpaintRequest {
  readonly rgbCrop: RgbCrop;
  readonly alpha: Uint8Array;
}

export interface WorkerGroundCompositeRequest {
  readonly rgbCrop: RgbCrop;
  readonly alpha: Uint8Array;
  readonly params: unknown;
}

export interface GenerativeSourceRequest {
  readonly cropOnly?: true;
  readonly patchKind?: PaidPatchKind;
  readonly prompt: string;
  readonly refs: readonly string[];
  readonly rgbCrop: RgbCrop;
  readonly alpha: Uint8Array;
  readonly ring: Uint8Array;
}

/**
 * Injected execution ports for non-browser or external Sources.
 * L1 exports pure functions only; L4 wires paired worker IPC and consent/reservation-gated providers.
 */
export interface SourceExecutionContext {
  readonly catalogueRevision?: typeof ROLE_PROGRAM_SCHEMA;
  readonly sceneModel?: SceneModel;
  readonly nativeSize?: Size;
  readonly fullPhoto?: RgbaImage;
  readonly signal?: AbortSignal;
  readonly strictAssetPlacement?: boolean;
  readonly resolveAsset?: (assetId: string) => RgbaImage | null | Promise<RgbaImage | null>;
  readonly runWorkerRecolor?: (req: WorkerRecolorRequest) => Promise<RgbCrop>;
  readonly runWorkerMarkRemoval?: (req: WorkerMarkRemovalRequest) => Promise<RgbCrop>;
  readonly runWorkerDonorInpaint?: (req: WorkerDonorInpaintRequest) => Promise<RgbCrop>;
  readonly runWorkerLamaInpaint?: (req: WorkerLamaInpaintRequest) => Promise<RgbCrop>;
  readonly runWorkerGroundComposite?: (req: WorkerGroundCompositeRequest) => Promise<RgbCrop>;
  readonly runUpscale?: (rgbCrop: RgbCrop, params: unknown) => Promise<RgbCrop>;
  readonly runGenerative?: (req: GenerativeSourceRequest) => Promise<RgbCrop>;
}

/**
 * Plug-in seam for pixel producers. Every plugin returns an `RgbCrop` on the same ROI;
 * the host immediately clamps its output through `alpha` so no plugin can ever alter
 * outside-matte bytes.
 */
export interface SourcePlugin {
  readonly id: string;
  canHandle(source: Source): boolean;
  execute(
    source: Source,
    rgbCrop: RgbCrop,
    alpha: Uint8Array,
    ring: Uint8Array,
    ctx: SourceExecutionContext,
  ): RgbCrop | Promise<RgbCrop>;
}

/** Returns a short canonical kind string for attempts, logs, and attribution tables. */
export function describeSourceKind(source: Source): string {
  if ('fill' in source) {
    return typeof source.fill === 'string' ? `fill:${source.fill}` : 'fill:rgb';
  }
  if ('op' in source) return `op:${source.op}`;
  if ('inpaint' in source) return `inpaint:${source.inpaint}`;
  if ('asset' in source) return `asset:${source.fit}`;
  return 'generative';
}

export function sourceChangesAlpha(source: Source): boolean {
  if ('fill' in source) return source.fill === 'transparent';
  if ('op' in source) {
    const op: OperationKind = source.op;
    if (op === 'cutout-background' || op === 'replace-background') {
      const p = source.params as Readonly<{ mode?: unknown }> | null | undefined;
      return p?.mode === 'transparent';
    }
  }
  return false;
}

/**
 * Arithmetic pixel lock at the Source boundary: copies `baseCrop` and writes `produced`
 * strictly where `alpha > 0`. Even a hostile plugin returning inverted garbage across the
 * full crop produces zero outside-matte delta.
 */
export function clampCropToMatte(
  baseCrop: RgbCrop,
  produced: RgbCrop,
  alpha: Uint8Array,
  options: { readonly preserveAlpha?: boolean; readonly linearBlend?: boolean } = {},
): RgbCrop {
  const { width, height, roi } = baseCrop;
  const pixelCount = width * height;
  if (produced.width !== width || produced.height !== height || produced.data.length !== pixelCount * 4) {
    throw new RangeError('Source returned a crop whose dimensions do not match rgbCrop.');
  }
  if (alpha.length !== pixelCount) {
    throw new RangeError('Source matte alpha length does not match rgbCrop dimensions.');
  }
  const preserveAlpha = options.preserveAlpha ?? true;
  const linearBlend = options.linearBlend ?? true;
  const out = baseCrop.data.slice();

  for (let i = 0; i < pixelCount; i++) {
    const a = alpha[i]!;
    if (a === 0) continue;
    const o = i * 4;
    if (a === 255) {
      out[o] = produced.data[o]!;
      out[o + 1] = produced.data[o + 1]!;
      out[o + 2] = produced.data[o + 2]!;
      if (!preserveAlpha) out[o + 3] = produced.data[o + 3]!;
    } else {
      const t = a / 255;
      const inv = 1 - t;
      if (linearBlend) {
        out[o] = encodeLinear(SRGB8_TO_LINEAR[produced.data[o]!]! * t + SRGB8_TO_LINEAR[baseCrop.data[o]!]! * inv);
        out[o + 1] = encodeLinear(SRGB8_TO_LINEAR[produced.data[o + 1]!]! * t + SRGB8_TO_LINEAR[baseCrop.data[o + 1]!]! * inv);
        out[o + 2] = encodeLinear(SRGB8_TO_LINEAR[produced.data[o + 2]!]! * t + SRGB8_TO_LINEAR[baseCrop.data[o + 2]!]! * inv);
      } else {
        out[o] = Math.round(produced.data[o]! * t + baseCrop.data[o]! * inv);
        out[o + 1] = Math.round(produced.data[o + 1]! * t + baseCrop.data[o + 1]! * inv);
        out[o + 2] = Math.round(produced.data[o + 2]! * t + baseCrop.data[o + 2]! * inv);
      }
      if (!preserveAlpha) {
        out[o + 3] = Math.round(produced.data[o + 3]! * t + baseCrop.data[o + 3]! * inv);
      }
    }
  }
  return { width, height, roi: { ...roi }, data: out,
    ...(produced.seamContinuation ? { seamContinuation: produced.seamContinuation } : {}),
    ...(produced.railExtrusion ? { railExtrusion: produced.railExtrusion } : {}),
    ...(produced.surfaceAsset ? { surfaceAsset: produced.surfaceAsset } : {}),
    ...(produced.matchRingReplay ? { matchRingReplay: produced.matchRingReplay } : {}),
    ...(produced.deviceDonorReplay ? { deviceDonorReplay: produced.deviceDonorReplay } : {}) };
}
