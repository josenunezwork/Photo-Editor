import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { parseStoredMethodSampleProof, verifyMethodSampleProof, type MethodSampleProof, type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { decodeAutomationJobPlan, type AutomationJobSubmission, type AutomationJobPlan } from './types';
import { PROJECT_METHOD_JOB_KIND, type ProjectMethodScope, type ProjectMethodTarget } from './projectMethodTypes';

export const methodJobJson = (value: unknown): string => canonicalStableJson(value, { maxDepth: 24, maxNodes: 16000, maxStringCodeUnits: 200000, maxUtf8Bytes: 256000 });
export interface ProjectMethodEnqueueRequest {
  readonly id?: string;
  readonly dedupeKey: string;
  readonly project: LibraryProject;
  readonly version: GeneralImageMethodVersion;
  readonly proof: MethodSampleProof;
  readonly targets: readonly { readonly documentRefId: string; readonly source: MethodSampleWitness }[];
}
export function projectMethodTargetCurrent(project: LibraryProject | null, scope: ProjectMethodScope, target: ProjectMethodTarget): boolean {
  const ref = project?.documents.find(row => row.id === target.documentRefId);
  return !!project && project.createdAt === scope.projectCreatedAt && !!ref && ref.source.kind === 'snapshot'
    && ref.source.tileDocumentId === target.headTileDocumentId && (ref.revisionAtAdd ?? null) === target.revisionAtAdd
    && (ref.versions?.length ?? 0) === target.versionCount;
}
export async function readProjectMethodPlan(plan: AutomationJobPlan) {
  const scope = plan.projectMethod;
  if (plan.kind !== PROJECT_METHOD_JOB_KIND || !scope || plan.target.kind !== 'project') throw new Error('Invalid project method job.');
  const version = parseStoredGeneralImageMethodVersion(JSON.parse(scope.versionJson));
  const proof = parseStoredMethodSampleProof(JSON.parse(scope.proofJson));
  if (!version || version.definition.schema !== 'general-image-method-v6' || !proof || !await verifyMethodSampleProof(version, proof)) throw new Error('The saved method proof no longer matches this version.');
  return { scope, version, proof, projectId: plan.target.projectId };
}
export async function createProjectMethodSubmission(request: ProjectMethodEnqueueRequest): Promise<AutomationJobSubmission> {
  // Capture before any digest yields: later catalog or selection edits cannot change this invocation.
  const versionJson = methodJobJson(request.version), proofJson = methodJobJson(request.proof);
  const project = structuredClone(request.project);
  const selected = structuredClone(request.targets);
  const targets: ProjectMethodTarget[] = selected.map(target => {
    const ref = project.documents.find(row => row.id === target.documentRefId);
    if (!ref || ref.source.kind !== 'snapshot') throw new Error('Save this photo to the project before running a method.');
    return { documentRefId: target.documentRefId, sourceJson: methodJobJson(target.source), headTileDocumentId: ref.source.tileDocumentId, revisionAtAdd: ref.revisionAtAdd ?? null, versionCount: ref.versions?.length ?? 0 };
  });
  const version = parseStoredGeneralImageMethodVersion(JSON.parse(versionJson));
  if (!version || version.definition.schema !== 'general-image-method-v6') throw new Error('This method cannot run on the device.');
  const plan = decodeAutomationJobPlan({ schemaVersion: 1, kind: PROJECT_METHOD_JOB_KIND, recipeId: version.methodId,
    recipeVersion: String(version.version), recipeSnapshot: { id: version.methodId, name: version.definition.name,
      description: version.definition.purpose, loop: 'product-cleanup', tags: ['project-method'], steps: [{ type: 'fit-to-window' }] },
    target: { kind: 'project', projectId: project.id, projectName: project.name }, parameters: {},
    attachments: targets.map(target => ({ kind: 'project-document', id: `method:${target.documentRefId}`, projectId: project.id,
      documentRefId: target.documentRefId, name: project.documents.find(row => row.id === target.documentRefId)!.title })),
    steps: [{ id: 'run-batch', label: 'Prepare Method Results', sideEffect: 'none' }, { id: 'record-report', label: 'Record Results', sideEffect: 'none' }],
    projectMethod: { versionJson, proofJson, projectCreatedAt: project.createdAt, targets } });
  if (!plan) throw new Error('Invalid project method selection.');
  await readProjectMethodPlan(plan);
  return { ...(request.id ? { id: request.id } : {}), dedupeKey: request.dedupeKey, plan };
}
