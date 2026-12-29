import type { BlendSpec } from './blendSpec';
import type { NativeRoiPatch } from './nativeRoiExecution';
import type { PaidPatchKind } from './paidPatchPrompt';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';
import type { GENERAL_IMAGE_LAYER_OPERATIONS } from './operationRegistry';

/** Stable identifier for a named scene part or resolved query result. */
export type PartId = string;

/** 8-bit sRGB colour triple `[red, green, blue]` with each channel in `0..255`. */
export type Rgb = readonly [number, number, number];

/**
 * Axis-aligned box on the normalized `0..10000` grid shared by SceneModel and mark removal.
 * Used as a detector seed or diagnostic location. `resolveMatte` rasterises a rectangle only for the explicit
 * `{ rect }` leaf, which reaches a program solely from a saved role method's fixed place (never from a model plan).
 */
export interface NormRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Integer pixel-grid rectangle `(x, y, width, height)` in working or native coordinates. */
export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Reference to either a numbered Tier-0 overlay pick or a named part id. */
export type PartRef =
  | Readonly<{ pick: number }>
  | Readonly<{ part: PartId }>;

/** One `[x, y]` click on the normalized `0..10000` grid. */
export type NormPoint = readonly [number, number];

/**
 * Closed part-grounding queries evaluated on the device or paired local worker.
 * `near` seeds grounding and limits where the grounded matte may write.
 * - `sam-points`: interactive SAM on clicks inside the wanted thing (`foreground`) and on neighbours to keep out
 *   (`background`), plus an optional seed `box`; repair and diff turns only.
 * - `scattered-defects`: many tiny specks, crumbs or dust on a grounded `surface`, optionally inside `near`.
 * - `attached-shadow`: the cast shadow attached to an already grounded part `of`.
 * - `color-region`: pixels inside `near` whose colour matches the colour at `seed`; repair and diff turns only.
 */
export type PartQuery =
  | Readonly<{ kind: 'find'; noun: string; count: 'one' | 'all'; within?: PartRef; near?: NormRect }>
  | Readonly<{ kind: 'mark-stroke'; near: NormRect }>
  /** Lettering or a graphic overlaid on a surface inside `near`: its strokes only (overlayStrokeMatte.ts). */
  | Readonly<{ kind: 'overlay-strokes'; near: NormRect }>
  | Readonly<{ kind: 'auto-people' }>
  | Readonly<{ kind: 'auto-hardware' | 'interior-holes'; inside: PartRef }>
  | Readonly<{ kind: 'person-selection'; regionKey: string }>
  | Readonly<{ kind: 'capability-mask'; capabilityId: string }>
  | Readonly<{
      kind: 'sam-points'; foreground: readonly NormPoint[]; background: readonly NormPoint[];
      box?: NormRect; within?: PartRef; label?: string;
    }>
  | Readonly<{ kind: 'scattered-defects'; surface?: PartRef; polarity?: 'light' | 'dark'; near?: NormRect }>
  | Readonly<{ kind: 'attached-shadow'; of: PartRef }>
  | Readonly<{ kind: 'color-region'; seed: NormPoint; near: NormRect; within?: PartRef; tolerance?: number }>;

/**
 * Set algebra evaluated by `resolveMatte` over grounded parts.
 * Every layer composites through `clamp01(where - max(protect))` so outside-matte bytes are equal by arithmetic.
 */
export type MatteExpr =
  | PartRef
  | Readonly<{ union: readonly MatteExpr[] }>
  | Readonly<{ intersect: readonly MatteExpr[] }>
  | Readonly<{ minus: readonly [MatteExpr, MatteExpr] }>
  | Readonly<{ ring: MatteExpr; px: number }>
  | Readonly<{ holesOf: MatteExpr }>
  | Readonly<{ not: MatteExpr }>
  /** Hard-edged fixed place compiled from a role method's `{ box }` leaf; rejected by the model-facing parser. */
  | Readonly<{ rect: NormRect }>;

/** Alias of the registered typed operation kinds wrapped by `{ op }` Sources. */
export type OperationKind = keyof typeof GENERAL_IMAGE_LAYER_OPERATIONS;

/** Non-destructive adjustment payload committed directly as an editor adjustment node on Keep. */
export interface AdjustmentNodeValue {
  readonly type: AdjustmentOpType;
  readonly params: Readonly<Record<string, AdjustmentParamValue>>;
  readonly opacity?: number;
  /** Local native drafts can retain a disabled steering slot at its neutral value. */
  readonly enabled?: boolean;
}

/** High-frequency detail restoration mode when compositing a working-resolution patch at native size. */
export type DetailTransferMode = 'none' | 'preserve-hf' | 'match-grain';

/**
 * Plug-in pixel producer seam. The device composites the returned crop through the layer's resolved matte;
 * a Source has no path to write pixels outside `alpha`.
 */
export type Source =
  | Readonly<{ fill: Rgb | 'transparent' | 'match-ring' | 'continue-seam' | 'extrude-rail' }>
  | Readonly<{ op: OperationKind; params: unknown }>
  | Readonly<{ inpaint: 'donor' | 'lama' }>
  | Readonly<{ asset: string; fit: 'contain'; finish?: 'print' | 'decal'; box?: NormRect }>
  | Readonly<{ asset: string; fit: 'mark'; finish?: 'print' | 'decal'; box?: NormRect }>
  | Readonly<{ asset: string; fit: 'corner-inset' }>
  | Readonly<{ asset: string; fit: 'native'; opacity: number }>
  | Readonly<{ generative: Readonly<{ prompt: string; refs: readonly string[]; kind?: PaidPatchKind; defectKind?: string }> }>;

/** Single layer in a `LayerProgram`: either a live adjustment node or a matte-clamped pixel patch. */
export type Layer =
  | Readonly<{
      id: string;
      kind: 'adjust';
      where: MatteExpr;
      protect?: MatteExpr;
      node: AdjustmentNodeValue;
    }>
  | Readonly<{
      id: string;
      kind: 'patch';
      where: MatteExpr;
      protect?: MatteExpr;
      over?: string;
      source: Source;
      detail: DetailTransferMode;
      blend?: BlendSpec;
    }>;

export type LayerFrameExpansion = Readonly<{ left: number; top: number; right: number; bottom: number }>;
export type SelectiveCropSpec = Readonly<{
  kind: 'crop';
  box: NormRect;
  width: number;
  height: number;
  native?: boolean;
  margin: number;
  padding: Rgb | 'auto' | 'refuse';
}>;

/** Single geometry resample between `pre` (source grid) and `post` (output grid) layers. */
export type ReframeSpec =
  | SelectiveCropSpec
  | Readonly<{
      kind: 'frame';
      width: number;
      height: number;
      square: boolean;
      margin: number | null;
      marginPixels: number | null;
      subject?: MatteExpr;
      expand?: LayerFrameExpansion;
      padding: Rgb | 'transparent' | 'auto';
      /** Flips the photo before it is framed; absent keeps it unmirrored. */
      mirror?: 'horizontal' | 'vertical';
      /** Mark, text, label or logo parts that move to their mirrored place but keep their unflipped pixels. */
      keepReadable?: readonly PartId[];
    }>
  | Readonly<{
      kind: 'straighten';
      width: number;
      height: number;
      rotationDegrees: number | null;
    }>
  | Readonly<{ kind: 'perspective'; width: number; height: number }>
  | Readonly<{
      kind: 'upscale';
      scale: number;
      width: number;
      height: number;
    }>;

/** Plain-language intent statement tied to a specific layer; the host derives all checks from the layers. */
export interface LayerIntent {
  readonly id: string;
  readonly say: string;
  readonly layerId: string;
}

/** Named grounding query resolved before rendering. */
export interface NamedPartQuery {
  readonly id: PartId;
  readonly query: PartQuery;
}

/** Outcome of one attempted execution or repair rung so tried and refused options never repeat. */
export type AttemptOutcome = 'applied' | 'refused' | 'superseded' | 'cannot-meet';

/** Monotonic record of one layer attempt inside a `LayerProgram`. */
export interface Attempt {
  readonly attemptId: string;
  readonly layerId: string;
  readonly rung: string;
  readonly sourceKind: string;
  readonly outcome: AttemptOutcome;
  readonly reason?: string;
  readonly costMicros?: number;
  readonly inputDigest?: string;
  readonly replacementLayerIds?: readonly string[];
}

/** Unified non-destructive edit program shared by Ask, the engine, follow-ups, Keep, and CLI catalogues. */
export interface LayerProgram {
  readonly programId: string;
  readonly sourceSha256: string;
  readonly steerEpoch: number;
  readonly intent: readonly LayerIntent[];
  readonly queries: readonly NamedPartQuery[];
  readonly pre: readonly Layer[];
  readonly reframe: ReframeSpec | null;
  readonly post: readonly Layer[];
  readonly attempts: readonly Attempt[];
}

/** Six-primitive review and calibration vocabulary. */
export type Primitive =
  | 'edit-effect'
  | 'seam'
  | 'protected-detail'
  | 'surface'
  | 'composition'
  | 'intent';

export type DoubtAbout = 'where' | 'what' | 'intent';
export type DoubtOrigin = 'measured' | 'review';
/** Critic severity: critical (target unedited/destroyed, protected part damaged), major (visible at normal size), minor (zoom-only nit). */
export type ReviewSeverity = 'minor' | 'major' | 'critical';

/** Concrete, person-choosable fix carried by every doubt on a `'look'` verdict. */
export interface DoubtSuggestedFix {
  readonly id: string;
  readonly layerId: string;
  readonly label: string;
  readonly description: string;
  readonly action: 'touch-up-over' | 'adjust-matte' | 'retry-source' | 'reframe-snap' | 'repair-layer' | 'generative-source';
  readonly rung: string;
  readonly box: NormRect | null;
  readonly onDevice: boolean;
}

/** Single measured or reviewer doubt pinned to a layer and optional defect box. */
export interface Doubt {
  readonly findingId?: string;
  readonly layerId: string;
  readonly groundedMarkTargetId?: PartId;
  readonly primitive: Primitive;
  readonly about: DoubtAbout;
  readonly box: NormRect | null;
  readonly from: DoubtOrigin;
  readonly gating: boolean;
  /** A failed visual finding can guide repair independently of calibration. */
  readonly repairable?: true;
  /** Critic severity of a review finding; absent means 'major' (measured doubts and replies without the field). */
  readonly severity?: ReviewSeverity;
  /** `false` when the critic says no repair of the layer can fix it; absent means actionable. */
  readonly actionable?: boolean;
  readonly note: string;
  /** Concrete, person-choosable fix populated on `'look'` verdicts (omitted from worker wire payloads). */
  readonly suggestedFix?: DoubtSuggestedFix;
}

/** Internal three-state draft verdict (`clean` -> Ready, `look` -> keepable with pinned doubts, `partial` -> cannot-meet). */
export type VerdictState = 'clean' | 'look' | 'partial';

/** One numbered-overlay grounding confirmation question batched into a Plan or Review turn. */
export interface ReviewGroundingQuestion {
  readonly queryId: PartId;
  readonly layerId: string;
  readonly noun: string;
  readonly candidates: readonly Readonly<{ pick: number; label: string; box: NormRect }>[];
}

export interface ReviewGroundingPick {
  readonly queryId: PartId;
  readonly selectedPick: number | null;
}

export interface Verdict {
  readonly worsenedFindingIds?: readonly string[];
  readonly state: VerdictState;
  readonly doubts: readonly Doubt[];
  readonly reviewIncomplete?: true;
  /** On-device observations for display alongside the verdict. */
  readonly productConcerns?: readonly string[];
  readonly groundingPicks?: readonly ReviewGroundingPick[];
}

/** Explicit 1-based row/column slot inside a regular grid of parts (e.g. locker or mailbox door bank). */
export interface PartGridCell {
  readonly row: number;
  readonly col: number;
  readonly rows: number;
  readonly cols: number;
  readonly partId: PartId;
  readonly pick?: number;
  readonly box: NormRect;
}

/** Explicit row/column index over a regular bank of repeated parts in a `PartAtlas`. */
export interface PartGridIndex {
  readonly gridId: string;
  readonly kind: string;
  readonly rows: number;
  readonly cols: number;
  readonly cells: readonly PartGridCell[];
}

/** Measurable per-part metadata exposed by `PartAtlas` for on-device grounding confirmation. */
export interface PartAtlasPartMeta {
  readonly id: PartId;
  readonly pick?: number;
  readonly kind: string;
  readonly label: string;
  readonly box: NormRect;
  readonly coverage: number;
  readonly dominantRgb: Rgb;
  readonly reliable: boolean;
  readonly nativeMarkGrounded?: true;
  /** A `find` query looked for this part as an object, not as a mark or lettering. */
  readonly objectFind?: true;
  readonly grid?: Readonly<{ gridId: string; row: number; col: number; rows: number; cols: number }>;
}

/** Stated request/layer context checked inside `resolveMatte` during grounding confirmation. */
export interface MatteGroundingContext {
  readonly intent?: string;
  readonly goal?: string;
  readonly confirmedQuery?: boolean;
}

export interface GroundingCandidate {
  readonly pick?: number;
  readonly partId: PartId;
  readonly label: string;
  readonly box: NormRect;
}

export type MatteGroundingConfirmation =
  | { readonly status: 'resolved-on-device'; readonly resolvedRef: PartRef; readonly reason: string; readonly candidates: readonly GroundingCandidate[] }
  | { readonly status: 'unconfirmed' | 'mismatch'; readonly reason: string; readonly candidates: readonly GroundingCandidate[] };

/** Grid resolution requested when materialising a `MatteExpr`. */
export type MatteGrid = 'working' | 'native-roi';

/** Maximum write coverage in a photo-grid crop. */
export type MatteWriteScope = (grid: MatteGrid, roi: PixelRect, gridSize?: Size, softEdges?: boolean) => Uint8Array;

/** One named, independently grounded mark's core in working-grid coordinates. */
export interface GroundedMarkTarget {
  readonly id: PartId;
  readonly roi: PixelRect;
  readonly alpha: Uint8Array;
}

/** Resolved effective matte `clamp01(where - max(protect))` and its boundary ring band. */
export interface ResolvedMatte {
  readonly roi: PixelRect;
  readonly alpha: Uint8Array;
  readonly band: Uint8Array;
  readonly reliable: boolean;
  /** Whether the resolved contour can admit photo-confirmed coverage in its outer band. */
  readonly edge?: 'open' | 'bounded';
  /** The outside-pixel verifier also checks the band for Sources that can use it. */
  readonly admitsEdgeWrites?: true;
  readonly grounding?: MatteGroundingConfirmation;
  readonly writeScope?: MatteWriteScope;
  /** Native protections are resolved on the photo grid before a retained cutout can write. */
  readonly silhouetteProtection?: (grid: MatteGrid, roi: PixelRect) => Uint8Array | null;
}

/** Part lookup interface exposed by the device scene atlas to `resolveMatte` and `render`. */
export type GroundingColourName = 'red' | 'orange' | 'yellow' | 'tan' | 'brown' | 'green' | 'teal' | 'blue'
  | 'navy' | 'purple' | 'pink' | 'white' | 'black' | 'gray';
export type GroundingBrightnessModifier = 'dark' | 'light' | 'bright';
export type GroundingColourEvidence = 'matches' | 'contradicts' | 'unknown';

export interface PartAtlas {
  readonly workingSize: Size;
  readonly nativeSize: Size;
  getMask(ref: PartRef, grid: MatteGrid, roi?: PixelRect): Uint8Array | null;
  /** Native contour coverage without fractional samples introduced by grid scaling. */
  readonly nativeSilhouetteSize?: Size;
  getNativeSilhouette?(ref: PartRef, roi?: PixelRect): Uint8Array | null;
  getWriteScope?(ref: PartRef): MatteWriteScope | undefined;
  /** A reframed atlas carries hard authorizations from the source grid through geometry. */
  getExactMatteWriteScope?(where: MatteExpr, exclude: boolean): MatteWriteScope;
  /** The finder's own answer for a removal's `find` target (working grid), settled on the object's outline; the target itself can be grown well past it. */
  getFoundMask?(ref: PartRef): Uint8Array | null;
  getMarkCore?(ref: PartRef, grid: MatteGrid, roi?: PixelRect): Uint8Array | null;
  getGroundedMarkTargets?(ref: PartRef, includeSingle?: boolean): readonly GroundedMarkTarget[];
  isReliable(ref: PartRef): boolean;
  listPicks(): readonly number[];
  listParts(): readonly PartId[];
  listEdgeProtectedParts?(): readonly PartId[];
  getPartMeta?(ref: PartRef): PartAtlasPartMeta | null;
  listPartMeta?(): readonly PartAtlasPartMeta[];
  measureGroundingColour?(id: PartId, colour: GroundingColourName, brightness?: GroundingBrightnessModifier): GroundingColourEvidence;
  listGrids?(): readonly PartGridIndex[];
  getGridCell?(row: number, col: number, gridId?: string): PartGridCell | null;
}

/** An atlas that wraps another by writing each method out: a method it leaves out must be named as `undefined`. */
export type EveryPartAtlasMethod = PartAtlas & { readonly [K in keyof Required<PartAtlas>]: PartAtlas[K] };

export interface SurfaceAssetMarkReplaceReplay {
  readonly localMethod: 'donor' | 'match-ring';
  readonly finish?: 'print' | 'decal';
  readonly gamma?: number;
  readonly shadeRange?: readonly [number, number];
  readonly insetPx?: number;
  readonly resolveNativeOldMark: (output: Size, roi: PixelRect) => Uint8Array | null;
  readonly resolveNativePersonMask?: (output: Size, roi: PixelRect) => Uint8Array | null;
}

export interface SurfaceAssetReplay {
  readonly asset: RgbaImage;
  readonly fit?: 'contain' | 'mark';
  readonly box?: NormRect;
  /** Bounding rect of the placement this execution used, on the `0..10000` full-frame grid; seeds a steer of a box-less mark. */
  readonly placedBox?: NormRect;
  readonly finish: 'print' | 'decal';
  readonly insetPx: number;
  readonly markReplace?: SurfaceAssetMarkReplaceReplay;
}

export interface FlatAssetReplay {
  readonly asset: RgbaImage;
  readonly fit: 'contain' | 'mark' | 'corner-inset';
  readonly box?: NormRect;
  /** Bounding rect of the placement this execution used, on the `0..10000` full-frame grid; seeds a steer of a box-less mark. */
  readonly placedBox?: NormRect;
  readonly finish: 'print' | 'decal';
  readonly insetPx: number;
}

/**
 * What Keep needs to heal scattered specks again on the native grid with `componentLocalFill`: the seed the preview used
 * and the frame-grid source exclusion (protected parts, people, the whole mark) within reach of any collar.
 */
export interface ComponentLocalReplay {
  readonly seed: number;
  /** Non-zero pixels never enter a source patch. `rect` is on the working frame grid; `mask` is `rect`-sized. */
  readonly excluded: Readonly<{ rect: PixelRect; mask: Uint8Array }>;
}

/** What native Keep reported for a guided-patch replay: healed on native pixels, or why it kept the resampled patch. */
export interface GuidedPatchKeepOutcome {
  readonly healed: boolean;
  /** Why the native heal declined (for example the fill's hole or window cap); absent when it healed. */
  readonly reason?: string;
  readonly scale: number;
  /** Native hole pixels the heal was asked to resynthesize. */
  readonly holePixels: number;
  readonly milliseconds: number;
}

/**
 * What Keep needs to rerun `guidedPatchFill` on the native grid for a guided-patch winner: the working-grid hole it
 * resynthesized, its seed, and the frame-grid source exclusion within collar reach of the hole.
 */
export interface GuidedPatchReplay {
  readonly seed: number;
  /** ROI-sized on the working grid; non-zero marks a pixel the preview resynthesized. */
  readonly hole: Uint8Array;
  /** Mask value 2 is the mark, 1 any other excluded pixel (protected part, person). `rect` is on the working frame grid. */
  readonly excluded: Readonly<{ rect: PixelRect; mask: Uint8Array }>;
  /** Optional observer for each native Keep outcome. */
  readonly report?: (outcome: GuidedPatchKeepOutcome) => void;
}

/** Straight-RGBA pixel crop passed to and returned from a `Source`. */
export interface RgbCrop extends RgbaImage {
  readonly roi: PixelRect;
  readonly seamContinuation?: import('./sources/seamContinuation').SeamContinuation;
  readonly railExtrusion?: import('./sources/railExtrusion').RailExtrusion;
  readonly surfaceAsset?: SurfaceAssetReplay;
  readonly flatAsset?: FlatAssetReplay;
  /** Executed asset geometry for fits without a placement in their replay descriptor. */
  readonly placedAssetBox?: NormRect;
  readonly matchRingReplay?: true;
  readonly deviceDonorReplay?: true;
  /** `componentLocalFill` healed these specks; Keep heals them again from native texture. */
  readonly componentLocalReplay?: ComponentLocalReplay;
  /** `op:repair-compression` measured and repaired the native pixels under this crop; Keep repeats it on the native grid. */
  readonly compressionRepairReplay?: true;
  /**
   * Coverage a worker removal grew beyond the requested matte before solving (a thin structure's rim, its attached cast
   * shadow), on this crop's grid. `alpha` is 255 only outside the requested matte; `data` is the worker's RGBA for the
   * whole crop. The Source boundary still writes only the matte: the compositor alone may publish these pixels, and
   * only inside its write zone.
   */
  readonly grownCoverage?: Readonly<{ alpha: Uint8Array; data: Uint8Array }>;
  /**
   * Non-enumerable evidence that a worker's reply was decoded into this crop (`markWorkerAnswered`). Only competition's
   * outage rule reads it; it is never serialised into a program, replay or receipt, and Keep ignores it.
   */
  readonly workerAnswered?: true;
}

/** Full-frame straight-RGBA raster produced by `render`. */
export type Raster = RgbaImage;

/** Cache keyed by `(parentDigest, layerHash)` for incremental layer replay and repair. */
export interface LayerRenderCache {
  get(parentDigest: string, layerHash: string): LayerRenderCacheEntry | null;
  set(parentDigest: string, layerHash: string, entry: LayerRenderCacheEntry): void;
}

export type StandardLayerEdgeReplay =
  | Readonly<{
      kind: 'edge';
      treatment: 'surface' | 'repair';
      matte: Readonly<{ alpha: Uint8Array; band: Uint8Array; edge: 'open' | 'bounded' }>;
      patch: Raster;
      fallback?: Raster;
      solverAlpha?: Uint8Array;
    }>
  | Readonly<{ kind: 'background'; source: Extract<Source, { op: string }>; bounded: boolean }>
  | Readonly<{ kind: 'seam'; continuation: NonNullable<RgbCrop['seamContinuation']> }>
  | Readonly<{ kind: 'rail'; extrusion: NonNullable<RgbCrop['railExtrusion']>; excluded: Uint8Array }>
  | Readonly<{ kind: 'smooth-surface'; witness: import('./sources/fillSource').SmoothSurfaceWitness }>
  | Readonly<{ kind: 'recolor'; settings: import('./recolorLayer').RecolorLayerSettings; allowed: Uint8Array }>
  | Readonly<{
      kind: 'surface-asset';
      asset: RgbaImage;
      fit?: 'contain' | 'mark';
      box?: NormRect;
      placedBox?: NormRect;
      finish: 'print' | 'decal';
      insetPx: number;
      markReplace?: SurfaceAssetMarkReplaceReplay;
      resolveNativeMatte?: (output: Size) => ResolvedMatte | null;
    }>
  | Readonly<{
      kind: 'flat-asset';
      asset: RgbaImage;
      fit: 'contain' | 'mark' | 'corner-inset';
      box?: NormRect;
      placedBox?: NormRect;
      finish: 'print' | 'decal';
      insetPx: number;
      resolveNativeMatte?: (output: Size) => ResolvedMatte | null;
    }>
  | Readonly<{
      kind: 'match-ring';
      limitAlphaByWriteLimit?: boolean;
      resolveNativeMatte?: (output: Size) => ResolvedMatte | null;
    }>
  | Readonly<{
      kind: 'device-donor';
      limitAlphaByWriteLimit?: boolean;
      resolveNativeMatte?: (output: Size) => ResolvedMatte | null;
    }>
  /**
   * `op:ground-composite` lighting as a per-channel linear-light ratio `(after + eps) / (before + eps)` on the working
   * crop grid (`width` x `height`, RGB interleaved). Keep multiplies native pixels by the upsampled ratio so native
   * floor texture survives under the working-grid shadow.
   */
  | Readonly<{
      kind: 'ground-ratio'; ratio: Float32Array; width: number; height: number;
      /**
       * `op:repair-glare` adds a linear offset per pixel and channel (same layout as `ratio`), so Keep computes
       * `(native + eps)·ratio − eps + offset`: the solved veil subtracted from native pixels, not a blurred patch.
       */
      offset?: Float32Array;
    }>
  /** `op:repair-compression` ran on native pixels for the preview; Keep reruns the same repair on the native grid. */
  | Readonly<{ kind: 'compression-repair' }>
  /**
   * Scattered specks healed per cluster from their own collar; Keep reruns `componentLocalFill` on native pixels.
   * `declined` is the replay Keep uses when the native heal declines (the matte-edge replay on an edge matte).
   */
  | Readonly<{
      kind: 'component-local';
      declined?: StandardLayerEdgeReplay;
      /**
       * A mixed patch: working-ROI cells (non-zero) another candidate filled. Keep runs that candidate's replay
       * (`declined`, with that candidate's `donorDetail`; without one the patch is resampled) there and heals the rest
       * of the step natively.
       */
      donorRegion?: Uint8Array;
      donorDetail?: DetailTransferMode;
    } & ComponentLocalReplay>
  /**
   * A guided-patch winner (LaMa's shading plus surround grain): Keep reruns `guidedPatchFill` against the native
   * surround inside the native hole, and keeps the resampled patch when the native fill declines.
   */
  | Readonly<{ kind: 'guided-patch' } & GuidedPatchReplay>;

export type LayerEdgeReplay = StandardLayerEdgeReplay | Readonly<{
  kind: 'studio-shadow';
  atlas: PartAtlas;
  source: Extract<Source, { op: string }>;
  targetsBackdrop: boolean;
}> | Readonly<{
  kind: 'silhouette';
  backdrop: Rgb | null;
  softness: number;
  alpha: Uint8Array;
  coverage: Uint16Array;
  protection: NonNullable<ResolvedMatte['silhouetteProtection']>;
  fallback: Readonly<{ patch: Raster; alpha: Uint8Array; replay?: StandardLayerEdgeReplay }>;
}>;

export interface LayerRenderCacheEntry {
  readonly raster: Raster;
  readonly reframe?: import('./framing').GeneralImageRetainedFrame;
  /** Keep replays the raw Source output through the matte at native size. */
  readonly patch?: Raster;
  readonly patchAlpha?: Uint8Array;
  readonly placedAssetBox?: NormRect;
  readonly nativeReplay?: LayerEdgeReplay;
  readonly nativeRoi?: NativeRoiPatch;
  readonly preserveCoverage?: true;
  /** Store the raster without the half floats behind it (`carryLinearSteps`): something else owns them. */
  readonly bytesOnly?: true;
}

export type RenderTarget = 'preview' | 'native-keep';

/** Host-derived check produced deterministically from a `Layer` without model-written GoalSpecs. */
export interface Check {
  readonly id: string;
  readonly layerId: string;
  readonly primitive: Primitive;
  readonly kind:
    | 'outside-matte-exact'
    | 'output-size'
    | 'margins'
    | 'tilt'
    | 'person-protected'
    | 'effect-present'
    | 'background-alpha'
    | 'background-flat-fill'
    | 'background-residue'
    | 'seam-clean'
    | 'protected-detail-intact'
    | 'surface-faithful'
    | 'intent-met';
  readonly deterministic: boolean;
  readonly description: string;
}

/** Matched before/after native crop pair selected by `rankCrops` for single-turn review. */
export interface CropPair {
  readonly id: string;
  readonly layerId: string;
  readonly roi: PixelRect;
  readonly normRect: NormRect;
  readonly reason: 'peak-change' | 'unchanged-target' | 'seam-ring' | 'protected-detail' | 'control';
  readonly score: number;
  readonly before: RgbCrop;
  readonly after: RgbCrop;
}

/** Whole-frame overview pair sent to the reviewer alongside `rankCrops` native pairs. */
export interface ReviewOverview {
  readonly before: Raster;
  readonly after: Raster;
  readonly maxEdge: number;
  readonly aligned?: true;
  readonly measurements?: readonly string[];
}

/** Next action selected by `nextRepair` for a gating doubt. */
export type HostStep = Readonly<{
  kind: 'host-step';
  layerId: string;
  action: 'adjust-matte' | 'retry-source' | 'touch-up-over' | 'reframe-snap';
  patch: Partial<Layer>;
  rung: string;
}>;

export type ModelPrompt = Readonly<{
  kind: 'model-prompt';
  layerId: string;
  mode: 'repair-layer' | 'generative-source';
  doubt: Doubt;
  rung: string;
}>;

export type CannotMeet = Readonly<{
  kind: 'cannot-meet';
  layerId: string;
  doubt: Doubt;
  reason: string;
}>;

export type RepairStep = HostStep | ModelPrompt | CannotMeet;

/** Families supported by the offline Truth Factory (`scripts/engine-eval/forge*`). */
export type ForgeFamily =
  | 'corner-badge'
  | 'opaque-mark'
  | 'periodic-mark'
  | 'overlay-text'
  | 'margin-caption'
  | 'corner-specks'
  | 'recolor-variant'
  | 'framing'
  | 'corner-badge-framing'
  | 'straighten'
  | 'cutout-background'
  | 'masked-tone';

/** Seeded defect kinds injected by the Truth Factory for verifier/repair calibration. */
export type ForgeSeededDefectKind =
  | 'faint-ghost'
  | 'outside-spill-2px'
  | 'skipped-target'
  | 'rim-bleed'
  | 'wrong-margin';

export interface ForgeSeededDefect {
  readonly kind: ForgeSeededDefectKind;
  readonly primitive: Primitive;
  readonly box: NormRect;
  readonly raster: Raster;
  readonly description: string;
}

export interface ForgeRecipe {
  readonly id: string;
  readonly family: ForgeFamily;
  readonly seed: number;
  readonly photoPath: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly seedDefect?: ForgeSeededDefectKind;
}

export interface ForgeTruthMattes {
  readonly edit: Uint8Array;
  readonly protect: Uint8Array | null;
  readonly editBox: NormRect;
  readonly size: Size;
}

/** Ground-truth test case synthesized by `forge(photo, recipe)` from a real development photograph. */
export interface ForgedCase {
  readonly id: string;
  readonly family: ForgeFamily;
  readonly photoPath: string;
  readonly source: Raster;
  readonly request: string;
  readonly truth: Raster;
  readonly truthMattes: ForgeTruthMattes;
  readonly seeded?: ForgeSeededDefect;
  readonly metadata: Readonly<Record<string, unknown>>;
}

// --- Core module function-signature contracts (§3) ---

export type ResolveMatteFn = (
  where: MatteExpr,
  protect: MatteExpr | undefined,
  atlas: PartAtlas,
  grid: MatteGrid,
  confirmation?: MatteGroundingContext,
) => ResolvedMatte;

export type RunSourceFn = {
  (
    source: Source,
    rgbCrop: RgbCrop,
    alpha: Uint8Array,
    ring: Uint8Array,
    stage?: Readonly<{
      raster: Raster;
      atlas: PartAtlas;
      grid: MatteGrid;
      frame: import('./framing').GeneralImageRetainedFrame | null;
      compositeSubject?: PartRef | null;
      where?: MatteExpr;
      recolorTarget?: import('./targetColorResolver').RecolorTarget | null;
      priorRemovalWheres?: readonly MatteExpr[];
    }>,
    signal?: AbortSignal,
  ): RgbCrop | Promise<RgbCrop>;
  /** Source read state that can change pixels without changing the destination matte. */
  readonly cacheKey?: (source: Source) => string | undefined;
  /** Donor inpaint dispatches to the paired worker on this runner. */
  readonly workerDonorAvailable?: boolean;
  /** Creates a source runner whose shared work belongs to one competition and its Stop signal. */
  readonly forCompetition?: (signal?: AbortSignal) => RunSourceFn;
};

export type RenderProgramFn = (
  program: LayerProgram,
  atlas: PartAtlas,
  cache: LayerRenderCache,
  target: RenderTarget,
) => Raster | Promise<Raster>;

export type DeriveChecksFn = (layer: Layer) => readonly Check[];

export type RankCropsFn = (
  before: Raster,
  after: Raster,
  mattes: readonly Readonly<{ layerId: string; matte: ResolvedMatte }>[],
  k: number,
) => readonly CropPair[];

export interface ReviewGroundingTarget {
  readonly layerId: string;
  readonly matte: ResolvedMatte;
  readonly grid: 'source' | 'reframed';
}

export type TrackedFinding = Doubt & Readonly<{ findingId: string }>;

export interface DeltaReviewContext {
  readonly openFindings: readonly Pick<TrackedFinding, 'findingId' | 'layerId' | 'primitive' | 'about' | 'box' | 'note'>[];
  readonly changedBox: NormRect;
}

export interface FindingResolution {
  readonly findingId: string;
  readonly status: 'resolved' | 'persists' | 'worsened';
}

export interface DeltaReviewRequest {
  readonly affected: readonly TrackedFinding[];
  readonly expectedBox?: NormRect | null;
  readonly changedBox: NormRect;
  readonly previous: Raster;
  readonly targeted: TrackedFinding;
}

export type ReviewDraftFn = (
  overview: ReviewOverview,
  crops: readonly CropPair[],
  intent: readonly LayerIntent[],
  grounding?: readonly ReviewGroundingQuestion[],
  unconfirmed?: Readonly<{ targets: readonly ReviewGroundingTarget[]; reframedSource: Raster | null }>,
  delta?: DeltaReviewRequest,
) => Promise<Verdict>;

/** Candidate letter assigned to each tile in a single-call competition contact sheet. */
export type CandidateLabel = 'A' | 'B' | 'C' | 'D';

/** Summary of one rendered candidate passed to a single-call contact-sheet ranker. */
export interface CandidateRankSummary {
  readonly productFacts?: readonly import('./productReviewMeasurements').ProductReviewFact[];
  readonly label: CandidateLabel;
  readonly candidateId: string;
  readonly sourceKind: string;
  readonly measuredScore: number;
  readonly summary: string;
}

/** Single-call contact-sheet ranking input for per-layer candidate competition. */
export interface CandidateRankInput {
  readonly layerId: string;
  readonly intent: string;
  readonly contactSheet: Raster;
  readonly amplifiedDifference?: Raster;
  readonly pairwise?: true;
  readonly cropNormRect: NormRect;
  readonly candidates: readonly CandidateRankSummary[];
}

/** Reviewer ranking decision returned from one contact-sheet call. */
export interface CandidateRankDecision {
  readonly winner: CandidateLabel;
  readonly ranking: readonly CandidateLabel[];
  readonly rejected?: readonly CandidateLabel[];
  readonly reason: string;
  readonly defectBox: NormRect | null;
}

/** Single-call reviewer callback that ranks 2–4 rendered layer candidates from one contact sheet. */
export type CandidateRankerFn = (
  input: CandidateRankInput,
) => Promise<CandidateRankDecision | null>;

export type NextRepairFn = (program: LayerProgram, doubt: Doubt) => RepairStep;

export type ForgeFn = (photo: Raster, recipe: ForgeRecipe) => ForgedCase;
