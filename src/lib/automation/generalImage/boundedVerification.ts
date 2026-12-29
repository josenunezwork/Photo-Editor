import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS,
  GENERAL_IMAGE_VERIFICATION_MAX_REGIONS,
  GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE,
  generalImageVerificationMaxCropPairs,
  type GeneralImageVerificationScope,
} from './criticCoverageKernel';
import { GENERAL_IMAGE_MAX_OPERATIONS, isGeneralImageOperationKind, type GeneralImageOperationKind } from './operationRegistry';
import {
  GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT,
  type GeneralImageModelRequest,
  type GeneralImagePreview,
} from './types';

export interface GeneralImagePreservationCheck {
  readonly id: string;
  readonly check: string;
}

export const GENERAL_IMAGE_VERIFICATION_OVERVIEW_CHARACTERS = GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT;
export const GENERAL_IMAGE_VERIFIER_AGREEMENT = 0.85;
export const GENERAL_IMAGE_VERIFIER_MIN_CONSENSUS = 20;
export const GENERAL_IMAGE_VERIFIER_MIN_ADMISSION = 0.95;

export interface GeneralImageVerificationContext {
  readonly scope: GeneralImageVerificationScope;
  readonly alternateOperations: readonly GeneralImageOperationKind[];
  /** Optional open-criterion filter: criteria already decided by host measurement never go to the model. */
  readonly checkIds?: readonly string[];
}

export interface GeneralImageVerificationCheck {
  readonly id: string;
  readonly result: 'pass' | 'fail' | 'unclear';
  readonly observation: string;
  readonly defect: Readonly<{ x: number; y: number; width: number; height: number }> | null;
  readonly alternateOperation: GeneralImageOperationKind | null;
}

const GENERAL_CHECKS: readonly GeneralImagePreservationCheck[] = [
  { id: 'requested-edits', check: 'Compare the visible result to the requested outcome, including the intended strength and coverage of the edit.' },
  { id: 'outside-unchanged', check: 'Look for introduced damage outside the requested change and to anything the person asked to keep.' },
];

export function generalImageVerificationRubric(
  request: Pick<GeneralImageModelRequest, 'goal' | 'userDirections' | 'verification'>,
): readonly GeneralImagePreservationCheck[] {
  const scope = request.verification?.scope;
  if (!scope) return [];
  const scoped = scope === 'all'
    ? GENERAL_CHECKS
    : GENERAL_CHECKS.filter(({ id }) => (id === 'requested-edits') === (scope === 'edit'));
  const filterIds = request.verification?.checkIds;
  if (!filterIds) return scoped;
  if (filterIds.length === 0 || filterIds.some(id => !scoped.some(check => check.id === id))) return [];
  return scoped.filter(({ id }) => filterIds.includes(id));
}

export function parseGeneralImageVerificationContext(value: unknown): GeneralImageVerificationContext | null {
  const row = readExactDataRecord(value, { required: ['scope', 'alternateOperations'], optional: ['checkIds'] });
  if (!row || (row.scope !== 'all' && row.scope !== 'edit' && row.scope !== 'preservation')) return null;
  const operations = readDenseDataArray(row.alternateOperations, GENERAL_IMAGE_MAX_OPERATIONS);
  if (!operations?.every(isGeneralImageOperationKind) || new Set(operations).size !== operations.length) return null;
  let checkIds: readonly string[] | undefined;
  if (row.checkIds !== undefined) {
    const rawIds = readDenseDataArray(row.checkIds, 4);
    if (!rawIds?.length || !rawIds.every(entry => typeof entry === 'string' && /^[a-z][a-z-]{0,39}$/.test(entry))
      || new Set(rawIds).size !== rawIds.length) return null;
    checkIds = rawIds as string[];
  }
  return { scope: row.scope, alternateOperations: operations, ...(checkIds ? { checkIds } : {}) };
}

function defectBox(value: unknown): GeneralImageVerificationCheck['defect'] {
  const raw = readExactDataRecord(value, { required: ['x', 'y', 'width', 'height'] });
  if (!raw) return null;
  const { x, y, width, height } = raw;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number'
    || ![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0
    || x + width > 1 || y + height > 1) return null;
  return { x, y, width, height };
}

export function parseGeneralImageVerificationChecks(value: unknown): readonly GeneralImageVerificationCheck[] | null {
  const rows = readDenseDataArray(value, 4);
  if (!rows?.length) return null;
  const checks: GeneralImageVerificationCheck[] = [];
  for (const input of rows) {
    const row = readExactDataRecord(input, { required: ['id', 'result', 'observation', 'defect', 'alternateOperation'] });
    if (!row || typeof row.id !== 'string' || !/^[a-z][a-z-]{0,39}$/.test(row.id) || checks.some(check => check.id === row.id)
      || (row.result !== 'pass' && row.result !== 'fail' && row.result !== 'unclear')
      || typeof row.observation !== 'string' || !row.observation.trim() || row.observation.length > 400
      || row.alternateOperation !== null && !isGeneralImageOperationKind(row.alternateOperation)) return null;
    const defect = row.defect === null ? null : defectBox(row.defect);
    if (row.defect !== null && !defect || row.result !== 'fail' && (defect !== null || row.alternateOperation !== null)) return null;
    checks.push({ id: row.id, result: row.result, observation: row.observation.trim(), defect, alternateOperation: row.alternateOperation });
  }
  return checks;
}

function overviewMatches(view: GeneralImagePreview, frame: { width: number; height: number }): boolean {
  const scale = Math.min(1, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE / Math.max(frame.width, frame.height));
  return view.width === Math.max(1, Math.round(frame.width * scale))
    && view.height === Math.max(1, Math.round(frame.height * scale));
}

export function generalImageVerificationPreviewsAllowed(
  previews: readonly GeneralImagePreview[], assets: GeneralImageModelRequest['assets'],
): boolean {
  if (previews.length > GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS) return false;
  const source = assets.find(asset => asset.role === 'source');
  if (!source || assets.filter(asset => asset.role === 'source').length !== 1) return false;
  const full = previews.filter(view => !view.crop && view.role !== 'reference');
  const sourceFull = full.find(view => view.role === 'source' && view.assetId === source.id);
  const resultFull = full.find(view => view.role === 'candidate');
  const references = previews.filter(view => view.role === 'reference');
  if (full.length !== 2 || !sourceFull || !resultFull || !overviewMatches(sourceFull, source) || references.length > 1
    || references.some(view => view.crop || !assets.some(asset => asset.role === 'reference' && asset.id === view.assetId && overviewMatches(view, asset)))) return false;
  const crops = previews.filter(view => view.crop);
  const sourceCrops = crops.filter(view => view.role === 'source' && view.assetId === source.id);
  const resultCrops = crops.filter(view => view.role === 'candidate' && view.assetId === resultFull.assetId);
  if (crops.length !== sourceCrops.length + resultCrops.length) return false;
  const regionKey = (crop: NonNullable<GeneralImagePreview['crop']>) =>
    `${crop.x}/${crop.y}/${crop.width}/${crop.height}/${crop.sourceWidth}/${crop.sourceHeight}`;
  const resultRegions = new Set(resultCrops.map(view => regionKey(view.crop!)));
  if (resultRegions.size !== resultCrops.length) return false;
  // Cross-grid drafts (e.g. framing/upscale) cannot pair identical (x, y) coordinates across source and candidate;
  // admit candidate-only native detail crops when every candidate crop's native grid differs from the source grid.
  if (sourceCrops.length === 0 && resultCrops.length > 0) {
    const firstCrop = resultCrops[0]!.crop!;
    const crossGrid = firstCrop.sourceWidth !== source.width || firstCrop.sourceHeight !== source.height;
    return crossGrid
      && resultCrops.length <= GENERAL_IMAGE_VERIFICATION_MAX_REGIONS
      && resultCrops.every(({ crop }) => crop !== undefined && crop.zoom === undefined
        && crop.sourceWidth === firstCrop.sourceWidth && crop.sourceHeight === firstCrop.sourceHeight
        && overviewMatches(resultFull, { width: crop.sourceWidth, height: crop.sourceHeight }));
  }
  const maxPairs = generalImageVerificationMaxCropPairs(references.length > 0);
  if (sourceCrops.length !== resultCrops.length || sourceCrops.length > maxPairs) return false;
  return sourceCrops.every(({ crop }) => crop?.zoom === undefined
    && crop?.sourceWidth === source.width && crop.sourceHeight === source.height && resultRegions.delete(regionKey(crop)))
    && resultCrops.every(({ crop }) => crop?.zoom === undefined && overviewMatches(resultFull, { width: crop!.sourceWidth, height: crop!.sourceHeight }));
}

export const GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL = 'gpt-6.2-sol';
