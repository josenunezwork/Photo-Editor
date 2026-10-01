import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { loadProjectContextV1, type ProjectContextSnapshotV1 } from '@/lib/library/creativeContinuityDb';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { openAskEntry } from '@/lib/shell/askEntryRouting';
import { publishProjectContextHandoffV1, useProjectContextHandoffStore, type ProjectContextHandoffV1 } from '@/lib/shell/projectContextHandoff';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectContextController } from './projectContextController';
import { ProjectContextReturnCard } from './ProjectContextReturnCard';
import { CONTEXT_COPY as COPY } from './contextCopy';

/** Project Hub inspection has no assignment installer. Its explicit handoff contains only selected identities. */
export function ProjectContextReturnMount({ project, onNavigateToAsk, askAvailable = __AGENT_RUNS__ }: {
  readonly project: Pick<LibraryProject, 'id' | 'name'>; readonly onNavigateToAsk: () => void; readonly askAvailable?: boolean;
}) {
  const [inventory, setInventory] = useState<ProjectContextSnapshotV1 | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const assignmentOccupied = useProjectContextHandoffStore(state => state.assignmentOccupied);
  const liveRunGuard = useAgentWorkspaceStore(state => state.liveRunGuard);
  const composerOccupied = useAskWorkspaceDraftStore(state => state.composerOccupied || state.pending !== null);
  const activeAssignment = assignmentOccupied || liveRunGuard || composerOccupied;
  useEffect(() => {
    let live = true, epoch = 0;
    const refresh = () => {
      const current = ++epoch;
      void loadProjectContextV1(project.id).then(value => { if (live && current === epoch) setInventory(value); })
        .catch(() => { if (live && current === epoch) setStatus(COPY.handoffInvalid); });
    };
    refresh(); window.addEventListener('focus', refresh);
    return () => { live = false; window.removeEventListener('focus', refresh); };
  }, [project.id]);

  function handoff(mode: ProjectContextHandoffV1['mode'], queue = false) {
    if (!askAvailable) { setStatus(COPY.askUnavailable); return; }
    if (inventory?.code !== 'ready') { setStatus(COPY.handoffInvalid); return; }
    const result = publishProjectContextHandoffV1({ projectId: project.id, projectRevision: inventory.projectRevision,
      records: inventory.records.filter(record => record.disposition === 'usable' || record.disposition === 'unresolved')
        .map(record => ({ id: record.id, revision: record.revision })), briefRevision: inventory.brief?.updatedAt ?? null }, mode);
    if (result !== 'published') { setStatus(result === 'pending' ? COPY.handoffPending : COPY.handoffInvalid); return; }
    const occupied = useProjectContextHandoffStore.getState().assignmentOccupied || useAskWorkspaceDraftStore.getState().composerOccupied
      || useAskWorkspaceDraftStore.getState().pending !== null || useAgentWorkspaceStore.getState().liveRunGuard;
    if (queue || occupied) { setStatus(COPY.handoffQueued); return; }
    if (openAskEntry(askAvailable)) { setStatus(COPY.handoffOpened); onNavigateToAsk(); }
    else setStatus(COPY.handoffOpenFailed);
  }
  const ready = inventory?.code === 'ready';
  return <ProjectContextReturnCard projectName={project.name} objective={ready ? inventory.brief?.objective ?? null : null}
    navigationAvailable={askAvailable}
    manifest={null} activeAssignment={activeAssignment} availability={ready ? { enabled: true } : { enabled: false, reason: 'stale-context' }}
    canPreparePreview={ready} onPreparePreview={() => handoff('preview')} onPreview={() => handoff('preview')}
    onEditContext={() => handoff('edit-context')} onStartFresh={() => handoff('fresh')}
    onQueueProject={() => handoff('preview', true)}
    onReturnToActive={() => { if (askAvailable) { useAgentWorkspaceStore.getState().openWorkspace(); onNavigateToAsk(); } }}
    savedContext={<div className="space-y-2">
      {ready && inventory.records.map(record => <p key={record.id} className="text-[12px] text-secondary">
        {record.payload.kind === 'direction' ? record.payload.name : 'text' in record.payload ? record.payload.text : COPY.kind[record.payload.kind]}
        {' · '}{COPY.disposition[record.disposition]}</p>)}
      {/* An empty list after Forget is stated, never left ambiguous. */}
      {ready && inventory.fence && inventory.records.length === 0 && <p className="text-[12px] text-secondary">{COPY.forgottenState}</p>}
      {inventory?.code === 'refused' && <p className="text-[12px] text-secondary">{COPY.storageFailure[inventory.reason]}</p>}
      {status && <p role="status" className="text-[12px] text-secondary">{status}</p>}
      {!askAvailable && <p className="text-[12px] text-secondary">{COPY.askUnavailable}</p>}
    </div>} />;
}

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
  async function startFresh() {
    if (!state.busy && await controller.startFresh()) onStartFresh();
  }
  return <ProjectContextReturnCard projectName={state.project?.name ?? ''} objective={state.inventory?.code === 'ready' ? state.inventory.brief?.objective ?? null : null}
    manifest={state.includedManifest} activeAssignment={activeAssignment}
    availability={state.busy ? { enabled: false, reason: 'busy' } : ready ? { enabled: true } : { enabled: false, reason: 'stale-context' }}
    canPreparePreview={ready} onPreparePreview={() => { void preparePreview(); }}
    onPreview={() => { void preparePreview(); }} onEditContext={onEditContext} onStartFresh={() => { void startFresh(); }} onReturnToActive={onReturnToActive}
    onQueueProject={onQueueProject && state.project ? () => { if (state.project) onQueueProject(state.project.id); } : undefined}
    savedContext={<div className="space-y-2">
      {state.inventory?.code === 'ready' && state.inventory.records.map(record => <p key={record.id} className="text-[12px] text-secondary">
        {record.payload.kind === 'direction' ? record.payload.name : 'text' in record.payload ? record.payload.text : COPY.kind[record.payload.kind]}
        {' · '}{COPY.disposition[record.disposition]}</p>)}
      {state.inventory?.code === 'ready' && state.inventory.fence && state.inventory.records.length === 0
        && <p className="text-[12px] text-secondary">{COPY.forgottenState}</p>}
      {state.failure && <p role="status" className="text-[12px] text-secondary">{COPY.storageFailure[state.failure]}</p>}
    </div>} />;
}
