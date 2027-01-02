import type { HairMap } from '@/lib/selection/hairMap';
import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import type { SubjectCutoutRefusalReason } from '@/lib/marketplace/busySceneCutout';
import { needsConnection } from '@/lib/segmentation/modelStart';
import { applyCutoutDetailMask, cutoutDetailMask, trimStudioWhiteMatteSpill, type CutoutDetailMask } from '@/lib/marketplace/cutoutDetails';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createSelectionFromNormalizedMask, featherSelection } from '@/model/Selection';
import { regionMaskIsAdmittedV1, regionGridIsAdmittedV1, regionComplementMaskV1 } from '@/lib/selection/subjectMask';
import type { SubjectBackgroundTarget } from './subjectBackgroundRequest';
import { extractGroundedContactShadowAlpha8, tightenSubjectEdgeSpill, upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import { upsampleFaceConfidenceGridAlpha8V1, type FaceConfidenceGridV1 } from './faceRegionMask';
import { floorShadowParams } from '@/lib/selection/floorShadowMake';
import type { FloorShadowParams } from '@/lib/selection/floorShadowMap';
import { subjectCutoutGrid, type SubjectCutoutGrid } from './subjectCutoutGrid';

export type SubjectBackgroundStatus = 'idle' | 'preparing' | 'ready' | 'no-subject' | 'too-large' | 'unsupported' | 'translucent' | 'unavailable';
export interface SubjectBackgroundSource {
  readonly identity: object;
  readonly width: number;
  readonly height: number;
  readonly revision: number;
  readonly sourceTier: CreativeAssignmentSourceV1['sourceTier'];
  readonly versionKey?: string;
  readonly cacheScope?: object;
  readonly publicationToken?: object;
  readonly publicationEpoch?: number;
}
export interface SubjectBackgroundCutoutResult {
  readonly guidedByRegion?: boolean;
  readonly alpha: Uint8Array | null;
  readonly method?: SubjectCutoutMethod;
  readonly seedAlpha?: Uint8Array;
  readonly details?: CutoutDetailMask;
  readonly faceGrid?: FaceConfidenceGridV1 | null;
  readonly refusalReason?: SubjectCutoutRefusalReason | null;
  /** Told by an outline that lies on the photo's edges all round, so no measure of its colour casts doubt on it. */
  readonly byEdges?: boolean;
  /** Produced by the on-device object segmentation model rather than the quick cutout. */
  readonly fromObjectFinder?: boolean;
  /** The object finder saw two or more separate foreground things of similar size. */
  readonly multipleProducts?: boolean;
  /** The object finder was not on this device (and not allowed to download) when this cutout ran. */
  readonly finderUnavailable?: boolean;
  /** Computed by background warming or starter thumbnails without consulting the object finder (ADR 0319). */
  readonly quickOnly?: boolean;
}
export interface SubjectBackgroundCutoutOptions {
  /** True for starter thumbnails, which must never download or run the heavy object finder. */
  readonly quickOnly?: boolean;
  /** True while a photo is prepared before anybody asks: only a finder stored on this device, and no answer rather than a poorer one. */
  readonly storedOnly?: boolean;
}
export interface SubjectBackgroundPreparationPorts {
  read(): SubjectBackgroundSource | null;
  capture(source: SubjectBackgroundSource): Uint8Array | null;
  /** Non-blocking sibling of {@link capture}: the same full-size sRGB pixels, read without stalling the main thread. */
  captureAsync?(source: SubjectBackgroundSource, signal: AbortSignal): Promise<Uint8Array | null>;
  capturePreview?(source: SubjectBackgroundSource): { width: number; height: number; data: Uint8Array } | null;
  capturePreviewAsync?(source: SubjectBackgroundSource, signal: AbortSignal): Promise<{ width: number; height: number; data: Uint8Array } | null>;
  refineFull?(width: number, height: number, rgba: Uint8Array, seed: Uint8Array, grid: SubjectCutoutGrid, signal: AbortSignal): Promise<Uint8Array | null>;
  refineFullFromSource?(source: SubjectBackgroundSource, seed: Uint8Array, grid: SubjectCutoutGrid, signal: AbortSignal): Promise<Uint8Array | null>;
  cutout(source: SubjectBackgroundSource, rgba: Uint8Array, signal: AbortSignal, options?: SubjectBackgroundCutoutOptions): Promise<Uint8Array | SubjectBackgroundCutoutResult | null>;
  /** True when standalone browser mode refuses starting an opaque cutout instead of downloading a model. */
  refusesOpaqueCutout?(): boolean;
  /** True when a prior `quickOnly` warmup can now upgrade with a stronger on-device finder. Defaults to true. */
  canUpgradeQuickCutout?(): Promise<boolean> | boolean;
  /** The last look at a cut-out that is about to be shown or kept as one; null leaves it as found. Never part of idle preparation. */
  lastLook?(work: WorkingSubjectCutout, pixels: Uint8Array, face: FaceConfidenceGridV1 | null, signal: AbortSignal): Promise<Uint8Array | null>;
  /** A cut-out at the photo's own size with its single hairs, which the smaller one had to let go; null where they cannot be read. `hair`: where the look that saw a face saw it. */
  strands?(source: SubjectBackgroundSource, alpha: Uint8Array, hair: HairMap | null, signal: AbortSignal): Promise<Uint8Array | null>;
}

export interface WorkingSubjectCutout {
  readonly guidedByRegion?: boolean;
  /** Found by contrast alone, with no mark from the person: the outline may run through the product. */
  readonly byContrast?: boolean;
  readonly sourceAlphaCutout?: boolean;
  readonly fromObjectFinder?: boolean;
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
  readonly backgroundFeatureless: boolean;
}

/** One likely subject on the photo, as its box in working-matte pixels, for Ask to light when it asks for a click. */
export interface SubjectCandidateV1 { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/**
 * Ask's answer to a subject or background request before any mask is bound. `draft`: go ahead with the subject the matte
 * found, rough edge or not; a click on the photo afterwards corrects it. `ask-on-photo`: no subject was found, or two
 * are equally likely, so Ask lights the candidates and waits for one click. `refused`: this photo cannot be separated
 * at all (too large, layered, empty), which no click fixes. `wait`: the matte is still being prepared.
 */
export type SubjectBackgroundPickV1 =
  | Readonly<{ kind: 'draft' }>
  | Readonly<{ kind: 'ask-on-photo'; reason: 'no-subject' | 'two-subjects'; candidates: readonly SubjectCandidateV1[] }>
  | Readonly<{ kind: 'refused' }>
  | Readonly<{ kind: 'wait' }>;

export function pickSubjectBackgroundTargetV1(input: Readonly<{
  status: SubjectBackgroundStatus;
  refusalReason: SubjectCutoutRefusalReason | null;
  ambiguousSubject: boolean;
  candidates?: readonly SubjectCandidateV1[];
}>): SubjectBackgroundPickV1 {
  const candidates = Object.freeze([...(input.candidates ?? [])]);
  if (input.status === 'idle' || input.status === 'preparing') return { kind: 'wait' };
  if (input.refusalReason === 'more-than-one-product' || input.status === 'ready' && input.ambiguousSubject) {
    return { kind: 'ask-on-photo', reason: 'two-subjects', candidates };
  }
  if (input.status === 'ready') return { kind: 'draft' };
  if (input.status === 'no-subject') return { kind: 'ask-on-photo', reason: 'no-subject', candidates };
  return { kind: 'refused' };
}

/** The boxes of the largest separate pieces of a matte (at most `limit`), largest first: what Ask lights when it asks. */
export function subjectCandidateBoxesV1(alpha: Uint8Array, width: number, height: number, limit = 3): readonly SubjectCandidateV1[] {
  if (width < 1 || height < 1 || alpha.length !== width * height) return [];
  const seen = new Uint8Array(alpha.length);
  const stack: number[] = [];
  const pieces: (SubjectCandidateV1 & { area: number })[] = [];
  for (let start = 0; start < alpha.length; start += 1) {
    if (seen[start] || alpha[start]! < 128) continue;
    let minX = width, minY = height, maxX = -1, maxY = -1, area = 0;
    seen[start] = 1; stack.push(start);
    while (stack.length > 0) {
      const at = stack.pop()!, x = at % width, y = (at - x) / width;
      area += 1;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, y > 0 ? at - width : -1, y < height - 1 ? at + width : -1]) {
        if (next >= 0 && !seen[next] && alpha[next]! >= 128) { seen[next] = 1; stack.push(next); }
      }
    }
    pieces.push({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1, area });
  }
  return Object.freeze(pieces.sort((a, b) => b.area - a.area).slice(0, limit)
    .map(({ x, y, width: w, height: h }) => Object.freeze({ x, y, width: w, height: h })));
}

type BackgroundDraft = Readonly<{ width: number; height: number; alpha: Uint8Array; floorShadow: FloorShadowParams | null }>;
const stopped = (signal: AbortSignal) => new Promise<void>(resolve => { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }); });
type ReplacementMatteDetails = Readonly<{ tightened: Uint8Array; shadow: Uint8Array | null; floorShadow: FloorShadowParams | null; most: Uint8Array | null; least: Uint8Array | 'unsure' | null }>;
/** By the working matte, which belongs to one version of one photo: trying a second colour then costs no second search. */
const replacementDetails = new WeakMap<Uint8Array, ReplacementMatteDetails>();

/** The cut-out after its last look, by the working matte as well. */
const finishedCutouts = new WeakMap<Uint8Array, WorkingSubjectCutout>();
/** Last looks and full cut-outs being worked out now. Whoever wants the same one waits for it instead of working it out beside it. */
const finishing = new WeakMap<Uint8Array, Promise<unknown>>();
interface CuttingNow { readonly done: Promise<void>; readonly signal: AbortSignal }
const cutting = new WeakMap<object, Map<string, CuttingNow>>();
let drafts = 0;
/** Whether Ask is making a new background right now: nothing is prepared beside it. */
export const isBackgroundDraftUnderWay = (): boolean => drafts > 0;
/** The same with Ask's corrections, for framing. One object each, because a draft's measurements are kept by it. */
const productCutouts = new WeakMap<Uint8Array, WorkingSubjectCutout>();

async function replacementMatteDetails(
  work: WorkingSubjectCutout,
  pixels: Uint8Array | null,
  hasFace: boolean,
  finished = false,
): Promise<ReplacementMatteDetails> {
  if (work.byContrast) return { tightened: work.alpha, shadow: null, floorShadow: null, most: null, least: 'unsure' };
  const known = replacementDetails.get(work.alpha);
  if (known) return known;
  // Without the pixels nobody can say what the matte left out, unless the rule below would not be asked anyway.
  if (pixels?.length !== work.width * work.height * 4) return { tightened: work.alpha, shadow: null, floorShadow: null, most: null, least: work.guidedByRegion || hasFace ? null : 'unsure' };
  // Arms and hair around a face enclose skin-toned and blurred background that colour cannot settle.
  const [matte, reach] = hasFace ? [null, null] : await Promise.all([import('./replacementSubjectMatte'), import('./backdropReach')]);
  // Marked by the person: their marks say what the product is.
  const mayAddParts = !work.guidedByRegion;
  const backdrop = matte?.findBackdropInMatte(work.width, work.height, pixels, work.alpha) ?? null;
  // The last look has already fitted the edge.
  const tightened = finished ? work.alpha : tightenSubjectEdgeSpill(work.width, work.height, pixels, work.alpha);
  const released = releaseBackdrop(limitReplacementSpill(work.alpha, tightened), backdrop?.most ?? null);
  const least = mayAddParts && reach?.leastProduct(work.width, work.height, pixels, released) || null;
  const details = {
    tightened,
    // Non-studio object-finder cutouts were chosen because the quick studio path failed or disagreed: reusing a fitted
    // backdrop shadow or contact-shadow fallback would smear wooden floors, baseboards or cables onto the new backdrop.
    shadow: work.fromObjectFinder ? null : (backdrop ? backdrop.shadow : extractGroundedContactShadowAlpha8(work.width, work.height, pixels, work.alpha, { hasFace })),
    // Only a shadow read off the fitted floor: what the helper finds may be hair or a soft edge.
    floorShadow: !work.fromObjectFinder && backdrop?.shadow ? floorShadowParams(work.width, work.height, backdrop.shadow) : null,
    most: backdrop?.most ?? null,
    least: finished && least && least !== 'unsure' && !addsLargePart(released, least) ? null : least,
  };
  replacementDetails.set(work.alpha, details);
  return details;
}

/** After the last look only a large part can still be missing, such as a white sole; a sliver is shadow or soft edge. */
function addsLargePart(subject: Uint8Array, least: Uint8Array): boolean {
  let area = 0, added = 0;
  for (let i = 0; i < subject.length; i += 1) if (subject[i]! >= 128) area += 1; else if (least[i]! >= 128) added += 1;
  return added > area * 0.02;
}

/** Lays the shadow under the product: an edge pixel that is half product shows half of the shaded background. */
function groundSubject(subject: Uint8Array, shadow: Uint8Array): void {
  for (let i = 0; i < subject.length; i += 1) if (shadow[i]!) subject[i] = Math.round(subject[i]! + (255 - subject[i]!) * shadow[i]! / 255);
}

/** Lowers the product's share to `most`, where the matte covered backdrop. */
function releaseBackdrop(subject: Uint8Array, most: Uint8Array | null): Uint8Array {
  if (most) for (let i = 0; i < subject.length; i += 1) if (most[i]! < subject[i]!) subject[i] = most[i]!;
  return subject;
}

/** Raises the product's share to `least`, where the matte left out words and pale parts the backdrop does not reach. */
function keepParts(subject: Uint8Array, least: Uint8Array | null): Uint8Array {
  if (least) for (let i = 0; i < subject.length; i += 1) if (least[i]! > subject[i]!) subject[i] = least[i]!;
  return subject;
}

/** What the fill is told of a cut-out: its floor shadow, unless the background goes clear, and whether its edge holds loose hair. */
function toldToFill({ alpha, height, width }: WorkingSubjectCutout, transparent: boolean): FloorShadowParams | null {
  const shadow = transparent ? null : replacementDetails.get(alpha)?.floorShadow ?? null;
  return hasLooseHair(alpha, width, height) ? { ...shadow, strands: true } : shadow;
}

/** Whether the edge is soft far and wide, as only loose hair is: a thing's own soft edge is a line, which a circle round it crosses twice. */
function hasLooseHair(alpha: Uint8Array, width: number, height: number): boolean {
  const reach = Math.max(4, Math.round(Math.min(width, height) * 0.007)), soft = (i: number) => alpha[i]! > 10 && alpha[i]! < 245;
  const round = Array.from({ length: 24 }, (_, k) => { const far = reach * (k < 12 ? 2 : 3), turn = k * Math.PI / 6 + (k < 12 ? 0 : 0.26); return Math.round(Math.sin(turn) * far) * width + Math.round(Math.cos(turn) * far); });
  let all = 0, wide = 0;
  for (let y = reach * 3; y < height - reach * 3; y += 2) for (let x = reach * 3; x < width - reach * 3; x += 1) {
    const i = y * width + x; if (!soft(i)) continue;
    let near = 0; for (const step of round) if (soft(i + step)) near += 1;
    all += 1; if (near >= 8) wide += 1;
  }
  return wide > all * 0.04;
}

function limitReplacementSpill(subject: Uint8Array, tightened: Uint8Array): Uint8Array {
  const out = subject.slice();
  for (let i = 0; i < out.length; i += 1) {
    const coverage = tightened[i]!;
    if (coverage === 0 && out[i]! <= 190) out[i] = 0;
    else if (coverage < out[i]! && coverage <= 140) out[i] = coverage;
  }
  return out;
}

type CachedCutoutVersion =
  | {
      readonly kind: 'ready';
      readonly guidedByRegion?: boolean;
      readonly byContrast?: boolean;
      readonly sourceAlphaCutout?: boolean;
      readonly fromObjectFinder?: boolean;
      readonly multipleProducts?: boolean;
      readonly finderUnavailable?: boolean;
      readonly cutoutIsPortrait?: boolean;
      readonly quickOnly?: boolean;
      readonly width: number;
      readonly height: number;
      readonly workingWidth: number;
      readonly workingHeight: number;
      readonly workingAlpha: Uint8Array;
      readonly seed: Uint8Array | null;
      readonly seedGrid: SubjectCutoutGrid | null;
      readonly details: CutoutDetailMask | null;
      readonly faceGrid: FaceConfidenceGridV1 | null;
      readonly backgroundFeatureless: boolean;
      readonly lowConfidence: boolean;
      readonly ambiguousReplacementSubject: boolean;
      expandedSubjectMask: Uint8Array | null;
      fullSubjectMask: Uint8Array | null;
    }
  | {
      readonly kind: 'absent';
      readonly width: number;
      readonly height: number;
      readonly status: 'no-subject' | 'translucent';
      readonly faceGrid?: FaceConfidenceGridV1 | null;
      readonly refusalReason?: SubjectCutoutRefusalReason | null;
      readonly finderUnavailable?: boolean;
      readonly quickOnly?: boolean;
    };

/** True when a portrait mask covers less than 6% of the frame (likely an incidental background figure). */
export function isMinorPortraitSubject(alpha: Uint8Array): boolean {
  let coveredPixels = 0;
  const minorFigureLimit = alpha.length * 0.06;
  for (let i = 0; i < alpha.length && coveredPixels < minorFigureLimit; i += 1) {
    if (alpha[i]! >= 128) coveredPixels += 1;
  }
  return coveredPixels < minorFigureLimit;
}

const MAX_CACHED_VERSIONS_PER_SCOPE = 8;
const versionCacheByScope = new WeakMap<object, Map<string, CachedCutoutVersion>>();

function readVersionCache(scope: object, key: string): CachedCutoutVersion | null {
  const map = versionCacheByScope.get(scope);
  const entry = map?.get(key);
  if (!map || !entry) return null;
  map.delete(key);
  map.set(key, entry);
  return entry;
}

function releaseExpandedCacheMasks(entry: CachedCutoutVersion): void {
  if (entry.kind !== 'ready') return;
  entry.expandedSubjectMask = null;
  // A matte prepared at source size shares its working buffer and has no smaller seed to refine again.
  if (entry.fullSubjectMask !== entry.workingAlpha) entry.fullSubjectMask = null;
}

function writeVersionCache(scope: object, key: string, entry: CachedCutoutVersion): void {
  let map = versionCacheByScope.get(scope);
  if (!map) {
    map = new Map();
    versionCacheByScope.set(scope, map);
  } else {
    map.delete(key);
    if (entry.kind === 'ready') {
      for (const prior of map.values()) releaseExpandedCacheMasks(prior);
    }
  }
  map.set(key, entry);
  while (map.size > MAX_CACHED_VERSIONS_PER_SCOPE) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function expandWorkingMask(workingAlpha: Uint8Array, workingWidth: number, workingHeight: number, width: number, height: number): Uint8Array {
  if (workingWidth === width && workingHeight === height) return workingAlpha.slice();
  const out = new Uint8Array(width * height);
  const xMap = new Int32Array(width);
  for (let x = 0; x < width; x += 1) {
    xMap[x] = Math.min(workingWidth - 1, Math.floor(x * workingWidth / width));
  }
  let prevSrcY = -1;
  let prevDstRow = 0;
  for (let y = 0; y < height; y += 1) {
    const srcY = Math.min(workingHeight - 1, Math.floor(y * workingHeight / height));
    const dstRow = y * width;
    if (srcY === prevSrcY) {
      out.copyWithin(dstRow, prevDstRow, prevDstRow + width);
      continue;
    }
    const srcRow = srcY * workingWidth;
    for (let x = 0; x < width; x += 1) {
      out[dstRow + x] = workingAlpha[srcRow + xMap[x]!]!;
    }
    prevSrcY = srcY;
    prevDstRow = dstRow;
  }
  return out;
}

/** Private source-bound masks. Scheduling, inference and cancellation never publish a region. */
export function createSubjectBackgroundPreparation(ports: SubjectBackgroundPreparationPorts) {
  const instanceScope = {};
  let source: SubjectBackgroundSource | null = null;
  let pending: Promise<void> | null = null;
  let controller: AbortController | null = null;
  let mask: Uint8Array | null = null;
  let working: { width: number; height: number; alpha: Uint8Array; guidedByRegion?: boolean; byContrast?: boolean; sourceAlphaCutout?: boolean; fromObjectFinder?: boolean } | null = null;
  let seed: Uint8Array | null = null;
  let seedGrid: SubjectCutoutGrid | null = null;
  let details: CutoutDetailMask | null = null;
  let faceGrid: FaceConfidenceGridV1 | null = null;
  let refusalReason: SubjectCutoutRefusalReason | null = null;
  let fullMask: Uint8Array | null = null;
  let replacementBackgroundMask: Readonly<{ alpha: Uint8Array; transparent: boolean }> | null = null;
  let fullPending: Promise<void> | null = null;
  let backgroundFeatureless = false;
  let lowConfidence = false;
  let ambiguousReplacementSubject = false;
  let multipleProducts = false;
  let finderUnavailable = false;
  let cutoutIsPortrait = false;
  let preparedQuickOnly = false;
  let opaqueBlocked = false;
  let webCutoutRefused = false;
  let allowSimplerOnce = false;
  let simplerAllowedForTurn = false;
  let status: SubjectBackgroundStatus = 'idle';
  /** Set with 'unavailable' when the model could not start (modelStart.ts), so a caller can say it needs a connection once. */
  let offlineStart = false;
  let disposed = false;

  const matches = (a: SubjectBackgroundSource | null, b: SubjectBackgroundSource | null) => !!a && !!b
    && a.width === b.width && a.height === b.height && a.sourceTier === b.sourceTier
    && (a.versionKey !== undefined || b.versionKey !== undefined
      ? a.versionKey !== undefined && a.versionKey === b.versionKey && (a.cacheScope ?? instanceScope) === (b.cacheScope ?? instanceScope)
      : a.identity === b.identity && a.revision === b.revision);

  function invalidate(clearCachedVersion = false) {
    if (clearCachedVersion) {
      const target = source ?? ports.read();
      if (target?.versionKey !== undefined) {
        versionCacheByScope.get(target.cacheScope ?? instanceScope)?.delete(target.versionKey);
      }
    }
    controller?.abort(); controller = null; source = null; mask = null; working = null; details = null; faceGrid = null; refusalReason = null; seed = null; seedGrid = null; fullMask = null; replacementBackgroundMask = null; fullPending = null; pending = null; backgroundFeatureless = false; lowConfidence = false; ambiguousReplacementSubject = false; multipleProducts = false; finderUnavailable = false; cutoutIsPortrait = false; preparedQuickOnly = false; opaqueBlocked = false; webCutoutRefused = false; status = 'idle'; offlineStart = false;
  }

  function prepare(quickOnly = false, faceOnly = false) {
    if (disposed) return;
    const current = ports.read();
    if (!current) { invalidate(); return; }
    if (matches(source, current) && status !== 'unavailable' && (!faceOnly || !opaqueBlocked) && (quickOnly || (!preparedQuickOnly && !finderUnavailable))) {
      if (!faceOnly && !quickOnly && opaqueBlocked && ports.refusesOpaqueCutout?.() && !simplerAllowedForTurn) webCutoutRefused = true;
      source = { ...current };
      return;
    }
    if (!faceOnly && !quickOnly && matches(source, current) && preparedQuickOnly && !working?.sourceAlphaCutout && ports.refusesOpaqueCutout?.() && !simplerAllowedForTurn) {
      opaqueBlocked = true;
      webCutoutRefused = true;
      status = 'unsupported';
      pending = Promise.resolve();
      return;
    }
    invalidate();
    source = { ...current };
    const large = !regionGridIsAdmittedV1(current.width, current.height);
    const hasCapturePreview = Boolean(ports.capturePreview || ports.capturePreviewAsync);
    const dimensionsValid = Number.isSafeInteger(current.width) && Number.isSafeInteger(current.height) && current.width > 0 && current.height > 0
      && Number.isSafeInteger(current.width * current.height);
    if (!dimensionsValid || (large && !hasCapturePreview)) { status = 'too-large'; return; }
    // A layered photo (S4, as after one kept Ask edit) is read as its composite like any other; the compiler admits its
    // subject and background areas through the capability ticket, so refusing here only told people to flatten.
    if (current.sourceTier === 'S1' && !hasCapturePreview) { status = 'unsupported'; return; }

    const scope = current.cacheScope ?? instanceScope;
    const cached = current.versionKey !== undefined ? readVersionCache(scope, current.versionKey) : null;
    if (cached && cached.width === current.width && cached.height === current.height && (quickOnly || (!cached.quickOnly && !cached.finderUnavailable))) {
      if (cached.kind === 'absent') {
        faceGrid = cached.faceGrid ?? null;
        refusalReason = cached.refusalReason ?? null;
        finderUnavailable = cached.finderUnavailable === true;
        preparedQuickOnly = cached.quickOnly === true;
        status = cached.status;
        pending = Promise.resolve();
        return;
      }
      controller = new AbortController();
      backgroundFeatureless = cached.backgroundFeatureless;
      lowConfidence = cached.lowConfidence;
      ambiguousReplacementSubject = cached.ambiguousReplacementSubject;
      multipleProducts = cached.multipleProducts === true;
      finderUnavailable = cached.finderUnavailable === true;
      cutoutIsPortrait = cached.cutoutIsPortrait === true;
      preparedQuickOnly = cached.quickOnly === true;
      working = { guidedByRegion: cached.guidedByRegion, byContrast: cached.byContrast, sourceAlphaCutout: cached.sourceAlphaCutout, fromObjectFinder: cached.fromObjectFinder, width: cached.workingWidth, height: cached.workingHeight, alpha: cached.workingAlpha };
      details = cached.details;
      faceGrid = cached.faceGrid;
      refusalReason = null;
      seed = cached.seed;
      seedGrid = cached.seedGrid;
      fullMask = cached.fullSubjectMask;
      mask = cached.fullSubjectMask ?? cached.expandedSubjectMask;
      status = 'ready';
      pending = Promise.resolve();
      return;
    }

    const held = source, abort = new AbortController(); controller = abort; preparedQuickOnly = quickOnly; status = 'preparing'; offlineStart = false;
    const key = quickOnly ? undefined : held.versionKey, others = cutting.get(scope) ?? new Map<string, CuttingNow>();
    const other = key === undefined ? undefined : others.get(key);
    if (other && !other.signal.aborted) {
      pending = Promise.race([other.done, stopped(other.signal)]).then(async () => {
        if (disposed || controller !== abort) return;
        // From the cache now, or, where the other one was stopped, by its own work.
        source = null; prepare();
        await pending;
      });
      return;
    }
    const isCurrent = () => !disposed && controller === abort && !abort.signal.aborted && matches(held, ports.read());
    pending = new Promise<void>(resolve => setTimeout(resolve, 0)).then(async () => {
      try {
        if (!isCurrent()) return;
        const preview = (large || held.sourceTier === 'S1')
          ? (ports.capturePreviewAsync
            ? await ports.capturePreviewAsync(held, abort.signal)
            : ports.capturePreview ? ports.capturePreview(held) : null)
          : null;
        if (!isCurrent()) return;
        if ((large || held.sourceTier === 'S1') && !preview) { if (isCurrent()) status = 'unsupported'; return; }
        const workingSource = preview ? { ...held, width: preview.width, height: preview.height } : held;
        // Idle warming after each stroke must not block input on a full-size readback; the async port
        // returns the same source-size pixels, so the prepared cutout is unchanged.
        const rgba = preview ? preview.data
          : ports.captureAsync ? await ports.captureAsync(held, abort.signal) : ports.capture(held);
        if (!isCurrent()) return;
        // An async full-size read can miss for a passing reason (no renderer yet, GL state); like a thrown
        // sync read, that leaves the photo 'unavailable' so the next prepare tries again, not 'unsupported'.
        if (!preview && !rgba && ports.captureAsync) { status = 'unavailable'; return; }
        if (!regionGridIsAdmittedV1(workingSource.width, workingSource.height) || workingSource.width > held.width || workingSource.height > held.height
          || !rgba || rgba.length !== workingSource.width * workingSource.height * 4) { if (isCurrent()) status = 'unsupported'; return; }
        let minAlpha = 255;
        let maxAlpha = 0;
        for (let i = 3; i < rgba.length; i += 4) {
          const a = rgba[i]!;
          if (a < minAlpha) minAlpha = a;
          if (a > maxAlpha) maxAlpha = a;
        }
        if (minAlpha < 255) {
          // Empty or near-empty transparent layers have no visible subject to separate; real cutout
          // PNGs reuse their own straight alpha channel directly without running IS-Net.
          if (maxAlpha < 16) {
            if (isCurrent()) {
              status = 'translucent';
              if (held.versionKey !== undefined) writeVersionCache(scope, held.versionKey, { kind: 'absent', width: held.width, height: held.height, status: 'translucent' });
            }
            return;
          }
          const alpha = new Uint8Array(workingSource.width * workingSource.height);
          for (let i = 0; i < alpha.length; i += 1) alpha[i] = rgba[i * 4 + 3]!;
          if (!regionMaskIsAdmittedV1(alpha, workingSource.width, workingSource.height)) {
            if (isCurrent()) {
              status = 'no-subject';
              if (held.versionKey !== undefined) writeVersionCache(scope, held.versionKey, { kind: 'absent', width: held.width, height: held.height, status: 'no-subject' });
            }
            return;
          }
          refusalReason = null;
          faceGrid = null;
          details = null;
          seed = null;
          seedGrid = null;
          backgroundFeatureless = true;
          lowConfidence = false;
          working = { width: workingSource.width, height: workingSource.height, alpha, sourceAlphaCutout: true };
          if (preview) {
            mask = null;
            fullMask = null;
          } else {
            mask = alpha;
            fullMask = alpha;
          }
          if (held.versionKey !== undefined) {
            writeVersionCache(scope, held.versionKey, {
              kind: 'ready',
              sourceAlphaCutout: true,
              width: held.width,
              height: held.height,
              workingWidth: workingSource.width,
              workingHeight: workingSource.height,
              workingAlpha: alpha,
              seed: null,
              seedGrid: null,
              details: null,
              faceGrid: null,
              backgroundFeatureless: true,
              lowConfidence: false,
              ambiguousReplacementSubject: false,
              expandedSubjectMask: fullMask ? null : mask,
              fullSubjectMask: fullMask,
            });
          }
          opaqueBlocked = false;
          webCutoutRefused = false;
          status = 'ready';
          return;
        }
        if (!isCurrent()) return;
        if (!faceOnly && ports.refusesOpaqueCutout?.() && !simplerAllowedForTurn) {
          if (isCurrent()) {
            opaqueBlocked = true;
            if (!quickOnly) webCutoutRefused = true;
            status = 'unsupported';
          }
          return;
        }
        // Loaded while the cut-out runs, so the first background request does not wait for it.
        void import('./replacementSubjectMatte').catch(() => undefined);
        void import('./backdropReach').catch(() => undefined);
        const [rawOutcome, { assessSubjectMatteConfidenceV1, isBackgroundFeaturelessV1 }] = await Promise.all([
          ports.cutout(workingSource, rgba, abort.signal, quickOnly ? { quickOnly: true } : undefined),
          import('./subjectCutoutRefinement'),
        ]);
        if (!isCurrent()) return;
        const result = rawOutcome instanceof Uint8Array ? rawOutcome : rawOutcome?.alpha ?? null;
        const cutoutMethod = rawOutcome instanceof Uint8Array ? undefined : rawOutcome?.method;
        const fromObjectFinder = !(rawOutcome instanceof Uint8Array) && rawOutcome?.fromObjectFinder === true;
        const multiProducts = !(rawOutcome instanceof Uint8Array) && rawOutcome?.multipleProducts === true;
        const noFinder = !(rawOutcome instanceof Uint8Array) && rawOutcome?.finderUnavailable === true;
        // Only a cutout port that reports `quickOnly: true` took a quick-only shortcut; a raw-Uint8Array port has nothing stronger to upgrade to.
        const ranQuickOnly = !(rawOutcome instanceof Uint8Array) && rawOutcome?.quickOnly === true;
        details = rawOutcome instanceof Uint8Array ? null : rawOutcome?.details ?? null;
        faceGrid = rawOutcome instanceof Uint8Array ? null : rawOutcome?.faceGrid ?? null;
        refusalReason = rawOutcome instanceof Uint8Array ? null : rawOutcome?.refusalReason ?? null;
        finderUnavailable = noFinder;
        preparedQuickOnly = ranQuickOnly;
        const rawSeed = rawOutcome instanceof Uint8Array ? undefined : rawOutcome?.seedAlpha;
        if (!result || !regionMaskIsAdmittedV1(result, workingSource.width, workingSource.height)) {
          status = 'no-subject';
          if (held.versionKey !== undefined) writeVersionCache(scope, held.versionKey, { kind: 'absent', width: held.width, height: held.height, status: 'no-subject', faceGrid, refusalReason, finderUnavailable: noFinder, quickOnly: ranQuickOnly });
          return;
        }
        let alpha: Uint8Array;
        if (workingSource.width <= 256 && workingSource.height <= 256) {
          const normalized = new Float32Array(result.length);
          for (let i = 0; i < result.length; i += 1) normalized[i] = result[i]! / 255;
          const feathered = featherSelection(createSelectionFromNormalizedMask(workingSource.width, workingSource.height, normalized), 2).data;
          alpha = new Uint8Array(feathered.length);
          for (let i = 0; i < feathered.length; i += 1) alpha[i] = Math.round(feathered[i]! * 255);
        } else {
          alpha = result.slice();
        }
        if (!regionMaskIsAdmittedV1(alpha, workingSource.width, workingSource.height)) {
          status = 'no-subject';
          if (held.versionKey !== undefined) writeVersionCache(scope, held.versionKey, { kind: 'absent', width: held.width, height: held.height, status: 'no-subject', faceGrid, refusalReason, finderUnavailable: noFinder, quickOnly: ranQuickOnly });
          return;
        }
        refusalReason = null;
        const guidedByRegion = !(rawOutcome instanceof Uint8Array) && rawOutcome?.guidedByRegion === true;
        if (!guidedByRegion && (faceGrid === null || fromObjectFinder)) {
          const { width, height } = workingSource;
          const trimmed = trimStudioWhiteMatteSpill({ width, height, data: rgba }, alpha);
          if (trimmed !== alpha && regionMaskIsAdmittedV1(trimmed, width, height)) {
            if (preview) {
              // Keep reuses the same measured paper evidence after refining the full-size subject.
              const spill = cutoutDetailMask(width, height, alpha, trimmed);
              if (spill && details?.width === width && details.height === height) {
                for (let i = 0; i < spill.alpha.length; i++) {
                  if (spill.alpha[i] === 0) spill.alpha[i] = details.alpha[i]!;
                }
              }
              details = spill ?? details;
            }
            alpha = trimmed;
          }
        }
        const byContrast = !guidedByRegion && !fromObjectFinder && faceGrid === null && cutoutMethod === 'contrast';
        multipleProducts = multiProducts;
        cutoutIsPortrait = !fromObjectFinder && cutoutMethod === 'portrait' && faceGrid !== null;
        working = { width: workingSource.width, height: workingSource.height, alpha, guidedByRegion, byContrast, fromObjectFinder };
        backgroundFeatureless = isBackgroundFeaturelessV1(workingSource.width, workingSource.height, rgba, alpha);
        if (!guidedByRegion && !fromObjectFinder && cutoutMethod === 'portrait' && faceGrid !== null && !backgroundFeatureless) {
          // A small person in a detailed scene may be incidental. Replacing everything outside
          // that portrait matte would erase any other plausible subject.
          ambiguousReplacementSubject = isMinorPortraitSubject(alpha);
        }
        const methodForConfidence = guidedByRegion && cutoutMethod === 'contrast' ? 'plain-background' : cutoutMethod;
        lowConfidence = (rawOutcome instanceof Uint8Array || !rawOutcome?.byEdges) && assessSubjectMatteConfidenceV1({
          width: workingSource.width,
          height: workingSource.height,
          rgba,
          subjectAlpha: alpha,
          method: methodForConfidence,
          hasFace: faceGrid !== null,
        }) === 'low';
        if (preview) {
          if (cutoutMethod === 'plain-background' || rawSeed?.length === workingSource.width * workingSource.height) {
            seedGrid = { width: workingSource.width, height: workingSource.height };
            seed = rawSeed && rawSeed.length === workingSource.width * workingSource.height ? rawSeed.slice() : alpha;
          } else {
            seedGrid = subjectCutoutGrid(workingSource.width, workingSource.height);
            seed = new Uint8Array(seedGrid.width * seedGrid.height);
            for (let y = 0; y < seedGrid.height; y += 1) for (let x = 0; x < seedGrid.width; x += 1) {
              const px = Math.min(workingSource.width - 1, Math.floor((x + 0.5) * workingSource.width / seedGrid.width));
              const py = Math.min(workingSource.height - 1, Math.floor((y + 0.5) * workingSource.height / seedGrid.height));
              seed[y * seedGrid.width + x] = rawSeed?.length === seed.length ? rawSeed[y * seedGrid.width + x]! : result[py * workingSource.width + px]!;
            }
          }
          // Working-only idle preparation never allocates a document-sized mask.
          mask = null;
        } else {
          mask = alpha;
          fullMask = alpha;
        }
        if (held.versionKey !== undefined) {
          writeVersionCache(scope, held.versionKey, {
            kind: 'ready', guidedByRegion, byContrast, fromObjectFinder, multipleProducts: multiProducts, finderUnavailable: noFinder, cutoutIsPortrait, quickOnly: ranQuickOnly,
            width: held.width,
            height: held.height,
            workingWidth: workingSource.width,
            workingHeight: workingSource.height,
            workingAlpha: alpha,
            seed,
            seedGrid,
            details,
            faceGrid,
            backgroundFeatureless,
            lowConfidence,
            ambiguousReplacementSubject,
            expandedSubjectMask: fullMask ? null : mask,
            fullSubjectMask: fullMask,
          });
        }
        status = 'ready';
      } catch (error) { if (isCurrent()) { status = 'unavailable'; offlineStart = needsConnection(error); } }
      finally {
        if (key !== undefined && others.get(key)?.signal === abort.signal) others.delete(key);
        if (controller === abort && !matches(held, ports.read())) invalidate();
      }
    });
    if (key !== undefined) { others.set(key, { done: pending, signal: abort.signal }); cutting.set(scope, others); }
  }

  /** Runs or reuses preparation, upgrading a `quickOnly` or pre-download cache entry only when the stronger finder is ready. */
  async function ensurePrepared(quickOnly: boolean, signal: AbortSignal, faceOnly = false): Promise<boolean> {
    if (disposed || signal.aborted) return false;
    let effectiveQuickOnly = quickOnly;
    let markFinderUnavailable = false;
    if (!quickOnly && !faceOnly && ports.canUpgradeQuickCutout && !(ports.refusesOpaqueCutout?.() && !simplerAllowedForTurn)) {
      const current = ports.read();
      const liveUpgradable = current !== null && matches(source, current) && status !== 'unavailable' && (preparedQuickOnly || finderUnavailable);
      const cached = !liveUpgradable && current?.versionKey !== undefined
        ? readVersionCache(current.cacheScope ?? instanceScope, current.versionKey)
        : null;
      const cachedUpgradable = Boolean(
        cached && current && cached.width === current.width && cached.height === current.height && (cached.quickOnly || cached.finderUnavailable),
      );
      if (liveUpgradable || cachedUpgradable) {
        const canUpgrade = await Promise.resolve(ports.canUpgradeQuickCutout()).catch(() => false);
        if (disposed || signal.aborted) return false;
        if (!canUpgrade) { effectiveQuickOnly = true; markFinderUnavailable = true; }
      }
    }
    prepare(effectiveQuickOnly, faceOnly);
    const held = pending, expected = source;
    let cancel: () => void = () => undefined;
    const cancelled = new Promise<void>(resolve => { cancel = resolve; signal.addEventListener('abort', cancel, { once: true }); });
    try { await Promise.race([held, cancelled]); }
    finally { signal.removeEventListener('abort', cancel); }
    if (signal.aborted || disposed || !matches(expected, source) || !matches(source, ports.read())) return false;
    if (markFinderUnavailable && (preparedQuickOnly || finderUnavailable)) finderUnavailable = true;
    return true;
  }

  /** The cut-out as Ask shows it: after the last look, which only a wish for one pays for. */
  async function getFinished(signal: AbortSignal, quickOnly = false): Promise<WorkingSubjectCutout | null> {
    const work = await preparation.getWorking(signal, quickOnly);
    const expected = source;
    if (!work || !expected || !ports.lastLook || work.byContrast || work.guidedByRegion || work.sourceAlphaCutout) return work;
    await Promise.race([finishing.get(work.alpha), stopped(signal)]);
    if (signal.aborted || !matches(expected, source)) return null;
    const known = finishedCutouts.get(work.alpha);
    if (known) return known;
    const making = finishWork(work, expected, signal);
    finishing.set(work.alpha, making.catch(() => null).finally(() => { finishing.delete(work.alpha); }));
    return making;
  }

  async function finishWork(work: WorkingSubjectCutout, expected: SubjectBackgroundSource, signal: AbortSignal): Promise<WorkingSubjectCutout | null> {
    const small = work.width !== expected.width || work.height !== expected.height;
    const preview = small ? await (ports.capturePreviewAsync?.(expected, signal) ?? ports.capturePreview?.(expected)) : null;
    const pixels = small ? preview?.width === work.width && preview.height === work.height ? preview.data : null
      : await (ports.captureAsync?.(expected, signal) ?? ports.capture(expected));
    if (signal.aborted || !matches(expected, source) || !matches(expected, ports.read())) return null;
    if (pixels?.length !== work.width * work.height * 4) return work;
    const alpha = await ports.lastLook!(work, pixels, work.fromObjectFinder ? null : faceGrid, signal).catch(() => null);
    if (signal.aborted || !matches(expected, source) || !matches(expected, ports.read())) return null;
    const finished = alpha && regionMaskIsAdmittedV1(alpha, work.width, work.height) ? { ...work, alpha } : work;
    finishedCutouts.set(work.alpha, finished);
    return finished;
  }

  /** `work` at the photo's own size; one that had no last look comes with the prepared refinement. */
  async function atFullSize(work: WorkingSubjectCutout, expected: SubjectBackgroundSource, signal: AbortSignal): Promise<Uint8Array | null> {
    if (work.alpha === working?.alpha) return preparation.forKeep('subject', 'local', signal);
    if (work.width === expected.width && work.height === expected.height) return work.alpha.slice();
    const refined = await ports.refineFullFromSource?.(expected, work.alpha.slice(), { width: work.width, height: work.height }, signal).catch(() => null);
    if (refined || signal.aborted) return refined ?? null;
    const rgba = ports.capture(expected);
    if (rgba?.length !== expected.width * expected.height * 4) return null;
    const refine = ports.refineFull ?? (await import('./subjectCutoutFull')).refineFullSubjectCutout;
    return refine(expected.width, expected.height, rgba, work.alpha.slice(), { width: work.width, height: work.height }, signal).catch(() => null);
  }

  const preparation = {
    prepare,
    invalidate,
    getStatus(): SubjectBackgroundStatus { if (!matches(source, ports.read())) invalidate(); return status; },
    getRefusalReason(): SubjectCutoutRefusalReason | null { if (!matches(source, ports.read())) invalidate(); return refusalReason; },
    /** True while the photo is 'unavailable' because its model could not start. */
    needsConnection(): boolean { if (!matches(source, ports.read())) invalidate(); return status === 'unavailable' && offlineStart; },
    /** Where the look that saw the face saw hair. */
    getHair(): HairMap | null { return preparation.hasFace() ? faceGrid?.hair ?? null : null; },
    hasFace(): boolean { if (!matches(source, ports.read())) invalidate(); return faceGrid !== null; },
    isSubjectLowConfidence(): boolean { if (!matches(source, ports.read())) invalidate(); return status === 'ready' && lowConfidence; },
    hasMultipleProducts(): boolean { if (!matches(source, ports.read())) invalidate(); return status === 'ready' && multipleProducts; },
    wasFinderUnavailable(): boolean { if (!matches(source, ports.read())) invalidate(); return finderUnavailable; },
    /** True when the quick cutout produced a doubtful non-portrait outline that the stronger finder may fix. */
    isDoubtfulForFinder(): boolean { if (!matches(source, ports.read())) invalidate(); return status === 'ready' && lowConfidence && !(cutoutIsPortrait && !ambiguousReplacementSubject); },
    /** True when the ready cutout is a real non-ambiguous portrait outline whose hair the object finder must not replace. */
    isPortraitCutout(): boolean { if (!matches(source, ports.read())) invalidate(); return status === 'ready' && cutoutIsPortrait && !ambiguousReplacementSubject; },
    /**
     * What a subject or background request does with this matte: draft with the subject found, or ask on the photo.
     * A rough edge alone drafts (the draft shows it and one click corrects it); only no subject or two likely ones ask.
     */
    pick(): SubjectBackgroundPickV1 {
      if (!matches(source, ports.read())) invalidate();
      return pickSubjectBackgroundTargetV1({
        status, refusalReason, ambiguousSubject: ambiguousReplacementSubject,
        candidates: status === 'ready' && ambiguousReplacementSubject && working ? subjectCandidateBoxesV1(working.alpha, working.width, working.height) : [],
      });
    },
    /**
     * True when a matte was found but Ask must ask which subject before drafting (two likely subjects). No subject at
     * all reads as a status, with its own failure line, so a caller can say why rather than wait for a click.
     */
    subjectNeedsPick(): boolean { return preparation.pick().kind === 'ask-on-photo' && status === 'ready'; },
    replacementNeedsSubjectConfirmation(): boolean {
      if (!matches(source, ports.read())) invalidate();
      return status === 'ready' && ambiguousReplacementSubject;
    },
    isBackgroundFeatureless(): boolean { if (!matches(source, ports.read())) invalidate(); return status === 'ready' && backgroundFeatureless; },
    isSourceAlphaCutout(): boolean { if (!matches(source, ports.read())) invalidate(); return status === 'ready' && working?.sourceAlphaCutout === true; },
    isWebCutoutRefused(): boolean { if (!matches(source, ports.read())) invalidate(); return webCutoutRefused; },
    clearWebCutoutRefused(): void {
      simplerAllowedForTurn = allowSimplerOnce;
      allowSimplerOnce = false;
      webCutoutRefused = false;
      if (simplerAllowedForTurn && opaqueBlocked) { opaqueBlocked = false; status = 'idle'; source = null; }
    },
    allowSimplerCutoutForNextTurn(): void {
      allowSimplerOnce = true;
      simplerAllowedForTurn = true;
      opaqueBlocked = false;
      webCutoutRefused = false;
      if (status === 'unsupported') { status = 'idle'; source = null; }
    },
    hasRefinedMask(): boolean {
      const current = ports.read();
      if (!current) return false;
      if (matches(source, current) && fullMask !== null) return true;
      if (current.versionKey !== undefined) {
        const cached = readVersionCache(current.cacheScope ?? instanceScope, current.versionKey);
        return cached?.kind === 'ready' && cached.width === current.width && cached.height === current.height && cached.fullSubjectMask !== null;
      }
      return false;
    },
    peekWorking(reliableProductOnly = false): WorkingSubjectCutout | null {
      if (disposed) return null;
      const current = ports.read();
      if (!current) { invalidate(); return null; }
      if (matches(source, current) && status === 'ready' && working) {
        if (reliableProductOnly && (lowConfidence || faceGrid !== null)) return null;
        return { width: working.width, height: working.height, alpha: working.alpha, guidedByRegion: working.guidedByRegion, byContrast: working.byContrast, sourceAlphaCutout: working.sourceAlphaCutout, fromObjectFinder: working.fromObjectFinder, backgroundFeatureless };
      }
      if (current.versionKey !== undefined) {
        const cached = readVersionCache(current.cacheScope ?? instanceScope, current.versionKey);
        if (cached?.kind === 'ready' && cached.width === current.width && cached.height === current.height) {
          if (reliableProductOnly && (cached.lowConfidence || cached.faceGrid !== null)) return null;
          return { width: cached.workingWidth, height: cached.workingHeight, alpha: cached.workingAlpha, guidedByRegion: cached.guidedByRegion, byContrast: cached.byContrast, sourceAlphaCutout: cached.sourceAlphaCutout, fromObjectFinder: cached.fromObjectFinder, backgroundFeatureless: cached.backgroundFeatureless };
        }
      }
      return null;
    },
    async getWorking(signal: AbortSignal, quickOnly = false): Promise<WorkingSubjectCutout | null> {
      if (!await ensurePrepared(quickOnly, signal) || status !== 'ready' || !working) return null;
      return { width: working.width, height: working.height, alpha: working.alpha, guidedByRegion: working.guidedByRegion, byContrast: working.byContrast, sourceAlphaCutout: working.sourceAlphaCutout, fromObjectFinder: working.fromObjectFinder, backgroundFeatureless };
    },
    async get(target: SubjectBackgroundTarget, origin: CreativeAssignmentAttemptV1['origin'], signal: AbortSignal): Promise<Uint8Array | null> {
      if (origin !== 'local' || (target !== 'subject' && target !== 'background' && target !== 'face')) return null;
      const faceOnly = target === 'face';
      if (!await ensurePrepared(faceOnly, signal, faceOnly) || !source) return null;
      if (target === 'face') {
        if (!faceGrid) return null;
        const faceMask = upsampleFaceConfidenceGridAlpha8V1(faceGrid, source.width, source.height);
        return faceMask && regionMaskIsAdmittedV1(faceMask, source.width, source.height, Number.MAX_SAFE_INTEGER) ? faceMask : null;
      }
      if (status !== 'ready' || !working) return null;
      if (!mask) {
        mask = expandWorkingMask(working.alpha, working.width, working.height, source.width, source.height);
        if (source.versionKey !== undefined) {
          const scope = source.cacheScope ?? instanceScope;
          for (const prior of versionCacheByScope.get(scope)?.values() ?? []) {
            if (prior.kind === 'ready') prior.expandedSubjectMask = null;
          }
          const cached = readVersionCache(scope, source.versionKey);
          if (cached?.kind === 'ready' && !cached.fullSubjectMask) cached.expandedSubjectMask = mask;
        }
      }
      return target === 'subject' ? mask.slice() : regionComplementMaskV1(mask);
    },
    /** Without `share` the full-size subject stays with this preparation: a draft in Ask is made from the small one until a person has asked for the full one. */
    async forKeep(target: SubjectBackgroundTarget, origin: CreativeAssignmentAttemptV1['origin'], signal: AbortSignal, share = true): Promise<Uint8Array | null> {
      if (disposed || origin !== 'local' || signal.aborted || target !== 'subject' && target !== 'background' && target !== 'face') return null;
      const expected = source;
      if (!expected || !matches(expected, ports.read())) return null;
      if (target === 'face') {
        if (!faceGrid) return null;
        const faceMask = upsampleFaceConfidenceGridAlpha8V1(faceGrid, expected.width, expected.height);
        return faceMask && regionMaskIsAdmittedV1(faceMask, expected.width, expected.height, Number.MAX_SAFE_INTEGER) ? faceMask : null;
      }
      if (status !== 'ready' || !controller) return null;
      if (!fullMask && working?.sourceAlphaCutout && !fullPending) {
        const abort = controller;
        fullPending = new Promise<void>(resolve => setTimeout(resolve, 0)).then(async () => {
          if (abort.signal.aborted || !matches(expected, ports.read())) return;
          const live = ports.read() ?? expected;
          const rgba = ports.capture(live);
          const result = rgba && rgba.length === expected.width * expected.height * 4
            ? Uint8Array.from({ length: expected.width * expected.height }, (_, i) => rgba[i * 4 + 3]!)
            : upsampleAlpha8Bilinear(working!.alpha, working!.width, working!.height, expected.width, expected.height);
          if (abort.signal.aborted || !matches(expected, ports.read())) return;
          if (regionMaskIsAdmittedV1(result, expected.width, expected.height, Number.MAX_SAFE_INTEGER)) {
            fullMask = result;
            mask = result;
            if (share && expected.versionKey !== undefined) {
              const scope = expected.cacheScope ?? instanceScope;
              const cached = readVersionCache(scope, expected.versionKey);
              if (cached?.kind === 'ready' && cached.width === expected.width && cached.height === expected.height) {
                cached.fullSubjectMask = result;
              }
            }
          }
        }).catch(() => undefined).finally(() => { if (matches(expected, source)) fullPending = null; });
      }
      if (!fullMask && seed && seedGrid && !fullPending) {
        const heldSeed = seed.slice(), grid = seedGrid, abort = controller;
        fullPending = new Promise<void>(resolve => setTimeout(resolve, 0)).then(async () => {
          if (abort.signal.aborted || !matches(expected, ports.read())) return;
          const live = ports.read() ?? expected;
          let result: Uint8Array | null = null;
          if (ports.refineFullFromSource) {
            result = await ports.refineFullFromSource(live, heldSeed, grid, abort.signal);
            if (abort.signal.aborted || !matches(expected, ports.read())) return;
          }
          if (!result) {
            const rgba = ports.capture(live);
            if (!rgba || rgba.length !== expected.width * expected.height * 4) return;
            for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return;
            const refine = ports.refineFull ?? (await import('./subjectCutoutFull')).refineFullSubjectCutout;
            result = await refine(expected.width, expected.height, rgba, heldSeed, grid, abort.signal);
          }
          if (abort.signal.aborted || !matches(expected, ports.read()) || !result || result.length !== expected.width * expected.height) return;
          if (details) applyCutoutDetailMask(result, expected.width, expected.height, details);
          let hasInside = false, hasOutside = false;
          for (let i = 0; i < result.length; i += 1) {
            if (result[i]! > 0) hasInside = true;
            else hasOutside = true;
            if (hasInside && hasOutside) break;
          }
          if (hasInside && hasOutside) {
            fullMask = result;
            mask = result;
            if (share && expected.versionKey !== undefined) {
              const scope = expected.cacheScope ?? instanceScope;
              const cached = readVersionCache(scope, expected.versionKey);
              if (cached?.kind === 'ready' && cached.width === expected.width && cached.height === expected.height) {
                for (const prior of versionCacheByScope.get(scope)?.values() ?? []) {
                  releaseExpandedCacheMasks(prior);
                }
                cached.fullSubjectMask = result;
              }
            }
          }
        }).catch(() => undefined).finally(() => { if (matches(expected, source)) fullPending = null; });
      }
      let cancel: () => void = () => undefined;
      const cancelled = new Promise<void>(resolve => { cancel = resolve; signal.addEventListener('abort', cancel, { once: true }); });
      try { await Promise.race([fullPending, cancelled]); } finally { signal.removeEventListener('abort', cancel); }
      if (signal.aborted || disposed || !matches(expected, source) || !matches(expected, ports.read()) || !fullMask) return null;
      return target === 'subject' ? fullMask.slice() : regionComplementMaskV1(fullMask);
    },
    /** Shares a full-size subject that was prepared before anybody asked for it, as `forKeep` does with one it has just made. */
    shareFull(full: Uint8Array): void {
      const current = ports.read();
      if (!current || current.versionKey === undefined || full.length !== current.width * current.height) return;
      const scope = current.cacheScope ?? instanceScope, cached = readVersionCache(scope, current.versionKey);
      if (cached?.kind !== 'ready' || cached.fullSubjectMask || cached.width !== current.width || cached.height !== current.height) return;
      for (const prior of versionCacheByScope.get(scope)?.values() ?? []) releaseExpandedCacheMasks(prior);
      cached.fullSubjectMask = full;
    },
    async getRefined(target: SubjectBackgroundTarget, signal: AbortSignal): Promise<Uint8Array | null> {
      await preparation.getWorking(signal);
      if (signal.aborted || disposed) return null;
      return preparation.forKeep(target, 'local', signal);
    },
    async getReplacementBackgroundDraft(signal: AbortSignal, transparent = false, quickOnly = false): Promise<BackgroundDraft | null> {
      if (quickOnly) return preparation.draftBackground(signal, transparent, true);
      drafts += 1;
      try { return await preparation.draftBackground(signal, transparent, false); } finally { drafts -= 1; }
    },
    /** The same, not counted. */
    async draftBackground(signal: AbortSignal, transparent: boolean, quickOnly: boolean): Promise<BackgroundDraft | null> {
      const work = await getFinished(signal, quickOnly);
      const expected = source;
      const current = () => !signal.aborted && !disposed && matches(expected, source) && matches(expected, ports.read());
      if (!work || !expected || !current() || preparation.replacementNeedsSubjectConfirmation()) return null;
      const { width, height } = work;
      if (width === expected.width && height === expected.height) {
        const alpha = await preparation.getReplacementBackground(signal, transparent);
        return alpha && current() ? { width, height, alpha, floorShadow: toldToFill(work, transparent) } : null;
      }
      let subject = work.alpha;
      if (!work.sourceAlphaCutout) {
        const preview = ports.capturePreviewAsync
          ? await ports.capturePreviewAsync(expected, signal)
          : ports.capturePreview?.(expected);
        if (!current()) return null;
        const pixels = preview?.width === width && preview.height === height ? preview.data : null;
        const { tightened, shadow, most, least } = await replacementMatteDetails(work, pixels, faceGrid !== null && !work.fromObjectFinder, work.alpha !== working?.alpha);
        if (!current() || least === 'unsure') return null;
        subject = keepParts(releaseBackdrop(limitReplacementSpill(work.alpha, tightened), most), least);
        if (shadow && !transparent) groundSubject(subject, shadow);
      }
      const alpha = regionComplementMaskV1(subject);
      return regionMaskIsAdmittedV1(alpha, width, height) ? { width, height, alpha, floorShadow: toldToFill(work, transparent) } : null;
    },
    async getReplacementBackground(signal: AbortSignal, transparent = false): Promise<Uint8Array | null> {
      const work = await getFinished(signal);
      const expected = source;
      if (!work || !expected || signal.aborted || disposed || !matches(expected, ports.read())) return null;
      if (preparation.replacementNeedsSubjectConfirmation()) return null;
      if (replacementBackgroundMask?.transparent === transparent && replacementBackgroundMask.alpha.length === expected.width * expected.height) {
        return replacementBackgroundMask.alpha.slice();
      }
      if (work.sourceAlphaCutout) {
        const subjectFull = (await preparation.forKeep('subject', 'local', signal))
          ?? upsampleAlpha8Bilinear(work.alpha, work.width, work.height, expected.width, expected.height);
        if (signal.aborted || disposed || !matches(expected, source) || !matches(expected, ports.read())) return null;
        const bgMask = regionComplementMaskV1(subjectFull);
        if (!regionMaskIsAdmittedV1(bgMask, expected.width, expected.height, Number.MAX_SAFE_INTEGER)) return null;
        replacementBackgroundMask = { alpha: bgMask, transparent };
        return bgMask.slice();
      }
      const large = !regionGridIsAdmittedV1(expected.width, expected.height);
      const preview = large || expected.sourceTier === 'S1'
        ? await (ports.capturePreviewAsync?.(expected, signal) ?? ports.capturePreview?.(expected)) ?? null : null;
      if (signal.aborted || disposed || !matches(expected, source) || !matches(expected, ports.read())) return null;
      const workingPixels = preview ? preview.data : ports.capture(expected);
      const { tightened, shadow, most, least } = await replacementMatteDetails(work, workingPixels, faceGrid !== null && !work.fromObjectFinder, work.alpha !== working?.alpha);
      if (least === 'unsure') return null;

      let subjectFull = await atFullSize(work, expected, signal);
      if (signal.aborted || disposed || !matches(expected, source) || !matches(expected, ports.read())) return null;

      const tightenedFull = upsampleAlpha8Bilinear(tightened, work.width, work.height, expected.width, expected.height);
      subjectFull = subjectFull ? limitReplacementSpill(subjectFull, tightenedFull) : tightenedFull;
      releaseBackdrop(subjectFull, most && upsampleAlpha8Bilinear(most, work.width, work.height, expected.width, expected.height));
      keepParts(subjectFull, least && upsampleAlpha8Bilinear(least, work.width, work.height, expected.width, expected.height));
      if (ports.strands && work.width !== expected.width) {
        subjectFull = await ports.strands(expected, subjectFull, work.fromObjectFinder ? null : faceGrid?.hair ?? null, signal).catch(() => null) ?? subjectFull;
        if (signal.aborted || disposed || !matches(expected, source) || !matches(expected, ports.read())) return null;
      }
      if (shadow && !transparent) groundSubject(subjectFull, upsampleAlpha8Bilinear(shadow, work.width, work.height, expected.width, expected.height));
      const bgMask = regionComplementMaskV1(subjectFull);
      if (!regionMaskIsAdmittedV1(bgMask, expected.width, expected.height, Number.MAX_SAFE_INTEGER)) return null;
      replacementBackgroundMask = { alpha: bgMask, transparent };
      return bgMask.slice();
    },
    /** The product alone as a transparent background would leave it, for a frame or a floor shadow; the matte as found where that is unsure. */
    async getProductWorking(signal: AbortSignal): Promise<WorkingSubjectCutout | null> {
      const work = await preparation.getWorking(signal);
      if (!work || !ports.lastLook || work.sourceAlphaCutout || ambiguousReplacementSubject) return work;
      const known = productCutouts.get(work.alpha);
      if (known) return known;
      const draft = await preparation.getReplacementBackgroundDraft(signal, true);
      if (signal.aborted) return null;
      if (draft?.width !== work.width || draft.height !== work.height) return work;
      const product = { ...work, alpha: regionComplementMaskV1(draft.alpha) };
      productCutouts.set(work.alpha, product);
      return product;
    },
    async getProductForKeep(signal: AbortSignal): Promise<Uint8Array | null> {
      const work = await preparation.getProductWorking(signal);
      if (!work || work.alpha === working?.alpha) return preparation.forKeep('subject', 'local', signal);
      const background = await preparation.getReplacementBackground(signal, true);
      return background && regionComplementMaskV1(background);
    },
    dispose() { disposed = true; invalidate(); },
  };
  return preparation;
}
