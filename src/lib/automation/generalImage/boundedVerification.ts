import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE, GENERAL_IMAGE_VERIFICATION_REGIONS_PER_CALL,
  type GeneralImageVerificationScope,
} from './criticCoverageKernel';
import { GENERAL_IMAGE_MAX_OPERATIONS, isGeneralImageOperationKind, type GeneralImageOperationKind } from './operationRegistry';
import { generalImagePreservationRubric, isGeneralImageEditCheck, type GeneralImagePreservationCheck } from './preservationRubric';
import { requestContract } from './requestContract';
import {
  GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT, type GeneralImageModelRequest, type GeneralImagePreview, type GeneralImageProposal,
} from './types';

export const GENERAL_IMAGE_VERIFICATION_OVERVIEW_CHARACTERS = GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT;
export const GENERAL_IMAGE_VERIFIER_AGREEMENT = 0.85;
export const GENERAL_IMAGE_VERIFIER_MIN_CONSENSUS = 20;
export const GENERAL_IMAGE_VERIFIER_MIN_ADMISSION = 0.95;

export interface GeneralImageVerificationContext {
  readonly scope: GeneralImageVerificationScope;
  readonly alternateOperations: readonly GeneralImageOperationKind[];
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
  const requested = generalImagePreservationRubric(requestContract(request.goal, request.userDirections));
  const rubric = requested.length ? requested : GENERAL_CHECKS;
  return scope === 'all' ? rubric : rubric.filter(({ id }) => isGeneralImageEditCheck(id) === (scope === 'edit'));
}

export function parseGeneralImageVerificationContext(value: unknown): GeneralImageVerificationContext | null {
  const row = readExactDataRecord(value, { required: ['scope', 'alternateOperations'] });
  if (!row || (row.scope !== 'all' && row.scope !== 'edit' && row.scope !== 'preservation')) return null;
  const operations = readDenseDataArray(row.alternateOperations, GENERAL_IMAGE_MAX_OPERATIONS);
  if (!operations?.every(isGeneralImageOperationKind) || new Set(operations).size !== operations.length) return null;
  return { scope: row.scope, alternateOperations: operations };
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
  if (sourceCrops.length !== resultCrops.length || crops.length !== sourceCrops.length + resultCrops.length
    || sourceCrops.length > GENERAL_IMAGE_VERIFICATION_REGIONS_PER_CALL) return false;
  const regionKey = (crop: NonNullable<GeneralImagePreview['crop']>) =>
    `${crop.x}/${crop.y}/${crop.width}/${crop.height}/${crop.sourceWidth}/${crop.sourceHeight}`;
  const resultRegions = new Set(resultCrops.map(view => regionKey(view.crop!)));
  return resultRegions.size === resultCrops.length && sourceCrops.every(({ crop }) => crop?.zoom === undefined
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

export function generalImageVerificationScopeKey(goal: string, userDirections: readonly string[]): string {
  return [...requestContract(goal, userDirections).families].sort().join('+') || 'general';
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
