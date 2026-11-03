/**
 * Host-only, memory-only private intermediate lifecycle for the research executor.
 * Parsed wire records never construct this authority: the owner injects admission,
 * immutable task pixels and a live source/intent/recipient predicate. Operation
 * tokens use object identity and cannot be reconstructed from their public IDs.
 */
import { createHash, randomBytes } from 'node:crypto';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { parseGeneralImageIntermediateGrant, parseGeneralImageIntermediateUse, parseGeneralImageIntermediateConsumption } from '@/lib/automation/generalImage/intermediateArtifactProtocol';
import {
  GENERAL_IMAGE_INTERMEDIATE_SCHEMA as SCHEMA, GENERAL_IMAGE_INTERMEDIATE_LIMITS as LIMITS,
  GENERAL_IMAGE_INTERMEDIATE_DIGEST_DOMAINS as DOMAINS,
  type GeneralImageIntermediateGrant, type GeneralImageIntermediateArtifact, type GeneralImageIntermediateUse,
  type GeneralImageIntermediateReview, type GeneralImageIntermediateConsumption, type GeneralImageIntermediateFinalReceipt,
  type GeneralImageIntermediateStage,
} from '@/lib/automation/generalImage/intermediateArtifactTypes';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { attachIntermediateResourceReservation, clearIntermediateResourceReservation, defaultIntermediateResourceBudget, retireIntermediateResourcesAfterDrain, type IntermediateResourceReservation } from './intermediateResourceBudget';

export interface IntermediateRaster { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
export interface IntermediateRequirements { readonly intendedUse: string; readonly requirements: readonly string[] }
export interface IntermediateOperationToken { readonly tokenId: string }
export interface IntermediateHostAdmissionOptions {
  readonly grant: GeneralImageIntermediateGrant;
  readonly source: IntermediateRaster;
  readonly auxiliaryEnvelope: IntermediateRaster;
  readonly finalSupport: IntermediateRaster;
  /** Must include current source, intent, recipient and the original owner grant. */
  readonly isCurrent: () => boolean;
  readonly signal?: AbortSignal;
  /** Ordinary hosts reserve before decoding and keep this charge through executor drain. */
  readonly resourceReservation?: IntermediateResourceReservation;
}
/** An ID is inspectable; only the exact object issued by the host factory is admissible. */
export interface IntermediateHostAdmission { readonly admissionId: string }
interface IssuedAdmission {
  readonly options: IntermediateHostAdmissionOptions;
  readonly release: () => void;
  readonly clear: () => void;
  readonly abandon: () => void;
  readonly resourceReservation: IntermediateResourceReservation;
  readonly resourceOwner: 'host' | 'executor';
}
const issuedAdmissions = new WeakMap<IntermediateHostAdmission, IssuedAdmission>();
interface IntermediateLease {
  readonly token: IntermediateOperationToken;
  readonly source: IntermediateRaster;
  readonly signal: AbortSignal;
}
export interface IntermediateGenerationLease extends IntermediateLease { readonly synthesisMask: IntermediateRaster }
export interface IntermediateReviewLease extends IntermediateLease {
  readonly artifact: IntermediateRaster;
  readonly finalSupport: IntermediateRaster;
  readonly use: GeneralImageIntermediateUse;
  readonly useDigest: string;
  readonly requirements: IntermediateRequirements;
}
export interface IntermediateConsumptionLease extends IntermediateLease {
  readonly artifact: IntermediateRaster;
  readonly finalSupport: IntermediateRaster;
  readonly use: GeneralImageIntermediateUse;
  readonly useDigest: string;
  readonly review: GeneralImageIntermediateReview;
}
interface ActiveOperation {
  readonly token: IntermediateOperationToken;
  readonly kind: 'generating' | 'reviewing' | 'consuming';
  readonly buffers: Uint8Array[];
}
const canonicalBudget = { maxDepth: 5, maxNodes: 100, maxStringCodeUnits: 16_000, maxUtf8Bytes: 64_000 };
const hash = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
const identity = (kind: string): string => `${kind}_${randomBytes(16).toString('hex')}`;
const recordDigest = (domain: string, value: unknown): string => hash(`${domain}\n${canonicalStableJson(value, canonicalBudget)}`);
export const digestIntermediateGrant = (grant: GeneralImageIntermediateGrant): string => recordDigest(DOMAINS.grant, grant);
export const digestIntermediateUse = (use: GeneralImageIntermediateUse): string => recordDigest(DOMAINS.use, use);
export const digestIntermediateProgram = (program: string): string => hash(program);
export const digestIntermediateRequirements = (requirements: IntermediateRequirements): string => recordDigest('general-image-intermediate-requirements-v1', requirements);

function boundedRequirements(value: IntermediateRequirements): IntermediateRequirements | null {
  if (typeof value.intendedUse !== 'string' || !value.intendedUse.trim() || value.intendedUse.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters
    || !Array.isArray(value.requirements) || value.requirements.length < 1 || value.requirements.length > GENERAL_IMAGE_LIMITS.maxRequirements
    || value.requirements.some(text => typeof text !== 'string' || !text.trim() || text.length > GENERAL_IMAGE_LIMITS.maxRequirementCharacters)) return null;
  return Object.freeze({ intendedUse: value.intendedUse, requirements: Object.freeze([...value.requirements]) });
}

function admissionRaster(raster: IntermediateRaster, grant: GeneralImageIntermediateGrant): boolean {
  return raster.width === grant.width && raster.height === grant.height
    && raster.rgba instanceof Uint8Array && raster.rgba.buffer instanceof ArrayBuffer
    && raster.rgba.byteLength === grant.width * grant.height * 4 && raster.rgba.byteLength <= LIMITS.maxRetainedBytes;
}
/**
 * The trusted research host calls this only for its fixed prepared task grant.
 * There is no wire endpoint for issuance. Snapshots and the original liveness
 * predicate remain private until one constructor consumes the exact object.
 */
export function issueIntermediateHostAdmission(options: IntermediateHostAdmissionOptions): IntermediateHostAdmission | null {
  const grant = parseGeneralImageIntermediateGrant(options.grant), now = Date.now();
  if (!grant || grant.expiresAt <= now || grant.expiresAt - now > GENERAL_IMAGE_LIMITS.taskTimeoutMs
    || grant.width * grant.height * 9 > GENERAL_IMAGE_LIMITS.maxTotalPixels || typeof options.isCurrent !== 'function'
    || options.signal?.aborted) return null;
  const isCurrent = options.isCurrent, signal = options.signal;
  try { if (!isCurrent()) return null; } catch { return null; }
  const inputs = [options.source, options.auxiliaryEnvelope, options.finalSupport];
  if (inputs.some(input => !admissionRaster(input, grant)) || hash(options.source.rgba) !== grant.sourceSha256
    || hash(options.auxiliaryEnvelope.rgba) !== grant.auxiliaryEnvelopeSha256 || hash(options.finalSupport.rgba) !== grant.finalSupportSha256) return null;
  const reservation = options.resourceReservation ?? defaultIntermediateResourceBudget.tryReserveLifecycle(grant.taskId, grant.width, grant.height);
  if (!reservation || !attachIntermediateResourceReservation(reservation, grant.taskId, grant.width, grant.height)) return null;
  const snapshots: IntermediateRaster[] = [];
  try { for (const input of inputs) snapshots.push(Object.freeze({ width: grant.width, height: grant.height, rgba: Uint8Array.from(input.rgba) })); }
  catch (error) {
    for (const raster of snapshots) raster.rgba.fill(0);
    snapshots.length = 0;
    clearIntermediateResourceReservation(reservation);
    if (!options.resourceReservation) void retireIntermediateResourcesAfterDrain(reservation, async () => {}).catch(() => {});
    throw error;
  }
  const admission = Object.freeze({ admissionId: identity('admission') });
  const clear = (): void => { for (const raster of snapshots) raster.rgba.fill(0); snapshots.length = 0; clearIntermediateResourceReservation(reservation); };
  const abandon = (): void => { if (!options.resourceReservation) void retireIntermediateResourcesAfterDrain(reservation, async () => {}).catch(() => {}); };
  const revoke = (): void => { issuedAdmissions.delete(admission); release(); clear(); abandon(); };
  const expiry = setTimeout(revoke, Math.max(0, grant.expiresAt - Date.now()));
  expiry.unref();
  const release = (): void => { clearTimeout(expiry); signal?.removeEventListener('abort', revoke); };
  const retained: IntermediateHostAdmissionOptions = Object.freeze({ grant, source: snapshots[0]!, auxiliaryEnvelope: snapshots[1]!, finalSupport: snapshots[2]!, isCurrent, ...(signal ? { signal } : {}) });
  issuedAdmissions.set(admission, { options: retained, release, clear, abandon, resourceReservation: reservation, resourceOwner: options.resourceReservation ? 'host' : 'executor' });
  signal?.addEventListener('abort', revoke, { once: true });
  let current = false;
  try { current = !signal?.aborted && Date.now() < grant.expiresAt && isCurrent(); } catch { current = false; }
  if (!current) { revoke(); return null; }
  return admission;
}

/** No instance is persisted or registered as a working candidate or editor publication. */
export class IntermediateArtifactRegistry {
  readonly #grant: GeneralImageIntermediateGrant;
  readonly #grantDigest: string;
  readonly #controller = new AbortController();
  readonly #isCurrent: () => boolean;
  readonly #ownerSignal: AbortSignal | undefined;
  readonly #ownerAbort: () => void;
  readonly #expiry: ReturnType<typeof setTimeout>;
  readonly #resourceReservation: IntermediateResourceReservation;
  readonly #resourceOwner: 'host' | 'executor';
  #resourceReleaseStarted = false;
  #source: Uint8Array;
  #envelope: Uint8Array;
  #final: Uint8Array;
  #synthesis: Uint8Array | null = null;
  #pixels: Uint8Array | null = null;
  #artifact: GeneralImageIntermediateArtifact | null = null;
  #review: GeneralImageIntermediateReview | null = null;
  #use: GeneralImageIntermediateUse | null = null;
  #active: ActiveOperation | null = null;
  #consumption: GeneralImageIntermediateConsumption | null = null;
  #stage: GeneralImageIntermediateStage | null = null;
  #generations = 0;
  #reviews = 0;
  #consumptions = 0;
  #imageReservationMicros = 0;

  constructor(admission: IntermediateHostAdmission) {
    const issued = issuedAdmissions.get(admission);
    if (!issued) throw new Error('Intermediate host admission is not issued or is already consumed.');
    issuedAdmissions.delete(admission);
    issued.release();
    const options = issued.options;
    this.#resourceReservation = issued.resourceReservation;
    this.#resourceOwner = issued.resourceOwner;
    let transferred = false;
    try {
      const grant = parseGeneralImageIntermediateGrant(options.grant);
      const now = Date.now();
      // Nine simultaneous RGBA rasters cover retained masks/images, operation copies and a final output.
      if (!grant || grant.expiresAt <= now || grant.expiresAt - now > GENERAL_IMAGE_LIMITS.taskTimeoutMs
        || grant.width * grant.height * 9 > GENERAL_IMAGE_LIMITS.maxTotalPixels || typeof options.isCurrent !== 'function'
        || options.signal?.aborted || !options.isCurrent()) throw new Error('Intermediate admission is unavailable.');
      this.#grant = grant;
      this.#grantDigest = digestIntermediateGrant(grant);
      const inputs = [options.source, options.auxiliaryEnvelope, options.finalSupport];
      if (inputs.some(input => !this.#validRaster(input))
        || hash(options.source.rgba) !== grant.sourceSha256 || hash(options.auxiliaryEnvelope.rgba) !== grant.auxiliaryEnvelopeSha256
        || hash(options.finalSupport.rgba) !== grant.finalSupportSha256
        || !this.#hasSupport(options.auxiliaryEnvelope.rgba) || !this.#hasSupport(options.finalSupport.rgba)) throw new Error('Intermediate pixels do not match admission.');
      // Issued snapshots are already private; consuming the exact admission transfers their ownership.
      this.#source = options.source.rgba;
      this.#envelope = options.auxiliaryEnvelope.rgba;
      this.#final = options.finalSupport.rgba;
      this.#isCurrent = options.isCurrent;
      this.#ownerSignal = options.signal;
      this.#ownerAbort = () => this.retire();
      this.#expiry = setTimeout(() => this.retire(), grant.expiresAt - now);
      this.#expiry.unref();
      this.#ownerSignal?.addEventListener('abort', this.#ownerAbort, { once: true });
      if (!this.current()) throw new Error('Intermediate admission expired.');
      transferred = true;
    } finally { if (!transferred) { issued.clear(); issued.abandon(); } }
  }

  get grant(): GeneralImageIntermediateGrant { return this.#grant; }
  get grantDigest(): string { return this.#grantDigest; }
  get signal(): AbortSignal { return this.#controller.signal; }
  get stage(): GeneralImageIntermediateStage | null { this.current(); return this.#stage; }
  get artifact(): GeneralImageIntermediateArtifact | null { return this.current() ? this.#artifact : null; }
  current(): boolean {
    if (this.#controller.signal.aborted) return false;
    let live = false;
    try { live = !this.#ownerSignal?.aborted && Date.now() < this.grant.expiresAt && this.#isCurrent(); } catch { live = false; }
    if (!live) this.retire();
    return live;
  }
  #validRaster(raster: IntermediateRaster): boolean {
    return admissionRaster(raster, this.grant);
  }
  #hasSupport(bytes: Uint8Array): boolean {
    for (let i = 3; i < bytes.length; i += 4) if (bytes[i] !== 0) return true;
    return false;
  }
  #open(kind: ActiveOperation['kind']): ActiveOperation {
    const active = { token: Object.freeze({ tokenId: identity(kind) }), kind, buffers: [] };
    this.#active = active;
    this.#stage = kind;
    return active;
  }
  #copy(active: ActiveOperation, bytes: Uint8Array): IntermediateRaster {
    const rgba = Uint8Array.from(bytes);
    active.buffers.push(rgba);
    return Object.freeze({ width: this.grant.width, height: this.grant.height, rgba });
  }
  #matches(token: IntermediateOperationToken, kind: ActiveOperation['kind']): boolean {
    return this.current() && this.#active?.token === token && this.#active.kind === kind && this.#stage === kind;
  }
  #close(): void {
    for (const bytes of this.#active?.buffers ?? []) bytes.fill(0);
    this.#active = null;
  }
  #terminal(stage: 'consumed' | 'rejected' | 'failed' | 'retired'): void {
    this.#stage = stage;
    this.#close();
    this.#source.fill(0); this.#envelope.fill(0); this.#final.fill(0);
    this.#source = new Uint8Array(0); this.#envelope = new Uint8Array(0); this.#final = new Uint8Array(0);
    this.#synthesis?.fill(0); this.#pixels?.fill(0);
    this.#synthesis = null; this.#pixels = null; this.#use = null; this.#review = null; this.#consumption = null;
    clearTimeout(this.#expiry);
    this.#ownerSignal?.removeEventListener('abort', this.#ownerAbort);
    clearIntermediateResourceReservation(this.#resourceReservation);
    this.#controller.abort();
  }
  retire(): void { if (!this.#controller.signal.aborted) this.#terminal('retired'); }
  dispose(): void { this.retire(); }
  /** Successful consumption also needs an outer owner drain; its aborted private signal alone cannot free capacity. */
  releaseResourcesAfterDrain(drain: () => Promise<void>): Promise<void> {
    this.#resourceReleaseStarted = true;
    this.retire();
    return retireIntermediateResourcesAfterDrain(this.#resourceReservation, drain);
  }
  /** Supplied host tickets outlive executor drain until host scratch clears; fallback tickets belong to the executor. */
  releaseExecutorResourcesAfterDrain(drain: () => Promise<void>): Promise<void> {
    return this.#resourceOwner === 'executor' && !this.#resourceReleaseStarted ? this.releaseResourcesAfterDrain(drain) : drain();
  }
  fail(token: IntermediateOperationToken): void {
    if (this.current() && this.#active?.token === token) this.#terminal('failed');
  }

  beginGeneration(mask: IntermediateRaster, imageReservationMicros: number): IntermediateGenerationLease | null {
    if (!this.current() || this.#active || this.#generations >= this.grant.maxGenerations || this.#stage !== null
      || !this.#validRaster(mask) || !Number.isSafeInteger(imageReservationMicros) || imageReservationMicros <= 0
      || imageReservationMicros > this.grant.maxImageCostMicros) return null;
    const support = Uint8Array.from(mask.rgba);
    for (let i = 3; i < support.length; i += 4) if (this.#envelope[i] === 0) support[i] = 0;
    if (!this.#hasSupport(support)) { support.fill(0); return null; }
    this.#generations += 1;
    this.#imageReservationMicros = imageReservationMicros;
    this.#synthesis = support;
    const active = this.#open('generating');
    return Object.freeze({ token: active.token, source: this.#copy(active, this.#source), synthesisMask: this.#copy(active, support), signal: this.signal });
  }

  /** Takes ownership of the result buffer, including stale completions; always clears it. */
  completeGeneration(token: IntermediateOperationToken, raster: IntermediateRaster): GeneralImageIntermediateArtifact | null {
    try {
      if (!this.#matches(token, 'generating') || !this.#synthesis) return null;
      if (!this.#validRaster(raster)) { this.#terminal('failed'); return null; }
      for (let i = 0; i < raster.rgba.length; i += 4) {
        if (this.#synthesis[i + 3] !== 0) continue;
        for (let channel = 0; channel < 4; channel += 1) if (raster.rgba[i + channel] !== this.#source[i + channel]) { this.#terminal('failed'); return null; }
      }
      this.#pixels = Uint8Array.from(raster.rgba);
      this.#artifact = Object.freeze({ version: SCHEMA, artifactId: identity('artifact'), grantDigest: this.grantDigest,
        taskId: this.grant.taskId, intentEpoch: this.grant.intentEpoch, sourceSha256: this.grant.sourceSha256,
        pixelDigest: hash(this.#pixels), synthesisSupportSha256: hash(this.#synthesis), finalSupportSha256: this.grant.finalSupportSha256,
        width: this.grant.width, height: this.grant.height, expiresAt: this.grant.expiresAt });
      // Artifact metadata retains the synthesis digest; subsequent stages only need source, final support and artifact.
      this.#envelope.fill(0); this.#envelope = new Uint8Array(0);
      this.#synthesis.fill(0); this.#synthesis = null;
      this.#close(); this.#stage = 'ready';
      return this.current() ? this.#artifact : null;
    } finally { raster.rgba.fill(0); }
  }

  beginReview(input: GeneralImageIntermediateUse, intended: IntermediateRequirements): IntermediateReviewLease | null {
    if (!this.current() || this.#active || (this.#stage !== 'ready' && this.#stage !== 'usable')
      || this.#reviews >= this.grant.maxReviews || !this.#artifact || !this.#pixels) return null;
    const use = parseGeneralImageIntermediateUse(input), requirements = boundedRequirements(intended);
    if (!use || !requirements || use.artifactId !== this.#artifact.artifactId || use.artifactPixelDigest !== this.#artifact.pixelDigest
      || use.finalSupportSha256 !== this.grant.finalSupportSha256 || use.requirementsDigest !== digestIntermediateRequirements(requirements)) return null;
    this.#reviews += 1; this.#review = null; this.#use = use;
    const active = this.#open('reviewing');
    return Object.freeze({ token: active.token, source: this.#copy(active, this.#source), artifact: this.#copy(active, this.#pixels),
      finalSupport: this.#copy(active, this.#final), use, useDigest: digestIntermediateUse(use), requirements, signal: this.signal });
  }

  /** Called only by the host executor after validating an independent use-review receipt. */
  completeReview(token: IntermediateOperationToken, verdict: GeneralImageIntermediateReview['verdict']): GeneralImageIntermediateReview | null {
    if (!this.#matches(token, 'reviewing') || !this.#use || !this.#artifact) return null;
    if (verdict !== 'usable' && verdict !== 'unusable' && verdict !== 'uncertain') { this.#terminal('failed'); return null; }
    const review: GeneralImageIntermediateReview = Object.freeze({ version: SCHEMA, reviewId: identity('review'),
      grantDigest: this.grantDigest, artifactId: this.#artifact.artifactId, useDigest: digestIntermediateUse(this.#use), verdict });
    if (!this.current()) return null;
    this.#close();
    if (verdict === 'usable') { this.#review = review; this.#stage = 'usable'; }
    else if (verdict === 'uncertain' && this.#reviews < this.grant.maxReviews) { this.#use = null; this.#stage = 'ready'; }
    else this.#terminal('rejected');
    return review;
  }

  /** Consumes the review synchronously before any executor await; failed work cannot reactivate it. */
  beginConsume(input: GeneralImageIntermediateConsumption, program: string): IntermediateConsumptionLease | null {
    if (!this.current() || this.#active || this.#stage !== 'usable' || !this.#review || !this.#use || !this.#pixels
      || this.#consumptions >= this.grant.maxConsumptions || typeof program !== 'string' || !program.trim()
      || program.length > GENERAL_IMAGE_LIMITS.maxProgramCharacters || digestIntermediateProgram(program) !== this.#use.programDigest) return null;
    const request = parseGeneralImageIntermediateConsumption(input), review = this.#review, use = this.#use;
    if (!request || request.grantDigest !== this.grantDigest || request.artifactId !== review.artifactId
      || request.reviewId !== review.reviewId || request.useDigest !== review.useDigest) return null;
    this.#consumptions += 1; this.#review = null; this.#consumption = request;
    const active = this.#open('consuming');
    return Object.freeze({ token: active.token, source: this.#copy(active, this.#source), artifact: this.#copy(active, this.#pixels),
      finalSupport: this.#copy(active, this.#final), use, useDigest: review.useDigest, review, signal: this.signal });
  }

  /** Successful final bytes belong to the executor; refused or stale outputs are cleared. */
  finishConsume(token: IntermediateOperationToken, final: IntermediateRaster, runtimeDigest: string): GeneralImageIntermediateFinalReceipt | null {
    let accepted = false;
    try {
      if (!this.#matches(token, 'consuming') || !this.#use || !this.#artifact || !this.#consumption) return null;
      if (!this.#validRaster(final) || this.#active?.buffers.some(bytes => bytes.buffer === final.rgba.buffer) || !/^[a-f0-9]{64}$/.test(runtimeDigest)) { this.#terminal('failed'); return null; }
      for (let i = 0; i < final.rgba.length; i += 4) {
        if (final.rgba[i + 3] !== this.#source[i + 3]) { this.#terminal('failed'); return null; }
        if (this.#final[i + 3] !== 0) continue;
        for (let channel = 0; channel < 3; channel += 1) if (final.rgba[i + channel] !== this.#source[i + channel]) { this.#terminal('failed'); return null; }
      }
      const receipt: GeneralImageIntermediateFinalReceipt = Object.freeze({ version: SCHEMA, artifactId: this.#artifact.artifactId,
        grantDigest: this.grantDigest, reviewId: this.#consumption.reviewId, useDigest: this.#consumption.useDigest, lineage: 'image-derived',
        artifactPixelDigest: this.#artifact.pixelDigest, finalPixelDigest: hash(final.rgba), finalSupportSha256: this.grant.finalSupportSha256,
        programDigest: this.#use.programDigest, runtimeDigest, imageReservationMicros: this.#imageReservationMicros });
      if (!this.current()) return null;
      accepted = true;
      this.#terminal('consumed');
      return receipt;
    } finally { if (!accepted) final.rgba.fill(0); }
  }
}
