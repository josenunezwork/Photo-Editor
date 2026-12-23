import type { NativeRoiPatch } from '@/lib/automation/generalImage/nativeRoiExecution';
import { isStructuralRemovalFill } from '@/lib/automation/generalImage/structuralRemovalFill';
import { paidMarkSourceScope, splitPaidFollow } from '@/lib/automation/generalImage/paidMarkFootprint';
import { compositeDetailTransferPatch, sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { memoizedPhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import type { DetailTransferMode, LayerEdgeReplay, StandardLayerEdgeReplay, Raster, ResolvedMatte, RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { compositeMatteEdge, estimateMatteEdge, refineSilhouette } from '@/lib/automation/generalImage/matteEdge';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { renderStudioShadowPatch } from '@/lib/automation/generalImage/studioShadowRaster';
import { clampCropToMatte, describeSourceKind, SourceUnavailableError } from './types';
import { WORKER_SANDBOX_MEMORY_REFUSAL, workerRefusalBehaviour } from './workerRefusalReasons';
import { detectOpenBevelRim } from './bevelRimCleanup';
import { fillMatchRing } from './fillSource';
import { runDeviceDonorInpaint } from './inpaintSource';
import { fillNativeRailExtrusion } from './railExtrusion';
import { continueSeam } from './seamContinuation';
import { backgroundLayerParameters, wholeWhereBackdropAlpha } from './opSource';
import { physicalRecolorSettings, renderPhysicalRecolor } from '@/lib/automation/generalImage/recolorLayer';
import type { RecolorTarget } from '@/lib/automation/generalImage/targetColorResolver';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { solveSpecularGlare } from '@/lib/automation/generalImage/glareRepair';

type GroundRatioReplay = Extract<StandardLayerEdgeReplay, { kind: 'ground-ratio' }>;
/** Keeps the ratio finite and smooth over near-black floor pixels (linear light). */
const GROUND_RATIO_EPS = 0.005;
const GROUND_RATIO_MIN = 0.05;
const GROUND_RATIO_MAX = 2.2;
/** Share of matte pixels whose ratio may clamp before the patch counts as new content rather than lighting. */
const GROUND_RATIO_CLAMP_SHARE = 0.01;

/**
 * Reads the lighting a ground-composite patch applied as a linear-light ratio of patch over crop. Null when the patch
 * changes alpha or paints content no bounded ratio can carry; Keep then upsamples the working patch as before.
 */
export function extractGroundRatio(crop: Raster, patch: Raster, alpha: Uint8Array): GroundRatioReplay | undefined {
  return extractRatioReplay(crop, patch, alpha, false);
}

/**
 * The working change of an `op:harmonize-appearance` patch as a ratio plus offset that reproduces the working patch
 * exactly on the working grid: the bounded ratio carries native texture, the offset carries the rest (a dark object
 * lifted past the ratio bound). An unchanged crop replays as the identity. Without a replay Keep would paste the
 * upsampled preview over the native photo and blur it.
 */
export function extractHarmonizeReplay(crop: Raster, patch: Raster, alpha: Uint8Array): GroundRatioReplay | undefined {
  return extractRatioReplay(crop, patch, alpha, true);
}

function extractRatioReplay(crop: Raster, patch: Raster, alpha: Uint8Array, exact: boolean): GroundRatioReplay | undefined {
  const { width, height } = crop;
  const count = width * height;
  if (patch.width !== width || patch.height !== height || patch.data.length !== crop.data.length || alpha.length !== count) return undefined;
  const ratio = new Float32Array(count * 3).fill(1);
  const offset = exact ? new Float32Array(count * 3) : undefined;
  const valid = new Uint8Array(count);
  let admitted = 0, clamped = 0, changed = false;
  for (let i = 0; i < count; i++) {
    if (!alpha[i]) continue;
    const p = i * 4;
    if (patch.data[p + 3] !== crop.data[p + 3]) return undefined;
    admitted++;
    valid[i] = 1;
    let outside = false;
    for (let c = 0; c < 3; c++) {
      if (patch.data[p + c] !== crop.data[p + c]) changed = true;
      const after = SRGB8_TO_LINEAR[patch.data[p + c]!]!, before = SRGB8_TO_LINEAR[crop.data[p + c]!]!;
      const r = (after + GROUND_RATIO_EPS) / (before + GROUND_RATIO_EPS);
      if (r < GROUND_RATIO_MIN || r > GROUND_RATIO_MAX) outside = true;
      const bounded = Math.min(GROUND_RATIO_MAX, Math.max(GROUND_RATIO_MIN, r));
      ratio[i * 3 + c] = bounded;
      if (offset) offset[i * 3 + c] = after - ((before + GROUND_RATIO_EPS) * bounded - GROUND_RATIO_EPS);
    }
    if (outside) clamped++;
  }
  if (exact && !changed) return { kind: 'ground-ratio', ratio: new Float32Array(count * 3).fill(1), width, height };
  if (!admitted || !changed || (!exact && clamped > admitted * GROUND_RATIO_CLAMP_SHARE)) return undefined;
  // Extend the zone's ratio two pixels outward so bilinear Keep sampling at the subject contact reads floor values,
  // not the unit ratio of locked pixels (which would leave a light rim along the contact shadow).
  for (let pass = 0; pass < 2; pass++) {
    const next = valid.slice();
    for (let i = 0; i < count; i++) {
      if (valid[i]) continue;
      const x = i % width, y = (i - x) / width;
      let n = 0, r = 0, g = 0, b = 0, or = 0, og = 0, ob = 0;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1]) {
        if (j < 0 || !valid[j]) continue;
        n++;
        r += ratio[j * 3]!;
        g += ratio[j * 3 + 1]!;
        b += ratio[j * 3 + 2]!;
        if (offset) {
          or += offset[j * 3]!;
          og += offset[j * 3 + 1]!;
          ob += offset[j * 3 + 2]!;
        }
      }
      if (!n) continue;
      ratio[i * 3] = r / n;
      ratio[i * 3 + 1] = g / n;
      ratio[i * 3 + 2] = b / n;
      if (offset) {
        offset[i * 3] = or / n;
        offset[i * 3 + 1] = og / n;
        offset[i * 3 + 2] = ob / n;
      }
      next[i] = 1;
    }
    valid.set(next);
  }
  return offset ? { kind: 'ground-ratio', ratio, offset, width, height } : { kind: 'ground-ratio', ratio, width, height };
}

/**
 * The glare solve on this crop as a ground ratio plus offset, so Keep subtracts the veil from native pixels. A crop
 * with no measured reflection replays as the identity: without a replay Keep would paste the upsampled preview over
 * the native photo and blur it.
 */
function glareRatioReplay(crop: RgbCrop): GroundRatioReplay {
  const { field } = solveSpecularGlare(crop);
  const { width, height } = crop;
  const count = width * height;
  const ratio = new Float32Array(count * 3).fill(1);
  const offset = new Float32Array(count * 3);
  if (!field || field.width !== width || field.height !== height) return { kind: 'ground-ratio', ratio, offset, width, height };
  for (let i = 0; i < count; i++) {
    const gain = field.gain[i]!;
    for (let c = 0; c < 3; c++) {
      ratio[i * 3 + c] = gain;
      offset[i * 3 + c] = field.offset[i * 3 + c]! + GROUND_RATIO_EPS * (1 - gain);
    }
  }
  return { kind: 'ground-ratio', ratio, offset, width: field.width, height: field.height };
}

/**
 * Applies a ground ratio to a native crop: the ratio is upsampled bilinearly through `mapX`/`mapY` (native crop pixel
 * to working crop coordinate) and multiplies native linear RGB. Alpha is unchanged.
 */
export function renderGroundRatioReplay(
  crop: RgbCrop, replay: GroundRatioReplay, mapX: (x: number) => number, mapY: (y: number) => number,
): RgbCrop {
  const { width, height, ratio, offset } = replay;
  const data = crop.data.slice();
  const x0s = new Int32Array(crop.width), x1s = new Int32Array(crop.width), fxs = new Float64Array(crop.width);
  for (let x = 0; x < crop.width; x++) {
    const sx = Math.max(0, Math.min(width - 1, mapX(x)));
    x0s[x] = Math.floor(sx);
    x1s[x] = Math.min(width - 1, x0s[x]! + 1);
    fxs[x] = sx - x0s[x]!;
  }
  for (let y = 0; y < crop.height; y++) {
    const sy = Math.max(0, Math.min(height - 1, mapY(y)));
    const y0 = Math.floor(sy), y1 = Math.min(height - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < crop.width; x++) {
      const fx = fxs[x]!;
      const a = (y0 * width + x0s[x]!) * 3, b = (y0 * width + x1s[x]!) * 3;
      const d = (y1 * width + x0s[x]!) * 3, e = (y1 * width + x1s[x]!) * 3;
      const p = (y * crop.width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = ratio[a + c]! + (ratio[b + c]! - ratio[a + c]!) * fx;
        const bottom = ratio[d + c]! + (ratio[e + c]! - ratio[d + c]!) * fx;
        const r = top + (bottom - top) * fy;
        let o = 0;
        if (offset) {
          const upper = offset[a + c]! + (offset[b + c]! - offset[a + c]!) * fx;
          const lower = offset[d + c]! + (offset[e + c]! - offset[d + c]!) * fx;
          o = upper + (lower - upper) * fy;
        }
        if (r === 1 && o === 0) continue;
        data[p + c] = encodeLinear((SRGB8_TO_LINEAR[data[p + c]!]! + GROUND_RATIO_EPS) * r - GROUND_RATIO_EPS + o);
      }
    }
  }
  return { ...crop, data };
}

function silhouetteBackdrop(source: Source): Pick<Extract<LayerEdgeReplay, { kind: 'silhouette' }>, 'backdrop' | 'softness'> | null {
  if ('fill' in source && source.fill !== 'match-ring' && !isStructuralRemovalFill(source.fill)) {
    return { backdrop: source.fill === 'transparent' ? null : source.fill, softness: 1 };
  }
  if ('op' in source && (source.op === 'cutout-background' || source.op === 'replace-background')) {
    const { mode, rgb, edgeSoftness } = backgroundLayerParameters(source);
    return { backdrop: mode === 'transparent' ? null : rgb, softness: edgeSoftness };
  }
  return null;
}

/**
 * A removal solves once on the grown mask. The solve's pixels outside the original mask are not the removal's to
 * publish (only fitted edge pixels are), so they revert to the source, as a separate original-mask solve would leave them.
 */
function keepOnlyMask<T extends RgbCrop>(solved: T, crop: RgbCrop, alpha: Uint8Array): T {
  const data = solved.data.slice();
  for (let i = 0; i < alpha.length; i++) if (!alpha[i]) data.set(crop.data.subarray(i * 4, i * 4 + 4), i * 4);
  return { ...solved, data };
}

function isRemovalSource(source: Source): boolean {
  if ('inpaint' in source) return true;
  if ('fill' in source) return source.fill === 'match-ring' || isStructuralRemovalFill(source.fill);
  if ('op' in source) return source.op === 'remove-mark' || source.op === 'remove-corner-mark';
  return 'generative' in source && source.generative.kind === 'remove';
}

/**
 * A refusal the worker table lists (`region` or `context`) is a property of the request, so it is not sent again on the
 * original mask or on the edge-less matte: that is the same region less its fitted rim. Across 153 saved live timelines,
 * 59 such retries (23 donor, 36 mark removal) all refused again, at 2-7 s each. The wider-crop retry for `context` lives
 * in the worker-sources wrapper. The sandbox's out-of-memory refusal is not a table row but is never retried either: the original-mask request has the same crop size
 * and runs the sandbox out of memory again. Any other unlisted reason (timeout, transport, sandbox error) is retried once where the path retries.
 */
function retriesAfterRefusal(source: Source, error: unknown): boolean {
  if (!(error instanceof SourceUnavailableError)) return false;
  if (error.message === WORKER_SANDBOX_MEMORY_REFUSAL) return false;
  return !workerRefusalBehaviour(describeSourceKind(source), error.message)
    && !workerRefusalBehaviour(error.sourceKind, error.message);
}

function edgeTreatment(source: Source): 'repair' | 'surface' | null {
  if ('inpaint' in source) return 'repair';
  if ('fill' in source) {
    if (isStructuralRemovalFill(source.fill)) return null;
    return source.fill === 'match-ring' ? 'repair' : 'surface';
  }
  if ('op' in source) {
    switch (source.op) {
      case 'remove-mark':
      case 'remove-corner-mark':
        return 'repair';
      case 'recolor-surface': {
        const params = (source.params ?? {}) as Readonly<Record<string, unknown>>;
        return params.unmixEdges !== undefined || params.featherPx !== undefined ? null : 'surface';
      }
      case 'masked-tone':
      case 'adjust-tone-colour':
        return 'surface';
    }
  }
  return null;
}

/**
 * The worker-grown removal pixels (thin rim, attached cast shadow) this matte may publish: only on an open edge, inside
 * the edge band the outside-pixel verifier admits, and inside the matte's write scope when it has one. Null leaves the
 * composite unchanged.
 */
function grownRemovalCoverage(
  source: Source, patch: RgbCrop, matte: ResolvedMatte, stage: Parameters<RunSourceFn>[4],
): Uint8Array | null {
  const grown = patch.grownCoverage;
  if (!grown || matte.edge !== 'open' || !isRemovalSource(source)) return null;
  const { alpha, band } = matte;
  if (grown.alpha.length !== alpha.length || grown.data.length !== patch.data.length) return null;
  let scope: Uint8Array | null = null;
  if (matte.writeScope) {
    if (!stage) return null;
    scope = matte.writeScope(stage.grid, matte.roi);
    if (scope.length !== alpha.length) return null;
  }
  const allowed = new Uint8Array(alpha.length);
  let any = false;
  for (let i = 0; i < alpha.length; i++) {
    if (!grown.alpha[i] || alpha[i] || !band[i] || (scope && scope[i] !== 255)) continue;
    allowed[i] = 255;
    any = true;
  }
  return any ? allowed : null;
}

/** Writes the worker's own solve over `allowed` pixels of a patch. */
function withGrownPixels<T extends Raster>(patch: T, grown: Uint8Array, allowed: Uint8Array): T {
  const data = patch.data.slice();
  for (let i = 0; i < allowed.length; i++) {
    if (allowed[i]) data.set(grown.subarray(i * 4, i * 4 + 3), i * 4);
  }
  return { ...patch, data };
}

/** Source-independent edit bounds for the outside-pixel verifier. */
export function layerSourceVerificationMatte(source: Source, matte: ResolvedMatte, target: RecolorTarget | null = null): ResolvedMatte {
  if (physicalRecolorSettings(source, target, Boolean(matte.edge))) return matte;
  if (matte.edge !== 'open' || !edgeTreatment(source)) return matte;
  return { ...matte, admitsEdgeWrites: true };
}

export interface CompositedLayerSource {
  readonly raster: Raster;
  readonly changedPixels: number;
  readonly patch: RgbCrop;
  readonly alpha: Uint8Array;
  /** The pixels written, when `alpha` names a wider region that only permits them. */
  readonly written?: Uint8Array;
  readonly nativeReplay?: LayerEdgeReplay;
  readonly nativeRoi?: NativeRoiPatch;
  readonly withMatchedGrain?: () => CompositedLayerSource;
}

/** Runs the same Source preparation and compositor for the render and competition paths. */
export async function renderLayerSource(
  source: Source,
  crop: RgbCrop,
  matte: ResolvedMatte,
  stage: Parameters<RunSourceFn>[4],
  runSource: RunSourceFn,
  destination: Raster,
  detail: DetailTransferMode,
  excludeDetailMask?: Uint8Array,
  structuralExclusion?: Uint8Array,
): Promise<CompositedLayerSource> {
  // A whole-photo `where` on a background op takes the backdrop as everything outside the scene's product parts, so
  // the preview and the retained Keep matte agree. Any other `where` or op leaves `matte` untouched.
  const wholeBackdrop = stage ? wholeWhereBackdropAlpha(source, matte.alpha, matte.roi, stage.atlas, stage.grid) : null;
  if (wholeBackdrop) matte = { ...matte, alpha: wholeBackdrop };
  const target = stage?.recolorTarget ?? null;
  const settings = physicalRecolorSettings(source, target, Boolean(matte.edge));
  if (settings) {
    // Exact swatches need the same hardware and vent protection as named paint, reversing 455b250d5.
    if (target != null && 'op' in source && source.op === 'recolor-surface') {
      const [red, green, blue] = target.rgb;
      const params = (source.params ?? {}) as Readonly<Record<string, unknown>>;
      const workerSource = { ...source, params: {
        ...params, red, green, blue,
        ...(Array.isArray(params.targetRgb) ? { targetRgb: target.rgb } : {}),
      } };
      try {
        const patch = await runSource(workerSource, crop, matte.alpha, matte.band, stage);
        if (patch.width !== crop.width || patch.height !== crop.height || patch.data.length !== crop.data.length) {
          throw new RangeError('Recolour Source returned a patch on a different grid.');
        }
        // Keep resamples the worker patch. Unchanged hardware and vent pixels
        // need zero coverage so neighbouring paint cannot bleed into them.
        const alpha = matte.alpha.map((value, i) => {
          const p = i * 4;
          return crop.data[p] !== patch.data[p] || crop.data[p + 1] !== patch.data[p + 1]
            || crop.data[p + 2] !== patch.data[p + 2] ? value : 0;
        });
        const composited = compositeDetailTransferPatch({
          destination, roi: matte.roi, alpha, band: matte.band, patch, workingSource: crop, detail, excludeDetailMask,
          physics: detail === 'match-grain' ? memoizedPhotoPhysicsProfile(destination) : undefined,
        });
        return { ...composited, patch, alpha };
      } catch (error) {
        if (!(error instanceof SourceUnavailableError)) throw error;
      }
    }
    const { allowed, ...result } = renderPhysicalRecolor(destination, crop, matte.alpha, settings);
    return { ...result, nativeReplay: { kind: 'recolor', settings, allowed } };
  }
  if ('op' in source && source.op === 'studio-shadow') {
    if (!stage || stage.frame || !matte.reliable) {
      throw new SourceUnavailableError('op:studio-shadow', COPY.studioShadowBaseUnavailable);
    }
    const shadow = renderStudioShadowPatch(source, crop, matte.alpha, stage.raster, stage.atlas, stage.grid);
    const { raster, changedPixels } = compositeDetailTransferPatch({
      destination, roi: matte.roi, alpha: shadow.alpha, patch: shadow.patch, detail: 'none',
    });
    // Keep needs the permitted region to reconstruct the soft footprint on the native grid.
    return { raster, changedPixels, patch: shadow.patch, alpha: matte.alpha, written: shadow.alpha,
      nativeReplay: { kind: 'studio-shadow', atlas: stage.atlas, source,
        targetsBackdrop: !!stage.where && 'part' in stage.where && stage.where.part === 'backdrop' } };
  }
  const structural = 'fill' in source && isStructuralRemovalFill(source.fill);
  const treatment = matte.edge ? edgeTreatment(source) : null;
  const ref = stage?.where;
  // A full-resolution footprint already resolves the stroke boundary. Fitting its
  // diluted preview samples would mix the pigment back into the retained repair.
  const nativeRepair = treatment === 'repair' && ref && ('part' in ref || 'pick' in ref)
    && stage?.atlas.getPartMeta?.(ref)?.nativeMarkGrounded;
  const { width, height } = crop;
  let patch: RgbCrop, alpha = matte.alpha;
  const paidScope = paidMarkSourceScope(source);
  if (paidScope) {
    const { x, y } = crop.roi;
    if (paidScope.roi.x !== x || paidScope.roi.y !== y || paidScope.roi.width !== width || paidScope.roi.height !== height) {
      throw new SourceUnavailableError('source:generative', 'The paid patch no longer has the grounded write footprint.');
    }
    if (!alpha.some(Boolean)) throw new SourceUnavailableError('source:generative', 'The paid patch has no permitted pixels.');
  }
  let nativeReplay: StandardLayerEdgeReplay | undefined;
  const matchRing = 'fill' in source && source.fill === 'match-ring';
  const deviceDonor = 'inpaint' in source && source.inpaint === 'donor';
  if (treatment && matte.edge && !nativeRepair) {
    const open = matte.edge === 'open';
    const { band } = matte;
    const repairing = treatment === 'repair';
    const recoloring = 'op' in source && source.op === 'recolor-surface';
    const bevelAlpha = repairing && open ? detectOpenBevelRim(crop, matte.alpha, band) : null;
    if (bevelAlpha) {
      const bevelRing = computeRing(bevelAlpha, width, height, DEFAULT_MATTE_BAND_PX);
      try {
        patch = await runSource(source, crop, bevelAlpha, bevelRing, stage);
        alpha = bevelAlpha;
        nativeReplay = matchRing && patch.componentLocalReplay
          ? { kind: 'component-local', ...patch.componentLocalReplay }
          : matchRing && patch.matchRingReplay
          ? { kind: 'match-ring' }
          : deviceDonor && patch.deviceDonorReplay
            ? { kind: 'device-donor' }
            : undefined;
      } catch (error) {
        if (!retriesAfterRefusal(source, error)) throw error;
        return renderLayerSource(source, crop, { ...matte, edge: undefined }, stage, runSource, destination, detail, excludeDetailMask);
      }
    } else {
      const edge = estimateMatteEdge(crop, matte.alpha, band, open, !open);
      if (!edge.fitted.some(Boolean)) {
        patch = await runSource(source, crop, alpha, matte.band, stage);
        const edgeReplay = { kind: 'edge', treatment, matte: { alpha, band, edge: matte.edge }, patch } as const;
        // Nothing fitted, so the heal writes only the matte; a declined native heal keeps the edge replay.
        nativeReplay = matchRing && patch.componentLocalReplay
          ? { kind: 'component-local', ...patch.componentLocalReplay, declined: edgeReplay }
          : matchRing && patch.matchRingReplay
          ? { kind: 'match-ring' }
          : deviceDonor && patch.deviceDonorReplay
            ? { kind: 'device-donor' }
            : edgeReplay;
      } else {
        const solverAlpha = new Uint8Array(alpha.length);
        const outer = repairing && open ? new Uint8Array(alpha.length) : null;
        for (let i = 0; i < alpha.length; i++) {
          const prior = alpha[i]!;
          const fraction = edge.fraction[i]!;
          if (outer && !prior && fraction) outer[i] = 255;
          solverAlpha[i] = repairing ? prior : (prior || fraction) ? 255 : 0;
        }
        const grewHole = outer?.some(Boolean);
        if (grewHole) {
          // The solver samples beyond the contaminated rim. Only fitted pixels can publish.
          const tail = computeRing(outer!, width, height, 1);
          for (let i = 0; i < alpha.length; i++) {
            if (band[i] && (outer![i] || tail[i])) solverAlpha[i] = 255;
          }
        }
        const ring = grewHole ? computeRing(solverAlpha, width, height, DEFAULT_MATTE_BAND_PX) : matte.band;
        const producer = recoloring
          ? { ...source, params: { ...(source.params as object), featherPx: 0, unmixEdges: false } }
          : source;
        const retriesOriginal = grewHole || (!repairing && !('fill' in source));
        // A removal solves once on the grown mask: that solve already holds the interior, so a second
        // original-mask call (20-33 s of Docker work) only swaps a clean interior for a contaminated one.
        const needsFallback = retriesOriginal && !isRemovalSource(source);
        let raw: RgbCrop;
        try {
          raw = await runSource(producer, repairing ? crop : edge.foreground, solverAlpha, ring, stage);
        } catch (error) {
          if (!retriesOriginal || !retriesAfterRefusal(source, error)) throw error;
          return renderLayerSource(source, crop, { ...matte, edge: undefined }, stage, runSource, destination, detail, excludeDetailMask);
        }
        let fallback = raw;
        if (retriesOriginal && !needsFallback) fallback = keepOnlyMask(raw, crop, alpha);
        if (needsFallback) {
          // Growing a removal mask changes the solver's context. The original-mask patch
          // supplies the interior in the preview and in native Keep.
          try {
            fallback = await runSource(source, crop, alpha, matte.band, stage);
          } catch (error) {
            if (!(error instanceof SourceUnavailableError) || !repairing) throw error;
          }
        }
        if ([raw, fallback].some(p => p.width !== width || p.height !== height || p.data.length !== crop.data.length)) {
          throw new RangeError('Edge Source returned a patch on a different grid.');
        }
        const edgeReplay = { kind: 'edge', treatment, matte: { alpha, band, edge: matte.edge }, patch: raw,
          ...(fallback !== raw ? { fallback } : {}), ...(repairing ? { solverAlpha } : {}) } as const;
        // Keep heals the specks natively only inside the matte (`edgeReplay.matte.alpha`). Outer cells the fit grew
        // publish at full alpha in the preview; there the edge replay refits them on the native grid instead of
        // overwriting their clean native subpixels, and it is the whole replay when the native heal declines.
        nativeReplay = matchRing && raw.componentLocalReplay && fallback.componentLocalReplay
          ? { kind: 'component-local', ...raw.componentLocalReplay, declined: edgeReplay }
          : matchRing && raw.matchRingReplay && fallback.matchRingReplay
          ? { kind: 'match-ring' }
          : deviceDonor && raw.deviceDonorReplay && fallback.deviceDonorReplay
            ? { kind: 'device-donor' }
            : edgeReplay;
        const output = fallback.data.slice();
        const previewAlpha = alpha.slice();
        for (let i = 0; i < alpha.length; i++) {
          const prior = alpha[i]!;
          const fraction = edge.fraction[i]!;
          if (!edge.fitted[i] || (repairing && prior)) continue;
          if (!fraction) {
            previewAlpha[i] = 0;
            continue;
          }
          const offset = i * 4;
          if (edge.separated[i]) {
            compositeMatteEdge(crop.data, edge.foreground.data, raw.data, output, offset, fraction / 255);
          } else {
            output.set(raw.data.subarray(offset, offset + 4), offset);
          }
          previewAlpha[i] = 255;
        }
        alpha = previewAlpha;
        patch = { ...raw, data: output };
      }
    }
  } else {
    if (structural) {
      // A geometric continuation has no permission to fit or write the surrounding edge band.
      alpha = alpha.map(value => value === 255 ? 255 : 0);
    }
    const rail = 'fill' in source && source.fill === 'extrude-rail';
    // An excluded part of the mark may still be dirty. Never learn its colour from a clipped selection.
    const excluded = rail ? structuralExclusion ?? matte.alpha : alpha;
    if (structural && stage?.grid === 'native-roi') {
      const { workingSize } = stage.atlas;
      const scale = {
        width: Math.max(1, stage.raster.width / workingSize.width),
        height: Math.max(1, stage.raster.height / workingSize.height),
      };
      patch = rail ? fillNativeRailExtrusion(crop, alpha, excluded, stage.raster, scale) : continueSeam(crop, alpha, scale);
    } else {
      // What is sent as the mask never carries the shadow-follow allowance. Of that allowance the paste takes only what
      // the reply says it followed (`grownCoverage`), so a source that ignores it writes the zone and nothing more.
      const sent = paidScope ? splitPaidFollow(source, excluded) : excluded;
      patch = await runSource(source, crop, sent, matte.band, stage);
      if (sent !== excluded) {
        const { grownCoverage: followed, ...zonePatch } = patch;
        const taken = excluded.map((value, i) => !sent[i] && value === 255 && followed?.alpha[i] ? 255 : 0);
        patch = followed ? withGrownPixels(zonePatch, followed.data, taken) : zonePatch;
        alpha = sent.map((value, i) => value || taken[i]!);
      }
    }
    if (structural && patch.seamContinuation) {
      nativeReplay = { kind: 'seam', continuation: patch.seamContinuation };
    }
    if (structural && patch.railExtrusion) {
      nativeReplay = { kind: 'rail', extrusion: patch.railExtrusion, excluded };
    }
    if ('op' in source && (source.op === 'replace-background' || source.op === 'cutout-background')) {
      nativeReplay = { kind: 'background', source, bounded: matte.edge === 'bounded' };
    }
    if ('asset' in source && patch.surfaceAsset) {
      nativeReplay = { kind: 'surface-asset', ...patch.surfaceAsset };
    } else if ('asset' in source && patch.flatAsset) {
      nativeReplay = { kind: 'flat-asset', ...patch.flatAsset };
    }
    if ('fill' in source && source.fill === 'match-ring' && patch.matchRingReplay) {
      nativeReplay = { kind: 'match-ring' };
    }
    if ('fill' in source && source.fill === 'match-ring' && patch.componentLocalReplay) {
      nativeReplay = { kind: 'component-local', ...patch.componentLocalReplay };
    }
    if ('inpaint' in source && source.inpaint === 'donor' && patch.deviceDonorReplay) {
      nativeReplay = { kind: 'device-donor' };
    }
    if ('op' in source && source.op === 'repair-compression' && patch.compressionRepairReplay) {
      nativeReplay = { kind: 'compression-repair' };
    }
    if ('op' in source && source.op === 'repair-glare') {
      nativeReplay = glareRatioReplay(crop);
    }
    if ('op' in source && source.op === 'ground-composite') {
      // The working patch carries the shadow and light; native Keep reapplies them to native texture.
      nativeReplay = extractGroundRatio(crop, patch, alpha);
    }
    if ('op' in source && source.op === 'harmonize-appearance') {
      // Never undefined for this op: Keep must not upsample its preview over native texture.
      nativeReplay = extractHarmonizeReplay(crop, patch, alpha);
    }
  }

  const grownAllowed = grownRemovalCoverage(source, patch, matte, stage);
  if (grownAllowed) {
    // The worker solved its grown rim and shadow as part of the hole; dropping them leaves the rim or a seam.
    const solved = patch.grownCoverage!.data;
    patch = withGrownPixels(patch, solved, grownAllowed);
    alpha = alpha.map((value, i) => grownAllowed[i] ? 255 : value);
    const grow = (replay: Extract<StandardLayerEdgeReplay, { kind: 'edge' }>): StandardLayerEdgeReplay => ({
      ...replay, matte: { ...replay.matte, alpha: replay.matte.alpha.map((value, i) => grownAllowed[i] ? 255 : value) },
      patch: withGrownPixels(replay.patch, solved, grownAllowed),
      ...(replay.fallback ? { fallback: withGrownPixels(replay.fallback, solved, grownAllowed) } : {}) });
    if (nativeReplay?.kind === 'edge') nativeReplay = grow(nativeReplay);
    if (nativeReplay?.kind === 'component-local' && nativeReplay.declined?.kind === 'edge') {
      nativeReplay = { ...nativeReplay, declined: grow(nativeReplay.declined) };
    }
  }
  // Removal sources composite as full replace inside the matte so no soft inward blend retains the removed rim.
  const compositeAlpha = isRemovalSource(source) && alpha.some(value => value > 0 && value < 255)
    ? alpha.map(value => value > 0 ? 255 : 0)
    : alpha;
  const composite = (mode: DetailTransferMode) => {
    const { raster, changedPixels } = compositeDetailTransferPatch({
      destination,
      roi: matte.roi,
      alpha: compositeAlpha,
      band: matte.band,
      patch,
      workingSource: crop.width === patch.width && crop.height === patch.height ? crop : null,
      detail: mode,
      excludeDetailMask,
      inwardFeatherPx: 0,
      physics: mode === 'match-grain' ? memoizedPhotoPhysicsProfile(destination) : undefined,
    });
    return { raster, changedPixels, patch, alpha: compositeAlpha, nativeReplay };
  };
  const composited = composite(detail);
  const isolation = matte.silhouetteProtection && detail === 'none' ? silhouetteBackdrop(source) : null;
  if (!isolation || !matte.silhouetteProtection) {
    return matchRing && detail === 'none' ? { ...composited, withMatchedGrain: () => composite('match-grain') } : composited;
  }
  const protection = matte.silhouetteProtection('working', matte.roi);
  const coverage = refineSilhouette(crop, matte.roi, matte.alpha, composited.raster, isolation.backdrop, isolation.softness, protection)!;
  if (!protection && !coverage.some(value => value & 256)) {
    return { raster: composited.raster, changedPixels: composited.changedPixels, patch, alpha, nativeReplay };
  }
  // Keep at working size can copy the already composited pixels exactly.
  const data = sliceDestinationRoi(composited.raster, matte.roi);
  const writes = new Uint8Array(alpha.length);
  let changedPixels = 0;
  for (let i = 0; i < writes.length; i++) {
    const p = i * 4;
    if (data[p] === crop.data[p] && data[p + 1] === crop.data[p + 1]
      && data[p + 2] === crop.data[p + 2] && data[p + 3] === crop.data[p + 3]) continue;
    writes[i] = 255;
    changedPixels++;
  }
  return { raster: composited.raster, changedPixels, patch: { ...crop, data }, alpha: writes,
    nativeReplay: { kind: 'silhouette', ...isolation, alpha: matte.alpha, coverage, protection: matte.silhouetteProtection,
      fallback: { patch, alpha, replay: nativeReplay } } };
}

/** Replays on-device `fill: 'match-ring'` or `inpaint: 'donor'` natively with the same edge fit as `renderLayerSource`. */
export function renderNativeMatchRing(
  crop: RgbCrop,
  matte: Pick<ResolvedMatte, 'roi' | 'alpha' | 'band' | 'edge'>,
  destination: Raster,
  detail: DetailTransferMode,
  kind: 'match-ring' | 'device-donor' = 'match-ring',
): Raster {
  const { width, height } = crop;
  const runFill = (fillAlpha: Uint8Array, ring: Uint8Array) => {
    const produced = kind === 'device-donor'
      ? runDeviceDonorInpaint(crop, fillAlpha, ring, destination)
      : fillMatchRing(crop, fillAlpha, ring);
    return clampCropToMatte(crop, produced, fillAlpha, { preserveAlpha: true, linearBlend: true, fullReplace: true });
  };
  let patch: RgbCrop;
  let alpha = matte.alpha;
  if (matte.edge) {
    const open = matte.edge === 'open';
    const { band } = matte;
    const bevelAlpha = open ? detectOpenBevelRim(crop, matte.alpha, band) : null;
    if (bevelAlpha) {
      const bevelRing = computeRing(bevelAlpha, width, height, DEFAULT_MATTE_BAND_PX);
      try {
        patch = runFill(bevelAlpha, bevelRing);
        alpha = bevelAlpha;
      } catch (error) {
        if (!(error instanceof SourceUnavailableError)) throw error;
        patch = runFill(alpha, band);
      }
    } else {
      const edge = estimateMatteEdge(crop, matte.alpha, band, open, !open);
      if (!edge.fitted.some(Boolean)) {
        patch = runFill(alpha, band);
      } else {
        const solverAlpha = new Uint8Array(alpha.length);
        const outer = open ? new Uint8Array(alpha.length) : null;
        for (let i = 0; i < alpha.length; i++) {
          const prior = alpha[i]!;
          const fraction = edge.fraction[i]!;
          if (outer && !prior && fraction) outer[i] = 255;
          solverAlpha[i] = prior;
        }
        const grewHole = Boolean(outer?.some(Boolean));
        if (grewHole) {
          const tail = computeRing(outer!, width, height, 1);
          for (let i = 0; i < alpha.length; i++) {
            if (band[i] && (outer![i] || tail[i])) solverAlpha[i] = 255;
          }
        }
        const ring = grewHole ? computeRing(solverAlpha, width, height, DEFAULT_MATTE_BAND_PX) : band;
        let raw: RgbCrop | null = null;
        try {
          raw = runFill(solverAlpha, ring);
        } catch (error) {
          if (!(error instanceof SourceUnavailableError) || !grewHole) throw error;
        }
        if (!raw) {
          patch = runFill(alpha, band);
        } else {
          // Match-ring and donor are removal sources: like renderLayerSource, solve once on the grown mask so
          // native Keep reproduces the preview patch exactly.
          const fallback = grewHole ? keepOnlyMask(raw, crop, alpha) : raw;
          const output = fallback.data.slice();
          const previewAlpha = alpha.slice();
          for (let i = 0; i < alpha.length; i++) {
            const prior = alpha[i]!;
            const fraction = edge.fraction[i]!;
            if (!edge.fitted[i] || prior) continue;
            if (!fraction) {
              previewAlpha[i] = 0;
              continue;
            }
            const offset = i * 4;
            if (edge.separated[i]) {
              compositeMatteEdge(crop.data, edge.foreground.data, raw.data, output, offset, fraction / 255);
            } else {
              output.set(raw.data.subarray(offset, offset + 4), offset);
            }
            previewAlpha[i] = 255;
          }
          alpha = previewAlpha;
          patch = { ...raw, data: output };
        }
      }
    }
  } else {
    patch = runFill(alpha, matte.band);
  }
  const compositeAlpha = alpha.some(value => value > 0 && value < 255)
    ? alpha.map(value => value > 0 ? 255 : 0)
    : alpha;
  return compositeDetailTransferPatch({
    destination,
    roi: matte.roi,
    alpha: compositeAlpha,
    band: matte.band,
    patch,
    workingSource: crop.width === patch.width && crop.height === patch.height ? crop : null,
    detail,
    physics: detail === 'match-grain' ? memoizedPhotoPhysicsProfile(destination) : undefined,
    inwardFeatherPx: 0,
  }).raster;
}
