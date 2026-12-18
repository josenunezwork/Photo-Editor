/**
 * Turns one stored look receipt into one evidence row (ADR draft-ps-m1-recorder). Pure: no storage, and the receipt
 * and the look's checks are read through structural shapes, so nothing is imported from a file under the look digest
 * guard. A measurement the receipt does not carry is left out, never written as a pass.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { ProjectAdjustmentOutcome } from '@/lib/automation/project/context/projectInference';
import type { SourceWitnessKeyV1 } from './photoIdentity';
import { isRecordHash, isRecordText, type ProjectKeyV1 } from './recordPrimitives';
import {
  basisDigestOf, intentDigestOf, type BasisCodeV1, type BasisLookV1, type BasisSetInputsV1, type ResultBasisV1,
} from './resultBasis';
import { MAX_ACTED_STEPS, type ActedStepV1, type ResultEvidenceV1 } from './resultEvidence';
import {
  MAX_VERIFIERS, VERIFIER_CATALOGUE, catalogueDigestOf, decodeVerifierResult, notCheckedOf, verifierFromLocalCheck,
  type LocalCheckLike, type VerifierResultV1, type VerifierStage, type VerifierUnit,
} from './verifierResult';

/** The parts of a look receipt (`LocalMethodReceipt`) this adapter reads. Every optional field may be absent on older rows. */
export interface LookReceiptLike {
  readonly checks: readonly LocalCheckLike[];
  readonly failures: readonly string[];
  readonly appliedCapabilities?: readonly { readonly capabilityId: string }[];
  readonly outputPixelDigest?: string;
  readonly maskDigest?: string;
  readonly subject?: { readonly route?: string };
  readonly logoRemoval?: { readonly cornerResidual: number };
  readonly requiredEnlargement?: number;
  readonly enlargementLimit?: number;
  readonly specksDropped?: number;
}

type NumberBinding = number | { readonly parameter: string };
/** The parts of a look's check (`GeneralImageMethodRecipeCheck`) this adapter reads. */
export interface LookCheckLike {
  readonly metric: string;
  readonly revision: string;
  readonly digest: string;
  readonly tolerance?: NumberBinding;
  readonly maximum?: NumberBinding;
}

/** What the result was made from, apart from its place. The recorder reads these from the run. */
export interface LookBasisFactsV1 {
  readonly source: SourceWitnessKeyV1;
  readonly look: BasisLookV1;
  readonly override: ProjectAdjustmentOutcome | null;
  readonly setInputs: BasisSetInputsV1;
  readonly code: BasisCodeV1;
}

export interface LookEvidenceInput {
  readonly project: ProjectKeyV1;
  readonly refId: string;
  readonly jobId: string;
  readonly ordinal: number;
  readonly stage: VerifierStage;
  readonly receipt: LookReceiptLike;
  readonly checks: readonly LookCheckLike[];
  /** The run's resolved look parameters, for checks whose limit is a parameter. A limit that cannot be resolved is unknown. */
  readonly parameters?: Readonly<Record<string, unknown>> | null;
  readonly basis: LookBasisFactsV1;
  readonly replacementEpoch: number;
  readonly writtenAt: number;
}

/** The candidate id a look result has in the jobs database. */
export const lookResultId = (jobId: string, ordinal: number): string => `method:${jobId}:${ordinal}`;

/** A look's parameters with every unset one filled from its declared default, as the runner resolves them. */
export function resolveLookParameters(
  declared: readonly { readonly name: string; readonly default: unknown }[], given: Readonly<Record<string, unknown>> | null | undefined,
): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const parameter of declared) out[parameter.name] = given && Object.hasOwn(given, parameter.name) ? given[parameter.name] : parameter.default;
  return out;
}

const UNIT_OF: ReadonlyMap<string, VerifierUnit> = new Map(VERIFIER_CATALOGUE.map(e => [e.id, e.unit]));
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const hashOrNull = (value: unknown): Sha256Hex | null => (isRecordHash(value) ? value : null);

/** The limit the runner compared with: `maximum`, else `tolerance`, else 0, as `readLocalMethodCheck` does. Null when unknown. */
function declaredLimit(check: LookCheckLike | undefined, parameters: Readonly<Record<string, unknown>> | null | undefined): number | null {
  if (!check) return null;
  const binding: NumberBinding = check.maximum ?? check.tolerance ?? 0;
  if (typeof binding === 'number') return isFiniteNumber(binding) ? binding : null;
  const value = parameters?.[binding.parameter];
  return isFiniteNumber(value) ? value : null;
}

function checkVerifier(local: LocalCheckLike, input: LookEvidenceInput): VerifierResultV1 {
  const look = input.checks.find(c => c.metric === local.metric);
  const unit = UNIT_OF.get(local.metric) ?? 'fraction';
  // A full-size row has no later stage to defer to: a check still waiting for one was not measured.
  const check = input.stage === 'full-size' && local.status === 'unavailable' && local.reason === 'full-size-check-at-keep'
    ? { ...local, reason: 'measurement-unavailable' } : local;
  const mapped = verifierFromLocalCheck(check, {
    threshold: declaredLimit(look, input.parameters), revision: look && isRecordText(look.revision, 64) ? look.revision : '1',
    digest: hashOrNull(look?.digest), unit, measuredAt: input.stage, receiptHasFailures: input.receipt.failures.length > 0,
  });
  if (decodeVerifierResult(mapped)) return mapped;
  // The runner's own limit differed from the declared one (a tighter glass limit, say): keep the verdict, drop the number.
  if (check.status === 'fail') return { ...mapped, status: 'fail', value: null, limit: null, reason: check.reason ?? 'outside-method-threshold' };
  return { ...mapped, status: 'noted', limit: null, reason: null };
}

function guard(id: string, value: number, limit: number | null, required: boolean, stage: VerifierStage, failReason: string): VerifierResultV1 {
  const base = { id, revision: '1', digest: null, role: 'guard' as const, required, unit: UNIT_OF.get(id)!, measuredAt: stage, source: 'measured' as const };
  if (limit === null) return { ...base, status: 'noted', value, limit: null, reason: null };
  return value <= limit
    ? { ...base, status: 'pass', value, limit: { min: null, max: limit }, reason: null }
    : { ...base, status: 'fail', value, limit: { min: null, max: limit }, reason: failReason };
}

/** Guards the receipt carries a number for. A guard it does not carry is absent: not measured, never a pass. */
function guardVerifiers(receipt: LookReceiptLike, stage: VerifierStage): VerifierResultV1[] {
  const out: VerifierResultV1[] = [];
  const residual = receipt.logoRemoval?.cornerResidual;
  if (isFiniteNumber(residual)) out.push(guard('logo-residual', residual, null, false, stage, ''));
  if (isFiniteNumber(receipt.requiredEnlargement) && isFiniteNumber(receipt.enlargementLimit)) {
    out.push(guard('enlargement', receipt.requiredEnlargement, receipt.enlargementLimit, true, stage, 'source-enlargement-required'));
  }
  if (isFiniteNumber(receipt.specksDropped)) out.push(guard('specks-dropped', receipt.specksDropped, null, false, stage, ''));
  return out;
}

function actedStepsOf(receipt: LookReceiptLike): ActedStepV1[] {
  const ids = [...new Set((receipt.appliedCapabilities ?? []).map(c => c.capabilityId).filter(id => isRecordText(id)))];
  // No step digest yet: a null digest keeps a taught step out of "Keep N" until one is recorded.
  return ids.slice(0, MAX_ACTED_STEPS).map(stepId => ({ stepId, stepDigest: null }));
}

/** Builds the evidence row for one look result at one stage. The caller writes it with `writeResultEvidence`. */
export async function lookEvidenceFrom(input: LookEvidenceInput): Promise<ResultEvidenceV1> {
  const { project, refId, receipt, stage, basis: facts } = input;
  const seen = new Set<string>();
  const verifiers: VerifierResultV1[] = [];
  for (const v of [...receipt.checks.map(c => checkVerifier(c, input)), ...guardVerifiers(receipt, stage)]) {
    if (seen.has(v.id) || verifiers.length >= MAX_VERIFIERS) continue;
    seen.add(v.id);
    verifiers.push(v);
  }
  const actedSteps = actedStepsOf(receipt);
  const resultClass = actedSteps.length > 0 ? 'computed-with-taught-step' as const : 'computed' as const;
  // Built as fresh literals: the digest refuses an object that appears twice.
  const basis: ResultBasisV1 = {
    v: 1,
    place: { projectId: project.projectId, projectCreatedAt: project.projectCreatedAt, refId, replacementEpoch: input.replacementEpoch },
    parts: {
      source: { ...facts.source, head: { ...facts.source.head } }, look: { ...facts.look }, override: facts.override, fixes: [],
      setInputs: { ...facts.setInputs }, code: { ...facts.code },
    },
  };
  const [basisDigest, intentDigest, catalogueDigest] = await Promise.all([
    basisDigestOf(basis), intentDigestOf(basis.parts), catalogueDigestOf(VERIFIER_CATALOGUE),
  ]);
  const route = receipt.subject?.route;
  return {
    v: 1, projectId: project.projectId, projectCreatedAt: project.projectCreatedAt, refId, resultId: lookResultId(input.jobId, input.ordinal),
    stage, jobId: input.jobId, ordinal: input.ordinal, resultClass, madeBy: 'device', replacementEpoch: input.replacementEpoch,
    basis, basisDigest, intentDigest, sourceRasterDigest: facts.source.sourceRasterDigest,
    outputDigest: hashOrNull(receipt.outputPixelDigest), maskDigest: hashOrNull(receipt.maskDigest),
    subjectRoute: isRecordText(route, 64) ? route : null, runtimeKey: null, override: facts.override, appliedFixes: [],
    actedSteps, verifiers, notChecked: notCheckedOf(verifiers), catalogueDigest, writtenAt: input.writtenAt,
  };
}
