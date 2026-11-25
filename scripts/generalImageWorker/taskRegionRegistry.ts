import { getWorkingInputAcceptedRasterIdentity, type WorkingInputAcceptedRasterWitness } from './workingInputRegistry';
import { createHash } from 'node:crypto';
import { measureMaskCoverage, type MaskCoverageObservation } from './maskCoverageDiagnostics';

import { decodeGeneralImageBytes, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageRegionOperation } from '@/lib/automation/generalImage/regionProtocol';
import type { GeneralImageAsset, GeneralImageRegionChainProposal, GeneralImageRegionChainResult, GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_REGION_LIMITS, GENERAL_IMAGE_REGION_REFUSAL_REASONS, type GeneralImageRegionRefusalReason, type GeneralImageRegionOperation, type GeneralImageRegionReference, type GeneralImageRegionResource, type GeneralImageRegionResult } from '@/lib/automation/generalImage/regionTypes';

const ID = /^[A-Za-z0-9_-]{1,80}$/;

export class GeneralImageRegionAdmissionError extends Error {
  constructor(message = 'region-admission') { super(message); this.name = 'GeneralImageRegionAdmissionError'; }
}
/** The recoverable refusals a planner can act on; every other admission failure stays opaque. */
export function generalImageRegionRefusalReason(error: unknown): GeneralImageRegionRefusalReason | null {
  return error instanceof GeneralImageRegionAdmissionError && (GENERAL_IMAGE_REGION_REFUSAL_REASONS as readonly string[]).includes(error.message) ? error.message as GeneralImageRegionRefusalReason : null;
}

interface AssetWitness {
  readonly id: string;
  readonly name: string;
  readonly role: GeneralImageAsset['role'];
  readonly width: number;
  readonly height: number;
  readonly rgbaSha256: string;
}

interface StoredRegion {
  readonly input: WorkingInputAcceptedRasterWitness | null;
  readonly reference: GeneralImageRegionReference;
  readonly alpha: Uint8Array;
  readonly refinementDepth: number;
  readonly refinementRootId: string;
}

export interface GeneralImageRegionCoverageObservation {
  readonly regionId: string;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceAssetId: string;
  readonly sourceSha256: string;
  readonly rawMaskSha256: string;
  readonly permissionRgbaSha256: string | null;
  readonly measurement: MaskCoverageObservation;
}

function hash(bytes: Uint8Array): string { return createHash('sha256').update(bytes).digest('hex'); }

function alphaMask(asset: GeneralImageAsset): Uint8Array {
  const rgba = decodeGeneralImagePixels(asset);
  if (!rgba) throw new GeneralImageRegionAdmissionError();
  const alpha = new Uint8Array(asset.width * asset.height);
  for (let offset = 3, index = 0; offset < rgba.length; offset += 4, index += 1) alpha[index] = rgba[offset]!;
  return alpha;
}

function assetWitness(asset: GeneralImageAsset): AssetWitness {
  const rgba = decodeGeneralImagePixels(asset);
  if (!rgba) throw new GeneralImageRegionAdmissionError();
  return { id: asset.id, name: asset.name, role: asset.role, width: asset.width, height: asset.height, rgbaSha256: hash(rgba) };
}

function sameAsset(asset: GeneralImageAsset, witness: AssetWitness): boolean {
  const rgba = decodeGeneralImagePixels(asset);
  return rgba !== null && asset.id === witness.id && asset.name === witness.name && asset.role === witness.role
    && asset.width === witness.width && asset.height === witness.height && hash(rgba) === witness.rgbaSha256;
}

function bounds(alpha: Uint8Array, width: number, height: number): GeneralImageRegionReference['bounds'] | null {
  let left = width; let top = height; let right = -1; let bottom = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (alpha[y * width + x] === 0) continue;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

function combine(left: Uint8Array, right: Uint8Array, operation: 'union' | 'intersect' | 'subtract'): Uint8Array {
  const result = new Uint8Array(left.length);
  for (let index = 0; index < result.length; index += 1) {
    if (operation === 'union') result[index] = Math.max(left[index]!, right[index]!);
    if (operation === 'intersect') result[index] = Math.min(left[index]!, right[index]!);
    if (operation === 'subtract') result[index] = Math.max(0, left[index]! - right[index]!);
  }
  return result;
}

function morph(source: Uint8Array, width: number, height: number, radius: number, dilate: boolean): Uint8Array {
  // Source masks are binary; an integral image keeps the worst permitted radius linear-time.
  const stride = width + 1; const integral = new Uint32Array((height + 1) * stride);
  for (let y = 1; y <= height; y += 1) {
    let row = 0;
    for (let x = 1; x <= width; x += 1) { row += source[(y - 1) * width + x - 1]! > 0 ? 1 : 0; integral[y * stride + x] = integral[(y - 1) * stride + x]! + row; }
  }
  const output = new Uint8Array(source.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const left = Math.max(0, x - radius); const right = Math.min(width - 1, x + radius); const top = Math.max(0, y - radius); const bottom = Math.min(height - 1, y + radius);
    const count = integral[(bottom + 1) * stride + right + 1]! - integral[top * stride + right + 1]! - integral[(bottom + 1) * stride + left]! + integral[top * stride + left]!;
    output[y * width + x] = (dilate ? count > 0 : count === (right - left + 1) * (bottom - top + 1)) ? 255 : 0;
  }
  return output;
}

declare const capacityBrand: unique symbol;
export interface GeneralImageTaskRegionCapacityReservation { readonly [capacityBrand]: true }
interface CapacityReservation { remainingRegions: number; readonly epoch: number; active: boolean }
export interface GeneralImageTaskRegionCapacity {
  readonly regions: number; readonly alphaBytes: number; readonly reservedRegions: number; readonly reservedAlphaBytes: number;
  readonly remainingRegions: number; readonly remainingAlphaBytes: number;
}

/**
 * Retains task-local, raw source-bound alpha masks. The task grant's raw assets are never
 * extended; all edits resolve by opaque region id against this private registry.
 */
export class GeneralImageTaskRegionRegistry {
  private readonly source: GeneralImageAsset;
  private readonly sourceSha256: string;
  private readonly protectedAlpha: Uint8Array;
  private readonly assets: readonly AssetWitness[];
  private readonly regions = new Map<string, StoredRegion>();
  private readonly coverageObservations = new WeakMap<StoredRegion, GeneralImageRegionCoverageObservation>();
  private sequence = 0;
  private intentEpoch: number | null = null;
  private alphaBytes = 0;
  private readonly refinementReservations = new Map<string, number>();
  private reservedRegions = 0;
  private readonly capacityReservations = new WeakMap<object, CapacityReservation>();
  private readonly heldCapacity = new Set<CapacityReservation>();
  /** LRU clock: creation and every live lookup refresh a region; full admissions evict the stalest unpinned handles. */
  private clock = 0;
  private readonly lastUse = new Map<string, number>();
  private readonly pins = new Map<string, number>();
  private readonly holders = new WeakMap<StoredRegion, CapacityReservation>();
  private evicted: readonly string[] = [];

  constructor(readonly taskId: string, input: readonly GeneralImageAsset[]) {
    if (!ID.test(taskId)) throw new GeneralImageRegionAdmissionError();
    const source = input.find(asset => asset.role === 'source');
    const mask = input.find(asset => asset.role === 'mask');
    if (!source || input.filter(asset => asset.role === 'source').length !== 1 || input.filter(asset => asset.role === 'mask').length > 1 || (mask && (mask.width !== source.width || mask.height !== source.height))) throw new GeneralImageRegionAdmissionError();
    const sourceRgba = decodeGeneralImagePixels(source);
    if (!sourceRgba) throw new GeneralImageRegionAdmissionError();
    this.source = source;
    this.sourceSha256 = hash(sourceRgba);
    this.protectedAlpha = mask ? alphaMask(mask) : new Uint8Array(source.width * source.height).fill(255);
    this.assets = input.map(assetWitness);
  }

  matchesAssets(assets: readonly GeneralImageAsset[]): boolean {
    return assets.length === this.assets.length && assets.every((asset, index) => sameAsset(asset, this.assets[index]!));
  }

  sourceAsset(): GeneralImageAsset { return this.source; }

  private currentIdentity(input:WorkingInputAcceptedRasterWitness) {
    const identity=getWorkingInputAcceptedRasterIdentity(input);
    return identity&&identity.taskId===this.taskId&&identity.intentEpoch===this.intentEpoch&&identity.originalSourceSha256===this.sourceSha256&&identity.protectionMaskSha256===(this.assets.find(asset=>asset.role==='mask')?.rgbaSha256??null)&&identity.width===this.source.width&&identity.height===this.source.height?identity:null;
  }
  private pruneCurrent(): void {
    for(const [id,region] of this.regions) if(region.input&&!this.currentIdentity(region.input)) { this.alphaBytes-=region.alpha.byteLength;region.alpha.fill(0);this.regions.delete(id);this.lastUse.delete(id);this.refinementReservations.delete(region.refinementRootId); }
  }
  private matchesInput(region: StoredRegion, input?: WorkingInputAcceptedRasterWitness): boolean {
    if(!region.input) return input===undefined;
    if(!input) return false;
    const held=this.currentIdentity(region.input),requested=this.currentIdentity(input);
    return !!held&&!!requested&&held.outputId===requested.outputId&&held.acceptedReviewId===requested.acceptedReviewId&&held.selectionId===requested.selectionId&&held.scopeDigest===requested.scopeDigest&&held.sourceSha256===requested.sourceSha256;
  }
  private region(id: string,input?:WorkingInputAcceptedRasterWitness): StoredRegion | undefined {
    this.pruneCurrent();const region=this.regions.get(id);
    if(!region||!this.matchesInput(region,input)) return undefined;
    this.lastUse.set(id,++this.clock); return region;
  }

  capacity(): GeneralImageTaskRegionCapacity {
    this.pruneCurrent();
    const reservedAlphaBytes = this.reservedRegions * this.protectedAlpha.length;
    return Object.freeze({ regions: this.regions.size, alphaBytes: this.alphaBytes, reservedRegions: this.reservedRegions, reservedAlphaBytes,
      remainingRegions: GENERAL_IMAGE_REGION_LIMITS.maxRegions - this.regions.size - this.reservedRegions,
      remainingAlphaBytes: GENERAL_IMAGE_REGION_LIMITS.maxAlphaBytes - this.alphaBytes - reservedAlphaBytes });
  }
  /** A synchronous hold covers full-source alpha records; ordinary admissions cannot spend another holder's capacity. */
  reserveCapacity(regions: number): GeneralImageTaskRegionCapacityReservation | null {
    const available = this.capacity();
    if (this.intentEpoch === null || !Number.isSafeInteger(regions) || regions < 1 || regions > available.remainingRegions || regions * this.protectedAlpha.length > available.remainingAlphaBytes) return null;
    const token = Object.freeze({}) as GeneralImageTaskRegionCapacityReservation;
    const record = { remainingRegions: regions, epoch: this.intentEpoch, active: true };
    this.capacityReservations.set(token, record); this.heldCapacity.add(record); this.reservedRegions += regions;
    return token;
  }
  releaseCapacity(token: GeneralImageTaskRegionCapacityReservation): void {
    const record = this.capacityReservations.get(token);
    if (!record?.active) return;
    this.reservedRegions -= record.remainingRegions; record.remainingRegions = 0; record.active = false; this.heldCapacity.delete(record);
  }
  /**
   * Plans, without mutating, which least-recently-used handles must go for `count` new records to fit.
   * Handles the request names, in-flight refinement parents, and records admitted under a live hold are never victims;
   * parents of live regions go last so the browser mirror keeps its lineage. Refuses only when eviction cannot free enough.
   */
  private admissionCapacity(count: number, token: GeneralImageTaskRegionCapacityReservation | undefined, keep: ReadonlySet<string>): { readonly record: CapacityReservation | null; readonly victims: readonly string[] } {
    this.pruneCurrent(); this.evicted = [];
    const record = token ? this.capacityReservations.get(token) : undefined;
    if (!Number.isSafeInteger(count) || count < 1 || (token && (!record?.active || record.epoch !== this.intentEpoch || count > record.remainingRegions))) throw new GeneralImageRegionAdmissionError();
    const otherHeld = this.reservedRegions - (record?.remainingRegions ?? 0);
    let regions = this.regions.size + otherHeld + count - GENERAL_IMAGE_REGION_LIMITS.maxRegions;
    let bytes = this.alphaBytes + (otherHeld + count) * this.protectedAlpha.length - GENERAL_IMAGE_REGION_LIMITS.maxAlphaBytes;
    const victims: string[] = [];
    if (regions > 0 || bytes > 0) {
      const parents = new Set([...this.regions.values()].flatMap(region => region.reference.parentIds));
      const candidates = [...this.regions].filter(([id, region]) => !keep.has(id) && !this.pins.has(id) && !this.holders.get(region)?.active)
        .sort(([left], [right]) => Number(parents.has(left)) - Number(parents.has(right)) || (this.lastUse.get(left) ?? 0) - (this.lastUse.get(right) ?? 0));
      for (const [id, region] of candidates) { if (regions <= 0 && bytes <= 0) break; victims.push(id); regions -= 1; bytes -= region.alpha.byteLength; }
      if (regions > 0 || bytes > 0) throw new GeneralImageRegionAdmissionError('capacity');
    }
    return { record: record ?? null, victims };
  }
  /** Eviction zero-fills retired alpha and drops a root's refinement count only once no live handle shares it. */
  private evict(victims: readonly string[]): void {
    for (const id of victims) {
      const region = this.regions.get(id); if (!region) continue;
      this.alphaBytes -= region.alpha.byteLength; region.alpha.fill(0); this.regions.delete(id); this.lastUse.delete(id);
      if (![...this.regions.values()].some(other => other.refinementRootId === region.refinementRootId)) this.refinementReservations.delete(region.refinementRootId);
    }
    this.evicted = Object.freeze([...victims]);
  }
  /** Ids the most recent successful admission retired to make room; the paired browser drops them from its mirror. */
  lastEvictedRegionIds(): readonly string[] { return this.evicted; }
  private store(id: string, region: StoredRegion, capacity: CapacityReservation | null): void {
    this.regions.set(id, region); this.lastUse.set(id, ++this.clock); this.alphaBytes += region.alpha.byteLength;
    if (capacity) this.holders.set(region, capacity);
  }
  private consumeCapacity(record: CapacityReservation | null, count: number): void {
    if (record) { record.remainingRegions -= count; this.reservedRegions -= count; }
  }

  /** A changed browser intent retires every derived handle without resetting task spend. */
  useIntentEpoch(epoch: number): boolean {
    if (!Number.isSafeInteger(epoch) || epoch < 0) return false;
    if (this.intentEpoch !== null && epoch < this.intentEpoch) return false;
    if (this.intentEpoch !== null && this.intentEpoch !== epoch) { this.regions.clear(); this.lastUse.clear(); this.pins.clear(); this.evicted = []; this.alphaBytes = 0; this.refinementReservations.clear(); for (const held of this.heldCapacity) { held.active = false; held.remainingRegions = 0; } this.heldCapacity.clear(); this.reservedRegions = 0; }
    this.intentEpoch = epoch;
    return true;
  }

  getRawMask(id: string,input?:WorkingInputAcceptedRasterWitness): Uint8Array | null { return this.region(id,input)?.alpha.slice() ?? null; }

  /** Edit dispatch alone intersects a raw semantic region with the immutable allowed area. */
  getEffectiveMask(id: string,input?:WorkingInputAcceptedRasterWitness): Uint8Array | null {
    const raw = this.getRawMask(id,input); if (!raw) return null;
    for (let index = 0; index < raw.length; index += 1) raw[index] = Math.min(raw[index]!, this.protectedAlpha[index]!);
    return raw;
  }

  reference(id: string,input?:WorkingInputAcceptedRasterWitness): GeneralImageRegionReference | null { return this.region(id,input)?.reference ?? null; }

  /** Select measured text detections on the original, or an explicitly targeted bounded region on the original. */
  overlayTextFootprint(targetRegionId?: string | null): Uint8Array | null {
    const onOriginal = (reference: GeneralImageRegionReference) =>
      !(reference.provenance === 'model' && reference.unreliable) && reference.sourceSha256 === this.sourceSha256
      && reference.coverage > 0 && reference.coverage < 0.35;
    if (targetRegionId) {
      const target = this.regions.get(targetRegionId);
      if (target && target.input === null && onOriginal(target.reference)) {
        return this.getEffectiveMask(target.reference.id);
      }
    }
    const stored = [...this.regions.values()].reverse();
    const detected = stored.find(({ reference, input }) =>
      input === null && reference.provenance === 'model' && reference.alreadyGrown && onOriginal(reference))
      ?? stored.find(({ reference, input }) =>
        input === null && reference.provenance === 'model' && onOriginal(reference));
    return detected ? this.getEffectiveMask(detected.reference.id) : null;
  }

  /** Measurements follow the same live input gate as raw masks; cached observations retain no pixels. */
  coverageObservation(id: string, input?: WorkingInputAcceptedRasterWitness): GeneralImageRegionCoverageObservation | null {
    const region = this.region(id, input);
    if (!region) return null;
    const cached = this.coverageObservations.get(region);
    if (cached) return cached;
    const reference = region.reference;
    const observation: GeneralImageRegionCoverageObservation = Object.freeze({ regionId: reference.id, taskId: reference.taskId,
      intentEpoch: reference.intentEpoch, sourceAssetId: reference.sourceAssetId, sourceSha256: reference.sourceSha256,
      rawMaskSha256: reference.maskSha256, permissionRgbaSha256: this.assets.find(asset => asset.role === 'mask')?.rgbaSha256 ?? null,
      measurement: measureMaskCoverage({ width: reference.width, height: reference.height,
        support: { bytes: region.alpha, stride: 1, offset: 0 }, permission: { bytes: this.protectedAlpha, stride: 1, offset: 0 } }) });
    this.coverageObservations.set(region, observation);
    return observation;
  }

  canRefine(id: string,input?:WorkingInputAcceptedRasterWitness): boolean {
    const region = this.region(id,input);
    return !!region && region.refinementDepth < GENERAL_IMAGE_REGION_LIMITS.maxRefinementsPerRegion && (this.refinementReservations.get(region.refinementRootId) ?? 0) < GENERAL_IMAGE_REGION_LIMITS.maxRefinementsPerRegion;
  }

  /** A refinement reservation is consumed before native dispatch and is never refunded by a failed model call. */
  reserveRefine(id: string,input?:WorkingInputAcceptedRasterWitness): boolean {
    if (!this.canRefine(id,input)) return false;
    const root = this.regions.get(id)!.refinementRootId;
    this.refinementReservations.set(root, (this.refinementReservations.get(root) ?? 0) + 1);
    this.pinRegion(id);
    return true;
  }
  pinRegion(id: string): void { this.pins.set(id, (this.pins.get(id) ?? 0) + 1); }

  /** Keeps earlier steps live until the chain resolves all local references. */
  releaseRegion(id: string): void {
    const pins = this.pins.get(id) ?? 0;
    if (pins > 1) this.pins.set(id, pins - 1); else this.pins.delete(id);
  }

  effectiveMaskAsset(id: string,input?:WorkingInputAcceptedRasterWitness): GeneralImageAsset | null {
    const alpha = this.getEffectiveMask(id,input);
    if (!alpha || !alpha.some(value => value > 0)) return null;
    const rgba = new Uint8Array(alpha.length * 4);
    for (let index = 0; index < alpha.length; index += 1) rgba[index * 4 + 3] = alpha[index]!;
    return { id: 'mask', name: 'Task region', role: 'mask', width: this.source.width, height: this.source.height, rgbaBase64: Buffer.from(rgba).toString('base64') };
  }

  admitNative(resources: readonly GeneralImageRegionResource[], reservation?: GeneralImageTaskRegionCapacityReservation, maxNativeInstances = 4,input?:WorkingInputAcceptedRasterWitness): readonly GeneralImageRegionResource[] {
    const current=input?this.currentIdentity(input):null;
    if(input&&!current) throw new GeneralImageRegionAdmissionError();
    if (!Number.isSafeInteger(maxNativeInstances) || maxNativeInstances < 1 || maxNativeInstances > 4 || resources.length === 0 || resources.length > maxNativeInstances || new Set(resources.map(resource => resource.id)).size !== resources.length || resources.some(resource => this.regions.has(resource.id))) throw new GeneralImageRegionAdmissionError();
    const { record: capacity, victims } = this.admissionCapacity(resources.length, reservation, new Set(resources.flatMap(resource => resource.parentIds)));
    const admitted: GeneralImageRegionResource[] = [];
    const previousSequence = this.sequence; const previousBytes = this.alphaBytes; const inserted: string[] = [];
    try { for (const resource of resources) {
      if (resource.taskId !== this.taskId || resource.intentEpoch !== this.intentEpoch || resource.sourceAssetId !== (current?'CURRENT':this.source.id) || resource.sourceSha256 !== (current?.sourceSha256??this.sourceSha256) || resource.width !== this.source.width || resource.height !== this.source.height || !ID.test(resource.id)) throw new GeneralImageRegionAdmissionError();
      const alpha = decodeGeneralImageBytes(resource.alpha8Base64, this.protectedAlpha.length);
      if (!alpha) throw new GeneralImageRegionAdmissionError();
      if (alpha.some(value => value !== 0 && value !== 255)) throw new GeneralImageRegionAdmissionError();
      if (resource.maskSha256 !== hash(alpha)) throw new GeneralImageRegionAdmissionError();
      const parent = resource.parentIds.length === 1 ? this.regions.get(resource.parentIds[0]!) : undefined;
      if(resource.parentIds.length>1) throw new GeneralImageRegionAdmissionError();
      if(resource.parentIds.length===1&&(!parent||!this.matchesInput(parent,input))) throw new GeneralImageRegionAdmissionError('unknown-region');
      const refinementDepth = parent ? parent.refinementDepth + 1 : 0;
      const refinementRootId = parent ? parent.refinementRootId : resource.id;
      if (refinementDepth > GENERAL_IMAGE_REGION_LIMITS.maxRefinementsPerRegion) throw new GeneralImageRegionAdmissionError('refinement-limit');
      const raw = new Uint8Array(alpha);
      let covered = 0;
      for (const value of raw) if (value > 0) covered += 1;
      const measuredBounds = bounds(raw, this.source.width, this.source.height);
      if (!measuredBounds) throw new GeneralImageRegionAdmissionError('empty-region');
      const { alpha8Base64: _alpha8Base64, ...metadata } = resource;
      const reference: GeneralImageRegionReference = {
        ...metadata,
        maskSha256: hash(raw),
        bounds: measuredBounds,
        coverage: covered / raw.length,
        version: ++this.sequence,
      };
      this.store(reference.id, { reference, alpha: raw, refinementDepth, refinementRootId, input:input??null }, capacity); inserted.push(reference.id);
      admitted.push({ ...reference, alpha8Base64: Buffer.from(raw).toString('base64') });
    }
    if (admitted.length !== resources.length) throw new GeneralImageRegionAdmissionError('empty-region');
    this.evict(victims); this.consumeCapacity(capacity, admitted.length);
    return admitted;
    } catch (error) {
      for (const id of inserted) { this.regions.delete(id); this.lastUse.delete(id); }
      this.sequence = previousSequence; this.alphaBytes = previousBytes;
      throw error;
    }
  }

  derive(request: Extract<GeneralImageRegionOperation, { kind: 'derive' }>, reservation?: GeneralImageTaskRegionCapacityReservation,input?:WorkingInputAcceptedRasterWitness): GeneralImageRegionResource {
    const operation = parseGeneralImageRegionOperation(request);
    if (this.intentEpoch === null || operation?.kind !== 'derive') throw new GeneralImageRegionAdmissionError();
    const parents = operation.regionIds.map(id => this.region(id,input));
    if (parents.some(parent => parent === undefined)) throw new GeneralImageRegionAdmissionError('unknown-region');
    // Deterministic overlay-text masks already carry their measured halo/drop-shadow dilation; double-dilating can push past focus-crop anchor margins.
    if (operation.operation === 'dilate' && parents[0]!.reference.alreadyGrown === true) {
      throw new GeneralImageRegionAdmissionError('already-grown');
    }
    const { record: capacity, victims } = this.admissionCapacity(1, reservation, new Set(operation.regionIds));
    const source = parents[0]!.alpha;
    let derived: Uint8Array<ArrayBufferLike> = source.slice();
    if (operation.operation === 'invert') for (let index = 0; index < derived.length; index += 1) derived[index] = 255 - derived[index]!;
    if (operation.operation === 'dilate' || operation.operation === 'erode') derived = morph(derived, this.source.width, this.source.height, operation.radiusPx ?? 1, operation.operation === 'dilate');
    if (operation.operation === 'union' || operation.operation === 'intersect' || operation.operation === 'subtract') for (const parent of parents.slice(1)) derived = combine(derived, parent!.alpha, operation.operation);
    const regionBounds = bounds(derived, this.source.width, this.source.height);
    if (!regionBounds) throw new GeneralImageRegionAdmissionError('empty-region');
    let covered = 0; for (const value of derived) if (value > 0) covered += 1;
    let version = this.sequence + 1;
    while (this.regions.has(`region_${version}`)) version += 1;
    const id = `region_${version}`;
    const preserveAlreadyGrown = (operation.operation === 'union' || operation.operation === 'intersect' || operation.operation === 'subtract')
      && parents.some(parent => parent!.reference.alreadyGrown === true);
    const reference: GeneralImageRegionReference = { id, taskId: this.taskId, intentEpoch: this.intentEpoch, sourceAssetId: parents[0]!.reference.sourceAssetId, sourceSha256: parents[0]!.reference.sourceSha256, maskSha256: hash(derived), width: this.source.width, height: this.source.height, provenance: 'derived', modelId: 'derived', checkpointSha256: null, version, bounds: regionBounds, coverage: covered / derived.length, score: null, scoreKind: null, parentIds: operation.regionIds, overlayPreviewId: null, ...(preserveAlreadyGrown ? { alreadyGrown: true as const } : {}) };
    this.sequence = version;
    this.evict(victims);
    this.store(id, { reference, alpha: derived, refinementDepth: 0, refinementRootId: parents[0]!.refinementRootId, input:input??null }, capacity); this.consumeCapacity(capacity, 1);
    return { ...reference, alpha8Base64: Buffer.from(derived).toString('base64') };
  }

  /** Updates a stored region's mask in place (e.g. final-step person subtraction) without consuming extra region capacity. */
  replaceRegionAlpha(id: string, alpha: Uint8Array, input?: WorkingInputAcceptedRasterWitness): GeneralImageRegionResource {
    const existing = this.region(id, input);
    if (!existing || alpha.length !== this.protectedAlpha.length || alpha.some(value => value !== 0 && value !== 255)) {
      throw new GeneralImageRegionAdmissionError();
    }
    const measuredBounds = bounds(alpha, this.source.width, this.source.height);
    if (!measuredBounds) throw new GeneralImageRegionAdmissionError('empty-region');
    const nextAlpha = new Uint8Array(alpha);
    let covered = 0;
    for (const value of nextAlpha) if (value > 0) covered += 1;
    const reference: GeneralImageRegionReference = {
      ...existing.reference,
      maskSha256: hash(nextAlpha),
      bounds: measuredBounds,
      coverage: covered / nextAlpha.length,
    };
    const updated: StoredRegion = { ...existing, reference, alpha: nextAlpha };
    const holder = this.holders.get(existing);
    if (holder) this.holders.set(updated, holder);
    existing.alpha.fill(0);
    this.regions.set(id, updated);
    this.lastUse.set(id, ++this.clock);
    return { ...reference, alpha8Base64: Buffer.from(nextAlpha).toString('base64') };
  }

  /** Removes a stored region when final-step subtraction leaves zero editable pixels. */
  removeRegion(id: string): void {
    const existing = this.regions.get(id);
    if (!existing) return;
    this.alphaBytes -= existing.alpha.byteLength;
    existing.alpha.fill(0);
    this.regions.delete(id);
    this.lastUse.delete(id);
    if (![...this.regions.values()].some(other => other.refinementRootId === existing.refinementRootId)) {
      this.refinementReservations.delete(existing.refinementRootId);
    }
  }
}

export interface GeneralImageRegionChainAdmission {
  readonly proposal: GeneralImageRegionChainProposal;
  executed: boolean;
  targetRegionId: string | null;
}

export function regionChainAllowsImage(chain: GeneralImageRegionChainAdmission | undefined, request: GeneralImageServiceRequest): boolean {
  if (!chain) return true;
  const edit = chain.proposal.edit;
  return chain.executed && chain.targetRegionId !== null && request.targetRegionId === chain.targetRegionId
    && edit !== null && 'prompt' in edit && request.prompt === edit.prompt && !request.method && !request.workingInput && !request.repairInput
    && !request.reference && !request.collectionBinding && !request.targetRects;
}

export async function executeGeneralImageRegionChain(
  proposal: GeneralImageRegionChainProposal,
  registry: GeneralImageTaskRegionRegistry,
  dispatch: (operation: GeneralImageRegionOperation) => Promise<GeneralImageRegionResult | null>,
  signal: AbortSignal,
): Promise<GeneralImageRegionChainResult> {
  const results = new Map<string, GeneralImageRegionResource>();
  const evicted = new Set<string>();
  const facts: string[] = [];
  let attemptedSteps = 0;
  let targetRegionId: string | null = null;
  const resolveId = (stepId: string) => results.get(stepId)!.id;
  try {
    for (const step of proposal.steps) {
      signal.throwIfAborted();
      const operation = step.operation;
      const resolved = operation.kind === 'refine' ? { ...operation, regionId: resolveId(operation.regionId) }
        : operation.kind === 'derive' ? { ...operation, regionIds: operation.regionIds.map(resolveId) } : operation;
      attemptedSteps += 1;
      if (resolved.kind === 'derive' && resolved.operation === 'dilate') {
        const targetParentId = resolved.regionIds[0]!;
        if (registry.reference(targetParentId)?.alreadyGrown === true) {
          facts.push(`${step.id} was refused because ${targetParentId} is an already-grown overlay-text mask carrying its measured halo; use ${targetParentId} directly without dilating it again.`);
          break;
        }
      }
      const result = await dispatch(resolved).catch(() => null);
      signal.throwIfAborted();
      for (const id of result?.evictedRegionIds ?? []) evicted.add(id);
      const entries = result?.regions ?? [];
      const allInstancesUnion = entries.find(region => region.provenance === 'model' && region.detectionUnion?.basis === 'all-instances') ?? null;
      const measured = entries.map(region => `${region.id} coverage ${region.coverage.toFixed(4)}, ${region.scoreKind ?? 'score'} ${region.score?.toFixed(4) ?? 'unavailable'}${region.provenance === 'model' && region.unreliable ? ' (unreliable mask)' : ''}`);
      const bounds = `coverage [${step.minCoverage}, ${step.maxCoverage}]${step.minScore === null ? '' : `, ${step.scoreKind} >= ${step.minScore}`}`;
      const matches = result
        ? `${result.outcome.matchedCount} matches${allInstancesUnion ? ` (combined into all-instances union ${allInstancesUnion.id})` : result.outcome.hasMore ? ' (additional masks omitted)' : ''}`
        : 'region unavailable';
      facts.push(`${step.id} returned ${matches}. ${measured.length ? `${measured.join('. ')}. ` : ''}Required ${bounds}.`);
      // A text result with multiple individual instances is ambiguous unless the worker already returned a combined all-instances union mask.
      if (!result || result.outcome.kind === 'instances' && !allInstancesUnion && (result.outcome.matchedCount !== 1 || result.outcome.hasMore)) break;
      const candidatePool = result.outcome.kind === 'instances' && allInstancesUnion ? [allInstancesUnion] : entries;
      const selected = candidatePool.filter(region => registry.reference(region.id) !== null
        && region.coverage >= step.minCoverage && region.coverage <= step.maxCoverage
        && (region.provenance === 'derived' || !region.unreliable)
        && region.scoreKind === step.scoreKind && (step.minScore === null || region.score !== null && region.score >= step.minScore))
        .reduce<GeneralImageRegionResource | null>((best, region) => !best || (region.score ?? 0) > (best.score ?? 0) ? region : best, null);
      if (!selected) break;
      registry.pinRegion(selected.id);
      results.set(step.id, selected);
    }
    const edit = proposal.edit;
    if (edit && results.size === proposal.steps.length) {
      const id = resolveId(edit.stepId);
      if (registry.getEffectiveMask(id)?.some(value => value > 0)) targetRegionId = id;
      else facts.push(`${edit.stepId} has no editable pixels inside the original permission mask.`);
    }
    const stopped = results.size < proposal.steps.length || proposal.edit && targetRegionId === null;
    const feedback = `${stopped ? 'Region chain stopped. Re-plan from these measurements or use an individual region operation.' : 'Region chain completed.'} ${facts.join(' ')}`;
    return { attemptedSteps, regions: [...results.values()], evictedRegionIds: [...evicted], targetRegionId, feedback };
  } finally {
    for (const region of results.values()) registry.releaseRegion(region.id);
  }
}
