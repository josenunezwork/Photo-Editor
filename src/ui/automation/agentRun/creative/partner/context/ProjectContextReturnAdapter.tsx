import { useSyncExternalStore } from 'react';
import type { ProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { ProjectContextController } from './projectContextController';
import { ProjectContextReturnCard } from './ProjectContextReturnCard';
import { CONTEXT_COPY as COPY } from './contextCopy';

export function ProjectContextReturnAdapter({ controller, activeAssignment, onPreview, onEditContext, onStartFresh, onReturnToActive, onQueueProject }: {
  readonly controller: ProjectContextController;
  readonly activeAssignment: boolean;
  readonly onPreview: (manifest: ProjectContextManifestV1) => void;
  readonly onEditContext: () => void;
  readonly onStartFresh: () => void;
  readonly onReturnToActive: () => void;
  readonly onQueueProject?: (projectId: string) => void;
}) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const ready = state.inventory?.code === 'ready' && state.project !== null;
  async function preparePreview() {
    if (activeAssignment || !await controller.includeAll()) return;
    const manifest = controller.getSnapshot().includedManifest;
    if (manifest) onPreview(manifest);
  }
  return <ProjectContextReturnCard projectName={state.project?.name ?? ''} objective={state.inventory?.code === 'ready' ? state.inventory.brief?.objective ?? null : null}
    manifest={state.includedManifest} activeAssignment={activeAssignment}
    availability={state.busy ? { enabled: false, reason: 'busy' } : ready ? { enabled: true } : { enabled: false, reason: 'stale-context' }}
    canPreparePreview={ready} onPreparePreview={() => { void preparePreview(); }}
    onPreview={() => { void preparePreview(); }} onEditContext={onEditContext} onStartFresh={() => { if (!state.busy) { controller.startFresh(); onStartFresh(); } }} onReturnToActive={onReturnToActive}
    onQueueProject={onQueueProject && state.project ? () => { if (state.project) onQueueProject(state.project.id); } : undefined}
    savedContext={<div className="space-y-2">
      {state.inventory?.code === 'ready' && state.inventory.records.map(record => <p key={record.id} className="text-[12px] text-secondary">
        {record.payload.kind === 'direction' ? record.payload.name : 'text' in record.payload ? record.payload.text : COPY.kind[record.payload.kind]}
        {' · '}{COPY.disposition[record.disposition]}</p>)}
      {state.failure && <p role="status" className="text-[12px] text-secondary">{COPY.storageFailure[state.failure]}</p>}
    </div>} />;
}
