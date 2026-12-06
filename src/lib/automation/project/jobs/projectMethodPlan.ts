import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { verifyMethodCapabilityBindingDigests } from '@/lib/automation/generalImage/methodRecipeProtocol';
import { installedLocalMethodCatalog, localMethodCapabilitiesMatch } from '@/lib/automation/generalImage/methodLocalCompatibility';
import { parseStoredMethodSampleProof, parseMethodSampleWitness, verifyMethodSampleProof, type MethodSampleProof, type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { decodeAutomationJobPlan, type AutomationJobItem, type AutomationJobSubmission, type AutomationJobPlan } from './types';
import { PROJECT_METHOD_JOB_KIND, type ProjectMethodScope, type ProjectMethodSourceHead, type ProjectMethodTarget } from './projectMethodTypes';

export const methodJobJson = (value: unknown): string => canonicalStableJson(value, { maxDepth: 24, maxNodes: 16000, maxStringCodeUnits: 200000, maxUtf8Bytes: 256000 });
export interface ProjectMethodEnqueueRequest {
  readonly id?: string;
  readonly dedupeKey: string;
  readonly project: LibraryProject;
  readonly version: GeneralImageMethodVersion;
  readonly proof: MethodSampleProof;
  readonly targets: readonly { readonly documentRefId: string; readonly source: MethodSampleWitness }[];
  readonly browserOnly?: true;
  readonly offlineOnly?: true;
  readonly reviewDrafts?: true;
  readonly markLearningDocumentIds?: readonly string[];
  readonly provedWithLearnedMarks?: true;
}
export function projectMethodTargetHead(target: Pick<ProjectMethodTarget, 'headTileDocumentId' | 'revisionAtAdd' | 'versionCount'>): ProjectMethodSourceHead {
  return {
    headTileDocumentId: target.headTileDocumentId,
    revisionAtAdd: target.revisionAtAdd,
    versionCount: target.versionCount,
  };
}
export function sameProjectMethodSourceHead(a: ProjectMethodSourceHead, b: ProjectMethodSourceHead): boolean {
  return a.headTileDocumentId === b.headTileDocumentId
    && a.revisionAtAdd === b.revisionAtAdd
    && a.versionCount === b.versionCount;
}
export function projectMethodHeadCurrent(
  project: Pick<LibraryProject, 'createdAt' | 'documents'> | null | undefined,
  projectCreatedAt: number | undefined,
  documentRefId: string,
  head: ProjectMethodSourceHead | undefined,
): boolean {
  if (!project) return false;
  if (projectCreatedAt !== undefined && project.createdAt !== projectCreatedAt) return false;
  const matches = project.documents.filter(row => row.id === documentRefId);
  return projectMethodRefHeadCurrent(matches.length === 1 ? matches[0] : undefined, head);
}
function projectMethodRefHeadCurrent(ref: LibraryProject['documents'][number] | undefined, head: ProjectMethodSourceHead | undefined): boolean {
  if (!ref) return false;
  if (!head) return true;
  return matchesProjectPhotoHead(ref, { tileDocumentId: head.headTileDocumentId, revisionAtAdd: head.revisionAtAdd })
    && (ref.versions?.length ?? 0) === head.versionCount;
}
/** One pass over a project's photos for many {@link projectMethodHeadCurrent} checks; a repeated id stays refused. */
export interface ProjectMethodHeadIndex {
  readonly createdAt: number;
  readonly rows: ReadonlyMap<string, LibraryProject['documents'][number] | 'duplicate'>;
}
export function indexProjectMethodHeads(project: Pick<LibraryProject, 'createdAt' | 'documents'> | null | undefined): ProjectMethodHeadIndex | null {
  if (!project) return null;
  const rows = new Map<string, LibraryProject['documents'][number] | 'duplicate'>();
  for (const row of project.documents) rows.set(row.id, rows.has(row.id) ? 'duplicate' : row);
  return { createdAt: project.createdAt, rows };
}
/** Same answer as {@link projectMethodHeadCurrent} for the project the index was built from. */
export function projectMethodHeadCurrentIndexed(
  index: ProjectMethodHeadIndex | null,
  projectCreatedAt: number | undefined,
  documentRefId: string,
  head: ProjectMethodSourceHead | undefined,
): boolean {
  if (!index) return false;
  if (projectCreatedAt !== undefined && index.createdAt !== projectCreatedAt) return false;
  const row = index.rows.get(documentRefId);
  return projectMethodRefHeadCurrent(row === 'duplicate' ? undefined : row, head);
}
export function projectMethodItemHeadCurrent(
  project: Pick<LibraryProject, 'createdAt' | 'documents'> | null | undefined,
  projectCreatedAt: number | undefined,
  target: Partial<ProjectMethodTarget> & { readonly documentRefId: string },
  item?: Pick<AutomationJobItem, 'methodResult' | 'methodFailureSourceHead'>,
): boolean {
  const recordedHead: ProjectMethodSourceHead | undefined = item?.methodResult?.sourceHead
    ?? item?.methodFailureSourceHead
    ?? (target.headTileDocumentId !== undefined
      ? {
          headTileDocumentId: target.headTileDocumentId,
          revisionAtAdd: target.revisionAtAdd ?? null,
          versionCount: target.versionCount ?? 0,
        }
      : undefined);
  return projectMethodHeadCurrent(project, projectCreatedAt, target.documentRefId, recordedHead);
}
export function projectMethodTargetCurrent(project: LibraryProject | null, scope: ProjectMethodScope, target: ProjectMethodTarget): boolean {
  return projectMethodHeadCurrent(project, scope.projectCreatedAt, target.documentRefId, projectMethodTargetHead(target));
}
export async function readProjectMethodPlan(plan: AutomationJobPlan) {
  const scope = plan.projectMethod;
  if (plan.kind !== PROJECT_METHOD_JOB_KIND || !scope || plan.target.kind !== 'project') throw new Error(COPY.invalidJob);
  const version = parseStoredGeneralImageMethodVersion(JSON.parse(scope.versionJson));
  const proof = parseStoredMethodSampleProof(JSON.parse(scope.proofJson));
  if (!version || version.definition.schema !== 'general-image-method-v6' || !proof || plan.recipeId !== version.methodId
    || plan.recipeVersion !== String(version.version) || plan.recipeSnapshot.name !== version.definition.name
    || scope.targets.some(target => !parseMethodSampleWitness(JSON.parse(target.sourceJson))) || !await verifyMethodSampleProof(version, proof)) throw new Error(COPY.staleProof);
  const capabilities = version.definition.artifact.capabilities;
  if (capabilities?.length) {
    const valid = await Promise.all(capabilities.map(binding => verifyMethodCapabilityBindingDigests(binding)));
    if (valid.some(ok => !ok)) throw new Error(COPY.staleProof);
  }
  return { scope, version, proof, projectId: plan.target.projectId };
}
export async function requireCurrentProjectLook(
  version: GeneralImageMethodVersion,
  options?: { readonly capabilityRuntimeDigest?: string },
): Promise<void> {
  if (version.definition.schema !== 'general-image-method-v6') throw new Error(COPY.notLocal);
  if (!localMethodCapabilitiesMatch(version.definition.artifact, await installedLocalMethodCatalog(), options?.capabilityRuntimeDigest)) {
    throw new Error(COPY.staleLook);
  }
  const capabilities = version.definition.artifact.capabilities;
  if (capabilities?.length) {
    const valid = await Promise.all(capabilities.map(binding => verifyMethodCapabilityBindingDigests(binding)));
    if (valid.some(ok => !ok)) throw new Error(COPY.staleLook);
  }
}

/**
 * Reports whether a job's look version has a different bound-capability set (including 0 ↔ 1 step
 * additions/removals, enabled/disabled toggles, or changed proof/runtime/source/content digests)
 * from a newer saved version of the same look.
 */
export function methodCapabilityBindingsSuperseded(
  jobVersion: GeneralImageMethodVersion,
  latestVersion: GeneralImageMethodVersion | null | undefined,
): boolean {
  if (!latestVersion || jobVersion.methodId !== latestVersion.methodId) return false;
  if (jobVersion.definition.schema !== 'general-image-method-v6'
    || latestVersion.definition.schema !== 'general-image-method-v6') return false;
  const jobCaps = jobVersion.definition.artifact.capabilities ?? [];
  const latestCaps = latestVersion.definition.artifact.capabilities ?? [];
  if (jobCaps.length === 0 && latestCaps.length === 0) return false;
  if (latestVersion.version < jobVersion.version) return false;
  if (latestVersion.version === jobVersion.version && latestVersion.contentDigest === jobVersion.contentDigest) return false;
  if (latestCaps.length !== jobCaps.length) return true;
  const latestById = new Map(latestCaps.map(cap => [cap.capabilityId, cap] as const));
  return jobCaps.some(cap => {
    const current = latestById.get(cap.capabilityId);
    return !current
      || current.proofDigest !== cap.proofDigest
      || current.runtimeDigest !== cap.runtimeDigest
      || current.sourceDigest !== cap.sourceDigest
      || current.contentDigest !== cap.contentDigest
      || (current.enabled === false) !== (cap.enabled === false);
  });
}

export async function createProjectMethodSubmission(request: ProjectMethodEnqueueRequest): Promise<AutomationJobSubmission> {
  // Capture before any digest yields: later catalog or selection edits cannot change this invocation.
  const versionJson = methodJobJson(request.version), proofJson = methodJobJson(request.proof);
  const { id: projectId, name: projectName, createdAt: projectCreatedAt } = request.project;
  const refs = new Map(request.project.documents.map(row => [row.id, row]));
  const targets: ProjectMethodTarget[] = request.targets.map(target => {
    const ref = refs.get(target.documentRefId);
    if (!ref || ref.source.kind === 'placeholder') throw new Error(COPY.snapshotRequired);
    return { documentRefId: target.documentRefId, sourceJson: methodJobJson(target.source), headTileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null, revisionAtAdd: ref.revisionAtAdd ?? null, versionCount: ref.versions?.length ?? 0 };
  });
  const attachments = targets.map(target => ({ kind: 'project-document', id: `method:${target.documentRefId}`, projectId,
    documentRefId: target.documentRefId, name: refs.get(target.documentRefId)!.title }));
  const version = parseStoredGeneralImageMethodVersion(JSON.parse(versionJson));
  if (!version || version.definition.schema !== 'general-image-method-v6') throw new Error(COPY.notLocal);
  await requireCurrentProjectLook(version);
  const plan = decodeAutomationJobPlan({ schemaVersion: 1, kind: PROJECT_METHOD_JOB_KIND, recipeId: version.methodId,
    recipeVersion: String(version.version), recipeSnapshot: { id: version.methodId, name: version.definition.name,
      description: version.definition.purpose, loop: 'product-cleanup', tags: ['project-method'], steps: [{ type: 'fit-to-window' }] },
    target: { kind: 'project', projectId, projectName }, parameters: {},
    attachments,
    steps: [{ id: 'run-batch', label: COPY.prepareLabel, sideEffect: 'none' }, { id: 'record-report', label: COPY.recordLabel, sideEffect: 'none' }],
    projectMethod: { versionJson, proofJson, projectCreatedAt, targets,
      ...(request.browserOnly ? { browserOnly: true } : {}), ...(request.offlineOnly ? { offlineOnly: true } : {}),
      ...(request.reviewDrafts ? { reviewDrafts: true } : {}),
      ...(request.markLearningDocumentIds?.length ? { markLearningDocumentIds: [...request.markLearningDocumentIds] } : {}),
      ...(request.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}) } });
  if (!plan) throw new Error(COPY.invalidSelection);
  await readProjectMethodPlan(plan);
  return { ...(request.id ? { id: request.id } : {}), dedupeKey: request.dedupeKey, plan };
}
