/**
 * Local, human-authored regions for a spatial cleanup. This module deliberately
 * has no provider, runtime, Jobs, or React dependency: it only turns reviewed
 * rectangle geometry into the mask contract consumed by the cleanup authority.
 */
import {
  createSpatialCleanupMaskDescriptorV1,
  type SpatialCleanupMaskDescriptorV1,
} from '@/lib/automation/spatial/spatialCleanup';
import type { LocalSpatialReviewLoadFailureCode } from '@/lib/automation/spatial/localSpatialReview';
import { LOCAL_REGION_CLEANUP_MAX_REGIONS } from '@/lib/automation/spatial/localRegionCountBound';

export const LOCAL_REGION_CLEANUP_BASIS_POINTS = 10_000;
/** Declared in `lib/automation/spatial/localRegionCountBound.ts`; re-exported for the region workspace. */
export { LOCAL_REGION_CLEANUP_MAX_REGIONS };

/** Closed, human-selected local treatments. This value is never provider authored. */
export type LocalRegionTreatment = 'content-aware-fill' | 'opaque-cover' | 'regional-gaussian-blur';
export const LOCAL_REGION_TREATMENT_SELECTION_REQUIRED = 'Choose a local treatment before previewing.';
export const LOCAL_REGION_TREATMENT_NO_REGIONS_REQUIRED = 'Mark at least one local region before previewing.';
export const LOCAL_REGION_TREATMENT_COVERAGE_LIMIT = 'Reduce coverage below 50% before previewing, or clear the authored regions and start again.';
export const LOCAL_REGION_TREATMENT_ACTION_UNAVAILABLE = 'Local treatment is unavailable until the editor is ready.';
export const LOCAL_REGION_TREATMENT_BUSY = 'Wait for the current local operation to finish before previewing.';
/** Fixed guidance; coordinate text is intentionally never echoed into this safety message. */
export const LOCAL_REGION_TREATMENT_COORDINATES_UNCOMMITTED = 'Commit or correct every coordinate field before previewing.';
export const LOCAL_REGION_LOAD_PERMISSION_DENIED = 'Local read permission was denied. Retry Load Source Locally or Skip this photo.';
export const LOCAL_REGION_LOAD_SOURCE_UNAVAILABLE = 'This Source is unavailable. Relink or re-add it, then retry Load Source Locally or Skip this photo.';
export const LOCAL_REGION_LOAD_UNKNOWN = 'The local Source could not be loaded. Review the Source and try again.';

/** Maps only closed local-source failure codes to path-free recovery copy. */
export function localRegionCleanupLoadFailureMessage(code: LocalSpatialReviewLoadFailureCode): string {
  if (code === 'permission-denied') return LOCAL_REGION_LOAD_PERMISSION_DENIED;
  if (code === 'source-unavailable') return LOCAL_REGION_LOAD_SOURCE_UNAVAILABLE;
  return LOCAL_REGION_LOAD_UNKNOWN;
}

/** Returns the one human-readable reason a preview button must remain disabled. */
export function localRegionTreatmentPreviewBlocker(input: {
  busy: boolean;
  coveragePercent: number;
  hasUncommittedCoordinateDraft: boolean;
  hasActions: boolean;
  regionCount: number;
  treatment: LocalRegionTreatment | null;
}): string | null {
  if (input.busy) return LOCAL_REGION_TREATMENT_BUSY;
  if (!input.hasActions) return LOCAL_REGION_TREATMENT_ACTION_UNAVAILABLE;
  if (input.hasUncommittedCoordinateDraft) return LOCAL_REGION_TREATMENT_COORDINATES_UNCOMMITTED;
  if (!input.treatment) return LOCAL_REGION_TREATMENT_SELECTION_REQUIRED;
  if (input.regionCount < 1) return LOCAL_REGION_TREATMENT_NO_REGIONS_REQUIRED;
  if (input.coveragePercent > 50) return LOCAL_REGION_TREATMENT_COVERAGE_LIMIT;
  return null;
}

export type LocalRegionCleanupTargetStatus =
  | 'needs-permission'
  | 'needs-region'
  | 'ready-for-preview'
  | 'previewing'
  | 'review-ready'
  | 'approved'
  | 'downloaded'
  | 'skipped'
  | 'error';

export interface LocalRegionCleanupRect {
  id: string;
  leftBp: number;
  topBp: number;
  rightBp: number;
  bottomBp: number;
}

/**
 * Memory-only, non-authoritative copy candidate captured after a confirmed
 * local download. It intentionally contains geometry and display metadata
 * only—never source bytes, handles, witnesses, digests, masks, or receipts.
 */
export interface LastApprovedLocalRegionDraft {
  regions: readonly LocalRegionCleanupRect[];
  sourceHeight: number;
  sourceTitle: string;
  sourceWidth: number;
  treatment: LocalRegionTreatment;
}

export interface LocalRegionCleanupTarget<T = unknown> {
  id: string;
  status: LocalRegionCleanupTargetStatus;
  value: T;
}

export interface LocalRegionCleanupTargetSummary {
  approved: number;
  downloaded: number;
  error: number;
  needsPermission: number;
  needsRegion: number;
  readyForPreview: number;
  reviewReady: number;
  skipped: number;
  total: number;
  previewing: number;
}

export interface LocalRegionCleanupRasterMask {
  alpha8: Uint8Array;
  height: number;
  selectedPixelCount: number;
  width: number;
}

export interface PreparedLocalRegionCleanupMask {
  descriptor: SpatialCleanupMaskDescriptorV1;
  raster: LocalRegionCleanupRasterMask;
}

type Plain = Record<string, unknown>;
const regionId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const statuses: ReadonlySet<LocalRegionCleanupTargetStatus> = new Set([
  'needs-permission', 'needs-region', 'ready-for-preview', 'previewing',
  'review-ready', 'approved', 'downloaded', 'skipped', 'error',
]);

function fail(message: string): never { throw new Error(`Invalid local region cleanup: ${message}`); }
function own(object: Plain, key: string): boolean { return Object.prototype.hasOwnProperty.call(object, key); }
function strictObject(value: unknown, keys: readonly string[]): Plain {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('expected plain object');
  const prototype = Object.getPrototypeOf(value);
  if ((prototype !== Object.prototype && prototype !== null) || Object.getOwnPropertySymbols(value).length) fail('object shape');
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (!keys.includes(key) || !('value' in descriptor) || descriptor.get || descriptor.set) fail(`key ${key}`);
  }
  if (Object.keys(value).length !== keys.length || keys.some((key) => !own(value as Plain, key))) fail('object shape');
  return value as Plain;
}
function integer(value: unknown, label: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) fail(label);
  return value;
}
function freeze<T>(value: T): T { return Object.freeze(value); }

/**
 * Snapshots an ordinary packed array from its data-property descriptors only.
 * In particular, no indexed property is read until accessor, sparse, symbol,
 * custom-property, and prototype checks have all passed.
 */
function strictRegionArray(value: unknown): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || Object.getOwnPropertySymbols(value).length) fail('region array shape');
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  const descriptorLength = lengthDescriptor?.value;
  if (typeof descriptorLength !== 'number' || !Number.isSafeInteger(descriptorLength)
    || descriptorLength < 0 || descriptorLength > LOCAL_REGION_CLEANUP_MAX_REGIONS) fail('region count');
  const length = descriptorLength;
  const expected = new Set<string>(['length']);
  for (let index = 0; index < length; index += 1) expected.add(String(index));
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (!expected.has(key) || !('value' in descriptor) || descriptor.get || descriptor.set) fail('region array shape');
  }
  const snapshot: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = descriptors[String(index)];
    if (!descriptor || !('value' in descriptor) || descriptor.get || descriptor.set) fail('sparse regions');
    snapshot.push(descriptor.value);
  }
  return snapshot;
}

/** Strictly parses a single document-upright, top-left/right-down half-open rectangle. */
export function parseLocalRegionCleanupRect(value: unknown): LocalRegionCleanupRect {
  const object = strictObject(value, ['id', 'leftBp', 'topBp', 'rightBp', 'bottomBp']);
  const id = typeof object.id === 'string' && regionId.test(object.id) ? object.id : fail('region id');
  const leftBp = integer(object.leftBp, 'leftBp', 0, LOCAL_REGION_CLEANUP_BASIS_POINTS);
  const topBp = integer(object.topBp, 'topBp', 0, LOCAL_REGION_CLEANUP_BASIS_POINTS);
  const rightBp = integer(object.rightBp, 'rightBp', 0, LOCAL_REGION_CLEANUP_BASIS_POINTS);
  const bottomBp = integer(object.bottomBp, 'bottomBp', 0, LOCAL_REGION_CLEANUP_BASIS_POINTS);
  if (leftBp >= rightBp || topBp >= bottomBp) fail('empty region');
  return freeze({ id, leftBp, topBp, rightBp, bottomBp });
}

/** Parses a closed set of at most eight reviewed regions without reordering it. */
export function parseLocalRegionCleanupRegions(value: unknown): readonly LocalRegionCleanupRect[] {
  const parsed = strictRegionArray(value).map(parseLocalRegionCleanupRect);
  const ids = new Set<string>();
  for (let index = 0; index < parsed.length; index += 1) {
    const region = parsed[index]!;
    if (ids.has(region.id)) fail('duplicate region id');
    ids.add(region.id);
  }
  return freeze(parsed.slice());
}

function localRegionCleanupCoverageRatio(regions: readonly LocalRegionCleanupRect[]): number {
  const xEdges = Array.from(new Set(regions.flatMap((region) => [region.leftBp, region.rightBp]))).sort((a, b) => a - b);
  let area = 0;
  for (let index = 0; index + 1 < xEdges.length; index += 1) {
    const left = xEdges[index]!, right = xEdges[index + 1]!;
    const intervals = regions.filter((region) => region.leftBp < right && region.rightBp > left)
      .map((region) => [region.topBp, region.bottomBp] as const).sort(([a], [b]) => a - b);
    let coveredTop = -1, coveredBottom = -1;
    for (const [top, bottom] of intervals) {
      if (top > coveredBottom) {
        if (coveredBottom >= 0) area += (right - left) * (coveredBottom - coveredTop);
        coveredTop = top; coveredBottom = bottom;
      } else coveredBottom = Math.max(coveredBottom, bottom);
    }
    if (coveredBottom >= 0) area += (right - left) * (coveredBottom - coveredTop);
  }
  return area / (LOCAL_REGION_CLEANUP_BASIS_POINTS * LOCAL_REGION_CLEANUP_BASIS_POINTS);
}

function localRegionTreatment(value: unknown): LocalRegionTreatment {
  if (value === 'content-aware-fill' || value === 'opaque-cover' || value === 'regional-gaussian-blur') return value;
  return fail('treatment');
}

/** Captures only a frozen, path-free copy candidate after a confirmed download. */
export function createLastApprovedLocalRegionDraft(input: unknown): LastApprovedLocalRegionDraft {
  const candidate = strictObject(input, ['regions', 'sourceHeight', 'sourceTitle', 'sourceWidth', 'treatment']);
  const regions = parseLocalRegionCleanupRegions(candidate.regions);
  if (!regions.length || localRegionCleanupCoverageRatio(regions) > 0.5) fail('coverage');
  const sourceWidth = integer(candidate.sourceWidth, 'sourceWidth', 1, 8_192);
  const sourceHeight = integer(candidate.sourceHeight, 'sourceHeight', 1, 8_192);
  if (sourceWidth * sourceHeight > 16 * 1024 * 1024) fail('dimensions');
  if (typeof candidate.sourceTitle !== 'string' || candidate.sourceTitle.length < 1 || candidate.sourceTitle.length > 512) fail('sourceTitle');
  const treatment = localRegionTreatment(candidate.treatment);
  return freeze({
    regions: freeze(regions.map((region) => freeze({ ...region }))),
    sourceHeight,
    sourceTitle: candidate.sourceTitle,
    sourceWidth,
    treatment,
  });
}

/**
 * Converts a remembered percentage draft into fresh, deterministic local IDs.
 * This validates the new source dimensions and its raster before returning any
 * draft, but does not select a treatment or authorize a preview.
 */
export function reuseLastApprovedLocalRegionDraft(value: unknown, currentSourceWidth: unknown, currentSourceHeight: unknown): readonly LocalRegionCleanupRect[] {
  const draft = strictObject(value, ['regions', 'sourceHeight', 'sourceTitle', 'sourceWidth', 'treatment']);
  // Reparse every field before copying it, including metadata that is only shown
  // to the person, so forged/mutable data cannot become an editable region.
  createLastApprovedLocalRegionDraft({
    regions: draft.regions,
    sourceHeight: draft.sourceHeight,
    sourceTitle: draft.sourceTitle,
    sourceWidth: draft.sourceWidth,
    treatment: draft.treatment,
  });
  const sourceRegions = parseLocalRegionCleanupRegions(draft.regions);
  const reIdentified = parseLocalRegionCleanupRegions(sourceRegions.map((region, index) => ({ ...region, id: `region-${index + 1}` })));
  if (localRegionCleanupCoverageRatio(reIdentified) > 0.5) fail('coverage');
  // The raster is deliberately temporary. It proves current-source dimensions,
  // allocation limits, and the exact coverage after percentage geometry rounds
  // to target pixels, without storing mask bytes in the draft.
  const raster = rasterizeLocalRegionCleanupMask(reIdentified, currentSourceWidth, currentSourceHeight);
  const pixelCount = raster.width * raster.height;
  if (raster.selectedPixelCount === pixelCount) fail('full frame');
  if (raster.selectedPixelCount / pixelCount > 0.5) fail('coverage');
  return freeze(reIdentified.map((region) => freeze({ ...region })));
}

/** A centered 25% starting region; callers may supply a stable external ID. */
export function createDefaultLocalRegionCleanupRegion(id = 'region-1'): LocalRegionCleanupRect {
  return parseLocalRegionCleanupRect({ id, leftBp: 3750, topBp: 3750, rightBp: 6250, bottomBp: 6250 });
}

function nextRegionId(regions: readonly LocalRegionCleanupRect[]): string {
  const ids = new Set(regions.map((region) => region.id));
  for (let number = 1; number <= LOCAL_REGION_CLEANUP_MAX_REGIONS + 1; number += 1) {
    const id = `region-${number}`;
    if (!ids.has(id)) return id;
  }
  return fail('region id space');
}

/** Adds a validated region immutably, assigning the first unused deterministic ID when omitted. */
export function addLocalRegionCleanupRegion(
  regionsValue: unknown,
  regionValue: Omit<LocalRegionCleanupRect, 'id'> & { id?: string } = createDefaultLocalRegionCleanupRegion(),
): readonly LocalRegionCleanupRect[] {
  const regions = parseLocalRegionCleanupRegions(regionsValue);
  if (regions.length >= LOCAL_REGION_CLEANUP_MAX_REGIONS) fail('region count');
  if (!regionValue || typeof regionValue !== 'object' || Array.isArray(regionValue)) fail('expected plain object');
  const candidate = regionValue as Plain;
  const keys = Object.keys(candidate);
  if ((keys.length !== 4 && keys.length !== 5) || keys.some((key) => !['id', 'leftBp', 'topBp', 'rightBp', 'bottomBp'].includes(key))
    || Object.getOwnPropertySymbols(candidate).length || (Object.getPrototypeOf(candidate) !== Object.prototype && Object.getPrototypeOf(candidate) !== null)) fail('object shape');
  for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(candidate))) if (!('value' in descriptor) || descriptor.get || descriptor.set) fail('object accessor');
  if (!own(candidate, 'leftBp') || !own(candidate, 'topBp') || !own(candidate, 'rightBp') || !own(candidate, 'bottomBp')) fail('object shape');
  const id = own(candidate, 'id') ? candidate.id : nextRegionId(regions);
  return parseLocalRegionCleanupRegions([...regions, { ...candidate, id }]);
}

/** Replaces one existing stable ID immutably; an update cannot rename the region. */
export function updateLocalRegionCleanupRegion(regionsValue: unknown, id: string, patch: Omit<LocalRegionCleanupRect, 'id'>): readonly LocalRegionCleanupRect[] {
  const regions = parseLocalRegionCleanupRegions(regionsValue);
  if (!regionId.test(id)) fail('region id');
  const existing = regions.find((region) => region.id === id);
  if (!existing) fail('unknown region id');
  const update = strictObject(patch, ['leftBp', 'topBp', 'rightBp', 'bottomBp']);
  return parseLocalRegionCleanupRegions(regions.map((region) => region.id === id ? { id, ...update } : region));
}

export function removeLocalRegionCleanupRegion(regionsValue: unknown, id: string): readonly LocalRegionCleanupRect[] {
  const regions = parseLocalRegionCleanupRegions(regionsValue);
  if (!regionId.test(id)) fail('region id');
  if (!regions.some((region) => region.id === id)) fail('unknown region id');
  return parseLocalRegionCleanupRegions(regions.filter((region) => region.id !== id));
}

function rasterEdge(bp: number, dimension: number, side: 'start' | 'end'): number {
  const raw = side === 'start'
    ? Math.floor((bp * dimension) / LOCAL_REGION_CLEANUP_BASIS_POINTS)
    : Math.ceil((bp * dimension) / LOCAL_REGION_CLEANUP_BASIS_POINTS);
  return Math.min(dimension, Math.max(0, raw));
}

/** Rasterizes the disjoint union using top-left/right-down, half-open pixel bounds. */
export function rasterizeLocalRegionCleanupMask(regionsValue: unknown, widthValue: unknown, heightValue: unknown): LocalRegionCleanupRasterMask {
  const regions = parseLocalRegionCleanupRegions(regionsValue);
  const width = integer(widthValue, 'width', 1, 8_192);
  const height = integer(heightValue, 'height', 1, 8_192);
  if (width * height > 16 * 1024 * 1024) fail('dimensions');
  const alpha8 = new Uint8Array(width * height);
  let selectedPixelCount = 0;
  for (const region of regions) {
    const left = rasterEdge(region.leftBp, width, 'start'), right = rasterEdge(region.rightBp, width, 'end');
    const top = rasterEdge(region.topBp, height, 'start'), bottom = rasterEdge(region.bottomBp, height, 'end');
    if (left >= right || top >= bottom) fail('region rasterizes empty');
    for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) {
      const index = y * width + x;
      if (alpha8[index] === 0) { alpha8[index] = 255; selectedPixelCount += 1; }
    }
  }
  if (!selectedPixelCount) fail('empty region set');
  return freeze({ alpha8, width, height, selectedPixelCount });
}

/** Produces bytes and the canonical authority descriptor from the exact same raster snapshot. */
export async function prepareLocalRegionCleanupMask(regions: unknown, width: unknown, height: unknown): Promise<PreparedLocalRegionCleanupMask> {
  const raster = rasterizeLocalRegionCleanupMask(regions, width, height);
  const alpha8 = new Uint8Array(raster.alpha8);
  const descriptor = await createSpatialCleanupMaskDescriptorV1(alpha8, raster.width, raster.height);
  return freeze({ raster: freeze({ ...raster, alpha8 }), descriptor });
}

export function localRegionCleanupPercentFromBasisPoints(basisPoints: unknown): string {
  const value = integer(basisPoints, 'basisPoints', 0, LOCAL_REGION_CLEANUP_BASIS_POINTS);
  const whole = Math.floor(value / 100);
  const fraction = value % 100;
  return fraction === 0 ? `${whole}%` : `${whole}.${String(fraction).padStart(2, '0').replace(/0$/, '')}%`;
}

/** Parses a keyboard percentage at a deliberate 0.1% resolution without numeric coercion. */
export function localRegionCleanupPercentTextToBasisPoints(value: unknown): number {
  if (typeof value !== 'string') fail('percent text');
  const match = /^(100|[0-9]{1,2})(?:\.([0-9]))?%?$/.exec(value);
  if (!match) fail('percent text');
  const whole = Number(match[1]);
  const tenth = match[2] === undefined ? 0 : Number(match[2]);
  if (whole === 100 && tenth !== 0) fail('percent text');
  return integer((whole * 100) + (tenth * 10), 'percent text', 0, LOCAL_REGION_CLEANUP_BASIS_POINTS);
}

export function localRegionCleanupCoveragePercent(regionsValue: unknown): string {
  const regions = parseLocalRegionCleanupRegions(regionsValue);
  const xEdges = Array.from(new Set(regions.flatMap((region) => [region.leftBp, region.rightBp]))).sort((a, b) => a - b);
  let area = 0;
  for (let index = 0; index + 1 < xEdges.length; index += 1) {
    const left = xEdges[index]!, right = xEdges[index + 1]!;
    const intervals = regions
      .filter((region) => region.leftBp < right && region.rightBp > left)
      .map((region) => [region.topBp, region.bottomBp] as const)
      .sort(([a], [b]) => a - b);
    let coveredTop = -1, coveredBottom = -1;
    for (const [top, bottom] of intervals) {
      if (top > coveredBottom) {
        if (coveredBottom >= 0) area += (right - left) * (coveredBottom - coveredTop);
        coveredTop = top; coveredBottom = bottom;
      } else coveredBottom = Math.max(coveredBottom, bottom);
    }
    if (coveredBottom >= 0) area += (right - left) * (coveredBottom - coveredTop);
  }
  return localRegionCleanupPercentFromBasisPoints(Math.round(area / LOCAL_REGION_CLEANUP_BASIS_POINTS));
}

export function summarizeLocalRegionCleanupTargets<T>(targets: readonly LocalRegionCleanupTarget<T>[]): LocalRegionCleanupTargetSummary {
  const summary: LocalRegionCleanupTargetSummary = { approved: 0, downloaded: 0, error: 0, needsPermission: 0, needsRegion: 0, previewing: 0, readyForPreview: 0, reviewReady: 0, skipped: 0, total: targets.length };
  for (const target of targets) {
    if (!target || typeof target !== 'object' || !statuses.has(target.status)) fail('target status');
    if (target.status === 'needs-permission') summary.needsPermission += 1;
    else if (target.status === 'needs-region') summary.needsRegion += 1;
    else if (target.status === 'ready-for-preview') summary.readyForPreview += 1;
    else if (target.status === 'previewing') summary.previewing += 1;
    else if (target.status === 'review-ready') summary.reviewReady += 1;
    else if (target.status === 'approved') summary.approved += 1;
    else if (target.status === 'downloaded') summary.downloaded += 1;
    else if (target.status === 'skipped') summary.skipped += 1;
    else summary.error += 1;
  }
  return freeze(summary);
}

/** Returns the first unfinished target in the caller's explicit selection order. */
export function nextLocalRegionCleanupTarget<T>(targets: readonly LocalRegionCleanupTarget<T>[]): LocalRegionCleanupTarget<T> | null {
  for (const target of targets) {
    if (!target || typeof target !== 'object' || !statuses.has(target.status)) fail('target status');
    if (target.status !== 'downloaded' && target.status !== 'skipped') return target;
  }
  return null;
}

/** Creates a download-safe, deterministic PNG name without retaining a source path or extension. */
export function localRegionCleanupPngFilename(sourceName: unknown): string {
  if (typeof sourceName !== 'string') fail('source filename');
  const leaf = sourceName.split(/[\\/]/).pop() ?? '';
  const withoutExtension = leaf.replace(/\.[^.]*$/, '');
  const stem = withoutExtension
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/[-_.]+$/g, '').replace(/^[-_.]+/g, '')
    .slice(0, 96);
  return `${stem || 'local-cleanup'}-cleaned.png`;
}

/**
 * Names a reviewed local copy according to its exact treatment without
 * retaining source paths or changing the V1 Content-Aware Fill filename.
 */
export function localRegionTreatmentPngFilename(sourceName: unknown, treatment: LocalRegionTreatment): string {
  if (treatment === 'content-aware-fill') return localRegionCleanupPngFilename(sourceName);
  if (treatment !== 'opaque-cover' && treatment !== 'regional-gaussian-blur') fail('treatment');
  if (typeof sourceName !== 'string') fail('source filename');
  const leaf = sourceName.split(/[\\/]/).pop() ?? '';
  const withoutExtension = leaf.replace(/\.[^.]*$/, '');
  const stem = withoutExtension
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/[-_.]+$/g, '').replace(/^[-_.]+/g, '')
    .slice(0, 96);
  return `${stem || 'local-cleanup'}-${treatment === 'opaque-cover' ? 'covered' : 'blurred'}.png`;
}
