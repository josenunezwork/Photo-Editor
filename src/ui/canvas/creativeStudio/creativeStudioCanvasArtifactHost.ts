/** Canvas-owned, transient WebGL host for local Creative Studio review artifacts. */
import type { Compositor, DocumentResourceResidencyWitnessV1 } from '@/engine/Compositor';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { Document } from '@/model/Document';
import { editorDocumentSessionsEqual, useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { HistoryState } from '@/state/history';
import {
  approveCreativeStudioReviewV1,
  consumeCreativeStudioSelectedIntentV1,
  createCreativeStudioArtifactReviewV1,
  markCreativeStudioEvidencePresentedV1,
  markCreativeStudioPreviewPresentedV1,
  releaseCreativeStudioSelectedMaterialV1,
  releaseCreativeStudioReviewV1,
  type ApproveCreativeStudioReviewResultV1,
  type CreateCreativeStudioReviewResultV1,
  type CreativeStudioArtifactHostV1,
  type CreativeStudioCapturedSourceV1,
  type CreativeStudioHostCandidateReviewV1,
  type CreativeStudioHostCandidateSetCapabilityV1,
  type CreativeStudioHostSourceCapabilityV1,
  type CreativeStudioReviewHandleV1,
  type CreativeStudioSelectedIntentV1,
  type CreativeStudioSelectedReviewMaterialV1,
} from '@/automationRuntime/creativeStudioArtifactController';
import { designWcagContrastRatioV1 } from '@/lib/automation/studio/evaluators/designColorMetrics';
import {
  designFramePixelRectV1, extractDesignRegionV1, splitDesignRegionByOtsuV1,
} from '@/lib/automation/studio/evaluators/designRenderSampling';
import type { DesignRenderSampleV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson, sha256Bytes } from '@/lib/automation/core/digest';
import {
  CREATIVE_STUDIO_V1,
  CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1,
  CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1,
  digestCreativeStudioArtifactV1,
  parseDesignCandidateArtifactV1,
  parseStudioReceiptV1,
  transitionCreativeStudioSessionV1,
  type BrandPolicyV1,
  type CreativeStudioBriefV1,
  type DesignCandidateSpecV1,
  type ReferenceBoardV1,
  type StudioDigest,
  type StudioReceiptV1,
  type StudioRuntimeSourceBindingV1,
  type CreativeStudioSessionV1,
} from '@/lib/automation/studio/contracts';
import type { CompiledDesignCandidateV1, VerifiedCandidateMaterializationRequestV1 } from '@/lib/automation/studio/candidates/compiler';
import type { CreativeCouncilDirectionV1 } from '@/lib/automation/studio/council/creativeCouncil';
import { buildStudioEvidencePackV1, createStudioEvidenceCaptureV1, verifyStudioEvidencePackV1 } from '@/lib/automation/studio/evidence';
import { coverCropStudioRgba8V1 } from '@/lib/automation/studio/coverCrop';
import { CREATIVE_STUDIO_FONT_STACK_V1, consumePreparedCreativeStudioCandidateV1, createStudioFontReadinessV1, digestStudioSourcePixelsV1, prepareCreativeStudioCandidateV1, verifyPreparedCreativeStudioCandidateSnapshotV1 } from '@/lib/automation/studio/prepareCandidate';

import { captureExactDataWitness, exactDataWitnessMatches, type ExactDataWitness } from './creativeStudioCanvasExactWitness';

const MAX_SOURCE_PIXELS = 16_777_216;
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;
const MAX_EVIDENCE_BYTES = 1_048_576;
const MAX_TOTAL_EVIDENCE_BYTES = 3_145_728;
const PREVIEW_EDGES = Object.freeze([512, 448, 384, 320, 256, 192, 128]);

export interface CreativeStudioCanvasEnvironmentV1 {
  readonly document: Document;
  readonly history: HistoryState;
  readonly resourceBridge: object;
  readonly compositor: Pick<Compositor, 'captureCompositeSample' | 'captureDocumentResourceWitness' | 'captureLayerResourceWitness' | 'disposeLayerResource' | 'documentResourceWitnessMatches' | 'installLayerPixelsChecked' | 'isContextLost' | 'layerResourceAbsent' | 'layerResourceMatches' | 'layerResourceWitnessMatches' | 'readCompositePixelsSrgb'>;
  readonly activeTabId: string;
  readonly documentReplacementEpoch: number;
  readonly canvasGeneration: number;
}

export interface CreativeStudioCanvasArtifactDependenciesV1 {
  readonly readEnvironment: () => CreativeStudioCanvasEnvironmentV1 | null;
  readonly createObjectUrl?: (blob: Blob) => string;
  readonly revokeObjectUrl?: (url: string) => void;
}

interface SourceState {
  readonly environment: CreativeStudioCanvasEnvironmentV1;
  readonly revision: number;
  readonly modelWitness: ExactDataWitness;
  readonly resourceWitness: DocumentResourceResidencyWitnessV1;
  readonly pixels: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly runtime: StudioRuntimeSourceBindingV1;
  state: 'captured' | 'prepared' | 'released';
}

interface StoredReview {
  readonly artifact: NonNullable<ReturnType<typeof parseDesignCandidateArtifactV1>>;
  readonly evidence: NonNullable<Awaited<ReturnType<typeof verifyStudioEvidencePackV1>>>;
  readonly preparedPixelsDigest: StudioDigest;
  readonly blob: Blob;
  objectUrl: string | null;
}

interface CandidateSetState {
  readonly source: SourceState;
  readonly brief: CreativeStudioBriefV1;
  readonly brandPolicy: BrandPolicyV1 | null;
  readonly references: ReferenceBoardV1;
  readonly directions: readonly CreativeCouncilDirectionV1[];
  readonly specs: readonly [DesignCandidateSpecV1, DesignCandidateSpecV1, DesignCandidateSpecV1];
  readonly compiled: readonly [CompiledDesignCandidateV1, CompiledDesignCandidateV1, CompiledDesignCandidateV1];
  readonly fontReadiness: NonNullable<Awaited<ReturnType<typeof createStudioFontReadinessV1>>>;
  readonly reviews: Map<StudioDigest, StoredReview>;
  readonly rendered: Set<StudioDigest>;
  publicationClaimed: boolean;
  state: 'open' | 'released';
}

export interface PreparedCreativeStudioCanvasPublicationV1 { readonly __preparedCreativeStudioCanvasPublicationV1?: never }

export interface ClaimedCreativeStudioCanvasPublicationV1 {
  readonly document: Document;
  readonly layers: NonNullable<Awaited<ReturnType<typeof consumePreparedCreativeStudioCandidateV1>>>['layers'];
  readonly sourceEnvironment: CreativeStudioCanvasEnvironmentV1;
  readonly sourceRevision: number;
}

export interface CompletedCreativeStudioCanvasPublicationV1 {
  readonly receipt: StudioReceiptV1;
  readonly session: CreativeStudioSessionV1;
}

export type PrepareCreativeStudioCanvasPublicationResultV1 =
  | Readonly<{ readonly code: 'prepared'; readonly capability: PreparedCreativeStudioCanvasPublicationV1 }>
  | Readonly<{ readonly code: 'invalid-intent' | 'source-stale' | 'preparation-failed' | 'receipt-invalid' }>;

interface PublicationState extends ClaimedCreativeStudioCanvasPublicationV1 {
  readonly documentWitness: ExactDataWitness;
  readonly receipt: StudioReceiptV1;
  readonly receiptDigest: StudioDigest;
  readonly session: CreativeStudioSessionV1;
  readonly dependencies: CreativeStudioCanvasArtifactDependenciesV1;
  readonly material: CreativeStudioSelectedReviewMaterialV1;
  readonly source: SourceState;
  sealedTabId: string | null;
  state: 'open' | 'claimed' | 'sealed' | 'completed' | 'released';
}

const sources = new WeakMap<object, SourceState>();
const candidateSets = new WeakMap<object, CandidateSetState>();
const publications = new WeakMap<object, PublicationState>();
/** Studio-only quarantine. A new Canvas compositor is a fresh recovery generation. */
const poisonedStudioCompositors = new WeakSet<object>();
let nextGeneration = 0;

function opaque<T extends object>(): T { return Object.freeze(Object.create(null)) as T; }
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(value); }
function internalOutcome<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

function sameEnvironment(left: CreativeStudioCanvasEnvironmentV1 | null, right: SourceState): left is CreativeStudioCanvasEnvironmentV1 {
  return left !== null
    && left.document === right.environment.document
    && left.document.revision === right.revision
    && left.history === right.environment.history
    && left.resourceBridge === right.environment.resourceBridge
    && left.compositor === right.environment.compositor
    && left.activeTabId === right.environment.activeTabId
    && left.documentReplacementEpoch === right.environment.documentReplacementEpoch
    && left.canvasGeneration === right.environment.canvasGeneration
    && !left.compositor.isContextLost();
}

function sourceCurrent(dependencies: CreativeStudioCanvasArtifactDependenciesV1, state: SourceState): boolean {
  try {
    const environment = dependencies.readEnvironment();
    return state.state !== 'released'
      && sameEnvironment(environment, state)
      && !poisonedStudioCompositors.has(state.environment.compositor)
      && exactDataWitnessMatches({ document: environment.document, history: environment.history }, state.modelWitness)
      && environment.compositor.documentResourceWitnessMatches(state.resourceWitness);
  } catch { return false; }
}

function clearStoredReviews(set: CandidateSetState, revokeObjectUrl: (url: string) => void): void {
  for (const review of set.reviews.values()) {
    if (review.objectUrl) {
      try { revokeObjectUrl(review.objectUrl); } catch { /* URL revocation cannot repair uncertain GPU teardown. */ }
      review.objectUrl = null;
    }
  }
  set.reviews.clear();
  set.rendered.clear();
}

function poisonStudioCompositor(set: CandidateSetState, revokeObjectUrl: (url: string) => void): void {
  poisonedStudioCompositors.add(set.source.environment.compositor);
  clearStoredReviews(set, revokeObjectUrl);
}

function copyReadback(data: Uint8Array, expectedBytes: number): Uint8Array | null {
  if (data.byteLength !== expectedBytes) return null;
  const copy = new Uint8Array(expectedBytes); copy.set(data); return copy;
}

function diffPixels(before: Uint8Array, after: Uint8Array): Uint8Array | null {
  if (before.byteLength !== after.byteLength || before.byteLength % 4 !== 0) return null;
  const output = new Uint8Array(before.byteLength);
  for (let index = 0; index < output.byteLength; index += 4) {
    output[index] = Math.abs(after[index]! - before[index]!);
    output[index + 1] = Math.abs(after[index + 1]! - before[index + 1]!);
    output[index + 2] = Math.abs(after[index + 2]! - before[index + 2]!);
    output[index + 3] = 255;
  }
  return output;
}

async function digestPreparedLayerPixels(
  layers: NonNullable<Awaited<ReturnType<typeof consumePreparedCreativeStudioCandidateV1>>>['layers'],
): Promise<StudioDigest> {
  const entries: Array<Readonly<{ ordinal: number; width: number; height: number; pixelsDigest: StudioDigest }>> = [];
  for (let ordinal = 0; ordinal < layers.length; ordinal += 1) {
    const item = layers[ordinal]!;
    const pixelsDigest = await sha256Bytes(item.pixels, { domain: 'creative-studio-prepared-layer-rgba8-v1' });
    entries.push(Object.freeze({ ordinal, width: item.width, height: item.height, pixelsDigest }));
  }
  return digestCanonicalJson(Object.freeze({
    version: CREATIVE_STUDIO_V1,
    kind: 'studio-prepared-layer-witness',
    layers: Object.freeze(entries),
  }), AUTOMATION_CORE_BUDGETS.parser, { domain: 'creative-studio-prepared-layer-witness-v1' });
}

/** The evidence reader takes plain RGBA8 only; an exported PNG leaves alpha out where a picture has none. */
async function pngBytes(width: number, height: number, data: Uint8Array): Promise<Readonly<{ blob: Blob; bytes: Uint8Array }>> {
  const { encodeExactPngInWorker } = await import('@/lib/export/encoderWorker');
  const bytes = await encodeExactPngInWorker({ width, height, data });
  return frozen({ blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }), bytes });
}

/**
 * WCAG 2.2 SC 1.4.3 (Contrast Minimum), body threshold, x100 to stay integral.
 *
 * The body threshold rather than the large-text 3:1, deliberately: a V1
 * materialization step carries a frame but no type size, so which threshold
 * applies cannot be known here. Holding everything to the stricter bar can only
 * report a concern that a size-aware check would forgive; the reverse would
 * pass text that fails, which is the direction that matters.
 */
const STUDIO_QA_CONTRAST_TARGET_BP = 450;

/**
 * Measure what the composited candidate can actually be asked, and say
 * "unmeasurable" about the rest.
 *
 * This function used to return `text: pass`, `palette: pass` and `font: pass`
 * as literals — three verdicts about checks that never ran, in the shipped
 * product, in an evidence pack whose whole purpose is to be believed. They were
 * the reason the Designer Team program exists. `complete: false` plus
 * `unmeasurable` is what "we did not look" is supposed to look like here, and
 * the evidence parser already refuses `complete: false` alongside `pass`.
 *
 * What IS measured now, from the same composited pixels the preview is encoded
 * from:
 *
 * - **contrast** — every text slot is separated into ink and ground by Otsu and
 *   scored with the shipped WCAG ratio. The worst slot is the verdict.
 * - **text** — a slot that cannot be separated into two populations has no ink
 *   in it; a broken text painter must not read as a clean render.
 * - **font** — whether the operator's brand permits the stack the preparer
 *   actually paints. Only when a brand policy exists: against the system
 *   fallback, which lists that very stack, the check could not fail.
 *
 * What is not, and why:
 *
 * - **palette** — a V1 candidate authors a four-token enum that resolves through
 *   the system fallback when no brand policy is set, so there is no authored
 *   colour to hold the render against. DT4's brand kit and the V2 grammar carry
 *   one; this path does not.
 */
export function studioEvidenceQaForV1(
  compiled: VerifiedCandidateMaterializationRequestV1,
  render: DesignRenderSampleV1 | null,
  brand: BrandPolicyV1 | null = null,
) {
  const textFrames = compiled.steps.filter((step) => step.kind === 'add-editable-text-slot').map((step) => step.frame);
  const safeArea = textFrames.every((frame) => frame.x >= 500 && frame.y >= 500 && frame.x + frame.width <= 9_500 && frame.y + frame.height <= 9_500);

  let inkComplete = false;
  let inkPresent = true;
  let contrastComplete = false;
  let worstRatioBp = Number.POSITIVE_INFINITY;

  if (render && textFrames.length > 0) {
    inkComplete = true;
    contrastComplete = true;
    for (const frame of textFrames) {
      const rect = designFramePixelRectV1(frame, render.width, render.height);
      const region = rect && extractDesignRegionV1(render, rect);
      const split = region && splitDesignRegionByOtsuV1(region);
      if (!split) {
        // No two populations in a slot that is supposed to hold type: there is
        // nothing to measure the contrast of, and nothing was painted.
        inkPresent = false;
        contrastComplete = false;
        break;
      }
      worstRatioBp = Math.min(worstRatioBp, Math.round(designWcagContrastRatioV1(split.ink, split.ground) * 100));
    }
  }

  const contrastPass = contrastComplete && worstRatioBp >= STUDIO_QA_CONTRAST_TARGET_BP;

  // Font conformance is measurable exactly when the operator supplied a brand:
  // the preparer paints every candidate in one shipped stack, so the question
  // "does the brand permit what was actually painted?" has a real answer that
  // can come out either way. Against the SYSTEM fallback it could not — that
  // policy lists the shipped stack, so it would be the same tautology the
  // palette check would be.
  const fontComplete = brand !== null;
  const fontPass = fontComplete && brand.allowedFontFamilies.includes(CREATIVE_STUDIO_FONT_STACK_V1);

  return frozen({ classes: Object.freeze([
    frozen({ id: 'text' as const, complete: inkComplete, status: inkComplete ? (inkPresent ? 'pass' as const : 'warn' as const) : 'unmeasurable' as const }),
    frozen({ id: 'contrast' as const, complete: contrastComplete, status: contrastComplete ? (contrastPass ? 'pass' as const : 'warn' as const) : 'unmeasurable' as const }),
    frozen({ id: 'palette' as const, complete: false, status: 'unmeasurable' as const }),
    frozen({ id: 'font' as const, complete: fontComplete, status: fontComplete ? (fontPass ? 'pass' as const : 'warn' as const) : 'unmeasurable' as const }),
    frozen({ id: 'safe-area' as const, complete: safeArea, status: safeArea ? 'pass' as const : 'warn' as const }),
  ] as const) });
}

function createHost(dependencies: CreativeStudioCanvasArtifactDependenciesV1): CreativeStudioArtifactHostV1 {
  const createObjectUrl = dependencies.createObjectUrl ?? ((blob: Blob) => URL.createObjectURL(blob));
  const revokeObjectUrl = dependencies.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url));

  const host: CreativeStudioArtifactHostV1 = {
    recoveryRequired: (runtime) => {
      try {
        const environment = dependencies.readEnvironment();
        return environment !== null && poisonedStudioCompositors.has(environment.compositor)
          && (runtime === undefined || (environment.document === runtime.sourceObject
            && environment.history === runtime.sourceHistoryObject
            && environment.document.revision === runtime.source.sourceRevision
            && environment.documentReplacementEpoch === runtime.documentReplacementEpoch));
      } catch { return false; }
    },
    async captureSource(): Promise<CreativeStudioCapturedSourceV1 | null> {
      try {
        const environment = dependencies.readEnvironment();
        if (!environment || poisonedStudioCompositors.has(environment.compositor) || environment.compositor.isContextLost()) return null;
        const { document } = environment;
        const modelWitness = captureExactDataWitness({ document, history: environment.history });
        if (!modelWitness) return null;
        const pixelCount = document.width * document.height;
        const byteLength = pixelCount * 4;
        if (!Number.isSafeInteger(pixelCount) || pixelCount < 1 || pixelCount > MAX_SOURCE_PIXELS
          || !Number.isSafeInteger(byteLength) || byteLength > MAX_SOURCE_BYTES) return null;
        const readback = readPixelOnlyDocumentOutput('creative-studio-source', document, (target) => environment.compositor.readCompositePixelsSrgb(target));
        if (readback.width !== document.width || readback.height !== document.height) return null;
        const pixels = copyReadback(readback.data, byteLength); if (!pixels) return null;
        const resourceWitness = environment.compositor.captureDocumentResourceWitness(document);
        if (!resourceWitness) return null;
        const sourceDigest = await digestStudioSourcePixelsV1(frozen({ width: document.width, height: document.height, pixels }));
        const generation = ++nextGeneration;
        const source = frozen({ sourceDigest, sourceRevision: document.revision });
        const state = {} as SourceState;
        const runtime: StudioRuntimeSourceBindingV1 = frozen({
          sourceObject: document,
          sourceHistoryObject: environment.history,
          source,
          generation,
          documentReplacementEpoch: environment.documentReplacementEpoch,
          readCurrentSource: () => sourceCurrent(dependencies, state) ? frozen({ sourceObject: document, sourceHistoryObject: environment.history, source, generation, documentReplacementEpoch: environment.documentReplacementEpoch }) : null,
        });
        Object.assign(state, { environment, revision: document.revision, modelWitness, resourceWitness, pixels, width: document.width, height: document.height, runtime, state: 'captured' as const });
        if (!sourceCurrent(dependencies, state)) return null;
        const capability = opaque<CreativeStudioHostSourceCapabilityV1>();
        sources.set(capability, state);
        return frozen({ capability, runtime, width: state.width, height: state.height });
      } catch { return null; }
    },

    async prepareCandidateSet(input) {
      const source = sources.get(input.source.capability as object);
      if (!source || source.state !== 'captured'
        || input.source.width !== source.width || input.source.height !== source.height
        || input.source.runtime.sourceObject !== source.runtime.sourceObject
        || input.source.runtime.sourceHistoryObject !== source.runtime.sourceHistoryObject
        || input.source.runtime.source.sourceDigest !== source.runtime.source.sourceDigest
        || input.source.runtime.source.sourceRevision !== source.runtime.source.sourceRevision
        || input.source.runtime.generation !== source.runtime.generation
        || input.source.runtime.documentReplacementEpoch !== source.runtime.documentReplacementEpoch
        || !sourceCurrent(dependencies, source)) return null;
      const fontReadiness = await createStudioFontReadinessV1();
      if (!fontReadiness || !sourceCurrent(dependencies, source)) return null;
      const capability = opaque<CreativeStudioHostCandidateSetCapabilityV1>();
      candidateSets.set(capability, { source, brief: input.brief, brandPolicy: input.brandPolicy, references: input.references, directions: input.directions, specs: input.specs, compiled: input.compiled, fontReadiness, reviews: new Map(), rendered: new Set(), publicationClaimed: false, state: 'open' });
      source.state = 'prepared';
      return capability;
    },

    async renderMaterialization(capability, request) {
      const set = candidateSets.get(capability as object);
      if (!set || set.state !== 'open' || set.rendered.has(request.compiled.candidateDigest) || !sourceCurrent(dependencies, set.source)) return null;
      const index = set.compiled.findIndex((candidate) => candidate.candidateDigest === request.compiled.candidateDigest);
      if (index < 0 || request.expectedSource.sourceDigest !== set.source.runtime.source.sourceDigest || request.expectedSource.sourceRevision !== set.source.runtime.source.sourceRevision) return null;
      const preparedCapability = await prepareCreativeStudioCandidateV1({ compiled: set.compiled[index], spec: set.specs[index], brief: set.brief, brandPolicy: set.brandPolicy, source: frozen({ width: set.source.width, height: set.source.height, pixels: set.source.pixels }), fontReadiness: set.fontReadiness });
      const consumed = await consumePreparedCreativeStudioCandidateV1(preparedCapability, request.compiled, set.brief, set.brandPolicy);
      const prepared = consumed && await verifyPreparedCreativeStudioCandidateSnapshotV1(consumed, request.compiled, set.brief, set.brandPolicy);
      if (!prepared || !sourceCurrent(dependencies, set.source)) return null;
      const preparedPixelsDigest = await digestPreparedLayerPixels(prepared.layers);
      if (!sourceCurrent(dependencies, set.source)) return null;
      const layerIds = prepared.layers.map((item) => item.layer.id);
      if (new Set(layerIds).size !== layerIds.length) return null;
      try {
        for (const layerId of layerIds) if (!set.source.environment.compositor.layerResourceAbsent(layerId)) return null;
      } catch { return null; }

      const owned: string[] = [];
      let staged: StoredReview | null = null;
      let uncertainCleanup = false;
      let installFailed = false;
      let installing = true;
      try {
        for (const item of prepared.layers) {
          owned.push(item.layer.id);
          if (!set.source.environment.compositor.installLayerPixelsChecked(item.layer, item.width, item.height, item.pixels)) { installFailed = true; break; }
        }
        installing = false;
        for (const edge of installFailed ? [] : PREVIEW_EDGES) {
          if (edge > request.maxPreviewEdge || !sourceCurrent(dependencies, set.source)) continue;
          const full = readPixelOnlyDocumentOutput('creative-studio-candidate-preview', prepared.document, (target) => set.source.environment.compositor.captureCompositeSample(target, edge));
          const fullPixels = copyReadback(full.data, full.width * full.height * 4);
          const beforePixels = fullPixels && coverCropStudioRgba8V1(frozen({ width: set.source.width, height: set.source.height, pixels: set.source.pixels }), full.width, full.height, MAX_EVIDENCE_BYTES);
          const difference = fullPixels && beforePixels && diffPixels(beforePixels, fullPixels);
          if (!fullPixels || !beforePixels || !difference) continue;
          const [encodedFull, encodedBefore, encodedDiff] = await Promise.all([pngBytes(full.width, full.height, fullPixels), pngBytes(full.width, full.height, beforePixels), pngBytes(full.width, full.height, difference)]);
          if (!sourceCurrent(dependencies, set.source)) break;
          const totalBytes = encodedFull.bytes.byteLength + encodedBefore.bytes.byteLength + encodedDiff.bytes.byteLength;
          if (encodedFull.bytes.byteLength > request.maxPreviewBytes || encodedFull.bytes.byteLength > MAX_EVIDENCE_BYTES
            || encodedBefore.bytes.byteLength > MAX_EVIDENCE_BYTES || encodedDiff.bytes.byteLength > MAX_EVIDENCE_BYTES
            || totalBytes > MAX_TOTAL_EVIDENCE_BYTES) continue;
          const previewDigest = await sha256Bytes(encodedFull.bytes, { domain: 'creative-studio-preview-v1' });
          if (!sourceCurrent(dependencies, set.source)) break;
          const artifact = parseDesignCandidateArtifactV1({ version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest: request.compiled.candidateDigest, materializationDigest: request.compiled.materializationDigest, source: request.expectedSource, previewDigest, previewWidth: full.width, previewHeight: full.height, previewByteLength: encodedFull.bytes.byteLength });
          if (!artifact) continue;
          const image = (role: 'full' | 'before' | 'diff', bytes: Uint8Array) => frozen({ role, cropOrdinal: null, capture: createStudioEvidenceCaptureV1(bytes, full.width, full.height, { candidateDigest: artifact.candidateDigest, role, cropOrdinal: null }) });
          const evidence = await buildStudioEvidencePackV1({
            brief: set.brief,
            brand: set.brandPolicy,
            references: set.references,
            direction: set.directions[index]!.direction,
            spec: set.specs[index],
            compiled: request.compiled,
            artifact,
            images: Object.freeze([image('full', encodedFull.bytes), image('before', encodedBefore.bytes), image('diff', encodedDiff.bytes)]),
            qa: studioEvidenceQaForV1(request.compiled, frozen({ width: full.width, height: full.height, rgba: new Uint8ClampedArray(fullPixels.buffer.slice(0)) }), set.brandPolicy),
          });
          const verified = evidence && await verifyStudioEvidencePackV1(evidence);
          if (!verified || !sourceCurrent(dependencies, set.source)) break;
          staged = { artifact, evidence: verified, preparedPixelsDigest, blob: encodedFull.blob, objectUrl: null };
          break;
        }
      } catch {
        if (installing) installFailed = true;
        staged = null;
      }
      for (const layerId of owned.slice().reverse()) {
        try { set.source.environment.compositor.disposeLayerResource(layerId); } catch { uncertainCleanup = true; }
        try { if (!set.source.environment.compositor.layerResourceAbsent(layerId)) uncertainCleanup = true; } catch { uncertainCleanup = true; }
      }
      if (installFailed || uncertainCleanup) {
        poisonStudioCompositor(set, revokeObjectUrl);
        return null;
      }
      if (!staged || !sourceCurrent(dependencies, set.source)) return null;
      set.reviews.set(staged.artifact.candidateDigest, staged);
      set.rendered.add(staged.artifact.candidateDigest);
      return staged.artifact;
    },

    takeCandidateReview(capability, candidateDigest): CreativeStudioHostCandidateReviewV1 | null {
      const set = candidateSets.get(capability as object); const stored = set?.reviews.get(candidateDigest);
      if (!set || set.state !== 'open' || !stored || !sourceCurrent(dependencies, set.source)) return null;
      stored.objectUrl ??= createObjectUrl(stored.blob);
      return frozen({ artifact: stored.artifact, evidence: stored.evidence, preview: frozen({ objectUrl: stored.objectUrl, width: stored.artifact.previewWidth, height: stored.artifact.previewHeight, byteLength: stored.artifact.previewByteLength }) });
    },

    releaseCandidateSet(capability): void {
      const set = candidateSets.get(capability as object); if (!set || set.state === 'released') return;
      set.state = 'released';
      clearStoredReviews(set, revokeObjectUrl);
    },

    releaseSource(capability): void { const source = sources.get(capability as object); if (source) source.state = 'released'; },
  };
  return frozen(host);
}

export function createCreativeStudioCanvasArtifactReviewV1(
  dependencies: CreativeStudioCanvasArtifactDependenciesV1,
  input: Parameters<typeof createCreativeStudioArtifactReviewV1>[0],
): Promise<CreateCreativeStudioReviewResultV1> {
  return createCreativeStudioArtifactReviewV1(input, createHost(dependencies));
}

function selectedMaterialMatchesSet(
  material: CreativeStudioSelectedReviewMaterialV1,
  set: CandidateSetState,
): number {
  const index = set.compiled.findIndex((candidate) => candidate === material.compiled);
  const stored = set.reviews.get(material.artifact.candidateDigest);
  const expectedDirection = index >= 0 ? set.directions[index] : undefined;
  if (index < 0 || !stored
    || set.state !== 'open' || set.publicationClaimed
    || set.source !== sources.get(material.source.capability as object)
    || set.brief !== material.brief
    || set.brandPolicy !== material.brandPolicy
    || set.references !== material.references
    || set.specs[index] !== material.spec
    || expectedDirection?.direction !== material.direction
    || material.session.briefDigest !== material.spec.briefDigest
    || material.session.source.sourceDigest !== material.spec.source.sourceDigest
    || material.session.source.sourceRevision !== material.spec.source.sourceRevision
    || material.session.generation !== set.source.runtime.generation
    || material.artifact.source.sourceDigest !== material.spec.source.sourceDigest
    || material.artifact.source.sourceRevision !== material.spec.source.sourceRevision
    || material.compiled.candidateDigest !== material.artifact.candidateDigest
    || material.compiled.materializationDigest !== material.artifact.materializationDigest
    || material.compiled.directionDigest !== material.spec.directionDigest
    || expectedDirection.directionDigest !== material.spec.directionDigest
    || material.session.phase !== 'selected'
    || material.session.selectedCandidateDigest !== material.artifact.candidateDigest
    || material.session.candidateDigests.length !== set.compiled.length
    || material.session.candidateDigests.some((digest, ordinal) => digest !== set.compiled[ordinal]?.candidateDigest)
    || material.decision.accepted !== true
    || material.decision.candidateDigest !== material.artifact.candidateDigest
    || material.decision.materializationDigest !== material.artifact.materializationDigest
    || material.decision.previewDigest !== material.artifact.previewDigest
    || material.decision.evidenceDigest !== material.evidence.digest
    || material.evidence.sourceDigest !== material.spec.source.sourceDigest
    || material.evidence.sourceRevision !== material.spec.source.sourceRevision
    || material.evidence.briefDigest !== material.spec.briefDigest
    || material.evidence.brandDigest !== material.spec.brandPolicyDigest
    || material.evidence.referenceDigest !== material.spec.referenceBoardDigest
    || material.evidence.directionDigest !== material.spec.directionDigest
    || material.evidence.candidateDigest !== material.artifact.candidateDigest
    || material.evidence.materializationDigest !== material.artifact.materializationDigest
    || material.evidence.previewDigest !== material.artifact.previewDigest
    || stored.artifact.candidateDigest !== material.artifact.candidateDigest
    || stored.artifact.materializationDigest !== material.artifact.materializationDigest
    || stored.artifact.previewDigest !== material.artifact.previewDigest
    || stored.evidence.digest !== material.evidence.digest) return -1;
  return index;
}

/**
 * Burns one exact human-selected intent before its first preparation await and
 * keeps the resulting editable pixels behind a second one-use Canvas claim.
 */
export async function prepareCreativeStudioCanvasPublicationV1(
  dependencies: CreativeStudioCanvasArtifactDependenciesV1,
  intent: CreativeStudioSelectedIntentV1,
): Promise<PrepareCreativeStudioCanvasPublicationResultV1> {
  const material = consumeCreativeStudioSelectedIntentV1(intent);
  if (!material) return internalOutcome({ code: 'invalid-intent' as const });
  let retained = false;
  try {
    const set = candidateSets.get(material.candidateSet as object);
    if (!set || selectedMaterialMatchesSet(material, set) < 0) {
      return internalOutcome({ code: 'invalid-intent' as const });
    }
    const storedReview = set.reviews.get(material.artifact.candidateDigest);
    if (!storedReview) return internalOutcome({ code: 'invalid-intent' as const });
    set.publicationClaimed = true;
    if (!sourceCurrent(dependencies, set.source)) return internalOutcome({ code: 'source-stale' as const });
    const preparedCapability = await prepareCreativeStudioCandidateV1({
      compiled: material.compiled,
      spec: material.spec,
      brief: material.brief,
      brandPolicy: material.brandPolicy,
      source: frozen({ width: set.source.width, height: set.source.height, pixels: set.source.pixels }),
      fontReadiness: set.fontReadiness,
    });
    if (!sourceCurrent(dependencies, set.source)) return internalOutcome({ code: 'source-stale' as const });
    const consumed = await consumePreparedCreativeStudioCandidateV1(
      preparedCapability,
      material.compiled,
      material.brief,
      material.brandPolicy,
    );
    const prepared = consumed && await verifyPreparedCreativeStudioCandidateSnapshotV1(
      consumed,
      material.compiled,
      material.brief,
      material.brandPolicy,
    );
    const preparedPixelsDigest = prepared ? await digestPreparedLayerPixels(prepared.layers) : null;
    if (!prepared || !sourceCurrent(dependencies, set.source)
      || preparedPixelsDigest !== storedReview.preparedPixelsDigest
      || prepared.sourcePixelsDigest !== material.artifact.source.sourceDigest
      || prepared.materialization.candidateDigest !== material.artifact.candidateDigest
      || prepared.materialization.materializationDigest !== material.artifact.materializationDigest
      || prepared.document.revision !== 1
      || prepared.document.layoutFrames.length !== 0) {
      return internalOutcome({ code: sourceCurrent(dependencies, set.source) ? 'preparation-failed' as const : 'source-stale' as const });
    }
    const decisionDigest = await digestCreativeStudioArtifactV1(material.decision);
    if (!sourceCurrent(dependencies, set.source)) return internalOutcome({ code: 'source-stale' as const });
    const receipt = parseStudioReceiptV1({
      version: CREATIVE_STUDIO_V1,
      kind: 'studio-receipt',
      briefDigest: material.session.briefDigest,
      source: material.session.source,
      generation: material.session.generation,
      candidateDigest: material.artifact.candidateDigest,
      materializationDigest: material.artifact.materializationDigest,
      previewDigest: material.artifact.previewDigest,
      evidenceDigest: material.evidence.digest,
      decisionDigest,
      materializerVersion: CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1,
      mappingVersion: CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1,
      publicationKind: 'new-unsaved-editable-tab',
      revision: 1,
      outcome: 'published',
    });
    if (!receipt) return internalOutcome({ code: 'receipt-invalid' as const });
    const receiptDigest = await digestCreativeStudioArtifactV1(receipt);
    if (!sourceCurrent(dependencies, set.source)) return internalOutcome({ code: 'source-stale' as const });
    const session = await transitionCreativeStudioSessionV1(material.session, 'published', {
      publicationReceipt: receipt,
      publishedReceiptDigest: receiptDigest,
    });
    if (!session || !sourceCurrent(dependencies, set.source)) {
      return internalOutcome({ code: sourceCurrent(dependencies, set.source) ? 'receipt-invalid' as const : 'source-stale' as const });
    }
    const documentWitness = captureExactDataWitness(prepared.document);
    if (!documentWitness || !exactDataWitnessMatches(prepared.document, documentWitness)) {
      return internalOutcome({ code: 'preparation-failed' as const });
    }
    const capability = opaque<PreparedCreativeStudioCanvasPublicationV1>();
    publications.set(capability, {
      document: prepared.document,
      documentWitness,
      layers: prepared.layers,
      receipt,
      receiptDigest,
      session,
      material,
      source: set.source,
      sourceEnvironment: set.source.environment,
      sourceRevision: set.source.revision,
      dependencies,
      sealedTabId: null,
      state: 'open',
    });
    retained = true;
    return internalOutcome({ code: 'prepared' as const, capability });
  } catch {
    return internalOutcome({ code: 'preparation-failed' as const });
  } finally {
    if (!retained) releaseCreativeStudioSelectedMaterialV1(material);
  }
}

/** Synchronous, one-use exposure for the Canvas transaction's no-await tail. */
export function claimCreativeStudioCanvasPublicationV1(
  capability: PreparedCreativeStudioCanvasPublicationV1,
): ClaimedCreativeStudioCanvasPublicationV1 | null {
  const state = publications.get(capability as object);
  if (!state || state.state !== 'open'
    || !exactDataWitnessMatches(state.document, state.documentWitness)) return null;
  if (!sourceCurrent(state.dependencies, state.source)) {
    state.state = 'released';
    releaseCreativeStudioSelectedMaterialV1(state.material);
    return null;
  }
  state.state = 'claimed';
  return frozen({
    document: state.document,
    layers: state.layers,
    sourceEnvironment: state.sourceEnvironment,
    sourceRevision: state.sourceRevision,
  });
}

function exactPublishedCanvasState(state: PublicationState, tabId: string): boolean {
  try {
    const editor = useEditorStore.getState();
    const session = editor.captureDocumentSession();
    const tabs = useDocumentTabsStore.getState();
    const active = tabs.tabs.find((tab) => tab.id === tabId);
    const source = tabs.tabs.find((tab) => tab.id === state.sourceEnvironment.activeTabId);
    return session.document === state.document
      && exactDataWitnessMatches(state.document, state.documentWitness)
      && session.document.revision === 1
      && session.document.layoutFrames.length === 0
      && session.dirty
      && session.savedProjectName === null
      && (session.savedProjectDestination ?? null) === null
      && session.history.undoStack.length === 0
      && session.history.redoStack.length === 0
      && session.history.estimatedMemoryBytes === 0
      && tabs.activeTabId === tabId
      && !tabs.busy
      && !tabs.transitioning
      && tabs.automationLease === null
      && tabs.automationIsolation === null
      && active?.kind === 'document'
      && active.dirty
      && active.saveDestination === undefined
      && active.session !== null
      && editorDocumentSessionsEqual(active.session, session)
      && !tabs.savedDocumentByTabId.has(tabId)
      && source?.session?.document === state.sourceEnvironment.document
      && source.session.history === state.sourceEnvironment.history;
  } catch { return false; }
}

/** @internal Seals exact postconditions while the Canvas transition token is still held. */
export function sealCreativeStudioCanvasPublicationV1(
  capability: PreparedCreativeStudioCanvasPublicationV1,
  tabId: string,
): boolean {
  const state = publications.get(capability as object);
  if (!state || state.state !== 'claimed' || !exactPublishedCanvasState(state, tabId)) return false;
  state.sealedTabId = tabId;
  state.state = 'sealed';
  return true;
}

/** @internal Finalizes private receipt facts while the exact transition is still held. */
export function completeCreativeStudioCanvasPublicationV1(
  capability: PreparedCreativeStudioCanvasPublicationV1,
): CompletedCreativeStudioCanvasPublicationV1 | null {
  const state = publications.get(capability as object);
  if (!state || state.state !== 'sealed' || state.sealedTabId === null
    || !exactPublishedCanvasState(state, state.sealedTabId)) return null;
  state.state = 'completed';
  return frozen({ receipt: state.receipt, session: state.session });
}

/** Terminal cleanup after either a committed publication or a proven failure. */
export function releaseCreativeStudioCanvasPublicationV1(
  capability: PreparedCreativeStudioCanvasPublicationV1,
): boolean {
  const state = publications.get(capability as object);
  if (!state || state.state === 'released') return false;
  state.state = 'released';
  return releaseCreativeStudioSelectedMaterialV1(state.material);
}

export const markCreativeStudioCanvasPreviewPresentedV1 = markCreativeStudioPreviewPresentedV1;
export const markCreativeStudioCanvasEvidencePresentedV1 = markCreativeStudioEvidencePresentedV1;
export const approveCreativeStudioCanvasReviewV1 = approveCreativeStudioReviewV1 as (handle: CreativeStudioReviewHandleV1, candidateDigest: StudioDigest, rationale: string) => Promise<ApproveCreativeStudioReviewResultV1>;
export const releaseCreativeStudioCanvasReviewV1 = releaseCreativeStudioReviewV1;
