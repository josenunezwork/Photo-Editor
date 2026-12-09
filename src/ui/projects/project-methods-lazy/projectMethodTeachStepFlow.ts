/**
 * On-device preparation, turn-by-turn authoring orchestration, mask preview rendering, and proven
 * save logic for the agentic `view === 'teach-step'` flow.
 *
 * Chunk discipline: all runtime imports of `capability/*` are dynamic (`await import(...)`) so
 * `project-method-capability` stays off-entry and off `agent-image-task`.
 *
 * Security & spend invariants:
 * - Held-out photos, digests, and scores NEVER leave this device or enter any turn request.
 * - `shareThumbnails` defaults to `false`; sample thumbnails (`<= 256 px` PNG) are encoded and
 *   sent ONLY when explicitly opted in.
 * - For `exclusion-mask` tasks, every candidate mask is also checked through the host plain-background
 *   guard (`applyCapabilityExclusionMask`) inside the sample loop so anti-aliased halo failures get
 *   immediate sample feedback without altering any passing output digest.
 * - Unproven steps are NEVER saved to a look.
 */
import type {
  CapabilityAuthoringAttemptRecord,
  CapabilityAuthoringSample,
  CapabilityAuthoringTask,
  CapabilityAuthorRequest,
  CapabilityAuthorResponse,
} from '@/lib/automation/generalImage/capability/capabilityAuthoring';
import type {
  CapabilityNamedPhoto,
  CapabilitySandboxFactory,
  CapabilitySandboxSession,
  SavedCapability,
} from '@/lib/automation/generalImage/capability/capabilityProof';
import type { CapabilityOutputKind } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import type {
  CapabilityMaskBox,
  CapabilityExpectedAnswer,
} from '@/lib/automation/generalImage/capability/capabilityScoring';
import {
  isProjectCapabilityAuthoringRunId,
  parseProjectCapabilityAuthoringSpend,
  parseProjectCapabilityAuthoringTurnRequest,
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringRecipient,
  type ProjectCapabilityAuthoringRefusal,
  type ProjectCapabilityAuthoringSamplePreview,
  type ProjectCapabilityAuthoringSpend,
  type ProjectCapabilityAuthoringStatus,
  type ProjectCapabilityAuthoringTurnRequest,
  type ProjectCapabilityAuthoringTurnResult,
} from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
import type {
  StoredCapabilityExpectedAnswer,
  StoredCapabilityVerificationBinding,
  StoredCapabilityVerificationBundle,
} from '@/lib/automation/generalImage/methodLibrary';
import { applyCapabilityExclusionMask, deriveClassicalSubject, resampleAlphaArea } from '@/lib/automation/generalImage/methodLocalSubject';
import { MAX_METHOD_CAPABILITIES } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  acceptProjectSample,
  proveProjectMethod,
  saveProvenProjectMethod,
  successorProjectMethod,
  tryProjectMethodOnSamples,
  type ProjectMethodSourceReader,
  type SavedProjectMethod,
} from './projectMethodFlow';
import type { ProjectMethodNeedCheckGroupKind } from './projectMethodNeedCheckModel';
import { renderCapabilityMaskPreview } from './projectMethodCapabilityMaskPreview';
import type { RgbaPixels } from './RgbaView';

export type TeachStepKind = 'verdict' | 'exclusion-mask' | 'subject-mask';

export interface TeachStepPhotoExample {
  readonly documentRefId: string;
  readonly title: string;
  readonly split: 'sample' | 'heldOut';
  readonly positive: boolean;
  /** Reason code in `1..15` (`CAPABILITY_VERDICT_REASONS`), or `null` when unset and requiring explicit choice. */
  readonly verdictReasonCode: number | null;
  /** Rough cover box in source pixels for positive `exclusion-mask` / `subject-mask` examples. */
  readonly box: CapabilityMaskBox | null;
  readonly width: number;
  readonly height: number;
  readonly photoDigest: string;
  /** Deterministic 96x96 grayscale fingerprint used locally for near-duplicate screening ($0). */
  readonly gray96: Float64Array;
}

export interface TeachStepSplitDiagnostics {
  readonly ready: boolean;
  readonly sampleCount: number;
  readonly heldOutCount: number;
  readonly distinctHeldOut: number;
  readonly samplePositives: number;
  readonly sampleNegatives: number;
  readonly heldOutPositives: number;
  readonly heldOutNegatives: number;
  readonly missingBoxes: readonly string[];
  readonly missingVerdictReasons: readonly string[];
  readonly heldOutLookAlikes: ReadonlySet<string>;
  readonly duplicatePhotoIds: ReadonlySet<string>;
  readonly cornerLogoNudge: boolean;
  readonly blocker:
    | 'too-few-photos'
    | 'too-few-distinct-held-out'
    | 'missing-sample-polarity'
    | 'missing-held-out-positive'
    | 'missing-held-out-negative'
    | 'duplicate-photos'
    | 'missing-boxes'
    | 'missing-verdict-reasons'
    | null;
}

interface TeachStepExampleLabels {
  readonly heldPhotoIds: ReadonlySet<string>;
  readonly defaultVerdictReasonCode: number | null;
  readonly groupKind?: ProjectMethodNeedCheckGroupKind;
  readonly recordedVerdictReasonsByPhotoId?: ReadonlyMap<string, number>;
}

async function readTeachStepPhoto(
  project: LibraryProject,
  ref: LibraryDocumentRef,
  readSource: ProjectMethodSourceReader,
  labels: TeachStepExampleLabels,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const [source, scoring, proof] = await Promise.all([
    readSource(project, ref.id),
    import('@/lib/automation/generalImage/capability/capabilityScoring'),
    import('@/lib/automation/generalImage/capability/capabilityProof'),
  ]);
  signal?.throwIfAborted();
  const photo: CapabilityNamedPhoto = { id: ref.id, width: source.width, height: source.height, rgba: source.rgba };
  return {
    source,
    photo,
    example: {
      documentRefId: ref.id,
      title: ref.title,
      positive: labels.heldPhotoIds.has(ref.id),
      verdictReasonCode: defaultVerdictReasonCodeForPhoto(
        labels.groupKind,
        ref.title,
        labels.defaultVerdictReasonCode,
        labels.recordedVerdictReasonsByPhotoId?.get(ref.id),
      ),
      box: null,
      width: source.width,
      height: source.height,
      photoDigest: proof.computeCapabilityPhotoDigest(photo),
      gray96: scoring.computePhotoGrayscaleThumbnail96(photo),
    },
  };
}

export async function readTeachStepReplacement(input: {
  readonly project: LibraryProject;
  readonly ref: LibraryDocumentRef;
  readonly readSource: ProjectMethodSourceReader;
  readonly labels: TeachStepExampleLabels;
  readonly split: TeachStepPhotoExample['split'];
  readonly signal: AbortSignal;
}): Promise<{ readonly example: TeachStepPhotoExample; readonly source: LocalMethodSource }> {
  const { project, ref, readSource, labels, split, signal } = input;
  const { example, source } = await readTeachStepPhoto(project, ref, readSource, labels, signal);
  return { example: { ...example, split }, source };
}

export type TeachStepProgress =
  | { readonly phase: 'writing'; readonly attempt: number; readonly maxAttempts: number }
  | { readonly phase: 'checking-samples'; readonly count: number }
  | { readonly phase: 'checking-held-out'; readonly count: number };

export interface TeachStepClientPort {
  status(signal: AbortSignal): Promise<ProjectCapabilityAuthoringStatus | null>;
  authorTurn(input: ProjectCapabilityAuthoringTurnRequest, signal: AbortSignal): Promise<ProjectCapabilityAuthoringTurnResult>;
}

export type TeachStepAuthoringOutcome =
  | {
      readonly status: 'proven';
      readonly saved: SavedCapability;
      readonly capabilityId: string;
      readonly name: string;
      readonly sentence: string;
      readonly verificationBundle: StoredCapabilityVerificationBundle;
      readonly spend: ProjectCapabilityAuthoringSpend;
      readonly attempts: readonly CapabilityAuthoringAttemptRecord[];
    }
  | {
      readonly status: 'not-proven';
      readonly samplesPassed: number;
      readonly samplesTotal: number;
      readonly heldOutPassed: number | null;
      readonly heldOutTotal: number | null;
      readonly spend: ProjectCapabilityAuthoringSpend;
      readonly attempts: readonly CapabilityAuthoringAttemptRecord[];
      readonly reason: string;
    }
  | {
      readonly status: 'refused';
      readonly refusal: ProjectCapabilityAuthoringRefusal | 'aborted' | 'invalid-local';
      readonly spend: ProjectCapabilityAuthoringSpend;
      readonly reason: string;
    };

export interface LastCapabilityAuthoringRun {
  readonly runId: string;
  readonly calls: number;
  readonly spend: ProjectCapabilityAuthoringSpend | null;
  readonly finished?: boolean;
}

const CAPABILITY_RUN_STORAGE_PREFIX = 'gimpshop.projectCapabilityAuthoring.v1:';

export function readLastCapabilityAuthoringRun(projectId: string): LastCapabilityAuthoringRun | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(`${CAPABILITY_RUN_STORAGE_PREFIX}${projectId}`) ?? 'null') as Partial<LastCapabilityAuthoringRun> | null;
    const calls = raw?.calls;
    if (!isProjectCapabilityAuthoringRunId(raw?.runId) || typeof calls !== 'number' || !Number.isInteger(calls) || calls < 0 || calls > PROJECT_CAPABILITY_AUTHORING.calls) {
      return null;
    }
    const spend = parseProjectCapabilityAuthoringSpend(raw.spend);
    return {
      runId: raw.runId,
      calls,
      spend,
      ...(raw.finished === true && spend?.calls === calls ? { finished: true } : {}),
    };
  } catch {
    return null;
  }
}

export function rememberCapabilityAuthoringRun(projectId: string, run: LastCapabilityAuthoringRun): void {
  try {
    sessionStorage.setItem(`${CAPABILITY_RUN_STORAGE_PREFIX}${projectId}`, JSON.stringify(run));
  } catch {
    // Storage quota failures never block authoring recovery.
  }
}

export function clearLastCapabilityAuthoringRun(projectId: string, runId: string): void {
  try {
    if (readLastCapabilityAuthoringRun(projectId)?.runId === runId) {
      sessionStorage.removeItem(`${CAPABILITY_RUN_STORAGE_PREFIX}${projectId}`);
    }
  } catch {
    // Ignore storage access failures.
  }
}

/** Maps a Need-a-check group kind (and held step output kind, if any) to the default Teach-a-Step kind and hold reason. */
export function defaultTeachStepKindForGroup(
  groupKind: ProjectMethodNeedCheckGroupKind,
  heldCapabilityOutputKind?: CapabilityOutputKind,
): {
  readonly defaultKind: TeachStepKind;
  readonly offersSubjectCutoutChoice: boolean;
  readonly defaultVerdictReasonCode: number | null;
} {
  if (groupKind === 'capability-held') {
    if (heldCapabilityOutputKind === 'exclusion-mask') {
      return { defaultKind: 'exclusion-mask', offersSubjectCutoutChoice: false, defaultVerdictReasonCode: null };
    }
    if (heldCapabilityOutputKind === 'subject-mask') {
      return { defaultKind: 'subject-mask', offersSubjectCutoutChoice: true, defaultVerdictReasonCode: null };
    }
    return { defaultKind: 'verdict', offersSubjectCutoutChoice: false, defaultVerdictReasonCode: null };
  }
  if (
    groupKind === 'margin-text'
    || groupKind === 'edge-text-or-marks'
    || groupKind === 'adjacent-text-or-marks'
    || groupKind === 'logo-check'
  ) {
    return { defaultKind: 'exclusion-mask', offersSubjectCutoutChoice: false, defaultVerdictReasonCode: 5 };
  }
  if (groupKind === 'overlay-text' || groupKind === 'possible-overlay-text') {
    return { defaultKind: 'verdict', offersSubjectCutoutChoice: false, defaultVerdictReasonCode: 5 };
  }
  if (groupKind === 'no-product-found' || groupKind === 'outline-uncertain' || groupKind === 'low-contrast') {
    // Ambiguous cutout refusals never invent a specific reason (like glare); leave unset and require choice.
    return { defaultKind: 'verdict', offersSubjectCutoutChoice: true, defaultVerdictReasonCode: null };
  }
  if (groupKind === 'multiple-products') {
    return { defaultKind: 'verdict', offersSubjectCutoutChoice: false, defaultVerdictReasonCode: 2 };
  }
  if (groupKind === 'busy-background') {
    return { defaultKind: 'verdict', offersSubjectCutoutChoice: false, defaultVerdictReasonCode: 4 };
  }
  if (groupKind === 'cropped-at-edge') {
    return { defaultKind: 'verdict', offersSubjectCutoutChoice: false, defaultVerdictReasonCode: 6 };
  }
  return { defaultKind: 'verdict', offersSubjectCutoutChoice: false, defaultVerdictReasonCode: null };
}

/**
 * Picks an honest default verdict reason for one held example from its recorded verdict or group kind,
 * or returns `null` (requiring an explicit choice) when no single reason is clearly implied.
 */
export function defaultVerdictReasonCodeForPhoto(
  groupKind: ProjectMethodNeedCheckGroupKind | undefined,
  title: string,
  fallbackReasonCode: number | null,
  recordedReasonCode?: number,
): number | null {
  if (typeof recordedReasonCode === 'number' && Number.isInteger(recordedReasonCode) && recordedReasonCode >= 1 && recordedReasonCode <= 15) {
    return recordedReasonCode;
  }
  if (
    groupKind === 'multiple-products'
    && /\b(sheet|labels?|numbers?|stickers?)\b/i.test(title)
  ) {
    return 3;
  }
  return fallbackReasonCode;
}

export function slugifyCapabilityId(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  const base = cleaned.length >= 3 ? cleaned : `step-${cleaned || 'custom'}`;
  return base.replace(/-+$/, '').slice(0, 62);
}

/**
 * Decodes 6–8 project photos on-device ($0), computes 96×96 grayscale similarity fingerprints, and
 * splits them into balanced `samples` and `heldOut` sets keeping near-duplicate families together.
 */
export async function prepareTeachStepExamples(input: {
  readonly project: LibraryProject;
  readonly readyPhotoIds: readonly string[];
  readonly labels: TeachStepExampleLabels;
  readonly readSource: ProjectMethodSourceReader;
  readonly signal?: AbortSignal;
}): Promise<{
  readonly examples: readonly TeachStepPhotoExample[];
  readonly sourcesById: ReadonlyMap<string, LocalMethodSource>;
}> {
  const {
    project,
    labels,
    readyPhotoIds,
    readSource,
    signal,
  } = input;
  const scoring = await import('@/lib/automation/generalImage/capability/capabilityScoring');

  const readable = projectMethodPhotos(project);
  const readableById = new Map(readable.map(doc => [doc.id, doc]));
  const heldSet = new Set([...labels.heldPhotoIds].filter(id => readableById.has(id)));
  const readyList = [...new Set(readyPhotoIds.filter(id => readableById.has(id) && !heldSet.has(id)))];
  const fallbackNegatives = readable
    .map(doc => doc.id)
    .filter(id => !heldSet.has(id) && !readyList.includes(id));

  const targetPositives = [...heldSet].slice(0, 4);
  const neededNegatives = Math.max(2, Math.min(4, 8 - targetPositives.length));
  const targetNegatives = [...readyList, ...fallbackNegatives].slice(0, neededNegatives);
  const selectedIds = [...targetPositives, ...targetNegatives];
  if (selectedIds.length < 6) {
    for (const doc of readable) {
      if (selectedIds.length >= 6) break;
      if (!selectedIds.includes(doc.id)) selectedIds.push(doc.id);
    }
  }

  const sourcesById = new Map<string, LocalMethodSource>();
  const entries: Array<{
    readonly example: Omit<TeachStepPhotoExample, 'split'>;
    readonly photo: CapabilityNamedPhoto;
    readonly photoDigest: string;
  }> = [];

  for (const id of selectedIds) {
    signal?.throwIfAborted();
    try {
      const { example, source, photo } = await readTeachStepPhoto(project, readableById.get(id)!, readSource, labels, signal);
      sourcesById.set(id, source);
      entries.push({ example, photo, photoDigest: example.photoDigest });
    } catch {
      signal?.throwIfAborted();
      // Skip unreadable photos cleanly; readiness check reports if fewer than 6 remain.
    }
  }

  const targetSampleCount = Math.max(1, Math.min(4, Math.floor(entries.length / 2)));
  const split = entries.length >= 2
    ? scoring.splitItemsByFamily(entries, {
        targetSampleCount,
        minHeldOut: Math.min(scoring.CAPABILITY_MIN_HELD_OUT_PHOTOS, entries.length - 1),
        classifyPolarity: item => (item.example.positive ? 'positive' : 'negative'),
      })
    : { samples: entries, heldOut: [] };

  const examples: TeachStepPhotoExample[] = [
    ...split.samples.map(item => ({ ...item.example, split: 'sample' as const })),
    ...split.heldOut.map(item => ({ ...item.example, split: 'heldOut' as const })),
  ];

  return { examples, sourcesById };
}

/**
 * Evaluates split balance and 96×96 grayscale family distinctness locally ($0) before any spend is enabled.
 */
export async function evaluateTeachStepSplit(
  examples: readonly TeachStepPhotoExample[],
  kind: TeachStepKind,
  sourcesById: ReadonlyMap<string, LocalMethodSource>,
): Promise<TeachStepSplitDiagnostics> {
  const scoring = await import('@/lib/automation/generalImage/capability/capabilityScoring');
  const samples = examples.filter(item => item.split === 'sample');
  const heldOut = examples.filter(item => item.split === 'heldOut');
  const samplePositives = samples.filter(item => item.positive).length;
  const sampleNegatives = samples.length - samplePositives;
  const heldOutPositives = heldOut.filter(item => item.positive).length;
  const heldOutNegatives = heldOut.length - heldOutPositives;

  const heldOutLookAlikes = new Set<string>();
  const duplicatePhotoIds = new Set<string>();
  const seenDigests = new Map<string, string>();
  for (const item of [...samples, ...heldOut]) {
    const previousId = seenDigests.get(item.photoDigest);
    if (previousId !== undefined) duplicatePhotoIds.add(item.documentRefId);
    else seenDigests.set(item.photoDigest, item.documentRefId);
  }

  // The proof excludes a whole unseen family when any member looks like a sample.
  const families = scoring.clusterPhotosIntoFamilies(heldOut.flatMap(item => {
    const source = sourcesById.get(item.documentRefId);
    return source ? [{ item, photo: { ...source, id: item.documentRefId }, photoDigest: item.photoDigest }] : [];
  }));
  let distinctHeldOut = 0;
  let hasDistinctHeldOutPositive = false;
  for (const family of families) {
    const overlapsSample = family.some(({ item }) => samples.some(sample => scoring.isNearDuplicatePhoto96(item.gray96, sample.gray96)));
    if (!overlapsSample) {
      distinctHeldOut += 1;
      if (family.some(({ item }) => item.positive)) hasDistinctHeldOutPositive = true;
    }
    for (const { item } of overlapsSample ? family : family.slice(1)) heldOutLookAlikes.add(item.documentRefId);
  }

  const missingBoxes = kind === 'verdict'
    ? []
    : examples.filter(item => item.positive && !item.box).map(item => item.documentRefId);
  const missingVerdictReasons = kind === 'verdict'
    ? examples.filter(item => item.positive && item.verdictReasonCode === null).map(item => item.documentRefId)
    : [];

  const cornerLogoNudge = kind === 'exclusion-mask' && examples.length > 0 && sampleNegatives === 0 && heldOutNegatives === 0;

  let blocker: TeachStepSplitDiagnostics['blocker'] = null;
  if (examples.length < 6 || samples.length < 1 || heldOut.length < scoring.CAPABILITY_MIN_HELD_OUT_PHOTOS) {
    blocker = 'too-few-photos';
  } else if (distinctHeldOut < scoring.CAPABILITY_MIN_HELD_OUT_PHOTOS) {
    blocker = 'too-few-distinct-held-out';
  } else if (duplicatePhotoIds.size > 0) {
    blocker = 'duplicate-photos';
  } else if (samplePositives < 1 || sampleNegatives < 1) {
    blocker = 'missing-sample-polarity';
  } else if (!hasDistinctHeldOutPositive) {
    blocker = 'missing-held-out-positive';
  } else if (heldOutNegatives < 1) {
    blocker = 'missing-held-out-negative';
  } else if (missingBoxes.length > 0) {
    blocker = 'missing-boxes';
  } else if (missingVerdictReasons.length > 0) {
    blocker = 'missing-verdict-reasons';
  }

  return {
    ready: blocker === null,
    sampleCount: samples.length,
    heldOutCount: heldOut.length,
    distinctHeldOut,
    samplePositives,
    sampleNegatives,
    heldOutPositives,
    heldOutNegatives,
    missingBoxes,
    missingVerdictReasons,
    heldOutLookAlikes,
    duplicatePhotoIds,
    cornerLogoNudge,
    blocker,
  };
}

/** Encodes a `<= 256 px` PNG data URL for an admitted sample thumbnail (never called for held-out photos). */
export async function encodeSampleThumbnailDataUrl(
  rgba: Uint8Array,
  width: number,
  height: number,
): Promise<string> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Preview encoding failed.')));
        reader.onerror = () => reject(reader.error ?? new Error('Preview encoding failed.'));
        reader.readAsDataURL(blob);
      });
    }
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
      const dataUrl = canvas.toDataURL('image/png');
      if (dataUrl.startsWith('data:image/png;base64,')) return dataUrl;
    }
  }
  throw new Error('PNG thumbnail encoding is unavailable in this environment.');
}

/** Builds opt-in `<= 256 px` PNG preview copies for the sample split ONLY (never held-out). */
export async function buildOptInSamplePreviews(
  samples: readonly TeachStepPhotoExample[],
  sourcesById: ReadonlyMap<string, LocalMethodSource>,
  encodePng: (rgba: Uint8Array, width: number, height: number) => Promise<string> = encodeSampleThumbnailDataUrl,
): Promise<readonly ProjectCapabilityAuthoringSamplePreview[]> {
  const scoring = await import('@/lib/automation/generalImage/capability/capabilityScoring');
  const previews: ProjectCapabilityAuthoringSamplePreview[] = [];
  for (const example of samples) {
    if (example.split !== 'sample') continue;
    const source = sourcesById.get(example.documentRefId);
    if (!source) throw new Error(`Missing sample pixels for ${example.documentRefId}.`);
    const thumb = scoring.buildSampleThumbnailRgba8(
      source.rgba,
      source.width,
      source.height,
      PROJECT_CAPABILITY_AUTHORING.previewEdge,
    );
    const dataUrl = await encodePng(thumb.rgba, thumb.width, thumb.height);
    previews.push({
      photoId: example.documentRefId,
      width: thumb.width,
      height: thumb.height,
      dataUrl,
    });
  }
  return previews;
}

function buildExpectedForExample(
  kind: TeachStepKind,
  example: TeachStepPhotoExample,
  source: LocalMethodSource,
): { readonly runtime: CapabilityExpectedAnswer; readonly serializable: StoredCapabilityExpectedAnswer } {
  if (kind === 'verdict') {
    if (example.positive && example.verdictReasonCode === null) {
      throw new Error('Hold reason is required for every held example.');
    }
    const expected = example.positive
      ? { kind: 'verdict' as const, pass: false, allowedReasonCodes: [example.verdictReasonCode!] }
      : { kind: 'verdict' as const, pass: true };
    return { runtime: expected, serializable: expected };
  }

  if (!example.positive || !example.box) {
    const empty = { kind: 'mask' as const, expectEmpty: true };
    return { runtime: empty, serializable: empty };
  }

  const box = clampBox(example.box, source.width, source.height);
  if (kind === 'exclusion-mask') {
    const classical = deriveClassicalSubject(source);
    let protectedMask: Uint8Array | undefined;
    if (classical.workingAlpha) {
      const fullAlpha = classical.working.width === source.width && classical.working.height === source.height
        ? classical.workingAlpha
        : resampleAlphaArea(classical.workingAlpha, classical.working.width, classical.working.height, source.width, source.height);
      protectedMask = new Uint8Array(source.width * source.height);
      let protectedCount = 0;
      for (let i = 0; i < fullAlpha.length; i += 1) {
        if (fullAlpha[i]! >= 128) {
          protectedMask[i] = 255;
          protectedCount += 1;
        }
      }
      if (protectedCount === 0) protectedMask = undefined;
    }
    // Derive a clear box away from the mark when no protected mask exists so box scoring always has clear pixels.
    const clearBox = deriveClearBoxOpposite(box, source.width, source.height);
    return {
      runtime: {
        kind: 'mask',
        mustCoverBoxes: [box],
        mustStayClearBoxes: [clearBox],
        ...(protectedMask ? { protectedMask } : {}),
      },
      serializable: {
        kind: 'mask',
        mustCoverBoxes: [box],
        mustStayClearBoxes: [clearBox],
      },
    };
  }

  // `subject-mask`: cover the product box, keep a thin outer border box clear if available.
  const clearBox = deriveClearBoxOpposite(box, source.width, source.height);
  const expected = {
    kind: 'mask' as const,
    mustCoverBoxes: [box],
    mustStayClearBoxes: [clearBox],
  };
  return { runtime: expected, serializable: expected };
}

function clampBox(box: CapabilityMaskBox, width: number, height: number): CapabilityMaskBox {
  const x = Math.max(0, Math.min(width - 1, Math.round(box.x)));
  const y = Math.max(0, Math.min(height - 1, Math.round(box.y)));
  const w = Math.max(1, Math.min(width - x, Math.round(box.width)));
  const h = Math.max(1, Math.min(height - y, Math.round(box.height)));
  return { x, y, width: w, height: h };
}

function deriveClearBoxOpposite(box: CapabilityMaskBox, width: number, height: number): CapabilityMaskBox {
  // Pick the largest non-overlapping rectangle on one of the four sides of `box`.
  const candidates: CapabilityMaskBox[] = [];
  if (box.y >= 4) candidates.push({ x: 0, y: 0, width, height: box.y });
  const below = height - (box.y + box.height);
  if (below >= 4) candidates.push({ x: 0, y: box.y + box.height, width, height: below });
  if (box.x >= 4) candidates.push({ x: 0, y: 0, width: box.x, height });
  const right = width - (box.x + box.width);
  if (right >= 4) candidates.push({ x: box.x + box.width, y: 0, width: right, height });
  candidates.sort((a, b) => (b.width * b.height) - (a.width * a.height));
  return candidates[0] ?? { x: 0, y: 0, width: Math.max(1, Math.min(8, width)), height: Math.max(1, Math.min(8, height)) };
}

/**
 * Wraps a capability sandbox factory for `exclusion-mask` tasks so every non-empty candidate mask
 * is also checked through the host plain-background exterior-ring guard (`applyCapabilityExclusionMask`).
 * Any passing mask is returned byte-for-byte unchanged so `outputDigest` matches `verifyCapabilityProof`.
 */
async function wrapExclusionMaskSandbox(
  baseFactory: CapabilitySandboxFactory,
): Promise<CapabilitySandboxFactory> {
  const { CapabilitySandboxError } = await import('@/lib/automation/generalImage/capability/capabilityProtocol');
  return async definition => {
    const session: CapabilitySandboxSession = await baseFactory(definition);
    return {
      reduceSet: rasters => session.reduceSet(rasters),
      async executePhoto(photo, summary) {
        const res = await session.executePhoto(photo, summary);
        if (res.result.kind === 'exclusion-mask') {
          const outcome = applyCapabilityExclusionMask(
            { width: photo.width, height: photo.height, rgba: photo.rgba },
            res.result.mask,
          );
          if (!outcome.ok) {
            throw new CapabilitySandboxError(
              'capability-invalid-output-value',
              `Host exclusion-mask guard refused candidate (${outcome.reason}); dilate mask onto clean plain background.`,
            );
          }
        }
        return res;
      },
      close: () => session.close(),
    };
  };
}

/**
 * Runs the confirmed turn-by-turn capability authoring loop against the paired local worker,
 * executing every candidate strictly inside the browser sandbox ($0) and scoring held-out photos
 * at most once with zero retries. Never modifies or saves any look.
 */
export async function runTeachStepAuthoring(input: {
  readonly projectId: string;
  readonly kind: TeachStepKind;
  readonly capabilityId?: string;
  readonly name: string;
  readonly sentence: string;
  readonly examples: readonly TeachStepPhotoExample[];
  readonly sourcesById: ReadonlyMap<string, LocalMethodSource>;
  readonly recipient: ProjectCapabilityAuthoringRecipient;
  readonly capMicros: number;
  readonly confirmed: boolean;
  readonly shareThumbnails: boolean;
  readonly client: TeachStepClientPort;
  readonly signal: AbortSignal;
  readonly openSandbox?: CapabilitySandboxFactory;
  readonly encodeThumbnailPng?: (rgba: Uint8Array, width: number, height: number) => Promise<string>;
  readonly onProgress?: (progress: TeachStepProgress) => void;
  readonly onSpendUpdate?: (spend: ProjectCapabilityAuthoringSpend) => void;
}): Promise<TeachStepAuthoringOutcome> {
  const emptySpend: ProjectCapabilityAuthoringSpend = { calls: 0, actualMicros: 0, unsettledMicros: 0 };
  if (!input.confirmed) {
    return {
      status: 'refused',
      refusal: 'invalid-local',
      spend: emptySpend,
      reason: 'Sharing confirmation is required before sending.',
    };
  }

  const [{ authorCapability }, proofMod, sandboxMod] = await Promise.all([
    import('@/lib/automation/generalImage/capability/capabilityAuthoring'),
    import('@/lib/automation/generalImage/capability/capabilityProof'),
    import('@/lib/automation/generalImage/capability/capabilityBrowserSandbox'),
  ]);

  const capabilityId = input.capabilityId ?? slugifyCapabilityId(input.name);
  const sampleExamples = input.examples.filter(e => e.split === 'sample');
  const heldOutExamples = input.examples.filter(e => e.split === 'heldOut');

  const samples: CapabilityAuthoringSample[] = [];
  const heldOut: CapabilityAuthoringSample[] = [];
  const sampleBindings: StoredCapabilityVerificationBinding[] = [];
  const heldOutBindings: StoredCapabilityVerificationBinding[] = [];

  for (const example of sampleExamples) {
    const source = input.sourcesById.get(example.documentRefId);
    if (!source) {
      return { status: 'refused', refusal: 'invalid-local', spend: emptySpend, reason: 'Missing sample pixels.' };
    }
    const built = buildExpectedForExample(input.kind, example, source);
    samples.push({
      photo: { id: example.documentRefId, width: source.width, height: source.height, rgba: source.rgba },
      expected: built.runtime,
    });
    sampleBindings.push({ documentRefId: example.documentRefId, expected: built.serializable });
  }
  for (const example of heldOutExamples) {
    const source = input.sourcesById.get(example.documentRefId);
    if (!source) {
      return { status: 'refused', refusal: 'invalid-local', spend: emptySpend, reason: 'Missing unseen test pixels.' };
    }
    const built = buildExpectedForExample(input.kind, example, source);
    heldOut.push({
      photo: { id: example.documentRefId, width: source.width, height: source.height, rgba: source.rgba },
      expected: built.runtime,
    });
    heldOutBindings.push({ documentRefId: example.documentRefId, expected: built.serializable });
  }

  const task: CapabilityAuthoringTask = {
    kind: input.kind === 'verdict' ? 'verdict' : 'mask',
    sentence: input.sentence.trim(),
    capabilityId,
    name: input.name.trim(),
    ...(input.kind === 'exclusion-mask'
      ? { maskKind: 'exclusion-mask' as const, boxTargetMode: 'non-background-ink' as const }
      : input.kind === 'subject-mask'
        ? { maskKind: 'subject-mask' as const }
        : {}),
  };

  const maxAttempts = PROJECT_CAPABILITY_AUTHORING.calls;
  const shareThumbnails = input.shareThumbnails === true;
  const frozenTaskRes = proofMod.freezeCapabilityTask(task, { requireSentence: true });
  if (!frozenTaskRes.ok) {
    return { status: 'refused', refusal: 'invalid-local', spend: emptySpend, reason: frozenTaskRes.reason };
  }
  const frozenSplitRes = proofMod.freezeCapabilityPhotoSplit(samples, heldOut, frozenTaskRes.task);
  if (!frozenSplitRes.ok) {
    return { status: 'refused', refusal: 'invalid-local', spend: emptySpend, reason: frozenSplitRes.reason };
  }

  const taskDigest = frozenSplitRes.split.taskDigest;
  const runId = crypto.randomUUID();
  rememberCapabilityAuthoringRun(input.projectId, { runId, calls: 0, spend: null });

  const baseSandbox: CapabilitySandboxFactory = input.openSandbox ?? (def => sandboxMod.openBrowserCapabilitySandbox(def));
  const effectiveSandbox = input.kind === 'exclusion-mask'
    ? await wrapExclusionMaskSandbox(baseSandbox)
    : baseSandbox;

  let latestSpend: ProjectCapabilityAuthoringSpend = emptySpend;
  let terminalRefusal: ProjectCapabilityAuthoringRefusal | 'aborted' | null = null;
  const encodePng = input.encodeThumbnailPng ?? encodeSampleThumbnailDataUrl;

  const authorFn = async (req: CapabilityAuthorRequest): Promise<CapabilityAuthorResponse> => {
    if (input.signal.aborted) {
      terminalRefusal = 'aborted';
      throw new Error('Aborted');
    }
    if (terminalRefusal !== null) {
      throw new Error(`Stopped: ${terminalRefusal}`);
    }

    input.onProgress?.({ phase: 'writing', attempt: req.attempt, maxAttempts: req.maxAttempts });

    let sampleThumbnails: ProjectCapabilityAuthoringSamplePreview[] | undefined;
    if (shareThumbnails && req.sampleThumbnails) {
      sampleThumbnails = [];
      for (const thumb of req.sampleThumbnails) {
        const dataUrl = await encodePng(thumb.rgba, thumb.width, thumb.height);
        sampleThumbnails.push({
          photoId: thumb.photoId,
          width: thumb.width,
          height: thumb.height,
          dataUrl,
        });
      }
    }

    const turnRequest: ProjectCapabilityAuthoringTurnRequest = {
      version: PROJECT_CAPABILITY_AUTHORING.version,
      runId,
      taskDigest,
      attempt: req.attempt,
      maxAttempts: req.maxAttempts,
      recipient: input.recipient,
      capMicros: input.capMicros,
      confirmed: true,
      shareThumbnails,
      languageVersion: req.languageVersion,
      stdRevision: req.stdRevision,
      languageReference: req.languageReference,
      task: req.task,
      samples: req.samples,
      ...(sampleThumbnails !== undefined ? { sampleThumbnails } : {}),
      previousAttempt: req.previousAttempt,
    };

    const checked = parseProjectCapabilityAuthoringTurnRequest(turnRequest);
    if (!checked) {
      terminalRefusal = 'invalid';
      throw new Error('Invalid outbound turn request.');
    }

    let result: ProjectCapabilityAuthoringTurnResult;
    try {
      result = await input.client.authorTurn(checked, input.signal);
    } catch (error) {
      terminalRefusal = input.signal.aborted ? 'aborted' : 'provider-failed';
      throw error;
    }

    latestSpend = result.spend;
    input.onSpendUpdate?.(latestSpend);
    rememberCapabilityAuthoringRun(input.projectId, {
      runId,
      calls: latestSpend.calls,
      spend: latestSpend,
    });

    if (result.status !== 'proposed') {
      if (result.status !== 'proposal-rejected') {
        terminalRefusal = result.status;
      }
      throw new Error(`Worker refused turn: ${result.status}`);
    }

    input.onProgress?.({ phase: 'checking-samples', count: sampleExamples.length });
    return {
      source: result.source,
      ...(result.setReducerSource !== undefined ? { setReducerSource: result.setReducerSource } : {}),
    };
  };

  // Wrap sandbox executePhoto to emit checking-held-out progress when the first held-out photo runs.
  const heldOutIdSet = new Set(heldOutExamples.map(e => e.documentRefId));
  const heldOutDigestSet = new Set(frozenSplitRes.split.heldOutPhotoDigests);
  let announcedHeldOut = false;
  const progressSandbox: CapabilitySandboxFactory = async def => {
    const session = await effectiveSandbox(def);
    return {
      reduceSet: rasters => session.reduceSet(rasters),
      executePhoto(photo, summary) {
        if (!announcedHeldOut && heldOutIdSet.size > 0) {
          const d = proofMod.computeCapabilityPhotoDigest(photo);
          if (heldOutDigestSet.has(d)) {
            announcedHeldOut = true;
            input.onProgress?.({ phase: 'checking-held-out', count: heldOutExamples.length });
          }
        }
        return session.executePhoto(photo, summary);
      },
      close: () => session.close(),
    };
  };

  const authoring = await authorCapability({
    task,
    samples,
    heldOut,
    author: authorFn,
    limits: {
      maxAttempts,
      shareThumbnails,
      thumbnailMaxEdge: PROJECT_CAPABILITY_AUTHORING.previewEdge,
    },
    openSandbox: progressSandbox,
  });

  rememberCapabilityAuthoringRun(input.projectId, {
    runId,
    calls: latestSpend.calls,
    spend: latestSpend,
    finished: true,
  });

  if (terminalRefusal !== null) {
    return {
      status: 'refused',
      refusal: terminalRefusal,
      spend: latestSpend,
      reason: authoring.refusalReason ?? terminalRefusal,
    };
  }

  if (authoring.status === 'proven' && authoring.saved) {
    const verificationBundle: StoredCapabilityVerificationBundle = {
      task: {
        kind: task.kind,
        sentence: task.sentence,
        capabilityId,
        name: input.name.trim(),
        ...(task.maskKind ? { maskKind: task.maskKind } : {}),
        ...(task.boxTargetMode ? { boxTargetMode: task.boxTargetMode } : {}),
      },
      sampleBindings,
      heldOutBindings,
    };
    return {
      status: 'proven',
      saved: authoring.saved,
      capabilityId,
      name: input.name.trim(),
      sentence: input.sentence.trim(),
      verificationBundle,
      spend: latestSpend,
      attempts: authoring.attempts,
    };
  }

  const lastAttempt = authoring.attempts.at(-1);
  return {
    status: 'not-proven',
    samplesPassed: lastAttempt?.samplesPassed ?? 0,
    samplesTotal: sampleExamples.length,
    heldOutPassed: lastAttempt?.heldOutPassed ?? null,
    heldOutTotal: lastAttempt?.heldOutTotal ?? null,
    spend: latestSpend,
    attempts: authoring.attempts,
    reason: authoring.refusalReason ?? 'not-proven',
  };
}

/**
 * Adds a PROVEN capability to an existing saved look as immutable `Version N+1`, reproving the
 * look on its saved samples on-device ($0). Refuses fail-closed if `saved.proof.status !== 'proven'`.
 */
export async function saveProvenCapabilityToLook(input: {
  readonly project: LibraryProject;
  readonly savedMethod: SavedProjectMethod;
  readonly saved: SavedCapability;
  readonly capabilityId: string;
  readonly name: string;
  readonly sentence: string;
  readonly verificationBundle: StoredCapabilityVerificationBundle;
  readonly replaceCapabilityId?: string;
  readonly readSource: ProjectMethodSourceReader;
  readonly subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  readonly signal?: AbortSignal;
}): Promise<
  | { readonly status: 'saved'; readonly name: string; readonly version: number; readonly nextVersion: GeneralImageMethodVersion }
  | { readonly status: 'unproven' | 'quota' | 'failed' }
> {
  if (input.saved.proof.status !== 'proven') {
    return { status: 'unproven' };
  }
  const latest = input.savedMethod.versions.at(-1);
  if (!latest || latest.version.definition.schema !== 'general-image-method-v6') {
    return { status: 'failed' };
  }

  const [{ buildMethodCapabilityBindingFromSaved, setMethodCapabilityBindingEnabled }, { digestGeneralImageMethodDefinition }] = await Promise.all([
    import('@/lib/automation/generalImage/methodRecipeProtocol'),
    import('@/lib/automation/generalImage/methodProtocol'),
  ]);

  const existingCaps = latest.version.definition.artifact.capabilities ?? [];
  const targetId = input.replaceCapabilityId ?? input.capabilityId;
  const target = existingCaps.find(item => item.capabilityId === targetId);
  if ((!target && (input.replaceCapabilityId || existingCaps.length >= MAX_METHOD_CAPABILITIES))
    || existingCaps.some(item => item !== target && item.capabilityId === input.capabilityId)) {
    return { status: 'failed' };
  }
  let binding = await buildMethodCapabilityBindingFromSaved(input.saved, {
    capabilityId: input.capabilityId,
    name: input.name,
    sentence: input.sentence,
  });

  if (input.replaceCapabilityId === input.capabilityId && target?.enabled === false) {
    binding = await setMethodCapabilityBindingEnabled(binding, false);
  }
  const nextCaps = target ? existingCaps.map(item => item === target ? binding : item) : [...existingCaps, binding];

  const nextDefinition = {
    ...latest.version.definition,
    artifact: {
      ...latest.version.definition.artifact,
      capabilities: nextCaps,
    },
  };
  const updatedVersion: GeneralImageMethodVersion = {
    ...latest.version,
    definition: nextDefinition,
    contentDigest: await digestGeneralImageMethodDefinition(nextDefinition),
  };

  const next = await successorProjectMethod(
    latest.version,
    input.savedMethod.versions.map(v => v.version),
    updatedVersion,
  );
  if (!next) return { status: 'failed' };

  const sampleIds = latest.proof.trials.map(t => t.sample.id);
  const learningDocs = latest.markLearningDocumentIds?.length
    ? input.project.documents.filter(doc => latest.markLearningDocumentIds!.includes(doc.id))
    : undefined;

  const trials = await tryProjectMethodOnSamples(
    input.project,
    next,
    latest.proof.parameters,
    sampleIds,
    input.readSource,
    undefined,
    input.signal,
    input.subjectEvidence,
    undefined,
    learningDocs,
  );
  if (input.signal?.aborted || trials.length !== sampleIds.length || trials.some(t => t.trial?.result.status !== 'checks-passed')) {
    return { status: 'failed' };
  }
  for (const trial of trials) {
    const accepted = await acceptProjectSample(trial);
    if (!accepted) return { status: 'failed' };
  }
  const proved = await proveProjectMethod(next, latest.proof.parameters, trials);
  if (!proved) return { status: 'failed' };

  const retainedIds = new Set(nextCaps.map(c => c.capabilityId));
  const nextProofs: Record<string, SavedCapability> = {};
  const nextBundles: Record<string, StoredCapabilityVerificationBundle> = {};
  for (const [id, value] of Object.entries(latest.capabilityProofs ?? {})) {
    if (retainedIds.has(id)) nextProofs[id] = value;
  }
  for (const [id, value] of Object.entries(latest.capabilityVerificationBundles ?? {})) {
    if (retainedIds.has(id)) nextBundles[id] = value;
  }
  nextProofs[input.capabilityId] = input.saved;
  nextBundles[input.capabilityId] = input.verificationBundle;

  const outcome = await saveProvenProjectMethod(input.project.id, proved.context, proved.proof, {
    ...(input.savedMethod.sourceProjectName ? { sourceProjectName: input.savedMethod.sourceProjectName } : {}),
    ...(latest.markLearningDocumentIds?.length ? { markLearningDocumentIds: latest.markLearningDocumentIds } : {}),
    ...(latest.provedWithLearnedMarks ? { provedWithLearnedMarks: true as const } : {}),
    capabilityProofs: nextProofs,
    capabilityVerificationBundles: nextBundles,
  });
  if (outcome === 'quota') return { status: 'quota' };
  if (outcome !== 'saved') return { status: 'failed' };
  return { status: 'saved', name: next.definition.name, version: next.version, nextVersion: next };
}

/** Renders a `<= 320 px` on-device coral overlay of a mask step on a photo for proven review ($0). */
export function renderTeachStepMaskOverlay(
  source: LocalMethodSource,
  mask: Uint8Array,
  maxEdge = 320,
): RgbaPixels {
  return renderCapabilityMaskPreview({
    source: { width: source.width, height: source.height, rgba: source.rgba },
    mask,
    maxEdge,
  }).pixels;
}
