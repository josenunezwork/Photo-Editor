import { captureSourceFileContentWitness, type SourceFileWitness } from '@/lib/automation/core/sourceFileWitness';
import { materializeProjectDocuments, type AutomationRuntime } from '@/lib/automation/recipe/runtime';
import { fingerprintAdaptiveGoalEnvelopeV1, parseAdaptiveGoalEnvelopeV1, type AdaptiveGoalEnvelopeV1 } from './goalEnvelope';
import { resolveAdaptiveGoalEnvelope, verifyAdaptiveGoalEnvelope, type AdaptiveMeasurementReceipt } from './adaptiveResolver';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

/**
 * Disposable, local evidence for an Adaptive Batch Treatment.  The public
 * result is deliberately only a display projection; the approval capability
 * is retained in a private WeakMap below and cannot be reconstructed from it.
 */
export interface AdaptiveCanaryResult {
  readonly documentRefId: string;
  readonly before: Readonly<Record<string, number>>;
  readonly after: Readonly<Record<string, number>>;
  readonly decision: Awaited<ReturnType<typeof resolveAdaptiveGoalEnvelope>>;
  readonly verification: Awaited<ReturnType<typeof verifyAdaptiveGoalEnvelope>>;
  readonly fingerprint: string;
  readonly previewDigest: string;
  /** In-memory only UI evidence. Never included in recipes, jobs, or approval DTOs. */
  readonly beforePreviewDataUrl: string;
  readonly afterPreviewDataUrl: string;
  readonly outputRecipe: Readonly<{ format: 'png'; scale: 1; transparency: true; suffix: '-adaptive' }>;
}

interface ExactCanaryBinding {
  readonly project: LibraryProject;
  readonly source: LibraryDocumentRef;
  readonly projectUpdatedAt: number;
  readonly envelope: AdaptiveGoalEnvelopeV1;
  readonly envelopeJson: string;
  readonly fingerprint: string;
  readonly before: AdaptiveMeasurementReceipt;
  readonly sourceWitness: SourceFileWitness | null;
  readonly decision: AdaptiveCanaryResult['decision'];
  readonly verification: AdaptiveCanaryResult['verification'];
  readonly decisionJson: string;
  readonly verificationJson: string;
  readonly previewDigest: string;
  readonly beforePreviewDigest: string;
  readonly afterPreviewDigest: string;
  readonly beforePreviewDataUrl: string;
  readonly afterPreviewDataUrl: string;
  readonly outputRecipe: AdaptiveCanaryResult['outputRecipe'];
  readonly outputRecipeJson: string;
}

const bindings = new WeakMap<object, ExactCanaryBinding>();
const consumed = new WeakSet<object>();

/** A submission is durable only after this private, one-use association. */
interface SubmissionBinding {
  readonly projectId: string;
  readonly projectUpdatedAt: number;
  readonly sourceId: string;
  readonly envelopeFingerprint: string;
  readonly decision: string;
  readonly verification: string;
  readonly beforePreviewDigest: string;
  readonly afterPreviewDigest: string;
  readonly outputRecipe: string;
  readonly selectedTargetRefs: string;
  readonly submission: string;
}

const approvedSubmissions = new WeakMap<object, SubmissionBinding>();

export interface AdaptiveEnvelopeReview {
  readonly envelope: AdaptiveGoalEnvelopeV1;
  readonly fingerprint: string;
  readonly reviewedAt: number;
}

export interface RunAdaptiveCanaryRequest {
  readonly project: LibraryProject;
  readonly documentRefId: string;
  readonly envelope: AdaptiveGoalEnvelopeV1;
  readonly runtime: AutomationRuntime;
  /** Injected solely for tests; normal calls use the local project materializer. */
  readonly materialization?: Parameters<typeof materializeProjectDocuments>[1];
}

/** Produces the closed Project L opacity policy locally.  The digest covers
 * only normalized policy fields, never operator prose, provider output, or
 * image data. */
export async function createAdaptiveOpacityEnvelope(targetCount: number): Promise<AdaptiveGoalEnvelopeV1> {
  const normalized = ['gimpshop/adaptive-opacity-v1', { operation: 'set-layer-opacity', min: 1, max: 9999, metric: 'opacity-basis-points', comparator: 'gte', value: 1, tolerance: 0, maxTargets: Math.min(Math.max(targetCount, 0), 1000), maxMutationsPerTarget: 1, maxSamples: 1 }];
  const bytes = new TextEncoder().encode(JSON.stringify(normalized));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const goalDigest = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return Object.freeze({
    version: 'adaptive-goal-envelope-v1', profileId: 'project-l', goalDigest,
    operations: Object.freeze([Object.freeze({ operation: 'set-layer-opacity', parameterBounds: Object.freeze([Object.freeze({ key: 'opacityBps', min: 1, max: 9_999, unit: 'basis-points' })]) })]),
    requiredPostconditions: Object.freeze([Object.freeze({ metric: 'opacity-basis-points', comparator: 'gte', value: 1, tolerance: 0 })]),
    measurement: Object.freeze({ scope: 'active-layer' as const, metrics: Object.freeze(['opacity-basis-points' as const]), maxSamples: 1 }),
    maxTargets: Math.min(Math.max(targetCount, 0), 1000), maxMutationsPerTarget: 1,
  });
}

function selectedSource(project: LibraryProject, documentRefId: string): LibraryDocumentRef {
  const source = project.documents.find((document) => document.id === documentRefId);
  if (!source) throw new Error('The selected canary source is no longer in this project.');
  return source;
}

type LocalCanaryActions = Omit<NonNullable<AutomationRuntime['actions']>, 'withTransientImageDocument'> & {
  withTransientImageDocument: NonNullable<NonNullable<AutomationRuntime['actions']>['withTransientImageDocument']>;
  snapshotComposite: (request: { documentId: string }) => Promise<{ dataUrl: string } | null>;
};

function requireLocalRuntime(runtime: AutomationRuntime): LocalCanaryActions {
  const candidate = runtime.actions as (NonNullable<AutomationRuntime['actions']> & { snapshotComposite?: unknown }) | null;
  if (!candidate?.withTransientImageDocument || typeof candidate.snapshotComposite !== 'function'
    || !runtime.editor.measureAdaptiveTarget || !runtime.editor.applyAdaptiveDecision) {
    throw new Error('Disposable Adaptive Batch Treatment testing is unavailable in this editor.');
  }
  return candidate as LocalCanaryActions;
}

async function digestPreview(dataUrl: string): Promise<string> {
  const bytes = new TextEncoder().encode(dataUrl);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Read-only first stage. It opens a transient document, measures, resolves,
 * and closes it without applying a decision or exporting anything. */
export async function inspectAdaptiveCanary(request: RunAdaptiveCanaryRequest): Promise<AdaptiveCanaryResult> {
  const envelope = parseAdaptiveGoalEnvelopeV1(request.envelope);
  if (!envelope || envelope.operations.some((operation) => operation.operation !== 'set-layer-opacity')) {
    throw new Error('This Adaptive Batch Treatment canary only supports the reviewed opacity operation.');
  }
  // The canary opens exactly one selected source. Batch cardinality is checked
  // at the sealed submission boundary, where the reviewed target refs exist;
  // an unselected project document must not invalidate that local evidence.
  const fingerprint = await fingerprintAdaptiveGoalEnvelopeV1(envelope);
  const source = selectedSource(request.project, request.documentRefId);
  const actions = requireLocalRuntime(request.runtime);
  const materialized = await materializeProjectDocuments([source], request.materialization ?? {});
  const entry = materialized.entries[0];
  if (!entry) throw new Error(materialized.errors[0]?.message ?? 'The canary source could not be opened locally.');
  return automationExecutionGate.runExclusive(() => actions.withTransientImageDocument(entry.file, async (lease) => {
    lease.assertActive();
    const before = request.runtime.editor.measureAdaptiveTarget!();
    if (!before) throw new Error('The transient canary has no active layer to inspect.');
    const decision = await resolveAdaptiveGoalEnvelope(envelope, before);
    const snapshot = await actions.snapshotComposite({ documentId: lease.documentId });
    if (!snapshot?.dataUrl) throw new Error('The local canary preview could not be captured.');
    const result: AdaptiveCanaryResult = Object.freeze({
      documentRefId: source.id, before: Object.freeze({ ...before }), after: Object.freeze({ ...before }), decision,
      verification: await verifyAdaptiveGoalEnvelope(envelope, before), fingerprint,
      previewDigest: await digestPreview(snapshot.dataUrl), beforePreviewDataUrl: snapshot.dataUrl, afterPreviewDataUrl: snapshot.dataUrl,
      outputRecipe: Object.freeze({ format: 'png', scale: 1, transparency: true, suffix: '-adaptive' }),
    });
    const envelopeJson = canonical(envelope); const decisionJson = canonical(decision); const verificationJson = canonical(result.verification); const outputRecipeJson = canonical(result.outputRecipe);
    if (envelopeJson === null || decisionJson === null || verificationJson === null || outputRecipeJson === null) throw new Error('The local canary evidence could not be sealed.');
    bindings.set(result, { project: request.project, source, projectUpdatedAt: request.project.updatedAt, envelope, envelopeJson, fingerprint, before: Object.freeze({ ...before }), sourceWitness: source.source.kind === 'handle' ? await captureSourceFileContentWitness(entry.file) : null, decision, verification: result.verification, decisionJson, verificationJson, previewDigest: result.previewDigest, beforePreviewDigest: result.previewDigest, afterPreviewDigest: result.previewDigest, beforePreviewDataUrl: result.beforePreviewDataUrl, afterPreviewDataUrl: result.afterPreviewDataUrl, outputRecipe: result.outputRecipe, outputRecipeJson });
    return result;
  }, { isolateDocument: true }));
}

/** Second stage: validates the exact inspection object, reopens the same
 * local source, and proves a native N to N+1 mutation before returning review
 * evidence.  A no-op never receives an approval binding. */
export async function runAdaptiveCanary(request: RunAdaptiveCanaryRequest, inspected: AdaptiveCanaryResult): Promise<AdaptiveCanaryResult> {
  const binding = bindings.get(inspected);
  if (!binding || consumed.has(inspected) || binding.project !== request.project || binding.projectUpdatedAt !== request.project.updatedAt
    || binding.source.id !== request.documentRefId || canonical(inspected.decision) !== binding.decisionJson
    || canonical(inspected.verification) !== binding.verificationJson || canonical(inspected.outputRecipe) !== binding.outputRecipeJson
    || inspected.beforePreviewDataUrl !== binding.beforePreviewDataUrl || inspected.afterPreviewDataUrl !== binding.afterPreviewDataUrl) throw new Error('Inspect this exact local canary again before running it.');
  const fingerprint = await fingerprintAdaptiveGoalEnvelopeV1(request.envelope);
  if (fingerprint !== binding.fingerprint) throw new Error('The reviewed Adaptive Goal Envelope changed. Inspect it again.');
  const actions = requireLocalRuntime(request.runtime);
  const materialized = await materializeProjectDocuments([binding.source], request.materialization ?? {});
  const entry = materialized.entries[0];
  if (!entry) throw new Error(materialized.errors[0]?.message ?? 'The canary source could not be reopened locally.');
  return automationExecutionGate.runExclusive(() => actions.withTransientImageDocument(entry.file, async (lease) => {
    const beforeWitness = request.runtime.editor.getDocumentWitness?.();
    const before = request.runtime.editor.measureAdaptiveTarget!();
    if (!before || JSON.stringify(before) !== JSON.stringify(binding.before)) throw new Error('The canary source changed after inspection.');
    const applied = await request.runtime.editor.applyAdaptiveDecision!(inspected.decision.operations, lease.mutationAuthority, AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE);
    const afterWitness = request.runtime.editor.getDocumentWitness?.();
    if (!applied || !beforeWitness || !afterWitness || beforeWitness.documentId !== afterWitness.documentId || afterWitness.revision !== beforeWitness.revision + 1) {
      throw new Error('The disposable canary did not produce a native changed revision.');
    }
    const after = request.runtime.editor.measureAdaptiveTarget!();
    if (!after) throw new Error('The disposable canary could not remeasure its active layer.');
    const operation = inspected.decision.operations[0];
    if (inspected.decision.operations.length !== 1 || operation?.operation !== 'set-layer-opacity'
      || !Number.isInteger(operation.params.opacityBps)
      || after['opacity-basis-points'] !== operation.params.opacityBps) {
      throw new Error('The disposable canary after-state does not match its resolved opacity.');
    }
    const verification = await verifyAdaptiveGoalEnvelope(binding.envelope, after);
    if (!verification.postconditions.every((condition) => condition.passed)) throw new Error('The disposable canary did not meet its reviewed postcondition.');
    const snapshot = await actions.snapshotComposite({ documentId: lease.documentId });
    if (!snapshot?.dataUrl) throw new Error('The local canary result preview could not be captured.');
    const afterPreviewDigest = await digestPreview(snapshot.dataUrl);
    const result: AdaptiveCanaryResult = Object.freeze({ ...inspected, before: Object.freeze({ ...before }), after: Object.freeze({ ...after }), verification, previewDigest: afterPreviewDigest, afterPreviewDataUrl: snapshot.dataUrl });
    const verificationJson = canonical(verification);
    if (verificationJson === null) throw new Error('The local canary evidence could not be sealed.');
    bindings.set(result, { ...binding, before: Object.freeze({ ...before }), verification, verificationJson, previewDigest: result.previewDigest, beforePreviewDigest: await digestPreview(result.beforePreviewDataUrl), afterPreviewDigest, afterPreviewDataUrl: result.afterPreviewDataUrl });
    consumed.add(inspected);
    return result;
  }, { isolateDocument: true }));
}

/** One-use authority query for the queue boundary.  It intentionally exposes
 * only the source witness that `projectAutomationAdaptiveSubmission` needs. */
export function consumeAdaptiveCanaryApproval(result: AdaptiveCanaryResult, project: LibraryProject): { documentRefId: string; witness?: SourceFileWitness } | null {
  const binding = bindings.get(result);
  bindings.delete(result);
  if (!binding || consumed.has(result) || binding.project !== project || binding.projectUpdatedAt !== project.updatedAt
    || result.documentRefId !== binding.source.id || result.fingerprint !== binding.fingerprint
    || canonical(result.decision) !== binding.decisionJson || canonical(result.verification) !== binding.verificationJson
    || result.previewDigest !== binding.previewDigest || canonical(result.outputRecipe) !== binding.outputRecipeJson
    || result.beforePreviewDataUrl !== binding.beforePreviewDataUrl || result.afterPreviewDataUrl !== binding.afterPreviewDataUrl
    || !result.verification.postconditions.every((condition) => condition.passed)) return null;
  consumed.add(result);
  return { documentRefId: binding.source.id, ...(binding.sourceWitness ? { witness: binding.sourceWitness } : {}) };
}

function canonical(value: unknown): string | null {
  try { return JSON.stringify(value); } catch { return null; }
}

function submissionBinding(
  submission: object,
  canary: ExactCanaryBinding,
  review: AdaptiveEnvelopeReview,
): SubmissionBinding | null {
  const candidate = submission as {
    projectId?: unknown; projectUpdatedAt?: unknown; documentRefIds?: unknown;
    canarySource?: { documentRefId?: unknown }; recipe?: unknown;
    adaptiveEnvelope?: { fingerprint?: unknown; reviewedAt?: unknown };
  };
  if (candidate.projectId !== canary.project.id || candidate.projectUpdatedAt !== canary.projectUpdatedAt
    || !Array.isArray(candidate.documentRefIds) || !candidate.documentRefIds.every((id) => typeof id === 'string')
    || !candidate.documentRefIds.includes(canary.source.id) || candidate.canarySource?.documentRefId !== canary.source.id
    || candidate.adaptiveEnvelope?.fingerprint !== review.fingerprint || candidate.adaptiveEnvelope?.reviewedAt !== review.reviewedAt) return null;
  const submissionJson = canonical(submission);
  if (submissionJson === null) return null;
  return {
    projectId: canary.project.id, projectUpdatedAt: canary.projectUpdatedAt, sourceId: canary.source.id,
    envelopeFingerprint: canary.fingerprint, decision: canary.decisionJson, verification: canary.verificationJson,
    beforePreviewDigest: canary.beforePreviewDigest, afterPreviewDigest: canary.afterPreviewDigest,
    outputRecipe: canary.outputRecipeJson, selectedTargetRefs: candidate.documentRefIds.join('\u0000'), submission: submissionJson,
  };
}

/**
 * The sole canary-to-queue bridge. The callback gets only a source projection;
 * its returned object is sealed against the exact private canary evidence.
 */
export function buildAdaptiveSubmissionFromCanary<T extends object>(
  result: AdaptiveCanaryResult,
  project: LibraryProject,
  review: AdaptiveEnvelopeReview,
  build: (source: { readonly documentRefId: string; readonly witness?: SourceFileWitness }) => T,
): T | null {
  const binding = bindings.get(result);
  if (!binding || consumed.has(result) || binding.project !== project || binding.projectUpdatedAt !== project.updatedAt
    || !parseAdaptiveGoalEnvelopeV1(review.envelope) || review.fingerprint !== binding.fingerprint
    || canonical(review.envelope) !== binding.envelopeJson
    || !Number.isSafeInteger(review.reviewedAt) || review.reviewedAt < 0
    || canonical(result.decision) !== binding.decisionJson || canonical(result.verification) !== binding.verificationJson
    || canonical(result.outputRecipe) !== binding.outputRecipeJson || result.beforePreviewDataUrl !== binding.beforePreviewDataUrl
    || result.afterPreviewDataUrl !== binding.afterPreviewDataUrl || result.previewDigest !== binding.previewDigest) return null;
  const source = { documentRefId: binding.source.id, ...(binding.sourceWitness ? { witness: binding.sourceWitness } : {}) };
  const submission = build(source);
  const approval = submissionBinding(submission, binding, review);
  bindings.delete(result);
  consumed.add(result);
  if (!approval) return null;
  approvedSubmissions.set(submission, approval);
  return submission;
}

/** Returns false for clones, replay, cross-project source, or changed review payloads. */
export function consumeAdaptiveBatchApproval(submission: object): boolean {
  const binding = approvedSubmissions.get(submission);
  approvedSubmissions.delete(submission);
  if (!binding) return false;
  const review = (submission as { adaptiveEnvelope?: AdaptiveEnvelopeReview }).adaptiveEnvelope;
  if (!review || review.fingerprint !== binding.envelopeFingerprint) return false;
  const current = submissionBinding(submission, {
    project: { id: binding.projectId, updatedAt: binding.projectUpdatedAt } as LibraryProject,
    source: { id: binding.sourceId } as LibraryDocumentRef,
    projectUpdatedAt: binding.projectUpdatedAt,
    envelope: review.envelope, envelopeJson: canonical(review.envelope) ?? '',
    fingerprint: binding.envelopeFingerprint,
    before: {}, sourceWitness: null,
    decision: JSON.parse(binding.decision) as AdaptiveCanaryResult['decision'], decisionJson: binding.decision,
    verification: JSON.parse(binding.verification) as AdaptiveCanaryResult['verification'], verificationJson: binding.verification,
    previewDigest: binding.afterPreviewDigest, beforePreviewDigest: binding.beforePreviewDigest, beforePreviewDataUrl: '', afterPreviewDataUrl: '',
    afterPreviewDigest: binding.afterPreviewDigest,
    outputRecipe: JSON.parse(binding.outputRecipe) as AdaptiveCanaryResult['outputRecipe'], outputRecipeJson: binding.outputRecipe,
  }, review);
  return current !== null && current.selectedTargetRefs === binding.selectedTargetRefs && current.submission === binding.submission
    && current.decision === binding.decision && current.verification === binding.verification
    && current.beforePreviewDigest === binding.beforePreviewDigest && current.afterPreviewDigest === binding.afterPreviewDigest
    && current.outputRecipe === binding.outputRecipe;
}
