import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS,
  GENERAL_IMAGE_VERIFICATION_MAX_REGIONS,
  GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE,
  generalImageVerificationMaxCropPairs,
  type GeneralImageVerificationScope,
} from './criticCoverageKernel';
import { GENERAL_IMAGE_MAX_OPERATIONS, isGeneralImageOperationKind, type GeneralImageOperationKind } from './operationRegistry';
import type { Primitive } from './layerProgramTypes';
import {
  GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT, type GeneralImageModelRequest, type GeneralImagePreview, type GeneralImageProposal,
} from './types';

/** Maps legacy bounded-verification check ids to the unified six-primitive D4 review vocabulary. */
export function mapVerificationCheckToPrimitive(checkId: string): Primitive {
  switch (checkId) {
    case 'badge-removed':
    case 'text-removed':
    case 'surface-mark-removed':
    case 'background-replaced':
      return 'edit-effect';
    case 'background-clean':
    case 'edge-integration':
    case 'surface-reconstructed':
      return 'seam';
    case 'locker-unchanged':
    case 'product-faithful':
    case 'hardware-and-labels':
    case 'hardware-preserved':
    case 'people-room-preserved':
    case 'people-and-product-intact':
    case 'background-preserved':
    case 'outside-unchanged':
    case 'surrounding-detail-preserved':
    case 'geometry-faithful':
    case 'product-fidelity':
    case 'no-invented-detail':
      return 'protected-detail';
    case 'finish':
    case 'glass-plausibility':
    case 'interior-realism':
    case 'lighting-match':
    case 'floor-shadow':
    case 'sharpness':
      return 'surface';
    case 'target-dimensions':
    case 'framing':
      return 'composition';
    default:
      return 'intent';
  }
}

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

export function generalImageVerificationProposalAllowed(
  proposal: GeneralImageProposal,
  request: Pick<GeneralImageModelRequest, 'goal' | 'userDirections' | 'verification'>,
): boolean {
  if (!request.verification) return proposal.kind !== 'verification';
  if (proposal.kind !== 'verification') return false;
  const expected = generalImageVerificationRubric(request);
  const checks = parseGeneralImageVerificationChecks(proposal.checks);
  const alternatives = request.verification.alternateOperations;
  return checks !== null && checks.length === expected.length
    && checks.every(check => expected.some(({ id }) => id === check.id)
      && (check.alternateOperation === null || alternatives.includes(check.alternateOperation)));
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

export type GeneralImageVerifierCalibration = Readonly<Record<string, Readonly<{ matched: number; consensus: number }>>>;

export const GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL = 'gpt-6.2-sol';
export const GENERAL_IMAGE_VERIFIER_CALIBRATION: GeneralImageVerifierCalibration = Object.freeze({
  'badge/badge-removed': { matched: 22, consensus: 22 },
  'badge/locker-unchanged': { matched: 24, consensus: 24 },
  'badge+framing/product-faithful': { matched: 47, consensus: 48 },
  'glass/people-room-preserved': { matched: 29, consensus: 29 },
  'overlay/product-faithful': { matched: 29, consensus: 29 },
});

export function generalImageVerificationScopeKey(_goal: string, _userDirections: readonly string[]): string {
  return 'general';
}

export function generalImageVerificationFindings(
  checks: readonly GeneralImageVerificationCheck[], scope: string, calibration = GENERAL_IMAGE_VERIFIER_CALIBRATION,
) {
  const gating: GeneralImageVerificationCheck[] = [];
  const advisory: GeneralImageVerificationCheck[] = [];
  for (const check of checks) {
    const key = `${scope}/${check.id}`;
    const proof = Object.hasOwn(calibration, key) ? calibration[key] : undefined;
    (proof && proof.consensus >= GENERAL_IMAGE_VERIFIER_MIN_CONSENSUS && proof.matched <= proof.consensus
      && proof.matched / proof.consensus >= GENERAL_IMAGE_VERIFIER_AGREEMENT ? gating : advisory).push(check);
  }
  return { gating, advisory };
}

/** True when at least one check in this verification request is calibrated to gate Ready or repair. */
export function generalImageVerificationScopeHasGatingCheck(
  request: Pick<GeneralImageModelRequest, 'goal' | 'userDirections' | 'verification'>,
  scope: string,
  calibration = GENERAL_IMAGE_VERIFIER_CALIBRATION,
): boolean {
  return generalImageVerificationRubric(request).some(({ id }) => {
    const key = `${scope}/${id}`;
    const proof = Object.hasOwn(calibration, key) ? calibration[key] : undefined;
    return proof !== undefined && proof.consensus >= GENERAL_IMAGE_VERIFIER_MIN_CONSENSUS
      && proof.matched <= proof.consensus && proof.matched / proof.consensus >= GENERAL_IMAGE_VERIFIER_AGREEMENT;
  });
}

export function reconcileBoundedVerification(
  verdict: Extract<GeneralImageProposal, { kind: 'critique' }>, issues: readonly string[],
): Extract<GeneralImageProposal, { kind: 'critique' }> {
  if (issues.length === 0) return verdict;
  const { uncertainReason: _uncertainReason, ...review } = verdict;
  return {
    ...review,
    ...(verdict.verdict === 'accept' || verdict.verdict === 'uncertain'
      ? { verdict: 'revise' as const, summary: issues[0]!, metRequirementIds: [] } : {}),
    issues: [...new Set([...verdict.issues, ...issues])],
  };
}

export interface GeneralImageSingleTurnReviewResult {
  readonly critique: Extract<GeneralImageProposal, { kind: 'critique' }>;
  readonly checks: readonly GeneralImageVerificationCheck[];
  readonly notes: readonly string[];
  readonly gatingIssues: readonly string[];
  readonly fastFailed: boolean;
  readonly advisoryOnly: boolean;
}

function formatVerificationIssue(check: GeneralImageVerificationCheck): string {
  if (!check.defect) return check.observation;
  const { x, y, width, height } = check.defect;
  const pct = (value: number) => `${Math.round(value * 100)}%`;
  return `${check.observation} (defect box x ${pct(x)}–${pct(x + width)}, y ${pct(y)}–${pct(y + height)})`;
}

/**
 * Synthesizes a single-turn review critique from deterministic host checks plus one visual verification turn.
 * Measured failures and calibrated gating failures drive revise; uncalibrated advisory failures withhold Ready as
 * keepable advice without triggering uncalibrated repair gates; Ready requires every check to pass.
 */
export function synthesizeSingleTurnVerificationCritique(input: Readonly<{
  measuredChecks: readonly GeneralImageVerificationCheck[];
  modelChecks: readonly GeneralImageVerificationCheck[];
  scope: string;
  visualRequirementIds: readonly string[];
  calibration?: GeneralImageVerifierCalibration;
  findings?: ReturnType<typeof generalImageVerificationFindings>;
}>): GeneralImageSingleTurnReviewResult {
  const { measuredChecks, modelChecks, scope, visualRequirementIds, calibration } = input;
  const measuredFails = measuredChecks.filter(check => check.result === 'fail');
  const allChecks = Object.freeze([...measuredChecks, ...modelChecks]);
  const preservationChecks = Object.freeze(allChecks.map(({ id, result, observation }) => Object.freeze({ id, result, observation })));

  if (measuredFails.length > 0) {
    const gatingIssues = Object.freeze([...new Set(measuredFails.map(formatVerificationIssue))]);
    return Object.freeze({
      fastFailed: true,
      advisoryOnly: false,
      checks: allChecks,
      notes: Object.freeze([]),
      gatingIssues,
      critique: Object.freeze({
        kind: 'critique' as const,
        verdict: 'revise' as const,
        summary: measuredFails[0]!.observation,
        issues: gatingIssues,
        metRequirementIds: Object.freeze([]),
        unmetRequirementIds: Object.freeze([...visualRequirementIds]),
        preservationChecks,
      }),
    });
  }

  const findings = input.findings ?? generalImageVerificationFindings(modelChecks, scope, calibration);
  const gatingFails = findings.gating.filter(check => check.result === 'fail');
  const gatingUnclear = findings.gating.filter(check => check.result === 'unclear');
  const advisoryNonPass = findings.advisory.filter(check => check.result !== 'pass');
  const notes = Object.freeze([...new Set([
    ...advisoryNonPass.map(formatVerificationIssue),
    ...gatingUnclear.map(formatVerificationIssue),
  ])]);
  const gatingIssues = Object.freeze([...new Set(gatingFails.map(formatVerificationIssue))]);

  if (gatingFails.length > 0) {
    return Object.freeze({
      fastFailed: false,
      advisoryOnly: false,
      checks: allChecks,
      notes,
      gatingIssues,
      critique: Object.freeze({
        kind: 'critique' as const,
        verdict: 'revise' as const,
        summary: gatingFails[0]!.observation,
        issues: gatingIssues,
        metRequirementIds: Object.freeze([]),
        unmetRequirementIds: Object.freeze([...visualRequirementIds]),
        preservationChecks,
      }),
    });
  }

  if (gatingUnclear.length > 0 || advisoryNonPass.length > 0) {
    const first = gatingUnclear[0] ?? advisoryNonPass[0]!;
    return Object.freeze({
      fastFailed: false,
      advisoryOnly: gatingUnclear.length === 0,
      checks: allChecks,
      notes,
      gatingIssues: Object.freeze([]),
      critique: Object.freeze({
        kind: 'critique' as const,
        verdict: 'uncertain' as const,
        uncertainReason: 'insufficient-evidence' as const,
        summary: first.observation,
        issues: notes,
        metRequirementIds: Object.freeze([]),
        unmetRequirementIds: Object.freeze([...visualRequirementIds]),
        preservationChecks,
      }),
    });
  }

  const summary = allChecks[0]?.observation ?? 'Verified against every open check.';
  return Object.freeze({
    fastFailed: false,
    advisoryOnly: false,
    checks: allChecks,
    notes: Object.freeze([]),
    gatingIssues: Object.freeze([]),
    critique: Object.freeze({
      kind: 'critique' as const,
      verdict: 'accept' as const,
      summary,
      issues: Object.freeze([]),
      metRequirementIds: Object.freeze([...visualRequirementIds]),
      unmetRequirementIds: Object.freeze([]),
      preservationChecks,
    }),
  });
}
