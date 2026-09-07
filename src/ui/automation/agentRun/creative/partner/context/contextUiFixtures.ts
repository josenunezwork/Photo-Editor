import type { ProjectContextManifestV1, ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { ContextRecordPresentation } from './contextPresentationTypes';

/** Shared deterministic UI fixtures; never production admission or persistence. */
export function contextDirectionFixture(): Extract<ProjectContextPayloadV1, { kind: 'direction' }> {
  return { version: 'project-context-payload-v1', scope: 'project', kind: 'direction', name: 'Soft amber', property: 'temperature',
    reference: { exampleId: 'example-1', previewDigest: 'a'.repeat(64) } };
}
export function contextRecordFixture(): ContextRecordPresentation {
  return { dependency: { kind: 'direction', id: 'direction-1', revision: 2, digest: 'b'.repeat(64) }, payload: contextDirectionFixture(),
    savedAtLabel: 'September 6', referenceLabel: 'Original example', previewUrl: 'blob:example', disposition: null,
    inspect: { enabled: true }, include: { enabled: true }, remove: { enabled: true }, delete: { enabled: true } };
}
export function contextManifestFixture(): ProjectContextManifestV1 {
  return { version: 'project-context-manifest-v1', projectId: 'project-1', projectRevision: 3, lifecycleDigest: 'c'.repeat(64),
    manifestDigest: 'd'.repeat(64), dependencies: [contextRecordFixture().dependency] };
}
