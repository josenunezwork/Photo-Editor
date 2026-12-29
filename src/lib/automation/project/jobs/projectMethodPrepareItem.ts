import { buildLocalMethodMarkEvidence, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { runLocalMethod, type LocalMethodRunOptions, type LocalMethodResult, type LocalMethodReviewDraft, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { methodSampleWitness, type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryDocumentFolderSource } from '@/lib/library/types';
import { projectPhotoExceedsEditableLimit } from '@/lib/library/projectSnapshotLimits';
import type { PhotoContextInput } from '@/lib/automation/project/context/photoContext';
import { photoSceneClass } from '@/lib/automation/project/context/photoSceneClass';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { methodJobJson } from './projectMethodPlan';
import { sameProjectMethodFolderWitness } from './projectMethodSourceReader';
import { measureProjectMethodTiming } from './projectMethodTiming';

export type ProjectMethodSkip = { readonly kind: 'skip'; readonly reason: string; readonly failureJson?: string };
/** `picture` is what the Look drew before it held the photo, when it got that far. */
export type HeldProjectMethodItem = ProjectMethodSkip & { readonly picture?: LocalMethodReviewDraft['candidate']['preview'] };
export type ProjectMethodMarkError = { readonly kind: 'mark-error'; readonly error: string };
export type PreparedProjectMethodItem = HeldProjectMethodItem | ProjectMethodMarkError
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
  /** The desktop folder link `source` was read through: its lastModified is the read time, so size, bytes and pixels decide. */
  readonly folder?: LibraryDocumentFolderSource;
  readonly definition: GeneralImageMethodDefinition;
  readonly parameters: Readonly<Record<string, number | boolean | string>>;
  readonly markSet: BrandMarkSet | null;
  readonly subjectEvidence?: (source: LocalMethodSource) => Promise<LocalMethodSource['evidence']>;
  readonly assertActive: () => void;
  readonly runOptions?: LocalMethodRunOptions;
  readonly reviewDraft?: boolean;
  /**
   * Shadow context (read-only): receives the plain values `buildPhotoContext` needs, beside the result, for a held
   * photo, and the native size alone (no hold reason) for a released one. Only the scene class (a fixed sample of the
   * source pixels) is measured anew, and only when this is set; none of it is part of the result, so the result is
   * unchanged; a throwing callback is ignored. The worker sends it beside the result only when its run asked for it.
   */
  readonly onPhotoContext?: (context: PhotoContextInput) => void;
}): Promise<PreparedProjectMethodItem> {
  const { expected, folder, definition, parameters, markSet, subjectEvidence, assertActive, runOptions } = input;
  // The result must carry the run's frozen revision: candidate validation compares the whole witness. The check below
  // still reads `input.source`, so a changed file is held before this copy is used.
  const source = folder ? { ...input.source, revision: expected.revision } : input.source;
  // After the result is settled: the scene class is measured here and passed to the callback alone.
  const report = (context: PhotoContextInput) => {
    if (!input.onPhotoContext) return;
    try {
      const scene = photoSceneClass(source.rgba, source.width, source.height);
      input.onPhotoContext(scene ? { ...context, scene } : context);
    } catch { /* Shadow only: the result never depends on it. */ }
  };
  assertActive();
  const witness = await measureProjectMethodTiming('prepare.source-witness', () => methodSampleWitness(expected.id, input.source));
  if (!witness || !(folder ? sameProjectMethodFolderWitness(expected, witness, folder, folder)
    : methodJobJson(witness) === methodJobJson(expected))) {
    report({ nativeWidth: source.width, nativeHeight: source.height, holdReason: COPY.staleSource });
    return { kind: 'skip', reason: COPY.staleSource };
  }
  if (definition.schema === 'general-image-method-v6') {
    const profile = definition.artifact.targetProfile;
    const hasShadow = profile.shadow === 'keep' || profile.shadow === 'add';
    if (projectPhotoExceedsEditableLimit(source, profile, hasShadow)) {
      report({ nativeWidth: source.width, nativeHeight: source.height, holdReason: 'source-resource-limit' });
      return { kind: 'skip', reason: COPY.originalTooLarge, failureJson: methodJobJson({ failures: ['source-resource-limit'] }) };
    }
  }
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
  if (result.status !== 'needs-check') {
    // A released photo: no hold reason, so its scene class is what the shadow scene log keys on.
    report({ nativeWidth: source.width, nativeHeight: source.height });
    return { kind: 'passed', result };
  }
  const markFailure = result.receipt.failures.find(failure => failure === 'stale-mark-evidence' || failure === 'invalid-mark-evidence');
  if (markFailure) return { kind: 'mark-error', error: markFailure };
  const reason = result.receipt.capabilityVerdicts?.find(verdict => !verdict.pass)?.name
    ?? result.receipt.failedCapability?.name ?? COPY.failedChecks;
  if (input.onPhotoContext) {
    // The hold reason as the run's own row reports it (`failures[0]`, then the capability code), as the context reader does.
    const { receipt } = result;
    report({
      nativeWidth: source.width, nativeHeight: source.height,
      ...(receipt.enlargementLimit !== undefined ? { enlargementLimit: receipt.enlargementLimit } : {}),
      ...(evidence?.route !== undefined ? { evidenceRoute: evidence.route } : {}),
      ...(evidence?.refusalReason !== undefined ? { refusalReason: evidence.refusalReason } : {}),
      ...(evidence?.confidence !== undefined ? { confidence: evidence.confidence } : {}),
      ...(markSet ? { markEvidence: markEvidence !== undefined } : {}),
      holdReason: receipt.failures[0] ?? receipt.failedCapability?.code ?? reason,
    });
  }
  return { kind: 'skip', reason, failureJson: methodJobJson(result.receipt), ...(result.draft ? { picture: result.draft.preview } : {}) };
}

/** `prepareProjectMethodItem`, and with `captureContext` the context it reported for the photo (null if none). */
export async function prepareProjectMethodItemWithContext(input: Omit<Parameters<typeof prepareProjectMethodItem>[0], 'onPhotoContext'>,
  captureContext: boolean): Promise<{ readonly prepared: PreparedProjectMethodItem; readonly context: PhotoContextInput | null }> {
  let context = null as PhotoContextInput | null;
  const prepared = await prepareProjectMethodItem(captureContext ? { ...input, onPhotoContext: reported => { context = reported; } } : input);
  return { prepared, context };
}
