import { buildLocalMethodMarkEvidence, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { runLocalMethod, type LocalMethodRunOptions, type LocalMethodResult, type LocalMethodReviewDraft, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { methodSampleWitness, type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { methodJobJson } from './projectMethodPlan';
import { measureProjectMethodTiming } from './projectMethodTiming';

export type ProjectMethodSkip = { readonly kind: 'skip'; readonly reason: string; readonly failureJson?: string };
export type ProjectMethodMarkError = { readonly kind: 'mark-error'; readonly error: string };
export type PreparedProjectMethodItem = ProjectMethodSkip | ProjectMethodMarkError
  | { readonly kind: 'passed'; readonly result: Extract<LocalMethodResult, { status: 'checks-passed' }> | LocalMethodReviewDraft };

export function formatMarkCheckError(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const cleaned = raw
    .replace(/[\r\n\t]+/gu, ' ')
    .replace(/\b(?:Bearer|Basic)\s+\S+/giu, '[redacted]')
    .replace(/data:[^,\s]+,\S+/giu, '[redacted]')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!cleaned) return 'Unexpected error';
  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}…` : cleaned;
}

export async function prepareProjectMethodItem(input: {
  readonly source: LocalMethodSource;
  readonly expected: MethodSampleWitness;
  readonly definition: GeneralImageMethodDefinition;
  readonly parameters: Readonly<Record<string, number | boolean | string>>;
  readonly markSet: BrandMarkSet | null;
  readonly subjectEvidence?: (source: LocalMethodSource) => Promise<LocalMethodSource['evidence']>;
  readonly assertActive: () => void;
  readonly runOptions?: LocalMethodRunOptions;
  readonly reviewDraft?: boolean;
}): Promise<PreparedProjectMethodItem> {
  const { source, expected, definition, parameters, markSet, subjectEvidence, assertActive, runOptions } = input;
  assertActive();
  const witness = await measureProjectMethodTiming('prepare.source-witness', () => methodSampleWitness(expected.id, source));
  if (!witness || methodJobJson(witness) !== methodJobJson(expected)) return { kind: 'skip', reason: COPY.staleSource };
  let markEvidence: LocalMethodSource['markEvidence'];
  if (markSet) {
    try {
      markEvidence = await measureProjectMethodTiming('prepare.mark-evidence',
        () => buildLocalMethodMarkEvidence(source, markSet, witness.pixelDigest));
    } catch (error) {
      assertActive();
      return { kind: 'mark-error', error: formatMarkCheckError(error) };
    }
    if (!markEvidence || markEvidence.pixelDigest !== witness.pixelDigest
      || markEvidence.width !== source.width || markEvidence.height !== source.height) {
      return { kind: 'mark-error', error: 'stale-mark-evidence' };
    }
  }
  assertActive();
  const sourceWithMark = markEvidence ? { ...source, markEvidence } : source;
  const evidence = await measureProjectMethodTiming('prepare.subject-evidence',
    async () => subjectEvidence?.(sourceWithMark).catch(() => undefined));
  assertActive();
  const preparedSource = evidence ? { ...sourceWithMark, evidence } : sourceWithMark;
  const result = await measureProjectMethodTiming('prepare.local-method', () => input.reviewDraft
    ? runLocalMethod(definition, preparedSource, parameters, undefined, runOptions, 'review')
    : runLocalMethod(definition, preparedSource, parameters, undefined, runOptions));
  if (result.status !== 'needs-check') return { kind: 'passed', result };
  const markFailure = result.receipt.failures.find(failure => failure === 'stale-mark-evidence' || failure === 'invalid-mark-evidence');
  if (markFailure) return { kind: 'mark-error', error: markFailure };
  const reason = result.receipt.capabilityVerdicts?.find(verdict => !verdict.pass)?.name
    ?? result.receipt.failedCapability?.name ?? COPY.failedChecks;
  return { kind: 'skip', reason, failureJson: methodJobJson(result.receipt) };
}
