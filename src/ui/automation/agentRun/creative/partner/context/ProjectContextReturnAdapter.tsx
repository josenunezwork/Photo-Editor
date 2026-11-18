import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { loadProjectContextV1, subscribeProjectContextChangedV1, type ProjectContextSnapshotV1, type ProjectContextRefusalV1 } from '@/lib/library/creativeContinuityDb';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { openHubAskEntry } from '@/lib/shell/askEntryRouting';
import { publishProjectContextHandoffV1, useProjectContextHandoffStore, type ProjectContextHandoffV1 } from '@/lib/shell/projectContextHandoff';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectContextController } from './projectContextController';
import { ProjectContextReturnCard } from './ProjectContextReturnCard';
import { CONTEXT_COPY as COPY } from './contextCopy';

type ReturnInventory = Extract<ProjectContextSnapshotV1, { code: 'ready' }>;
type ReturnReadView = Readonly<{
  projectId: string; inventory: ReturnInventory | null; pending: boolean; failure: ProjectContextRefusalV1 | null;
}>;
type ReturnReadOwner = {
  projectId: string; live: boolean; pending: boolean; inventory: ReturnInventory | null;
  failure: ProjectContextRefusalV1 | null; refresh: () => void;
};

/** Project Hub inspection has no assignment installer. Its explicit handoff contains only selected identities. */
export function ProjectContextReturnMount({ project, onNavigateToAsk, askAvailable = __AGENT_RUNS__ }: {
  readonly project: Pick<LibraryProject, 'id' | 'name'>; readonly onNavigateToAsk: () => void; readonly askAvailable?: boolean;
}) {
  const [read, setRead] = useState<ReturnReadView>({ projectId: project.id, inventory: null, pending: true, failure: null });
  const readOwner = useRef<ReturnReadOwner | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const assignmentOccupied = useProjectContextHandoffStore(state => state.assignmentOccupied);
  const liveRunGuard = useAgentWorkspaceStore(state => state.liveRunGuard);
  const composerOccupied = useAskWorkspaceDraftStore(state => state.composerOccupied || state.pending !== null);
  const activeAssignment = assignmentOccupied || liveRunGuard || composerOccupied;
  useLayoutEffect(() => {
    let generation = 0, running = false, requested = false;
    const owner: ReturnReadOwner = { projectId: project.id, live: true, pending: true, inventory: null, failure: null, refresh };
    readOwner.current = owner;
    setStatus(null);
    function refresh() {
      if (!owner.live) return;
      generation++;
      requested = true;
      owner.pending = true;
      setStatus(null);
      setRead({ projectId: owner.projectId, inventory: owner.inventory, pending: true, failure: null });
      if (!running) void drain();
    }
    // Hints supersede the current read immediately; one reader drains the newest generation.
    async function drain() {
      running = true;
      while (owner.live && requested) {
        requested = false;
        const current = generation;
        let result: ProjectContextSnapshotV1;
        try { result = await loadProjectContextV1(owner.projectId); }
        catch { result = { code: 'refused', reason: 'storage-unavailable' }; }
        if (!owner.live || readOwner.current !== owner) break;
        if (current !== generation) continue;
        if (result.code === 'ready') owner.inventory = result;
        owner.failure = result.code === 'refused' ? result.reason : null;
        owner.pending = false;
        setRead({ projectId: owner.projectId, inventory: owner.inventory, pending: false,
          failure: owner.failure });
      }
      running = false;
    }
    const visibility = () => { if (document.visibilityState === 'visible') refresh(); };
    const unsubscribe = useLibraryStore.subscribe((state, previous) => {
      const current = state.projects.find(value => value.id === owner.projectId);
      const earlier = previous.projects.find(value => value.id === owner.projectId);
      if ((current === undefined) !== (earlier === undefined) || current?.brief !== earlier?.brief) refresh();
    });
    const unobserve = subscribeProjectContextChangedV1(projectId => { if (projectId === owner.projectId) refresh(); });
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      owner.live = false;
      generation++;
      if (readOwner.current === owner) readOwner.current = null;
      unobserve(); unsubscribe();
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [project.id]);

  function handoff(mode: ProjectContextHandoffV1['mode'], queue = false) {
    if (!askAvailable) { setStatus(COPY.askUnavailable); return; }
    const owner = readOwner.current;
    const inventory = owner?.inventory;
    if (!owner?.live || owner.projectId !== project.id || owner.pending || owner.failure
      || !inventory || inventory.paused) { setStatus(COPY.handoffInvalid); return; }
    const result = publishProjectContextHandoffV1({ projectId: project.id, projectRevision: inventory.projectRevision,
      records: inventory.records.filter(record => record.disposition === 'usable' || record.disposition === 'unresolved')
        .map(record => ({ id: record.id, revision: record.revision })), briefRevision: inventory.brief?.updatedAt ?? null }, mode);
    if (result !== 'published') { setStatus(result === 'pending' ? COPY.handoffPending : COPY.handoffInvalid); return; }
    const occupied = useProjectContextHandoffStore.getState().assignmentOccupied || useAskWorkspaceDraftStore.getState().composerOccupied
      || useAskWorkspaceDraftStore.getState().pending !== null || useAgentWorkspaceStore.getState().liveRunGuard;
    if (queue || occupied) { setStatus(COPY.handoffQueued); return; }
    if (openHubAskEntry(askAvailable, project.id)) setStatus(COPY.handoffOpened);
    else setStatus(COPY.handoffOpenFailed);
  }
  function returnToActive() {
    if (!askAvailable) return;
    const workspace = useAgentWorkspaceStore.getState();
    if (workspace.hubAskProjectId === project.id) {
      workspace.returnToWorkspace();
    } else if (useEditorStore.getState().document) {
      workspace.openWorkspace();
      onNavigateToAsk();
    } else if (!openHubAskEntry(askAvailable, project.id)) {
      setStatus(COPY.handoffOpenFailed);
    }
  }
  const inventory = read.projectId === project.id ? read.inventory : null;
  const pending = read.projectId !== project.id || read.pending;
  const ready = !pending && !read.failure && inventory !== null && !inventory.paused;
  const readStatus = pending ? inventory ? COPY.returnRefreshing : COPY.returnLoading
    : read.failure ? read.failure === 'storage-unavailable' ? COPY.returnReadFailed : COPY.storageFailure[read.failure]
      : inventory?.paused ? COPY.storageFailure['context-paused']
        : inventory?.fence && inventory.records.length === 0 ? COPY.forgottenState
          : inventory?.records.length === 0 ? COPY.returnEmpty : COPY.returnReady;
  return <ProjectContextReturnCard projectName={project.name} objective={inventory?.brief?.objective ?? null}
    navigationAvailable={askAvailable} handoffAvailable={ready}
    readStatus={readStatus} actionStatus={read.projectId === project.id ? status : null} refreshing={pending}
    onRefresh={() => readOwner.current?.refresh()}
    manifest={null} activeAssignment={activeAssignment} availability={ready ? { enabled: true } : { enabled: false, reason: 'stale-context' }}
    canPreparePreview={ready} onPreparePreview={() => handoff('preview')} onPreview={() => handoff('preview')}
    onEditContext={() => handoff('edit-context')} onStartFresh={() => handoff('fresh')}
    onQueueProject={() => handoff('preview', true)}
    onReturnToActive={returnToActive}
    savedContext={<div className="space-y-2">
      {inventory && !ready && <p className="text-[12px] text-secondary">{pending ? COPY.historical : COPY.returnHistorical}</p>}
      {inventory?.records.map(record => <p key={record.id} className="whitespace-pre-wrap break-words text-[12px] text-secondary">
        {record.payload.kind === 'direction' ? record.payload.name : 'text' in record.payload ? record.payload.text : COPY.kind[record.payload.kind]}
        {' · '}{COPY.disposition[record.disposition]}</p>)}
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
