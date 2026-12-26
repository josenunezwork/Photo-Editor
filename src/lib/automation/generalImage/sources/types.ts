import type { QuadCorners } from '@/lib/homography';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { OperationKind, PixelRect, Rgb, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import type { PaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModelTypes';
import type { ROLE_PROGRAM_SCHEMA } from '@/lib/automation/generalImage/roleProgramTypes';

/** Typed error thrown when a Source requires a paired worker or consent-gated provider that is not attached. */
export class SourceUnavailableError extends Error {
  readonly sourceKind: string;
  /** Set only where a worker's reply is decoded: this refusal came back from the worker, not from this process. */
  declare readonly workerAnswered?: true;
  /** Set only by the paid port: a reply did come back and was charged, then refused before it reached the Source. */
  declare readonly replyCharged?: true;
  /** Beside `replyCharged`: the service's fixed reason for refusing that reply, when it gave one. */
  declare readonly replyRefusal?: string;
  /** Beside `replyRefusal`: which check refused it and what it measured, when the service said. */
  declare readonly replyDetail?: string;

  constructor(sourceKind: string, message: string) {
    super(message);
    this.name = 'SourceUnavailableError';
    this.sourceKind = sourceKind;
  }
}

/**
 * Tags a decoded worker reply (a crop or a worker refusal) as evidence that the worker answered. The field is
 * non-enumerable, so spreads, JSON, structured clones and equality checks never see it: competition's outage rule is
 * its only reader. A frozen crop is copied (its enumerable fields only) before it is tagged.
 */
export function markWorkerAnswered<T extends RgbCrop | SourceUnavailableError>(value: T): T {
  if (value.workerAnswered === true) return value;
  const target = Object.isExtensible(value) ? value : { ...value } as T;
  Object.defineProperty(target, 'workerAnswered', { value: true, enumerable: false });
  return Object.isFrozen(value) ? Object.freeze(target) : target;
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
  /** The competition also runs a separate `inpaint:lama` candidate on this region. */
  readonly lamaCompetes?: boolean;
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
  /**
   * The paid removal's soft zone on the `rgbCrop` grid (one byte per pixel, nonzero = inside): `core` is always
   * replaced; `alpha` minus `core` is weighted by the carrier composition before its seam blend and pixel lock;
   * `protect` is never written and is kept out of the drift fit. `paste`, when present, is the whole area the reply may
   * be written over, in place of `alpha`, which stays the mask that is sent; it is for this device and its worker only.
   * `follow` (nonzero, outside both) is where the composition may follow a shadow the reply lifted; likewise never sent.
   * `shadow` is the target's cast shadow this device measured; without it the worker does not narrow the mask it sends.
   */
  readonly softZone?: Readonly<{ core: Uint8Array; protect: Uint8Array; paste?: Uint8Array; follow?: Uint8Array; shadow?: Uint8Array }>;
  /**
   * A graphic print (`graphicPrintSource.ts`): `refs[0]` names the person's graphic, `alpha` is the outline to fill and
   * `softZone.core` the on-device placement's ink. The port sends the graphic only when the person approved it for sending.
   */
  readonly graphicPrint?: true;
  /**
   * The near-miss second call (`nearMissRefinement.ts`, `markNearMissSecondPaidSource`): the port lets it take only the
   * turn's own near-miss slot, and no other call can take that slot.
   */
  readonly nearMiss?: true;
}

export interface AssetMarkReplaceContext {
  /** Grounded footprint of the old mark to recover before pasting the replacement asset. */
  readonly oldMarkAlpha: Uint8Array;
  /** Explicit 4-corner planar homography target when not inferred from a tilted panel matte. */
  readonly placementCorners?: QuadCorners;
  /** Optional protected pixel mask (product parts / non-editable neighbours) excluded from all writes. */
  readonly protectedMask?: Uint8Array;
  /** Optional detected-person mask subtracted from every write and paid send mask. */
  readonly personMask?: Uint8Array;
  /** Optional landmark rects checked against paid clean-plate hallucination. */
  readonly landmarks?: readonly PixelRect[];
  /** Local old-mark removal strategy tried before any paid clean-plate escalation. */
  readonly localMethod?: 'remove-mark' | 'donor' | 'match-ring';
  /** Explicitly authorises `clean-plate` paid escalation only when `measuredRemovalNeedsPaidPatch` fires. */
  readonly allowCleanPlateEscalation?: boolean;
  /** Surface finish for deterministic asset projection onto `B_clean`. */
  readonly finish?: 'print' | 'decal';
  /** Optional explicit shading exponent `gamma` for `S_surf^gamma`. */
  readonly gamma?: number;
  /** Optional `[min, max]` clamp on intrinsic shading `S_surf^gamma`. */
  readonly shadeRange?: readonly [number, number];
  /** Optional inset clearance in pixels when fitting onto a measured 4-edge panel. */
  readonly insetPx?: number;
  /** Optional native-grid old-mark mask resolver for byte-exact retained Keep replay. */
  readonly resolveNativeOldMark?: (output: Size, roi: PixelRect) => Uint8Array | null;
  /** Optional native-grid person mask resolver subtracted during retained Keep replay. */
  readonly resolveNativePersonMask?: (output: Size, roi: PixelRect) => Uint8Array | null;
  /** Optional callback receiving Sandwich Mode A execution counters and fidelity diagnostics. */
  readonly onDiagnostics?: (diagnostics: Readonly<Record<string, unknown>>) => void;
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
  /** Reads native-photo RGBA for a native-grid rect; given only on an unframed stage whose working grid is `fullPhoto`. */
  readonly readNativeRoi?: (roi: PixelRect) => Promise<Uint8Array | null>;
  readonly signal?: AbortSignal;
  readonly strictAssetPlacement?: boolean;
  readonly markReplace?: AssetMarkReplaceContext;
  readonly resolveAsset?: (assetId: string) => RgbaImage | null | Promise<RgbaImage | null>;
  readonly runWorkerRecolor?: (req: WorkerRecolorRequest) => Promise<RgbCrop>;
  readonly runWorkerMarkRemoval?: (req: WorkerMarkRemovalRequest) => Promise<RgbCrop>;
  readonly runWorkerDonorInpaint?: (req: WorkerDonorInpaintRequest) => Promise<RgbCrop>;
  readonly runWorkerLamaInpaint?: (req: WorkerLamaInpaintRequest) => Promise<RgbCrop>;
  readonly runWorkerGroundComposite?: (req: WorkerGroundCompositeRequest) => Promise<RgbCrop>;
  readonly runUpscale?: (rgbCrop: RgbCrop, params: unknown) => Promise<RgbCrop>;
  readonly runGenerative?: (req: GenerativeSourceRequest) => Promise<RgbCrop>;
  /** The task offers placed graphics to the paid print; a task sets it unless created with `paidGraphicPrint: false`. A context without it places on the device only. */
  readonly allowGraphicPrint?: true;
  /** Receives the plain sentence that says whether a paid graphic print was shown (`used`) or the on-device placement was kept. */
  readonly noteGraphicPrint?: (note: string, used: boolean) => void;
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
  options: { readonly preserveAlpha?: boolean; readonly linearBlend?: boolean; readonly fullReplace?: boolean } = {},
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
    const a = options.fullReplace ? (alpha[i]! > 0 ? 255 : 0) : alpha[i]!;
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
  const clamped: RgbCrop = { width, height, roi: { ...roi }, data: out,
    ...(produced.seamContinuation ? { seamContinuation: produced.seamContinuation } : {}),
    ...(produced.railExtrusion ? { railExtrusion: produced.railExtrusion } : {}),
    ...(produced.surfaceAsset ? { surfaceAsset: produced.surfaceAsset } : {}),
    ...(produced.flatAsset ? { flatAsset: produced.flatAsset } : {}),
    ...(produced.placedAssetBox ? { placedAssetBox: produced.placedAssetBox } : {}),
    ...(produced.matchRingReplay ? { matchRingReplay: produced.matchRingReplay } : {}),
    ...(produced.deviceDonorReplay ? { deviceDonorReplay: produced.deviceDonorReplay } : {}),
    ...(produced.compressionRepairReplay ? { compressionRepairReplay: produced.compressionRepairReplay } : {}),
    // Grown coverage is a proposal the compositor bounds by its write zone; the clamped bytes above stay inside alpha.
    ...(produced.grownCoverage ? { grownCoverage: produced.grownCoverage } : {}) };
  // A worker crop reaches the competition through this lock; the evidence that the worker answered survives it.
  return produced.workerAnswered ? markWorkerAnswered(clamped) : clamped;
}
