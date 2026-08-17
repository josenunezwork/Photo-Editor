import { sha256Bytes, type Sha256Hex } from '../core/digest';
import { SPATIAL_MASK_MAX_COVERAGE, SPATIAL_MASK_MAX_PIXELS } from './spatialMaskStore';

/** The only bundled model. Keeping its identity literal makes review receipts auditable. */
export const LOCAL_SEGMENTATION_MODEL = Object.freeze({
  id: 'mediapipe-selfie-multiclass-256-f32-v1',
  width: 256,
  height: 256,
  channels: 6,
  byteLength: 16_371_837,
  sha256: 'c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0' as Sha256Hex,
});

export type LocalSegmentationCandidateKind = 'subject' | 'background' | 'skin' | 'sky-estimate';
export type LocalSegmentationBackend = 'wasm' | 'webgpu';

export interface LocalSegmentationSourceBinding {
  /** Runtime-only identity; never serialize this object. */
  readonly source: object;
  readonly document: object;
  readonly documentId: string;
  readonly revision: number;
  readonly generation: number;
  readonly sourceDigest: Sha256Hex;
  readonly width: number;
  readonly height: number;
}

export interface LocalSegmentationPreprocessV1 {
  readonly kind: 'rgba8-aspect-fit-letterbox-256-v1';
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly resizedWidth: number;
  readonly resizedHeight: number;
  readonly padLeft: number;
  readonly padTop: number;
}

export interface LocalSegmentationCandidateDescriptorV1 {
  readonly kind: 'local-segmentation-candidate';
  readonly version: 1;
  readonly candidate: LocalSegmentationCandidateKind;
  readonly confidenceThreshold: number;
  readonly model: typeof LOCAL_SEGMENTATION_MODEL;
  readonly backend: LocalSegmentationBackend;
  readonly preprocess: LocalSegmentationPreprocessV1;
  readonly documentId: string;
  readonly revision: number;
  readonly generation: number;
  readonly sourceDigest: Sha256Hex;
  readonly width: number;
  readonly height: number;
  /** Background is represented by the smaller subject alpha8 plus inversion. */
  readonly invertStoredSubject: boolean;
  /** Sky is a top-edge local heuristic, not a model class. */
  readonly experimental: boolean;
  readonly alpha8Digest: Sha256Hex;
}

export interface LocalSegmentationCandidate {
  readonly descriptor: LocalSegmentationCandidateDescriptorV1;
}

export interface AcceptedLocalSegmentationMask {
  readonly descriptor: LocalSegmentationCandidateDescriptorV1;
}

/** Separate opaque lane for ordinary human-reviewed document selections. */
export interface LocalSegmentationSelectionCandidate { readonly selectionDescriptor: LocalSegmentationCandidateDescriptorV1; }
export interface AcceptedLocalSegmentationSelection { readonly selectionDescriptor: LocalSegmentationCandidateDescriptorV1; }

interface CandidateRecord {
  readonly source: LocalSegmentationSourceBinding;
  readonly alpha8: Uint8Array;
}
interface AcceptanceRecord extends CandidateRecord { readonly candidate: LocalSegmentationCandidate; consumed: boolean; }
interface AcceptedRecord extends CandidateRecord {
  readonly candidate: LocalSegmentationCandidate;
  /** Each downstream authority mint is deliberately single-use. */
  previewAuthorityMinted: boolean;
  commitAuthorityMinted: boolean;
}

const candidates = new WeakMap<LocalSegmentationCandidate, CandidateRecord>();
const acceptanceTokens = new WeakMap<object, AcceptanceRecord>();
const acceptedMasks = new WeakMap<AcceptedLocalSegmentationMask, AcceptedRecord>();
const selectionCandidates = new WeakMap<LocalSegmentationSelectionCandidate, CandidateRecord>();
const selectionAcceptanceTokens = new WeakMap<object, { readonly record: CandidateRecord; readonly candidate: LocalSegmentationSelectionCandidate; consumed: boolean }>();
const acceptedSelections = new WeakMap<AcceptedLocalSegmentationSelection, CandidateRecord>();
const DIGEST = /^[a-f0-9]{64}$/;

function validBinding(binding: LocalSegmentationSourceBinding): boolean {
  return binding.source !== null && typeof binding.source === 'object'
    && binding.document !== null && typeof binding.document === 'object'
    && typeof binding.documentId === 'string' && binding.documentId.length > 0
    && Number.isSafeInteger(binding.revision) && binding.revision >= 0
    && Number.isSafeInteger(binding.generation) && binding.generation >= 0
    && DIGEST.test(binding.sourceDigest)
    && Number.isSafeInteger(binding.width) && binding.width > 0
    && Number.isSafeInteger(binding.height) && binding.height > 0
    && binding.width * binding.height <= SPATIAL_MASK_MAX_PIXELS;
}

function exactCurrentBinding(expected: LocalSegmentationSourceBinding, current: LocalSegmentationSourceBinding): boolean {
  return validBinding(current)
    && expected.source === current.source && expected.document === current.document
    && expected.documentId === current.documentId && expected.revision === current.revision
    && expected.generation === current.generation && expected.sourceDigest === current.sourceDigest
    && expected.width === current.width && expected.height === current.height;
}

function freezeDescriptor(value: LocalSegmentationCandidateDescriptorV1): LocalSegmentationCandidateDescriptorV1 {
  return Object.freeze(Object.assign(Object.create(null), { ...value, model: LOCAL_SEGMENTATION_MODEL, preprocess: Object.freeze(Object.assign(Object.create(null), value.preprocess)) }));
}

export function createAspectFitPreprocess(width: number, height: number): LocalSegmentationPreprocessV1 {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw new Error('Invalid local segmentation image dimensions.');
  const scale = Math.min(LOCAL_SEGMENTATION_MODEL.width / width, LOCAL_SEGMENTATION_MODEL.height / height);
  const resizedWidth = Math.max(1, Math.min(256, Math.round(width * scale)));
  const resizedHeight = Math.max(1, Math.min(256, Math.round(height * scale)));
  return Object.freeze({ kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: width, sourceHeight: height, resizedWidth, resizedHeight, padLeft: Math.floor((256 - resizedWidth) / 2), padTop: Math.floor((256 - resizedHeight) / 2) });
}

/** Deterministic bilinear, aspect-fit RGB preprocessing for the fixed 256 model. */
export function preprocessRgba8ForLocalSegmentation(rgba: Uint8Array, width: number, height: number): { readonly input: Float32Array; readonly preprocess: LocalSegmentationPreprocessV1 } {
  if (rgba.length !== width * height * 4) throw new Error('Invalid local segmentation RGBA source.');
  const preprocess = createAspectFitPreprocess(width, height);
  const input = new Float32Array(256 * 256 * 3);
  const { resizedWidth, resizedHeight, padLeft, padTop } = preprocess;
  for (let y = 0; y < resizedHeight; y += 1) {
    const sourceY = Math.min(height - 1, Math.max(0, ((y + 0.5) * height / resizedHeight) - 0.5));
    const y0 = Math.max(0, Math.floor(sourceY)); const y1 = Math.min(height - 1, y0 + 1); const fy = sourceY - y0;
    for (let x = 0; x < resizedWidth; x += 1) {
      const sourceX = Math.min(width - 1, Math.max(0, ((x + 0.5) * width / resizedWidth) - 0.5));
      const x0 = Math.max(0, Math.floor(sourceX)); const x1 = Math.min(width - 1, x0 + 1); const fx = sourceX - x0;
      const destination = ((y + padTop) * 256 + x + padLeft) * 3;
      for (let channel = 0; channel < 3; channel += 1) {
        const top = rgba[(y0 * width + x0) * 4 + channel]! * (1 - fx) + rgba[(y0 * width + x1) * 4 + channel]! * fx;
        const bottom = rgba[(y1 * width + x0) * 4 + channel]! * (1 - fx) + rgba[(y1 * width + x1) * 4 + channel]! * fx;
        input[destination + channel] = (top * (1 - fy) + bottom * fy) / 255;
      }
    }
  }
  return Object.freeze({ input, preprocess });
}

export function softmaxSix(logits: ArrayLike<number>, offset: number): readonly number[] {
  if (offset < 0 || offset + 6 > logits.length) throw new Error('Invalid local segmentation logits.');
  let maximum = -Infinity;
  for (let index = 0; index < 6; index += 1) maximum = Math.max(maximum, logits[offset + index]!);
  if (!Number.isFinite(maximum)) throw new Error('Non-finite local segmentation logits.');
  const values = new Array<number>(6); let total = 0;
  for (let index = 0; index < 6; index += 1) { const value = Math.exp(logits[offset + index]! - maximum); values[index] = value; total += value; }
  return Object.freeze(values.map((value) => value / total));
}

const SUBJECT_CLASS_MASK = 0b111110;
const SKIN_CLASS_MASK = 0b001100;
const BACKGROUND_CLASS_MASK = 0b000001;

/** Allocation-free softmax sum for one of the six fixed model classes. */
function classMaskProbability(logits: ArrayLike<number>, offset: number, classMask: number): number {
  let maximum = -Infinity;
  for (let klass = 0; klass < 6; klass += 1) maximum = Math.max(maximum, logits[offset + klass]!);
  if (!Number.isFinite(maximum)) throw new Error('Non-finite local segmentation logits.');
  let total = 0; let selected = 0;
  for (let klass = 0; klass < 6; klass += 1) {
    const value = Math.exp(logits[offset + klass]! - maximum); total += value;
    if ((classMask & (1 << klass)) !== 0) selected += value;
  }
  return selected / total;
}

/** Build the 256² confidence map once; full-resolution upscaling then only indexes it. */
function confidenceMap(logits: ArrayLike<number>, classMask: number): Float32Array {
  if (logits.length !== 256 * 256 * 6) throw new Error('Invalid local segmentation inference output.');
  const values = new Float32Array(256 * 256);
  for (let index = 0; index < values.length; index += 1) values[index] = classMaskProbability(logits, index * 6, classMask);
  return values;
}

function upscaleProbability(confidence: Float32Array, preprocess: LocalSegmentationPreprocessV1, width: number, height: number, threshold: number): Uint8Array {
  if (confidence.length !== 256 * 256 || !Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) throw new Error('Invalid local segmentation inference output.');
  const alpha8 = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const modelX = Math.min(255, Math.max(0, Math.floor(preprocess.padLeft + ((x + 0.5) * preprocess.resizedWidth / width))));
    const modelY = Math.min(255, Math.max(0, Math.floor(preprocess.padTop + ((y + 0.5) * preprocess.resizedHeight / height))));
    alpha8[y * width + x] = confidence[modelY * 256 + modelX]! >= threshold ? 255 : 0;
  }
  return alpha8;
}

function skyEstimate(rgba: Uint8Array, backgroundConfidence: Float32Array, preprocess: LocalSegmentationPreprocessV1, width: number, height: number, threshold: number): Uint8Array {
  const result = new Uint8Array(width * height); const queued = new Uint8Array(width * height); const queue = new Int32Array(width * height); let tail = 0; let head = 0;
  const maybeSky = (x: number, y: number): boolean => {
    const index = y * width + x; const pixel = index * 4; const red = rgba[pixel]!; const green = rgba[pixel + 1]!; const blue = rgba[pixel + 2]!;
    const modelX = Math.min(255, Math.max(0, Math.floor(preprocess.padLeft + ((x + 0.5) * preprocess.resizedWidth / width))));
    const modelY = Math.min(255, Math.max(0, Math.floor(preprocess.padTop + ((y + 0.5) * preprocess.resizedHeight / height))));
    // This is deliberately only a local estimate: a smooth, blue/bright top-edge background.
    const background = backgroundConfidence[modelY * 256 + modelX]!;
    return background >= threshold && blue >= red * 0.88 && blue >= green * 0.88 && Math.max(red, green, blue) - Math.min(red, green, blue) <= 145;
  };
  for (let x = 0; x < width; x += 1) if (maybeSky(x, 0)) { queue[tail++] = x; queued[x] = 1; }
  while (head < tail) {
    const index = queue[head++]!; result[index] = 255; const x = index % width; const y = Math.floor(index / width);
    let neighbor = x > 0 ? index - 1 : -1;
    if (neighbor >= 0 && queued[neighbor] === 0 && maybeSky(neighbor % width, Math.floor(neighbor / width))) { queued[neighbor] = 1; queue[tail++] = neighbor; }
    neighbor = x + 1 < width ? index + 1 : -1;
    if (neighbor >= 0 && queued[neighbor] === 0 && maybeSky(neighbor % width, Math.floor(neighbor / width))) { queued[neighbor] = 1; queue[tail++] = neighbor; }
    neighbor = y > 0 ? index - width : -1;
    if (neighbor >= 0 && queued[neighbor] === 0 && maybeSky(neighbor % width, Math.floor(neighbor / width))) { queued[neighbor] = 1; queue[tail++] = neighbor; }
    neighbor = y + 1 < height ? index + width : -1;
    if (neighbor >= 0 && queued[neighbor] === 0 && maybeSky(neighbor % width, Math.floor(neighbor / width))) { queued[neighbor] = 1; queue[tail++] = neighbor; }
  }
  return result;
}

function selectedCount(alpha8: Uint8Array): number { let count = 0; for (const value of alpha8) if (value === 255) count += 1; return count; }

/** Creates an ephemeral, non-authoritative candidate. It cannot be serialized into execution authority. */
export async function createLocalSegmentationCandidate(input: { readonly binding: LocalSegmentationSourceBinding; readonly kind: LocalSegmentationCandidateKind; readonly threshold: number; readonly backend: LocalSegmentationBackend; readonly preprocess: LocalSegmentationPreprocessV1; readonly logits: Float32Array; readonly rgba: Uint8Array; readonly skipCoverageLimit?: boolean }): Promise<LocalSegmentationCandidate> {
  if (!validBinding(input.binding) || input.rgba.length !== input.binding.width * input.binding.height * 4) throw new Error('Invalid local segmentation source binding.');
  const classMask = input.kind === 'subject' || input.kind === 'background' ? SUBJECT_CLASS_MASK : input.kind === 'skin' ? SKIN_CLASS_MASK : BACKGROUND_CLASS_MASK;
  const alpha8 = input.kind === 'sky-estimate'
    ? skyEstimate(input.rgba, confidenceMap(input.logits, classMask), input.preprocess, input.binding.width, input.binding.height, input.threshold)
    : upscaleProbability(
      confidenceMap(input.logits, classMask),
      input.preprocess,
      input.binding.width,
      input.binding.height,
      input.threshold,
    );
  const selected = selectedCount(alpha8);
  if (selected === 0) throw new Error('The local segmentation candidate is empty.');
  const invertStoredSubject = input.kind === 'background';
  // The stored form remains the subject, preserving the established ≤50% cap.
  if (!input.skipCoverageLimit && (selected > alpha8.length * SPATIAL_MASK_MAX_COVERAGE || (input.kind === 'background' && selected * 2 >= alpha8.length))) throw new Error(input.kind === 'background' ? 'The local Background candidate must leave more than half of the document outside the stored subject mask.' : 'The local segmentation candidate exceeds the reviewed mask coverage limit.');
  const descriptor = freezeDescriptor({ kind: 'local-segmentation-candidate', version: 1, candidate: input.kind, confidenceThreshold: input.threshold, model: LOCAL_SEGMENTATION_MODEL, backend: input.backend, preprocess: input.preprocess, documentId: input.binding.documentId, revision: input.binding.revision, generation: input.binding.generation, sourceDigest: input.binding.sourceDigest, width: input.binding.width, height: input.binding.height, invertStoredSubject, experimental: input.kind === 'sky-estimate', alpha8Digest: await sha256Bytes(alpha8, { domain: 'gimpshop-web:local-segmentation-alpha8:v1' }) });
  const candidate = Object.freeze(Object.assign(Object.create(null), { descriptor })) as LocalSegmentationCandidate; candidates.set(candidate, { source: input.binding, alpha8: new Uint8Array(alpha8) }); return candidate;
}

/**
 * Creates a non-treatment selection candidate. Unlike the treatment-mask lane,
 * ordinary selections may cover any non-empty portion of the document. Its
 * distinct opaque handle is intentionally absent from ApprovedMaskAuthority.
 */
export async function createLocalSegmentationSelectionCandidate(input: { readonly binding: LocalSegmentationSourceBinding; readonly kind: 'subject' | 'background' | 'sky-estimate'; readonly threshold: number; readonly backend: LocalSegmentationBackend; readonly preprocess: LocalSegmentationPreprocessV1; readonly logits: Float32Array; readonly rgba: Uint8Array; }): Promise<LocalSegmentationSelectionCandidate> {
  if (!validBinding(input.binding) || input.rgba.length !== input.binding.width * input.binding.height * 4) throw new Error('Invalid local segmentation source binding.');
  const subject = input.kind === 'sky-estimate'
    ? skyEstimate(input.rgba, confidenceMap(input.logits, BACKGROUND_CLASS_MASK), input.preprocess, input.binding.width, input.binding.height, input.threshold)
    : upscaleProbability(confidenceMap(input.logits, SUBJECT_CLASS_MASK), input.preprocess, input.binding.width, input.binding.height, input.threshold);
  const alpha8 = input.kind === 'background'
    ? Uint8Array.from(subject, (value) => value === 0 ? 255 : 0)
    : subject;
  if (selectedCount(alpha8) === 0) throw new Error('The local segmentation selection candidate is empty.');
  const descriptor = freezeDescriptor({ kind: 'local-segmentation-candidate', version: 1, candidate: input.kind, confidenceThreshold: input.threshold, model: LOCAL_SEGMENTATION_MODEL, backend: input.backend, preprocess: input.preprocess, documentId: input.binding.documentId, revision: input.binding.revision, generation: input.binding.generation, sourceDigest: input.binding.sourceDigest, width: input.binding.width, height: input.binding.height, invertStoredSubject: false, experimental: input.kind === 'sky-estimate', alpha8Digest: await sha256Bytes(alpha8, { domain: 'gimpshop-web:local-segmentation-selection-alpha8:v1' }) });
  const candidate = Object.freeze(Object.assign(Object.create(null), { selectionDescriptor: descriptor })) as LocalSegmentationSelectionCandidate;
  selectionCandidates.set(candidate, { source: input.binding, alpha8: new Uint8Array(alpha8) });
  return candidate;
}

/** Converts an ephemeral inference result into the separate selection-only lane. */
export async function createLocalSegmentationSelectionCandidateFromMaskCandidate(candidate: LocalSegmentationCandidate): Promise<LocalSegmentationSelectionCandidate | null> {
  const record = candidates.get(candidate); if (!record) return null;
  const raw = record.alpha8;
  const alpha8 = candidate.descriptor.invertStoredSubject ? Uint8Array.from(raw, (value) => value === 0 ? 255 : 0) : new Uint8Array(raw);
  if (selectedCount(alpha8) === 0) return null;
  const descriptor = freezeDescriptor({ ...candidate.descriptor, invertStoredSubject: false, alpha8Digest: await sha256Bytes(alpha8, { domain: 'gimpshop-web:local-segmentation-selection-alpha8:v1' }) });
  const selection = Object.freeze(Object.assign(Object.create(null), { selectionDescriptor: descriptor })) as LocalSegmentationSelectionCandidate;
  selectionCandidates.set(selection, { source: record.source, alpha8 }); return selection;
}

export function readLocalSegmentationSelectionCandidateAlpha8(candidate: LocalSegmentationSelectionCandidate): Uint8Array | null { const record = selectionCandidates.get(candidate); return record ? new Uint8Array(record.alpha8) : null; }
export function mintLocalSegmentationSelectionAcceptanceToken(candidate: LocalSegmentationSelectionCandidate, current: LocalSegmentationSourceBinding): object | null { const record = selectionCandidates.get(candidate); if (!record || !exactCurrentBinding(record.source, current)) return null; const token = {}; selectionAcceptanceTokens.set(token, { record, candidate, consumed: false }); return token; }
export async function consumeLocalSegmentationSelectionAcceptanceToken(token: object, candidate: LocalSegmentationSelectionCandidate, current: LocalSegmentationSourceBinding): Promise<AcceptedLocalSegmentationSelection | null> {
  const entry = selectionAcceptanceTokens.get(token); if (!entry || entry.consumed) return null; entry.consumed = true; selectionAcceptanceTokens.delete(token);
  if (entry.candidate !== candidate || !exactCurrentBinding(entry.record.source, current)) return null;
  if (await sha256Bytes(entry.record.alpha8, { domain: 'gimpshop-web:local-segmentation-selection-alpha8:v1' }) !== candidate.selectionDescriptor.alpha8Digest) return null;
  const accepted = Object.freeze(Object.assign(Object.create(null), { selectionDescriptor: candidate.selectionDescriptor })) as AcceptedLocalSegmentationSelection;
  acceptedSelections.set(accepted, { source: entry.record.source, alpha8: new Uint8Array(entry.record.alpha8) }); return accepted;
}
export function readAcceptedLocalSegmentationSelectionAlpha8(accepted: AcceptedLocalSegmentationSelection): Uint8Array | null { const record = acceptedSelections.get(accepted); return record ? new Uint8Array(record.alpha8) : null; }

/** Returns a defensive clone for an exact local preview; it does not mint authority. */
export function readLocalSegmentationCandidateAlpha8(candidate: LocalSegmentationCandidate): Uint8Array | null { const record = candidates.get(candidate); return record ? new Uint8Array(record.alpha8) : null; }

/** Called only by the explicit human “Use this mask” action. The opaque token is one-use. */
export function mintLocalSegmentationAcceptanceToken(candidate: LocalSegmentationCandidate, current: LocalSegmentationSourceBinding): object | null {
  const record = candidates.get(candidate); if (!record || !exactCurrentBinding(record.source, current)) return null;
  const token = {}; acceptanceTokens.set(token, { ...record, candidate, consumed: false }); return token;
}

/** Revalidates identity, revision, generation, and source digest before exposing the approved mask bytes. */
export async function consumeLocalSegmentationAcceptanceToken(token: object, candidate: LocalSegmentationCandidate, current: LocalSegmentationSourceBinding): Promise<AcceptedLocalSegmentationMask | null> {
  const record = acceptanceTokens.get(token); if (!record || record.consumed) return null; record.consumed = true; acceptanceTokens.delete(token);
  if (record.candidate !== candidate || !exactCurrentBinding(record.source, current)) return null;
  const digest = await sha256Bytes(record.alpha8, { domain: 'gimpshop-web:local-segmentation-alpha8:v1' });
  if (digest !== candidate.descriptor.alpha8Digest) return null;
  // The accepted handle is deliberately opaque.  UI may request defensive
  // staging/preview bytes, but those bytes can never mint V2 authority.
  const accepted = Object.freeze(Object.assign(Object.create(null), { descriptor: candidate.descriptor })) as AcceptedLocalSegmentationMask;
  acceptedMasks.set(accepted, {
    source: record.source,
    candidate,
    alpha8: new Uint8Array(record.alpha8),
    previewAuthorityMinted: false,
    commitAuthorityMinted: false,
  });
  return accepted;
}

/** Defensive preview/staging read only. It is explicitly non-authorizing. */
export function readAcceptedLocalSegmentationAlpha8(accepted: AcceptedLocalSegmentationMask): Uint8Array | null {
  const record = acceptedMasks.get(accepted);
  return record ? new Uint8Array(record.alpha8) : null;
}

/**
 * Consumes one of the two exact, opaque Background authority lanes.  This is
 * intentionally exported only for the V2 authority boundary; callers never
 * receive a polarity flag, source binding, or mutable mask from this check.
 */
export async function consumeAcceptedLocalSegmentationBackgroundAuthority(input: {
  readonly accepted: object;
  readonly phase: 'preview' | 'commit';
  readonly source: object;
  readonly document: object;
  readonly documentId: string;
  readonly sourceDigest: string;
  readonly candidateRevision: number;
  readonly candidateGeneration: number;
  readonly width: number;
  readonly height: number;
  readonly acceptedProvenanceDigest: string;
  readonly alpha8: Uint8Array;
}): Promise<boolean> {
  const accepted = input.accepted as AcceptedLocalSegmentationMask;
  const record = acceptedMasks.get(accepted);
  if (!record || record.candidate.descriptor.candidate !== 'background' || !record.candidate.descriptor.invertStoredSubject) return false;
  // An attempted mint consumes its lane before any await, preventing races and replay.
  if (input.phase === 'preview') {
    if (record.previewAuthorityMinted) return false;
    record.previewAuthorityMinted = true;
  } else {
    if (record.commitAuthorityMinted) return false;
    record.commitAuthorityMinted = true;
  }
  const d = record.candidate.descriptor;
  if (record.source.source !== input.source || record.source.document !== input.document
    || d.documentId !== input.documentId || d.sourceDigest !== input.sourceDigest
    || d.revision !== input.candidateRevision || d.generation !== input.candidateGeneration
    || d.width !== input.width || d.height !== input.height
    || d.alpha8Digest !== input.acceptedProvenanceDigest
    || input.alpha8.length !== record.alpha8.length || !equalAlpha8(input.alpha8, record.alpha8)) return false;
  return true;
}

function equalAlpha8(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false;
  return true;
}

export function localSegmentationBackgroundInversionAllowed(candidate: LocalSegmentationCandidate, operationFamily: string): boolean {
  return candidate.descriptor.candidate === 'background' && candidate.descriptor.invertStoredSubject && operationFamily === 'regional-gaussian-blur';
}
