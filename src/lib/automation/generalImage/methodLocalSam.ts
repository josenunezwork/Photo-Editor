import { sha256Bytes } from '@/lib/automation/core/digest';
import { measureMaxSourceEdgeContact } from '@/lib/marketplace/qualification';
import { isBusySceneOrMultiObject, type BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';
import { contrastSubjectCutout } from '@/lib/marketplace/contrastSubjectCutout';
import { isWordsAndPictures } from '@/lib/marketplace/wordsAndPictures';
import { mendOutline, quickOutlineAnswer, type OutlineAnswer } from '@/lib/marketplace/outlineFromPhoto';
import { hasPaperColorAtEdge, isCleanOnPaper, readPaper, standsWithoutModel, sureProduct } from '@/lib/marketplace/plainPaper';
import { SMOOTH_BACKDROP, smoothBackdropCutout, type SmoothBackdropCutout, type SmoothBackdropRefused } from '@/lib/marketplace/smoothBackdropCutout';
import { notCloser } from './methodLocalCloserOutline';
import { METHOD_CLIPPED_CONTACT } from './methodLocalFraming';
import { liesOnLargerPanel } from './methodLocalPrintedPanel';
import { deriveSmoothBackdropSubject, smoothBackdropMayAnswer, smoothBackdropRefusalReason, SMOOTH_BACKDROP_ROUTE } from './methodLocalSmoothBackdrop';
import { parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import type { Sam31InteractivePrompts } from '@/lib/segmentation/sam31Protocol';
import { METHOD_SAM_VERSION, type MethodSamRequest, type MethodSamResponse } from './methodSamProtocol';
import { downscaleForSam } from '@/lib/segmentation/localSamRaster';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import type { SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { isAliveAlone, isThingAlone } from '@/lib/segmentation/thingOrPerson';
import { bytesToBase64, decodeGeneralImageBytes } from './pixels';
import {
  admittedMatteConfidence, analyzeLocalMethodPhotoMarks, applyCapabilityExclusionMask, applyCapabilityExclusionToMarkOutcome, assessCapabilitySubjectMatte, assessSubjectMatte, CAPABILITY_MAX_PRODUCT_SET_PIECES, CAPABILITY_SUBJECT_ROUTE, clearMarkFromAlpha, consolidateCapabilitySubjectMatte, consolidateSubjectMatte,
  countSubjectMattePieces, deriveClassicalSubject, secondPieceShare, LOCAL_OBJECT_ROUTE, localMethodWorkingSource, setsAsideCornerMarks, localObjectModelMayAnswer, resampleAlphaArea, subjectMaskOverlap,
  SUBJECT_MATTE_ADMISSION, type CapabilityExclusionMaskOutcome, type LocalMethodPhotoAnalysis, type PreparedClassicalReader, type SubjectMatteMeasures,
} from './methodLocalSubject';
import { SCENE_MODEL_LIMITS } from './sceneModelTypes';
import {
  buildCapabilityDefinitionFromBinding,
  type LocalMethodCapabilitySessionHandle,
  type LocalMethodFailedCapability,
  type LocalMethodSource,
} from './methodLocalRunner';
import type { CapabilitySandboxFactory, CapabilitySandboxSession } from './capability/capabilityProof';
import {
  isMethodCapabilityBindingEnabled,
  type GeneralImageMethodRecipeArtifact,
} from './methodRecipeTypes';

/** How long one photo's SAM 3.1 requests may take in all. */
export const METHOD_SAM_PHOTO_BUDGET_MS = 180_000;

export interface MethodSamPort {
  segment(request: MethodSamRequest, signal: AbortSignal): Promise<MethodSamResponse>;
  /**
   * The port times each photo's budget itself, from when the photo's first request reaches SAM 3.1, so time a shared
   * port spends queueing the photo behind other photos is not counted. Otherwise the budget starts with the photo's
   * first request.
   */
  readonly timesBudget?: boolean;
}

interface MethodSubjectOptions {
  readonly segmenter?: MethodSamPort;
  readonly readClassical?: PreparedClassicalReader;
  readonly photoAnalysis?: LocalMethodPhotoAnalysis;
  readonly getObjectModel?: () => LocalObjectModelPorts | Promise<LocalObjectModelPorts>;
  readonly subjectOverride?: string;
  readonly signal?: AbortSignal;
  readonly capabilitySessions?: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>;
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  readonly onSceneEvidence?: (scene: BusySubjectSceneEvidence, hasPerson: boolean, frameContact: number | null) => void;
  /** This keep-logo run is the catalogue's release retry of a remove Look, so corner marks are still set aside. */
  readonly releaseRetryOfRemoveLook?: boolean;
}

type Source = Pick<LocalMethodSource, 'width' | 'height' | 'rgba' | 'markEvidence'>;
/**
 * Share of the product at its edge that has the old paper's color, past which an outline only one look drew is held though it looks
 * clean on the paper: a white sole on pale paper measured 0.07 where the model had bitten it, and right outlines 0.05 or less.
 */
const MOST_PAPER_BY_COLOR = 0.06;
type ObjectFrame = Parameters<LocalObjectModelPorts['segmentPeople']>[0];
type Detection = { mask: Uint8Array; score: number };
type Evidence = NonNullable<LocalMethodSource['evidence']>;
type Attempt = { route: string; reason: string | null; prompt?: string; measures?: SubjectMatteMeasures };
export interface SubjectAdmissionRecord {
  readonly route: string;
  readonly classicalReason: string | null;
  readonly attempts: readonly Attempt[];
  readonly failedCapability?: LocalMethodFailedCapability;
  /** Corner logo or badge pieces the classical matte left out before counting products. */
  readonly cornerMarksSetAside?: number;
  /** Specks of compression noise the classical matte left out, whichever way it was then answered. */
  readonly noiseCleared?: number;
  /** Where the outline alone counted a second product: how large that piece is against the product. */
  readonly secondPieceShare?: number;
}

const PRODUCT_NOUNS = ['product', 'footwear', 'bottle', 'container', 'bag', 'item'] as const;
const EXCLUDED_NOUNS = ['person', 'animal'] as const;
const GENERIC_NOUNS = new Set(['product', 'object', 'item']);

/**
 * Finder refusals that, on a photo measured as a room-like scene, are caused by the background: the busy-scene
 * segmenter or a model could not isolate one product from the room. They are reported as the busy-background
 * refusal so the photo is not described as "several products" or "no product". A person, an incomplete pair or a
 * frame crop keeps its own reason.
 */
const BUSY_SCENE_FINDER_REASONS = new Set([
  'more-than-one-product', 'no-subject', 'not-separated', 'subject-prompt-not-found', 'model-unsure', 'edge-disagreement',
  'local-segmenter-unavailable', 'local-object-model-unavailable',
]);

/** Busy-scene evidence for a refused photo whose classical result came from a cache without it. */
function measureBusyScene(working: { width: number; height: number; data: Uint8Array }): BusySubjectSceneEvidence | null {
  let scene = null as BusySubjectSceneEvidence | null;
  isBusySceneOrMultiObject(working, contrastSubjectCutout(working), measured => { scene = measured; });
  return scene;
}

/**
 * The busy flag also covers several products on a plain backdrop, which stay "more than one product". Only a measured
 * room-like backdrop counts: no studio border, and either a varied backdrop or a candidate running into the frame
 * (the same evidence the catalogue uses for lifestyle photos, without the person signal).
 */
function roomLikeBackdrop(scene: BusySubjectSceneEvidence | null): boolean {
  return !!scene && !scene.studioBorder && (scene.variedBackdrop || (scene.contrastFrameContact ?? 0) > METHOD_CLIPPED_CONTACT);
}

/**
 * A studio outline that leaked: on a vignette the busy-scene reader calls the photo busy (which bars the object model),
 * and the smooth-backdrop flood escapes through a small gap where the product's shade meets its own cast shadow. The
 * signature is a quiet outer band, little edge anywhere (`maximumEdgeShare`), and strays that are few against the frame
 * (under the cutout's own share limit) yet many against the product's contour (at least `minimumStrayPerContour`):
 * most of the outline was left behind by the leak. A room is edge-dense in its outer band, so it never matches.
 */
export const LEAKED_STUDIO_OUTLINE = Object.freeze({ maximumEdgeShare: 0.1, minimumStrayPerContour: 0.6 });

/**
 * Whether a busy-scene photo whose smooth-backdrop cutout refused shows the leaked-outline signature, so the object
 * model may answer it before the smooth route's refusal. `frameContact` is the busy reading's contrast candidate's
 * frame contact: a product cut by the frame is not asked. The object model's own matte checks still decide admission.
 */
export function leakedStudioOutline(cut: SmoothBackdropCutout | SmoothBackdropRefused, frameContact: number | null): boolean {
  if (!('refusal' in cut) || cut.refusal !== 'stray-edges' || !cut.quietBackdrop || (frameContact ?? 0) > METHOD_CLIPPED_CONTACT) return false;
  const { edgeShare, strayShare, strayPerContour } = cut.measures ?? {};
  return edgeShare !== undefined && strayShare !== undefined && strayPerContour !== undefined
    && edgeShare <= LEAKED_STUDIO_OUTLINE.maximumEdgeShare && strayShare <= SMOOTH_BACKDROP.maximumStrayShare
    && strayPerContour >= LEAKED_STUDIO_OUTLINE.minimumStrayPerContour;
}

/** A speck below this many pixels (or this fraction of the frame, whichever is smaller) is detector noise, not a person or animal. */
const EXCLUDED_MIN_PIXELS = 32, EXCLUDED_MIN_FRACTION = 5e-4;

/**
 * Person and animal detections that may exclude or refuse a subject: confident enough (the same floor that protects
 * people elsewhere) and more than a speck. A 0.3 "animal" blob on a product photo is not a reason to hold it.
 */
export function confidentExclusions<T extends { mask: Uint8Array; score: number }>(detections: readonly T[]): T[] {
  return detections.filter(entry => {
    if (entry.score < SCENE_MODEL_LIMITS.minSamPersonProtectionScore) return false;
    const area = maskArea(entry.mask);
    return area >= Math.min(EXCLUDED_MIN_PIXELS, EXCLUDED_MIN_FRACTION * entry.mask.length);
  });
}

/**
 * Things made in an animal's shape. Six live animals got no answer to either; a clay bull, a jackal statue and a plush
 * lion each got one at 0.84 or more.
 */
const MADE_ANIMAL_NOUNS = ['toy', 'sculpture'] as const;

/** Share of every animal's mask that toys and sculptures must cover. A live pet beside its toy leaves its own mask bare. */
const MADE_ANIMAL_COVER = 0.9;

/** SAM 3.1 calls a figurine an animal too: whether every animal it found is wholly a toy or a sculpture, so the product itself. */
export async function areMadeAnimals(animals: readonly Uint8Array[], ask: (noun: string) => Promise<readonly Uint8Array[]>): Promise<boolean> {
  const made: Uint8Array[] = [];
  for (const noun of MADE_ANIMAL_NOUNS) {
    made.push(...await ask(noun));
    if (animals.every(animal => {
      let area = 0, covered = 0;
      animal.forEach((value, i) => { if (value >= 128) { area += 1; if (made.some(mask => mask[i]! >= 128)) covered += 1; } });
      return covered >= area * MADE_ANIMAL_COVER;
    })) return true;
  }
  return false;
}

type SamSession = {
  readonly model: { readonly width: number; readonly height: number };
  readonly base: Pick<MethodSamRequest, 'version' | 'requestId' | 'source'>;
  readonly decode: (response: MethodSamResponse) => Detection[];
  readonly dispatch: (request: MethodSamRequest) => Promise<MethodSamResponse>;
  readonly text: (noun: string) => Promise<MethodSamResponse>;
};

/** Share of a free-standing plain outline the object model's own refused outline must fill; a kept shadow left 0.87 to 0.89. */
const FREE_STANDING_MODEL_COVERAGE = 0.9;

/** Share of a person mask that must lie on the object model's own product before SAM 3.1 may overrule it. */
export const PERSON_ON_PRODUCT_SHARE = 0.9;

/**
 * The bundled person model is a selfie segmenter: on a close product photo it can call the product itself a person (a
 * gold watch measured 99.7% of its "person" on the watch). Such a mask is set aside only when it lies almost wholly on
 * the object model's own product AND SAM 3.1, asked for a person and an animal, confidently finds neither. A person
 * beside the product, a portrait SAM sees, or a run where SAM cannot answer keeps the mask and its refusal.
 */
export function withCorroboratedPeople(ports: LocalObjectModelPorts, samSeesExcluded: () => Promise<boolean | null>): LocalObjectModelPorts {
  let product = null as Awaited<ReturnType<LocalObjectModelPorts['segmentObject']>> | null;
  return {
    segmentObject: async source => (product = await ports.segmentObject(source)),
    segmentPeople: async working => {
      const people = await ports.segmentPeople(working);
      if (!people || !product || people.length !== working.width * working.height) return people;
      const onProduct = resampleAlphaArea(product.alpha, product.width, product.height, working.width, working.height);
      let area = 0, shared = 0;
      for (let i = 0; i < people.length; i++) if (people[i]! >= 128) { area++; if (onProduct[i]! >= 128) shared++; }
      if (!area || shared < area * PERSON_ON_PRODUCT_SHARE) return people;
      return (await samSeesExcluded()) === false ? null : people;
    },
  };
}

const maskArea = (mask: Uint8Array) => mask.reduce((area, value) => area + Number(value >= 128), 0);

function unionMasks(a: Uint8Array, b: Uint8Array): Uint8Array {
  return a.map((value, i) => Math.max(value, b[i]!));
}

function nominate(detections: readonly Detection[], support: Uint8Array | null) {
  const [best, ...rest] = detections;
  if (!best) return null;
  const area = maskArea(best.mask);
  if (!area) return null;
  const rivals = rest.map(detection => ({ ...detection, area: maskArea(detection.mask) }))
    .filter(next => next.score >= best.score * 0.6 && next.area >= area * 0.25)
    .sort((a, b) => b.area - a.area);
  let union = best.mask, score = best.score, pair = false;
  for (const next of rivals) {
    if (subjectMaskOverlap(next.mask, union).inside >= 0.8) continue;
    if (pair || !support || best.score < SUBJECT_MATTE_ADMISSION.minimumTextScore
      || Math.min(area, next.area) * 3 < Math.max(area, next.area)
      || subjectMaskOverlap(best.mask, next.mask).iou >= 0.2
      || subjectMaskOverlap(best.mask, support).inside < 0.75 || subjectMaskOverlap(next.mask, support).inside < 0.75) return 'ambiguous';
    union = unionMasks(union, next.mask);
    score = Math.min(score, next.score);
    pair = true;
  }
  return { mask: union, score, pair };
}

export async function refineSamSubjectByBox(top: Detection, size: { width: number; height: number },
  segment: (prompts: Sam31InteractivePrompts) => Promise<readonly Detection[]>): Promise<Detection | null> {
  const { width, height } = size;
  let left = width, right = 0, topY = height, bottom = 0;
  for (let i = 0; i < top.mask.length; i++) if (top.mask[i]! >= 128) {
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x); right = Math.max(right, x + 1);
    topY = Math.min(topY, y); bottom = Math.max(bottom, y + 1);
  }
  if (left >= right || topY >= bottom) return null;
  const pad = Math.round(Math.max(right - left, bottom - topY) * 0.02);
  const inset = width > 4 && height > 4 && measureMaxSourceEdgeContact(top.mask, size) === 0;
  const margin = inset ? 2 : 0;
  const x0 = Math.max(margin, left - pad), y0 = Math.max(margin, topY - pad);
  const x1 = Math.min(width - margin, right + pad), y1 = Math.min(height - margin, bottom + pad);
  if (x0 >= x1 || y0 >= y1) return null;
  const background: Sam31InteractivePrompts['background'] = inset
    ? [[(left + right) / (2 * width), 0.5 / height], [(left + right) / (2 * width), 1 - 0.5 / height],
      [0.5 / width, (topY + bottom) / (2 * height)], [1 - 0.5 / width, (topY + bottom) / (2 * height)]]
    : [];
  const candidates = await segment({ foreground: [], background, box: [[x0 / width, y0 / height], [x1 / width, y1 / height]] });
  // Keep the text answer if the box touches a border the detector kept clear.
  return candidates.filter(candidate => subjectMaskOverlap(candidate.mask, top.mask).iou >= 0.85
    && (!inset || measureMaxSourceEdgeContact(candidate.mask, size) === 0)).sort((a, b) => b.score - a.score)[0] ?? null;
}

/** Resolves pixel-bound subject evidence in the same order for samples, jobs and the CLI. */
export async function resolveMethodSubject(artifact: GeneralImageMethodRecipeArtifact, source: Source,
  options: MethodSubjectOptions = {}): Promise<{ evidence: Evidence; record: SubjectAdmissionRecord }> {
  const { segmenter, getObjectModel: openObjectModel, subjectOverride, signal: runSignal, capabilitySessions, openCapabilitySandbox } = options;
  // The object model looks at a photo once, however many of the routes below ask it: a look takes about 5 s.
  let opened: Promise<LocalObjectModelPorts> | null = null; const seen = new Map<ObjectFrame, Promise<SalientObjectProbability>>();
  const getObjectModel = openObjectModel && (() => opened ??= Promise.resolve(openObjectModel()).then(model => ({
    segmentObject: photo => seen.get(photo) ?? seen.set(photo, model.segmentObject(photo)).get(photo)!, segmentPeople: frame => model.segmentPeople(frame), readBodyShare: model.readBodyShare })));
  options.signal?.throwIfAborted();
  const bound = { width: source.width, height: source.height, pixelDigest: await sha256Bytes(source.rgba) };
  let appliedExclusion: Extract<CapabilityExclusionMaskOutcome, { readonly ok: true; readonly applied: true }> | null = null;
  const preSubjectCap = artifact.capabilities?.find(
    cap => isMethodCapabilityBindingEnabled(cap) && cap.stage === 'pre-subject' && cap.outputKind === 'exclusion-mask',
  );
  if (preSubjectCap && (capabilitySessions?.has(preSubjectCap.capabilityId) || openCapabilitySandbox)) {
    const preCapFailure = (code: string) => {
      const failedCapability: LocalMethodFailedCapability = {
        capabilityId: preSubjectCap.capabilityId,
        name: preSubjectCap.name,
        outputKind: 'exclusion-mask',
        code,
      };
      return {
        evidence: { ...bound, refusalReason: code, route: 'capability-exclusion-mask', failedCapability },
        record: { route: 'capability-exclusion-mask', classicalReason: null, attempts: [], failedCapability },
      };
    };
    let ownedSession: CapabilitySandboxSession | null = null;
    try {
      let handle = capabilitySessions?.get(preSubjectCap.capabilityId);
      if (!handle && openCapabilitySandbox) {
        const def = await buildCapabilityDefinitionFromBinding(preSubjectCap);
        ownedSession = await openCapabilitySandbox(def);
        handle = { session: ownedSession };
      }
      if (handle) {
        if (preSubjectCap.inputKind === 'photo-and-set-summary' && !handle.setSummary) {
          return preCapFailure('capability-invalid-set-summary');
        }
        const { result } = await handle.session.executePhoto(
          { width: source.width, height: source.height, rgba: source.rgba },
          handle.setSummary,
        );
        if (result.kind !== 'exclusion-mask') {
          return preCapFailure('capability-output-invalid');
        }
        const excluded = applyCapabilityExclusionMask(source, result.mask);
        if (!excluded.ok) {
          return preCapFailure(excluded.reason);
        }
        if (excluded.applied) {
          appliedExclusion = excluded;
        }
      }
    } catch (error) {
      runSignal?.throwIfAborted();
      const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'capability-execution-failed';
      return preCapFailure(code);
    } finally {
      if (ownedSession) {
        try { await ownedSession.close(); } catch { /* ignore */ }
      }
    }
  }
  const markAnalysis = await (options.photoAnalysis?.marks(artifact, source, bound.pixelDigest, source.markEvidence)
    ?? analyzeLocalMethodPhotoMarks(artifact, source, bound.pixelDigest, source.markEvidence));
  if (!markAnalysis.ok) {
    return {
      evidence: { ...bound, refusalReason: markAnalysis.reason, route: 'mark-evidence' },
      record: { route: 'mark-evidence', classicalReason: null, attempts: [] },
    };
  }
  const { validatedMark, marginTextOutcome } = markAnalysis;
  const exclusionComposed = appliedExclusion
    ? applyCapabilityExclusionToMarkOutcome(source, marginTextOutcome, source.markEvidence?.overlayText, appliedExclusion)
    : null;
  const effectiveOverlayText = exclusionComposed ? exclusionComposed.overlayText : marginTextOutcome.overlayText;
  const effectiveOverlayPlacement = exclusionComposed ? exclusionComposed.overlayTextPlacement : marginTextOutcome.overlayTextPlacement;
  // A person who says where the product is has answered this.
  if (!subjectOverride && isWordsAndPictures(options.photoAnalysis?.working(source, bound.pixelDigest, null) ?? localMethodWorkingSource(source))) {
    return {
      evidence: { ...bound, refusalReason: 'words-and-pictures', route: 'words-and-pictures' },
      record: { route: 'words-and-pictures', classicalReason: null, attempts: [] },
    };
  }
  if (effectiveOverlayText === 'high') {
    return {
      evidence: { ...bound, refusalReason: effectiveOverlayPlacement === 'beside' ? 'margin-text' : 'overlay-text', route: 'mark-evidence' },
      record: { route: 'mark-evidence', classicalReason: null, attempts: [] },
    };
  }
  if (effectiveOverlayText === 'low') {
    return {
      evidence: { ...bound, refusalReason: 'possible-overlay-text', route: 'mark-evidence' },
      record: { route: 'mark-evidence', classicalReason: null, attempts: [] },
    };
  }
  if (validatedMark.replacementMarkDiffers) {
    return {
      evidence: { ...bound, refusalReason: 'logo-differs', route: 'mark-evidence' },
      record: { route: 'mark-evidence', classicalReason: null, attempts: [] },
    };
  }
  const anchorClipped = artifact.helpers.find(h => h.op === 'frame-subject')?.edgeClipped === 'anchor-flush';
  const setAsideMarks = setsAsideCornerMarks(artifact.logos?.policy, options.releaseRetryOfRemoveLook);
  if (validatedMark.mark && !validatedMark.mark.onPlainBackground) {
    if (validatedMark.mark.hasUnexplainedInk) {
      const uncleaned = deriveClassicalSubject(source, anchorClipped, null, undefined, undefined, setAsideMarks);
      const reason = uncleaned.evidence.reason ?? 'mark-not-on-plain-background';
      const route = uncleaned.evidence.reason ? uncleaned.evidence.route : 'mark-evidence';
      return {
        evidence: { ...bound, refusalReason: reason, route },
        record: { route, classicalReason: uncleaned.evidence.reason, attempts: [] },
      };
    }
    return {
      evidence: { ...bound, refusalReason: 'mark-not-on-plain-background', route: 'mark-evidence' },
      record: { route: 'mark-evidence', classicalReason: null, attempts: [] },
    };
  }
  const cleanedPixels = exclusionComposed?.cleanedRgba ?? marginTextOutcome.cleanedRgba;
  const cleanSource = cleanedPixels
    ? { width: source.width, height: source.height, rgba: cleanedPixels }
    : source;
  const attempts: Attempt[] = [];
  // A cleaned source has its own pixels, so an original-source matte cannot stand in for it. A prepared matte counts
  // every piece, so it cannot stand in for a run that sets corner marks aside either.
  const prepared = cleanedPixels || setAsideMarks ? undefined : await options.readClassical?.(bound.pixelDigest, anchorClipped);
  runSignal?.throwIfAborted();
  const markCleared = (artifact.logos?.policy === 'remove' || artifact.logos?.policy === 'replace')
    && validatedMark.mark?.onPlainBackground === true;
  let busyScene = null as BusySubjectSceneEvidence | null;
  let hasPerson = false;
  const classical = prepared ?? deriveClassicalSubject(cleanSource, anchorClipped, markCleared ? validatedMark.mark : null,
    options.photoAnalysis?.working(cleanSource, bound.pixelDigest, cleanedPixels ?? null),
    options.onSceneEvidence ? scene => { busyScene = scene; } : undefined, setAsideMarks);
  const { evidence: initial, working } = classical;
  const classicalReason = initial.reason;
  let settled = initial;
  const outcome = (
    route: string,
    result: Pick<Evidence, 'alpha' | 'confidence' | 'refusalReason' | 'failedCapability' | 'platesGivenBack' | 'noiseCleared' | 'outline'>,
  ) => {
    if (busyScene) options.onSceneEvidence?.(busyScene, hasPerson, classical.workingAlpha ? initial.borderContact : null);
    let alpha = result.alpha;
    if (alpha && validatedMark.mark?.onPlainBackground) {
      alpha = alpha.slice();
      const cleared = clearMarkFromAlpha(alpha, source.width, validatedMark.mark, markCleared);
      if (!cleared.ok) {
        return {
          evidence: { ...bound, refusalReason: cleared.reason, route: 'mark-evidence' },
          record: { route: 'mark-evidence', classicalReason, attempts },
        };
      }
    }
    return {
      evidence: { ...bound, ...result, ...(alpha ? { alpha } : {}), route },
      record: {
        route,
        classicalReason,
        attempts,
        ...(result.failedCapability ? { failedCapability: result.failedCapability } : {}),
        ...(alpha && settled.cornerMarksSetAside ? { cornerMarksSetAside: settled.cornerMarksSetAside } : {}),
        ...(initial.noiseCleared ? { noiseCleared: initial.noiseCleared } : {}),
        ...(result.refusalReason === 'more-than-one-product' && route === initial.route && classical.workingAlpha
          ? { secondPieceShare: secondPieceShare(classical.workingAlpha, working.width, working.height) } : {}),
      },
    };
  };
  const admitClassical = (found: typeof initial, outline?: OutlineAnswer | null) => outcome(found.route, { alpha: found.alpha!, confidence: found.confidence,
    ...(found.platesGivenBack ? { platesGivenBack: true as const } : {}),
    ...(found.noiseCleared ? { noiseCleared: found.noiseCleared } : {}),
    ...(outline ? { outline } : {}) });
  const refuse = (route: string, reason: string) => {
    const refusalReason = classicalReason && classicalReason !== reason ? classicalReason + '; ' + reason : reason;
    // The same photo, refused for the same cause, is named by its background; no route or admission changes here.
    if (classical.busy && refusalReason.split('; ').every(token => BUSY_SCENE_FINDER_REASONS.has(token))
      && roomLikeBackdrop(busyScene ?? measureBusyScene(working))) {
      return outcome('busy-scene', { refusalReason: 'not-separated' });
    }
    return outcome(route, { refusalReason });
  };
  // Last on-device answer: a smooth backdrop that is not one colour (vignette, gradient) behind an outlined product.
  // `witness`: the outline the object model drew and was not sure enough of to finish with.
  const refuseUnlessSmoothBackdrop = (route: string, reason: string, witness?: Uint8Array) => {
    const refusalReason = classicalReason && classicalReason !== reason ? classicalReason + '; ' + reason : reason;
    if (!smoothBackdropMayAnswer(refusalReason, classical, attempts.map(attempt => attempt.reason))) return refuse(route, reason);
    const smooth = deriveSmoothBackdropSubject(cleanSource, working, witness);
    attempts.push({ route: SMOOTH_BACKDROP_ROUTE, reason: smooth.status === 'admitted' ? null : smooth.reason });
    if (smooth.status === 'refused' && !smooth.quietBackdrop) return refuse(route, reason);
    // This route may only add an outline or say that a studio photo has none. Its piece count and frame contact are
    // read from a last-resort outline, so they never replace the reason an earlier route gave.
    if (smooth.status === 'refused' && smooth.reason !== 'not-separated') return refuse(route, reason);
    // A cluttered frame that the busy-scene reader calls a room stays a room, however clean its outer band is.
    if (smooth.status === 'refused' && smooth.clutter && classical.busy && roomLikeBackdrop(busyScene ?? measureBusyScene(working))) return refuse(route, reason);
    // A studio backdrop is not a room: the busy-scene reading is dropped, and a hold says what is missing (an outline).
    busyScene = null;
    return smooth.status === 'admitted' ? outcome(SMOOTH_BACKDROP_ROUTE, { alpha: smooth.alpha, confidence: smooth.confidence })
      : outcome(SMOOTH_BACKDROP_ROUTE, { refusalReason: smoothBackdropRefusalReason(smooth) });
  };
  const postSubjectCap = artifact.capabilities?.find(
    cap => isMethodCapabilityBindingEnabled(cap) && cap.stage === 'post-subject' && cap.outputKind === 'subject-mask',
  );
  const tryPostSubjectCapability = async (
    fallback: ReturnType<typeof outcome>,
    excludedMasks?: readonly Uint8Array[],
  ): Promise<ReturnType<typeof outcome>> => {
    if (!postSubjectCap || (!capabilitySessions?.has(postSubjectCap.capabilityId) && !openCapabilitySandbox)) {
      return fallback;
    }
    if (fallback.evidence.refusalReason?.includes('person-or-animal')) return fallback;
    const postCapRefusal = (code: string) => outcome(CAPABILITY_SUBJECT_ROUTE, {
      refusalReason: code,
      failedCapability: {
        capabilityId: postSubjectCap.capabilityId,
        name: postSubjectCap.name,
        outputKind: 'subject-mask',
        code,
      },
    });
    let ownedSession: CapabilitySandboxSession | null = null;
    try {
      let handle = capabilitySessions?.get(postSubjectCap.capabilityId);
      if (!handle && openCapabilitySandbox) {
        const def = await buildCapabilityDefinitionFromBinding(postSubjectCap);
        ownedSession = await openCapabilitySandbox(def);
        handle = { session: ownedSession };
      }
      if (!handle) return fallback;
      if (postSubjectCap.inputKind === 'photo-and-set-summary' && !handle.setSummary) {
        return postCapRefusal('capability-invalid-set-summary');
      }
      const { result } = await handle.session.executePhoto(
        { width: cleanSource.width, height: cleanSource.height, rgba: cleanSource.rgba },
        handle.setSummary,
      );
      if (result.kind !== 'subject-mask') {
        return postCapRefusal('capability-output-invalid');
      }
      if (result.nonZeroPixels === 0) return fallback;
      const consolidated = consolidateCapabilitySubjectMatte(
        result.mask,
        cleanSource.width,
        cleanSource.height,
        CAPABILITY_MAX_PRODUCT_SET_PIECES,
      );
      const workingCap = resampleAlphaArea(consolidated.mask, cleanSource.width, cleanSource.height, working.width, working.height);
      const assessed = assessCapabilitySubjectMatte(working, workingCap, {
        pieces: consolidated.pieces,
        maxPieces: CAPABILITY_MAX_PRODUCT_SET_PIECES,
        anchorClipped,
        excluded: excludedMasks,
      });
      attempts.push({ route: CAPABILITY_SUBJECT_ROUTE, reason: assessed.reason, measures: assessed.measures });
      if (assessed.reason) {
        return postCapRefusal(`capability-subject-mask:${assessed.reason}`);
      }
      return outcome(CAPABILITY_SUBJECT_ROUTE, {
        alpha: consolidated.mask,
        confidence: admittedMatteConfidence(assessed.measures),
      });
    } catch (error) {
      runSignal?.throwIfAborted();
      const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'capability-execution-failed';
      return postCapRefusal(code);
    } finally {
      if (ownedSession) {
        try { await ownedSession.close(); } catch { /* ignore */ }
      }
    }
  };
  // The SAM 3.1 request for this photo, built once on first use: the subject search and the person check share it.
  let samSession = null as Promise<SamSession> | null;
  const openSam = (port: MethodSamPort) => samSession ??= (async () => {
    const signal = AbortSignal.any([
      ...(port.timesBudget ? [] : [AbortSignal.timeout(METHOD_SAM_PHOTO_BUDGET_MS)]),
      ...(options.signal ? [options.signal] : []),
    ]);
    const { raster: model } = downscaleForSam(cleanSource);
    const digest = await sha256Bytes(model.rgba);
    const base = { version: METHOD_SAM_VERSION, requestId: 'method-' + digest.slice(0, 16),
      source: { width: model.width, height: model.height, rgbaBase64: bytesToBase64(model.rgba), sha256: digest } };
    const decode = (response: MethodSamResponse) => response.masks.map(entry => {
      const mask = decodeGeneralImageBytes(entry.alpha8Base64, model.width * model.height);
      if (!mask || mask.some(value => value !== 0 && value !== 255)) throw new Error('invalid-local-sam-mask');
      return { mask, score: entry.score };
    }).sort((a, b) => b.score - a.score);
    const dispatch = (request: MethodSamRequest) => {
      signal.throwIfAborted();
      return port.segment(request, signal);
    };
    return { model, base, decode, dispatch, text: (noun: string) => dispatch({ ...base, mode: 'text', text: noun }) };
  })();
  // SAM's answer to each excluded noun, asked once per photo whichever route asks first.
  const exclusionAnswers = new Map<string, Promise<MethodSamResponse>>();
  const askExcluded = async (port: MethodSamPort, noun: string) => {
    const { text } = await openSam(port);
    let answer = exclusionAnswers.get(noun);
    if (!answer) exclusionAnswers.set(noun, answer = text(noun));
    return answer;
  };
  /** Whether SAM 3.1 confidently sees a person or a live animal anywhere in the photo; null when it cannot say. */
  const samExclusions = async (): Promise<boolean | null> => {
    if (!segmenter) return null;
    try {
      const { decode } = await openSam(segmenter);
      const seen = async (noun: string) => confidentExclusions(decode(await askExcluded(segmenter, noun))).map(entry => entry.mask);
      if ((await seen('person')).length) return true;
      const animals = await seen('animal');
      return animals.length > 0 && !await areMadeAnimals(animals, seen);
    } catch {
      runSignal?.throwIfAborted();
      return null;
    }
  };
  // The busy-scene photo the smooth route would answer next, whose outline leaked on a studio backdrop.
  const studioLeak = (priorReason: string) => {
    if (classical.hasAlpha || !classical.busy || classical.evidence.route !== 'busy-scene') return false;
    const refusalReason = classicalReason && classicalReason !== priorReason ? classicalReason + '; ' + priorReason : priorReason;
    if (!smoothBackdropMayAnswer(refusalReason, classical, attempts.map(attempt => attempt.reason))) return false;
    return leakedStudioOutline(smoothBackdropCutout(working), (busyScene ?? measureBusyScene(working))?.contrastFrameContact ?? null);
  };
  /** Whether the object model's outline may be only what is printed on a larger product. */
  const isPrintOnly = (alpha: Uint8Array) =>
    liesOnLargerPanel(working, resampleAlphaArea(alpha, source.width, source.height, working.width, working.height), classical.workingAlpha);
  /** The object model's admitted outline as this photo's answer, unless it may be only what is printed on a larger product. */
  const settleObject = (object: { readonly alpha: Uint8Array; readonly confidence: number }, attempt: Attempt) => {
    if (!isPrintOnly(object.alpha)) {
      attempts.push(attempt);
      return outcome(LOCAL_OBJECT_ROUTE, { alpha: object.alpha, confidence: object.confidence });
    }
    attempts.push({ ...attempt, reason: 'contradicts-classical-mask' });
    // Not the smooth-backdrop fallback: it would release the larger object, which may be a board or cloth under the product.
    return refuse(LOCAL_OBJECT_ROUTE, 'contradicts-classical-mask');
  };
  /** After every other route refused: a large product's plain outline, when the object model saw the same product and nobody on it. */
  const freeStandingOutline = (seen: SubjectMatteMeasures | undefined) => {
    if (!classicalReason?.startsWith('mask covers') || !seen || seen.excludedOverlap > SUBJECT_MATTE_ADMISSION.maximumExcludedOverlap
      || (seen.classicalCoverage ?? 0) < FREE_STANDING_MODEL_COVERAGE) return null;
    const plain = deriveClassicalSubject(cleanSource, anchorClipped, markCleared ? validatedMark.mark : null, working, undefined, setAsideMarks, true).evidence;
    if (!plain.alpha) return null;
    settled = plain;
    return admitClassical(plain);
  };
  const tryObject = async (route: string, samReason?: string, excludedMasks?: readonly Uint8Array[]) => {
    const priorReason = samReason ?? classicalReason ?? 'no-subject';
    // A different model cannot overturn positive evidence of an excluded subject or rival product.
    const excluded = attempts.find(attempt => (attempt.measures?.excludedOverlap ?? 0) > SUBJECT_MATTE_ADMISSION.maximumExcludedOverlap);
    if (excluded) return refuse(excluded.route, 'person-or-animal');
    const leaked = !!getObjectModel && !localObjectModelMayAnswer(classical) && studioLeak(priorReason);
    if (!getObjectModel || (!leaked && !localObjectModelMayAnswer(classical))) {
      return tryPostSubjectCapability(refuseUnlessSmoothBackdrop(route, priorReason), excludedMasks);
    }
    runSignal?.throwIfAborted();
    const model = await Promise.all([Promise.resolve().then(getObjectModel), import('@/lib/segmentation/localObjectSubject')]).catch(() => null);
    runSignal?.throwIfAborted();
    const ports = model && segmenter ? withCorroboratedPeople(model[0], samExclusions) : model?.[0];
    const object = model && ports && await model[1].resolveLocalObjectSubject(cleanSource, classical, ports, runSignal, leaked ? { studioLeak: true } : {});
    runSignal?.throwIfAborted();
    const attempt = object?.attempt ?? { route: LOCAL_OBJECT_ROUTE, reason: 'local-object-model-unavailable' };
    if (leaked) {
      if (object?.status === 'admitted') {
        // A studio backdrop is not a room: the busy-scene reading is dropped, as the smooth route drops it.
        busyScene = null;
        return tryPostSubjectCapability(settleObject(object, attempt), excludedMasks);
      }
      // Refused: main's smooth-backdrop answer, reading the attempts it read on main; the model's attempt is recorded after it.
      const fallback = refuseUnlessSmoothBackdrop(route, priorReason);
      attempts.push(attempt);
      return tryPostSubjectCapability(fallback, excludedMasks);
    }
    if (object) {
      if (object.status === 'admitted') return tryPostSubjectCapability(settleObject(object, attempt), excludedMasks);
      attempts.push(object.attempt);
    } else {
      attempts.push({ route: LOCAL_OBJECT_ROUTE, reason: 'local-object-model-unavailable' });
    }
    const reason = object?.reason ?? 'local-object-model-unavailable';
    const last = refuseUnlessSmoothBackdrop(LOCAL_OBJECT_ROUTE, samReason && samReason !== classicalReason ? samReason + '; ' + reason : reason,
      object?.status === 'refused' ? object.mask : undefined);
    return tryPostSubjectCapability((!last.evidence.alpha && freeStandingOutline(object?.attempt.measures)) || last, excludedMasks);
  };
  /**
   * The object model's outline of the product the quick outline found, or null when it is not plainly that product drawn closer.
   * Without the model the photo waits for it: that is what helps, not another background.
   */
  const closerOutline = async () => {
    runSignal?.throwIfAborted();
    const model = await Promise.all([Promise.resolve().then(getObjectModel!), import('@/lib/segmentation/localObjectSubject')]).catch(() => null);
    runSignal?.throwIfAborted();
    const object = model && await model[1].resolveLocalObjectSubject(cleanSource, classical, model[0], runSignal,
      { closer: (mask, people) => notCloser(classical, mask, people) });
    runSignal?.throwIfAborted();
    const attempt = object?.attempt ?? { route: LOCAL_OBJECT_ROUTE, reason: 'local-object-model-unavailable' };
    if (object?.status === 'admitted' && !isPrintOnly(object.alpha)) {
      attempts.push(attempt);
      return outcome(LOCAL_OBJECT_ROUTE, { alpha: object.alpha, confidence: object.confidence });
    }
    attempts.push(attempt.reason ? attempt : { ...attempt, reason: 'contradicts-classical-mask' });
    return attempt.reason === 'local-object-model-unavailable' ? refuse(LOCAL_OBJECT_ROUTE, attempt.reason) : null;
  };
  // On one surface of plain colored paper it is known where the paper ends and what of it lies in shade. So the model's
  // outline is asked first and judged: the quick one goes by color, and takes a shadow for the product or leaves a pale part out.
  const newGround = artifact.helpers.some(helper => helper.op === 'background-fill') ? parseHexBackgroundColor(artifact.targetProfile.background) : null;
  const paper = newGround && getObjectModel && !classical.hasAlpha && !anchorClipped ? readPaper(working, newGround) : null;
  const onWorkingGrid = (alpha: Uint8Array) => resampleAlphaArea(alpha, source.width, source.height, working.width, working.height);
  const paperOutline = async () => {
    if (!paper || !newGround) return null;
    runSignal?.throwIfAborted();
    const model = await Promise.all([Promise.resolve().then(getObjectModel!), import('./methodLocalPaperSubject')]).catch(() => null);
    runSignal?.throwIfAborted();
    // The person model takes shoes, bags and their shadows for clothes, and hardly sees an animal at all. So SAM 3.1 has the last
    // word where it is at hand, wherever its mask lies: on clean paper everything that is no paper is the product. Without it the
    // photo is read again for hair and skin: about none of either is a thing, and what is mostly that is alive.
    const frame: ObjectFrame = { width: working.width, height: working.height, rgba: working.data };
    let isAlive = false;
    const peopleOn = async (outline: Uint8Array, soft: Uint8Array) => {
      const people = await model![0].segmentPeople(frame), { readBodyShare } = model![0];
      const seen = await samExclusions();
      if (seen !== null) return isAlive = seen;
      if (!people || subjectMaskOverlap(outline, people).inside <= SUBJECT_MATTE_ADMISSION.maximumExcludedOverlap) {
        return isAlive = !!readBodyShare && await isAliveAlone(frame, soft, model![0].segmentPeople, readBodyShare);
      }
      return !(readBodyShare && await isThingAlone(frame, soft, readBodyShare));
    };
    const object = await model?.[1].resolvePaperSubject(cleanSource, working, paper, model[0].segmentObject, peopleOn, runSignal).catch(() => null);
    runSignal?.throwIfAborted();
    // The routes for any ground look for people only, and would finish an animal with a good outline.
    if (isAlive) return refuse(LOCAL_OBJECT_ROUTE, 'person-or-animal');
    // Refused here for anything else, the outline goes on to those routes, which say why in their own words.
    if (object?.status !== 'admitted' || isPrintOnly(object.alpha)) return null;
    const { confidence, areAgreed } = object, solid = upsampleAlpha8Bilinear(sureProduct(paper, onWorkingGrid(object.alpha)), working.width, working.height, source.width, source.height);
    const alpha = object.alpha.map((value, i) => Math.max(value, solid[i]!));
    // The mend goes by color, as the quick outline does. It may give a part back, but what it would take off is no paper.
    const mended = mendOutline(cleanSource, alpha, newGround, true), whole = mended ? alpha.map((value, i) => Math.max(value, mended.mask[i]!)) : alpha;
    const mask = [whole, alpha].find(one => isCleanOnPaper(paper, onWorkingGrid(one), areAgreed)) ?? (object.isDisputed ? whole : null);
    if (!mask) return null;
    attempts.push(object.attempt);
    const held = object.isDisputed || !areAgreed && mended && mended.before.sureIn > MOST_PAPER_BY_COLOR && hasPaperColorAtEdge(paper, onWorkingGrid(mask)) ? 'background-residual' as const : null;
    return outcome(LOCAL_OBJECT_ROUTE, { alpha, confidence, outline: { alpha, background: newGround, mask, held } });
  };
  const savedNoun = artifact.subjectPrompt?.toLowerCase();
  const anchoring = anchorClipped && classicalReason === 'cropped-at-source-frame';
  const explicitSelection = subjectOverride && !GENERIC_NOUNS.has(subjectOverride.toLowerCase());
  if (initial.alpha && !classicalReason) {
    // Asked only where the object model could draw a closer one.
    let answer = getObjectModel && newGround ? quickOutlineAnswer(cleanSource, classical, newGround) : null;
    if (answer && paper && (answer.held || !standsWithoutModel(paper, onWorkingGrid(answer.mask)))) {
      const found = await paperOutline();
      if (found) return tryPostSubjectCapability(found);
      if (!isCleanOnPaper(paper, onWorkingGrid(answer.mask))) answer = { ...answer, held: answer.held ?? 'background-residual' };
    }
    return tryPostSubjectCapability((answer?.held && await closerOutline()) || admitClassical(initial, answer));
  }
  const onPaper = await paperOutline();
  if (onPaper) return tryPostSubjectCapability(onPaper);
  if (anchorClipped && classicalReason === 'more-than-one-product') {
    return tryPostSubjectCapability(refuse(initial.route, classicalReason));
  }
  const recoverable = classicalReason === 'not-separated' || classicalReason === 'no-subject' || anchoring;
  if (!segmenter || classical.hasAlpha || (!recoverable && !(explicitSelection && classicalReason === 'more-than-one-product'))) {
    return tryObject(initial.route);
  }
  const outline = initial.route === 'contrast' ? classical.workingAlpha : null;
  const allowGeneric = !!outline && !anchoring;
  const nouns = [...new Set(subjectOverride ? [subjectOverride] : [savedNoun, ...(allowGeneric ? PRODUCT_NOUNS : [])])]
    .filter((noun): noun is string => noun !== undefined && (allowGeneric || !GENERIC_NOUNS.has(noun.toLowerCase())));
  if (!nouns.length) return tryObject(initial.route);

  const { model, base, decode, dispatch, text } = await openSam(segmenter);
  const toWorking = (mask: Uint8Array) => resampleAlphaArea(mask, model.width, model.height, working.width, working.height);
  const contour = classicalReason && (initial.route !== 'busy-scene' || anchoring) ? classical.workingAlpha : null;
  const pairSupport = classicalReason && outline && !anchoring
    ? resampleAlphaArea(outline, working.width, working.height, model.width, model.height) : null;

  try {
    const excluded: Uint8Array[] = [];
    for (const noun of EXCLUDED_NOUNS) {
      const response = await askExcluded(segmenter, noun);
      const masks = confidentExclusions(decode(response));
      // More detections than SAM returned refuses only when the returned ones, its highest scoring, are confident.
      if (response.hasMore && masks.length) {
        if (noun === 'person') hasPerson = true;
        attempts.push({ route: 'sam31-text', reason: 'person-or-animal', prompt: noun });
        return refuse('sam31-text', 'person-or-animal');
      }
      if (options.onSceneEvidence && noun === 'person') hasPerson = masks.some(entry => entry.mask.includes(255));
      excluded.push(...masks.map(entry => toWorking(entry.mask)));
    }
    let failure: Attempt = { route: 'sam31-text', reason: 'subject-prompt-not-found' };
    for (const noun of nouns) {
      const response = await text(noun);
      const subject = nominate(decode(response), GENERIC_NOUNS.has(noun.toLowerCase()) ? null : pairSupport);
      if (response.hasMore || subject === 'ambiguous') {
        attempts.push({ route: 'sam31-text', reason: 'more-than-one-product', prompt: noun });
        return refuse('sam31-text', 'more-than-one-product');
      }
      if (!subject) continue;
      const refined = subject.pair ? null : await refineSamSubjectByBox(subject, model, async prompts =>
        decode(await dispatch({ ...base, mode: 'interactive', prompts })));
      const choices = [...(refined ? [{ ...refined, kind: 'box' as const }] : []), { ...subject, kind: 'text' as const }];
      for (const choice of choices) {
        const route = 'sam31-' + choice.kind;
        const consolidated = consolidateSubjectMatte(choice.mask, model.width, model.height, subject.pair);
        const coarse = toWorking(consolidated.mask);
        const admission = {
          pieces: consolidated.pieces, pair: subject.pair, classical: contour, excluded, anchorClipped: anchoring,
          modelScore: { kind: choice.kind, value: choice.score },
        };
        const { measures, reason } = assessSubjectMatte(working, coarse, admission);
        attempts.push({ route, reason, prompt: noun, measures });
        if (reason === 'person-or-animal' || reason === 'incomplete-pair') return refuse(route, reason);
        if (reason) { failure = { route, reason }; continue; }
        // A closely matching source contour can restore parts that SAM shaved off the clipped product.
        if (anchoring && contour && measures.frameContact > 0.01 && subjectMaskOverlap(coarse, contour).iou >= 0.95) {
          const joined = unionMasks(coarse, contour);
          const pieces = countSubjectMattePieces(joined, working.width, working.height);
          const checked = assessSubjectMatte(working, joined, { ...admission, pieces });
          const joinedRoute = route + '+source-contour';
          attempts.push({ route: joinedRoute, prompt: noun, ...checked });
          if (!checked.reason && checked.measures.excludedOverlap === 0) {
            const alpha = upsampleAlpha8Bilinear(joined, working.width, working.height, source.width, source.height);
            return outcome(joinedRoute, { alpha, confidence: admittedMatteConfidence(checked.measures) });
          }
        }
        const alpha = upsampleAlpha8Bilinear(consolidated.mask, model.width, model.height, source.width, source.height);
        return tryPostSubjectCapability(outcome(route, { alpha, confidence: admittedMatteConfidence(measures) }), excluded);
      }
    }
    if (!attempts.length) attempts.push(failure);
    return tryObject(failure.route, failure.reason ?? 'no-subject', excluded);
  } catch {
    runSignal?.throwIfAborted();
    attempts.push({ route: 'sam31-text', reason: 'local-segmenter-unavailable' });
    return tryObject(initial.route, 'local-segmenter-unavailable');
  }
}
