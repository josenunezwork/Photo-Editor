/**
 * One stored row per result and stage, written once: what the result was made from, how it was made, and what each
 * measurement said about it. `mayJoinSetKeep` is the one rule for which results "Keep N" may sweep up.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import type { ProjectAdjustmentOutcome } from '@/lib/automation/project/context/projectInference';
import { MAX_RECORD_REPLACEMENT_EPOCH } from './photoIdentity';
import { isProjectKeyParts, isRecordCount, isRecordHash, isRecordText, isRecordTime } from './recordPrimitives';
import {
  blocksKeep, decodeAppliedFixList, decodeResultBasis, isAdjustmentOutcome, type AppliedFixRefV1, type ResultBasisV1, type StaleCause,
} from './resultBasis';
import { DEFECT_CLASSES, decodeVerifierList, readinessOf, type DefectClass, type VerifierResultV1, type VerifierStage } from './verifierResult';

export const RESULT_CLASSES = ['computed', 'computed-with-taught-step', 'generated', 'by-hand', 'external'] as const;
export type ResultClass = typeof RESULT_CLASSES[number];
export type ResultMadeBy = 'device' | 'engine' | 'person' | 'command-line';

export const MAX_ACTED_STEPS = 16;
/** What a taught step changed may join the set Keep only after this many counted spot checks of its results, with none of its results turned down. */
export const TAUGHT_STEP_MIN_CLEAN_LOOKS = 20;

/** A taught step that changed this result's pixels; a step that only checked the photo, or a mask that removed nothing, is not listed. */
export interface ActedStepV1 {
  readonly stepId: string;
  readonly stepDigest: Sha256Hex | null;
}

export interface ResultEvidenceV1 {
  readonly v: 1;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly refId: string;
  /** A look result reuses its candidate id, `method:<jobId>:<ordinal>`. */
  readonly resultId: string;
  readonly stage: VerifierStage;
  readonly jobId: string | null;
  readonly ordinal: number | null;
  readonly resultClass: ResultClass;
  readonly madeBy: ResultMadeBy;
  readonly replacementEpoch: number;
  readonly basis: ResultBasisV1 | null;
  readonly basisDigest: Sha256Hex | null;
  readonly intentDigest: Sha256Hex | null;
  readonly sourceRasterDigest: Sha256Hex | null;
  /** SHA-256 of the result picture. Null when no picture was made. */
  readonly outputDigest: Sha256Hex | null;
  readonly maskDigest: Sha256Hex | null;
  /** How the subject was found, at most 64 code units. */
  readonly subjectRoute: string | null;
  /** Which on-device runtime made the subject mask, at most 200 code units. */
  readonly runtimeKey: string | null;
  readonly override: ProjectAdjustmentOutcome | null;
  readonly appliedFixes: readonly AppliedFixRefV1[];
  readonly actedSteps: readonly ActedStepV1[];
  readonly verifiers: readonly VerifierResultV1[];
  /** `notCheckedOf(verifiers)` at write time. */
  readonly notChecked: readonly DefectClass[];
  readonly catalogueDigest: Sha256Hex;
  readonly writtenAt: number;
}

const CLASSES: ReadonlySet<string> = new Set(RESULT_CLASSES);
const MADE_BY: Readonly<Record<ResultClass, ResultMadeBy>> = {
  computed: 'device', 'computed-with-taught-step': 'device', generated: 'engine', 'by-hand': 'person', external: 'command-line',
};
const KNOWN_DEFECTS: ReadonlySet<string> = new Set(DEFECT_CLASSES);
const isNullableHash = (value: unknown): value is Sha256Hex | null => value === null || isRecordHash(value);
const isNullableText = (value: unknown, max: number): value is string | null => value === null || isRecordText(value, max);

function decodeActedSteps(value: unknown): readonly ActedStepV1[] | null {
  const list = readDenseDataArray(value, MAX_ACTED_STEPS);
  if (!list) return null;
  const out: ActedStepV1[] = [];
  for (const raw of Array.from(list)) {
    const r = readExactDataRecord(raw, { required: ['stepId', 'stepDigest'] });
    if (!r || !isRecordText(r.stepId) || !isNullableHash(r.stepDigest)) return null;
    out.push({ stepId: r.stepId, stepDigest: r.stepDigest });
  }
  return out;
}

function decodeNotChecked(value: unknown): readonly DefectClass[] | null {
  const list = readDenseDataArray(value, DEFECT_CLASSES.length);
  if (!list) return null;
  const out: DefectClass[] = [];
  for (const c of Array.from(list)) {
    if (typeof c !== 'string' || !KNOWN_DEFECTS.has(c) || out.includes(c as DefectClass)) return null;
    out.push(c as DefectClass);
  }
  return out;
}

const EVIDENCE_KEYS = [
  'v', 'projectId', 'projectCreatedAt', 'refId', 'resultId', 'stage', 'jobId', 'ordinal', 'resultClass', 'madeBy',
  'replacementEpoch', 'basis', 'basisDigest', 'intentDigest', 'sourceRasterDigest', 'outputDigest', 'maskDigest',
  'subjectRoute', 'runtimeKey', 'override', 'appliedFixes', 'actedSteps', 'verifiers', 'notChecked', 'catalogueDigest', 'writtenAt',
] as const;

export function decodeResultEvidence(value: unknown): ResultEvidenceV1 | null {
  const r = readExactDataRecord(value, { required: EVIDENCE_KEYS });
  if (!r || r.v !== 1 || !isProjectKeyParts(r.projectId, r.projectCreatedAt) || !isRecordText(r.refId, 256) || !isRecordText(r.resultId)
    || (r.stage !== 'draft' && r.stage !== 'full-size') || !isNullableText(r.jobId, 600) || (r.ordinal !== null && !isRecordCount(r.ordinal))
    || typeof r.resultClass !== 'string' || !CLASSES.has(r.resultClass) || !isRecordCount(r.replacementEpoch, MAX_RECORD_REPLACEMENT_EPOCH)
    || !isNullableHash(r.basisDigest) || !isNullableHash(r.intentDigest) || !isNullableHash(r.sourceRasterDigest)
    || !isNullableHash(r.outputDigest) || !isNullableHash(r.maskDigest) || !isNullableText(r.subjectRoute, 64)
    || !isNullableText(r.runtimeKey, 200) || (r.override !== null && !isAdjustmentOutcome(r.override))
    || !isRecordHash(r.catalogueDigest) || !isRecordTime(r.writtenAt)) return null;
  const resultClass = r.resultClass as ResultClass;
  if (r.madeBy !== MADE_BY[resultClass]) return null;
  const basis = r.basis === null ? null : decodeResultBasis(r.basis);
  const appliedFixes = decodeAppliedFixList(r.appliedFixes);
  const actedSteps = decodeActedSteps(r.actedSteps);
  const verifiers = decodeVerifierList(r.verifiers);
  const notChecked = decodeNotChecked(r.notChecked);
  if ((r.basis !== null && !basis) || !appliedFixes || !actedSteps || !verifiers || !notChecked) return null;
  const computed = resultClass === 'computed' || resultClass === 'computed-with-taught-step';
  if (computed) {
    if (!basis || r.basisDigest === null || r.intentDigest === null || r.jobId === null || r.ordinal === null) return null;
    if (resultClass === 'computed' ? actedSteps.length !== 0 : actedSteps.length < 1) return null;
  } else if (basis !== null || r.basisDigest !== null || r.intentDigest !== null) return null;
  if (basis) {
    const { place, parts } = basis;
    if (place.projectId !== r.projectId || place.projectCreatedAt !== r.projectCreatedAt || place.refId !== r.refId
      || place.replacementEpoch !== r.replacementEpoch || parts.override !== r.override
      || parts.source.sourceRasterDigest !== r.sourceRasterDigest || parts.fixes.length !== appliedFixes.length
      || parts.fixes.some((fix, i) => fix.id !== appliedFixes[i]!.id || fix.actionDigest !== appliedFixes[i]!.actionDigest)) return null;
  }
  if (r.stage === 'full-size' && verifiers.some(v => v.status === 'deferred')) return null;
  return {
    v: 1, projectId: r.projectId as string, projectCreatedAt: r.projectCreatedAt as number, refId: r.refId, resultId: r.resultId,
    stage: r.stage, jobId: r.jobId, ordinal: r.ordinal as number | null, resultClass, madeBy: MADE_BY[resultClass],
    replacementEpoch: r.replacementEpoch, basis, basisDigest: r.basisDigest, intentDigest: r.intentDigest,
    sourceRasterDigest: r.sourceRasterDigest, outputDigest: r.outputDigest, maskDigest: r.maskDigest, subjectRoute: r.subjectRoute,
    runtimeKey: r.runtimeKey, override: r.override as ProjectAdjustmentOutcome | null, appliedFixes, actedSteps, verifiers, notChecked,
    catalogueDigest: r.catalogueDigest, writtenAt: r.writtenAt,
  };
}

/** Per acted step, keyed `${stepId}:${stepDigest}`: its counted spot checks, and the results of it the person turned down, spot-checked or not. */
export type SampleLooksByStep = ReadonlyMap<string, { readonly looked: number; readonly changed: number }>;

/**
 * How many more clean spot checks each of a result's taught steps needs before "Keep N" may take it, by the same key:
 * empty when every step has earned it. Null when no number of them would do: a step with no digest, or one with a
 * result the person turned down.
 */
export function spotChecksLeft(steps: readonly ActedStepV1[], looksByStep: SampleLooksByStep): ReadonlyMap<string, number> | null {
  const left = new Map<string, number>();
  for (const step of steps) {
    if (step.stepDigest === null) return null;
    const key = `${step.stepId}:${step.stepDigest}`;
    const looks = looksByStep.get(key);
    if (looks && looks.changed > 0) return null;
    const more = TAUGHT_STEP_MIN_CLEAN_LOOKS - (looks?.looked ?? 0);
    if (more > 0) left.set(key, more);
  }
  return left;
}

/** Whether a result may be swept up by "Keep N". A 'draft' may join: Keep itself measures at full size and refuses what fails. */
export function mayJoinSetKeep(evidence: ResultEvidenceV1, facts: {
  readonly setAside: boolean;
  readonly stale: StaleCause | null;
  readonly sampleLooksByStep: SampleLooksByStep;
}): boolean {
  if (facts.setAside || blocksKeep(facts.stale)) return false;
  if (readinessOf(evidence.verifiers) === 'needs-you') return false;
  switch (evidence.resultClass) {
    case 'computed': return true;
    case 'computed-with-taught-step':
      return spotChecksLeft(evidence.actedSteps, facts.sampleLooksByStep)?.size === 0;
    case 'generated': case 'by-hand': case 'external': return false;
  }
}
