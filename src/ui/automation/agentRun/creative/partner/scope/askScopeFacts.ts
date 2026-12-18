/**
 * The one place that reads the stores for Ask's scope rule (`askSetScope`). `readAskScopeFacts` reads them now;
 * `useAskScopeFacts` subscribes to the same fields and builds the same facts, so a component re-renders when any of
 * them moves. Both go through `seatOf` and `factsOf`: a change to what a fact means is made there, once.
 *
 * The facts here know only what the stores hold. Ask's own work in a set (the controller's lease depth, the
 * runtime's busy view, the last settled place) is added by the set's scope hook (`useAskSetScope`).
 */
import { useMemo } from 'react';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { LibraryProject } from '@/lib/library/types';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import type { AskScopeFacts } from './askSetScope';

interface SeatInputs {
  readonly projectScopeId: string | null;
  readonly hubAskProjectId: string | null;
  readonly hubAskTransientLeaseCount: number;
  readonly scopeBeforeHubAsk: string | null;
  readonly hubOpen: boolean;
  readonly isolated: boolean;
  readonly hubSection: string;
  readonly hubProjectId: string | null;
}

/**
 * Ask's effective project scope. Hub Ask holds its project while its own work holds the editor, or while the hub
 * shows that project's page; once the hub moves, the scope Ask had in the editor comes back.
 */
function seatOf(input: SeatInputs): string | null {
  if (input.hubAskProjectId === null) return input.projectScopeId;
  if (input.hubAskTransientLeaseCount > 0 || input.isolated) return input.hubAskProjectId;
  return input.hubOpen && input.hubSection === 'projects' && input.hubProjectId === input.hubAskProjectId
    ? input.hubAskProjectId
    : input.scopeBeforeHubAsk;
}

interface FactInputs extends SeatInputs {
  readonly documentId: string | null;
  /** The shown photo's project; the link is a plain function, not a store, so it is read where the facts are built. */
  readonly linkedProjectId: string | null;
}

function linkedProjectIdOf(documentId: string | null): string | null {
  return documentId === null ? null : getProjectDocumentLink(documentId)?.projectId ?? null;
}

function liveProjectIdsOf(projects: readonly LibraryProject[]): ReadonlySet<string> {
  return new Set(projects.filter(project => project.deletedAt === undefined).map(project => project.id));
}

function factsOf(input: FactInputs, liveProjectIds: ReadonlySet<string>): AskScopeFacts {
  return {
    hubOpen: input.hubOpen,
    hubPageProjectId: input.hubOpen && input.hubSection === 'projects' ? input.hubProjectId : null,
    hubRememberedProjectId: input.hubProjectId,
    shown: input.documentId === null ? { kind: 'none' }
      : { kind: 'photo', documentId: input.documentId, projectId: input.linkedProjectId },
    seatedProjectId: seatOf(input),
    transient: input.hubAskTransientLeaseCount > 0 || input.isolated,
    settled: null,
    liveProjectIds,
  };
}

function readSeatInputs(): SeatInputs {
  const workspace = useAgentWorkspaceStore.getState();
  const editor = useEditorStore.getState();
  const library = useLibraryStore.getState();
  return {
    projectScopeId: workspace.projectScopeId,
    hubAskProjectId: workspace.hubAskProjectId,
    hubAskTransientLeaseCount: workspace.hubAskTransientLeaseCount,
    scopeBeforeHubAsk: workspace.editorAskBeforeHub?.projectScopeId ?? null,
    hubOpen: editor.hubOpen,
    isolated: editor.automationDocumentIsolationActive,
    hubSection: library.hubSection,
    hubProjectId: library.hubProjectId,
  };
}

export function readEffectiveAskProjectScopeId(): string | null {
  return seatOf(readSeatInputs());
}

/** The facts as the stores hold them now. `transient` is a store lease or isolation; `settled` is not known here. */
export function readAskScopeFacts(): AskScopeFacts {
  const documentId = useEditorStore.getState().document?.id ?? null;
  return factsOf({ ...readSeatInputs(), documentId, linkedProjectId: linkedProjectIdOf(documentId) }, liveProjectIdsOf(useLibraryStore.getState().projects));
}

function useSeatInputs(): SeatInputs {
  const projectScopeId = useAgentWorkspaceStore(state => state.projectScopeId);
  const hubAskProjectId = useAgentWorkspaceStore(state => state.hubAskProjectId);
  const hubAskTransientLeaseCount = useAgentWorkspaceStore(state => state.hubAskTransientLeaseCount);
  const scopeBeforeHubAsk = useAgentWorkspaceStore(state => state.editorAskBeforeHub?.projectScopeId ?? null);
  const hubOpen = useEditorStore(state => state.hubOpen);
  const isolated = useEditorStore(state => state.automationDocumentIsolationActive);
  const hubSection = useLibraryStore(state => state.hubSection);
  const hubProjectId = useLibraryStore(state => state.hubProjectId);
  return { projectScopeId, hubAskProjectId, hubAskTransientLeaseCount, scopeBeforeHubAsk, hubOpen, isolated, hubSection, hubProjectId };
}

export function useEffectiveAskProjectScopeId(): string | null {
  return seatOf(useSeatInputs());
}

/**
 * `readAskScopeFacts`, subscribed. The object is new only when a fact changes, so it can be an effect dependency.
 * The shown photo's project link is read again on every render, as every caller always has.
 */
export function useAskScopeFacts(): AskScopeFacts {
  const { projectScopeId, hubAskProjectId, hubAskTransientLeaseCount, scopeBeforeHubAsk, hubOpen, isolated, hubSection, hubProjectId } = useSeatInputs();
  const documentId = useEditorStore(state => state.document?.id ?? null);
  const projects = useLibraryStore(state => state.projects);
  const liveProjectIds = useMemo(() => liveProjectIdsOf(projects), [projects]);
  const linkedProjectId = linkedProjectIdOf(documentId);
  return useMemo(() => factsOf(
    { projectScopeId, hubAskProjectId, hubAskTransientLeaseCount, scopeBeforeHubAsk, hubOpen, isolated, hubSection, hubProjectId, documentId, linkedProjectId },
    liveProjectIds,
  ), [projectScopeId, hubAskProjectId, hubAskTransientLeaseCount, scopeBeforeHubAsk, hubOpen, isolated, hubSection, hubProjectId, documentId, linkedProjectId, liveProjectIds]);
}

/**
 * The facts a new set binds under. A set binds a project the library lists, deleted or not, as `runPreparation`
 * always has: the watcher then closes a set bound to a deleted project, with no other set started in its place.
 */
export function readAskSetBindingFacts(): AskScopeFacts {
  return { ...readAskScopeFacts(), liveProjectIds: new Set(useLibraryStore.getState().projects.map(project => project.id)) };
}
