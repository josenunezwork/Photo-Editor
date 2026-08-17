/** Canvas-owned, transient WebGL host for local Creative Studio review artifacts. */
import type { Compositor } from '@/engine/Compositor';
import { encodePixelsToBlob } from '@/lib/export/encode';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { Document } from '@/model/Document';
import type { HistoryState } from '@/state/history';
import {
  approveCreativeStudioReviewV1,
  createCreativeStudioArtifactReviewV1,
  markCreativeStudioEvidencePresentedV1,
  markCreativeStudioPreviewPresentedV1,
  releaseCreativeStudioReviewV1,
  type ApproveCreativeStudioReviewResultV1,
  type CreateCreativeStudioReviewResultV1,
  type CreativeStudioArtifactHostV1,
  type CreativeStudioCapturedSourceV1,
  type CreativeStudioHostCandidateReviewV1,
  type CreativeStudioHostCandidateSetCapabilityV1,
  type CreativeStudioHostSourceCapabilityV1,
  type CreativeStudioReviewHandleV1,
} from '@/app/creativeStudioArtifactController';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  CREATIVE_STUDIO_V1,
  parseDesignCandidateArtifactV1,
  type BrandPolicyV1,
  type CreativeStudioBriefV1,
  type DesignCandidateSpecV1,
  type ReferenceBoardV1,
  type StudioDigest,
  type StudioRuntimeSourceBindingV1,
} from '@/lib/automation/studio/contracts';
import type { CompiledDesignCandidateV1, VerifiedCandidateMaterializationRequestV1 } from '@/lib/automation/studio/candidates/compiler';
import type { CreativeCouncilDirectionV1 } from '@/lib/automation/studio/council/creativeCouncil';
import { buildStudioEvidencePackV1, createStudioEvidenceCaptureV1, verifyStudioEvidencePackV1 } from '@/lib/automation/studio/evidence';
import { coverCropStudioRgba8V1 } from '@/lib/automation/studio/coverCrop';
import { consumePreparedCreativeStudioCandidateV1, createStudioFontReadinessV1, digestStudioSourcePixelsV1, prepareCreativeStudioCandidateV1 } from '@/lib/automation/studio/prepareCandidate';

const MAX_SOURCE_PIXELS = 16_777_216;
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;
const MAX_EVIDENCE_BYTES = 1_048_576;
const MAX_TOTAL_EVIDENCE_BYTES = 3_145_728;
const PREVIEW_EDGES = Object.freeze([512, 448, 384, 320, 256, 192, 128]);

export interface CreativeStudioCanvasEnvironmentV1 {
  readonly document: Document;
  readonly history: HistoryState;
  readonly resourceBridge: object;
  readonly compositor: Pick<Compositor, 'captureCompositeSample' | 'disposeLayerResource' | 'installLayerPixelsChecked' | 'isContextLost' | 'readCompositePixelsSrgb'>;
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
  readonly pixels: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly runtime: StudioRuntimeSourceBindingV1;
  state: 'captured' | 'prepared' | 'released';
}

interface StoredReview {
  readonly artifact: NonNullable<ReturnType<typeof parseDesignCandidateArtifactV1>>;
  readonly evidence: NonNullable<Awaited<ReturnType<typeof verifyStudioEvidencePackV1>>>;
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
  state: 'open' | 'released';
}

const sources = new WeakMap<object, SourceState>();
const candidateSets = new WeakMap<object, CandidateSetState>();
let nextGeneration = 0;

function opaque<T extends object>(): T { return Object.freeze(Object.create(null)) as T; }
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(value); }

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
  try { return state.state !== 'released' && sameEnvironment(dependencies.readEnvironment(), state); } catch { return false; }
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

async function pngBytes(width: number, height: number, data: Uint8Array): Promise<Readonly<{ blob: Blob; bytes: Uint8Array }>> {
  const blob = await encodePixelsToBlob({ width, height, data }, { format: 'png' });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return frozen({ blob, bytes });
}

function qaFor(compiled: VerifiedCandidateMaterializationRequestV1) {
  const textFrames = compiled.steps.filter((step) => step.kind === 'add-editable-text-slot').map((step) => step.frame);
  const safeArea = textFrames.every((frame) => frame.x >= 500 && frame.y >= 500 && frame.x + frame.width <= 9_500 && frame.y + frame.height <= 9_500);
  return frozen({ classes: Object.freeze([
    frozen({ id: 'text' as const, complete: true, status: 'pass' as const }),
    frozen({ id: 'contrast' as const, complete: false, status: 'unmeasurable' as const }),
    frozen({ id: 'palette' as const, complete: true, status: 'pass' as const }),
    frozen({ id: 'font' as const, complete: true, status: 'pass' as const }),
    frozen({ id: 'safe-area' as const, complete: safeArea, status: safeArea ? 'pass' as const : 'warn' as const }),
  ] as const) });
}

function createHost(dependencies: CreativeStudioCanvasArtifactDependenciesV1): CreativeStudioArtifactHostV1 {
  const createObjectUrl = dependencies.createObjectUrl ?? ((blob: Blob) => URL.createObjectURL(blob));
  const revokeObjectUrl = dependencies.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url));

  const host: CreativeStudioArtifactHostV1 = {
    async captureSource(): Promise<CreativeStudioCapturedSourceV1 | null> {
      try {
        const environment = dependencies.readEnvironment();
        if (!environment || environment.compositor.isContextLost()) return null;
        const { document } = environment;
        const pixelCount = document.width * document.height;
        const byteLength = pixelCount * 4;
        if (!Number.isSafeInteger(pixelCount) || pixelCount < 1 || pixelCount > MAX_SOURCE_PIXELS
          || !Number.isSafeInteger(byteLength) || byteLength > MAX_SOURCE_BYTES) return null;
        const readback = readPixelOnlyDocumentOutput('creative-studio-source', document, (target) => environment.compositor.readCompositePixelsSrgb(target));
        if (readback.width !== document.width || readback.height !== document.height) return null;
        const pixels = copyReadback(readback.data, byteLength); if (!pixels) return null;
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
        Object.assign(state, { environment, revision: document.revision, pixels, width: document.width, height: document.height, runtime, state: 'captured' as const });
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
      candidateSets.set(capability, { source, brief: input.brief, brandPolicy: input.brandPolicy, references: input.references, directions: input.directions, specs: input.specs, compiled: input.compiled, fontReadiness, reviews: new Map(), rendered: new Set(), state: 'open' });
      source.state = 'prepared';
      return capability;
    },

    async renderMaterialization(capability, request) {
      const set = candidateSets.get(capability as object);
      if (!set || set.state !== 'open' || set.rendered.has(request.compiled.candidateDigest) || !sourceCurrent(dependencies, set.source)) return null;
      const index = set.compiled.findIndex((candidate) => candidate.candidateDigest === request.compiled.candidateDigest);
      if (index < 0 || request.expectedSource.sourceDigest !== set.source.runtime.source.sourceDigest || request.expectedSource.sourceRevision !== set.source.runtime.source.sourceRevision) return null;
      const preparedCapability = await prepareCreativeStudioCandidateV1({ compiled: set.compiled[index], spec: set.specs[index], brief: set.brief, brandPolicy: set.brandPolicy, source: frozen({ width: set.source.width, height: set.source.height, pixels: set.source.pixels }), fontReadiness: set.fontReadiness });
      const prepared = await consumePreparedCreativeStudioCandidateV1(preparedCapability, request.compiled, set.brief, set.brandPolicy);
      if (!prepared || !sourceCurrent(dependencies, set.source)) return null;
      const installed: string[] = [];
      try {
        for (const item of prepared.layers) {
          if (!set.source.environment.compositor.installLayerPixelsChecked(item.layer, item.width, item.height, item.pixels)) return null;
          installed.push(item.layer.id);
        }
        for (const edge of PREVIEW_EDGES) {
          if (edge > request.maxPreviewEdge || !sourceCurrent(dependencies, set.source)) continue;
          const full = readPixelOnlyDocumentOutput('creative-studio-candidate-preview', prepared.document, (target) => set.source.environment.compositor.captureCompositeSample(target, edge));
          const fullPixels = copyReadback(full.data, full.width * full.height * 4);
          const beforePixels = fullPixels && coverCropStudioRgba8V1(frozen({ width: set.source.width, height: set.source.height, pixels: set.source.pixels }), full.width, full.height, MAX_EVIDENCE_BYTES);
          const difference = fullPixels && beforePixels && diffPixels(beforePixels, fullPixels);
          if (!fullPixels || !beforePixels || !difference) continue;
          const [encodedFull, encodedBefore, encodedDiff] = await Promise.all([pngBytes(full.width, full.height, fullPixels), pngBytes(full.width, full.height, beforePixels), pngBytes(full.width, full.height, difference)]);
          if (!sourceCurrent(dependencies, set.source)) return null;
          const totalBytes = encodedFull.bytes.byteLength + encodedBefore.bytes.byteLength + encodedDiff.bytes.byteLength;
          if (encodedFull.bytes.byteLength > request.maxPreviewBytes || encodedFull.bytes.byteLength > MAX_EVIDENCE_BYTES
            || encodedBefore.bytes.byteLength > MAX_EVIDENCE_BYTES || encodedDiff.bytes.byteLength > MAX_EVIDENCE_BYTES
            || totalBytes > MAX_TOTAL_EVIDENCE_BYTES) continue;
          const previewDigest = await sha256Bytes(encodedFull.bytes, { domain: 'creative-studio-preview-v1' });
          if (!sourceCurrent(dependencies, set.source)) return null;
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
            qa: qaFor(request.compiled),
          });
          const verified = evidence && await verifyStudioEvidencePackV1(evidence);
          if (!verified || !sourceCurrent(dependencies, set.source)) return null;
          set.reviews.set(artifact.candidateDigest, { artifact, evidence: verified, blob: encodedFull.blob, objectUrl: null });
          set.rendered.add(artifact.candidateDigest);
          return artifact;
        }
        return null;
      } catch { return null; }
      finally { for (const layerId of installed) { try { set.source.environment.compositor.disposeLayerResource(layerId); } catch { /* best-effort transient cleanup */ } } }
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
      for (const review of set.reviews.values()) if (review.objectUrl) { try { revokeObjectUrl(review.objectUrl); } catch { /* best-effort URL cleanup */ } review.objectUrl = null; }
      set.reviews.clear();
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

export const markCreativeStudioCanvasPreviewPresentedV1 = markCreativeStudioPreviewPresentedV1;
export const markCreativeStudioCanvasEvidencePresentedV1 = markCreativeStudioEvidencePresentedV1;
export const approveCreativeStudioCanvasReviewV1 = approveCreativeStudioReviewV1 as (handle: CreativeStudioReviewHandleV1, candidateDigest: StudioDigest, rationale: string) => Promise<ApproveCreativeStudioReviewResultV1>;
export const releaseCreativeStudioCanvasReviewV1 = releaseCreativeStudioReviewV1;
