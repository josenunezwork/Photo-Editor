import { createCreativePartnerSeriesRuntimeV1, type CreativePartnerSeriesRuntimeV1 } from '@/automationRuntime/creativePartnerSeriesRuntime';
import type { CreativePartnerKeptGraphSnapshotV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';

type KeptGraphBinding = Readonly<{ read: () => CreativePartnerKeptGraphSnapshotV1 | null }>;
/**
 * Every registered Canvas owner, oldest first. A single slot is not enough: the Ask workspace
 * can construct more than one session before it adopts one (React's development double-invoke
 * does exactly that), and the discarded session is released *after* the adopted one registered.
 * A last-writer slot is then cleared by a session nobody is using, and Series preparation
 * refuses `needs-source` while the person is looking at their kept edit.
 */
const bindings: KeptGraphBinding[] = [];
let runtime: CreativePartnerSeriesRuntimeV1 | null = null;

/** All open editor tabs protect their linked saved heads, including inactive documents. */
export function creativePartnerSeriesTargetIsOpenV1(projectId: string, documentRefId: string): boolean {
  const linked = (documentId: string | undefined) => {
    const link = documentId ? getProjectDocumentLink(documentId) : undefined;
    return link?.projectId === projectId && link.refId === documentRefId;
  };
  return linked(useEditorStore.getState().document?.id)
    || useDocumentTabsStore.getState().tabs.some(tab => linked(tab.session?.document?.id));
}

/** Only the private Canvas owner supplies this accessor. Navigation never serializes its native snapshot. */
export function bindCreativePartnerSeriesSourceV1(read: () => CreativePartnerKeptGraphSnapshotV1 | null): () => void {
  const binding: KeptGraphBinding = Object.freeze({ read });
  bindings.push(binding);
  return () => { const index = bindings.lastIndexOf(binding); if (index >= 0) bindings.splice(index, 1); };
}

/**
 * The newest registered owner that still reports a current kept anchor. Order of registration
 * decides nothing on its own: a superseded or disposed session reports no current graph, so
 * falling back past it can never admit a stale anchor — it only refuses to lose a live one.
 */
function readCreativePartnerKeptGraphV1(): CreativePartnerKeptGraphSnapshotV1 | null {
  for (let index = bindings.length - 1; index >= 0; index--) {
    const held = bindings[index]!.read();
    if (held?.isCurrent()) return held;
  }
  return null;
}

function pageHidden(event: PageTransitionEvent) {
  // A cached page returns stopped. A destroyed page releases every retained native artifact.
  if (event.persisted) runtime?.stop(); else disposeCreativePartnerSeriesHostV1();
}
export function disposeCreativePartnerSeriesHostV1(): void {
  const held = runtime; runtime = null; bindings.length = 0;
  if (typeof window !== 'undefined') window.removeEventListener('pagehide', pageHidden);
  held?.dispose();
}

/** Activity observes only an already admitted runtime; lookup never creates native resources. */
export function peekCreativePartnerSeriesRuntimeV1(): CreativePartnerSeriesRuntimeV1 | null {
  return runtime;
}

/** Created only after explicit Series navigation; never hydrates stored records into runnable work. */
export function getCreativePartnerSeriesRuntimeV1(): CreativePartnerSeriesRuntimeV1 {
  if (!runtime) {
    runtime = createCreativePartnerSeriesRuntimeV1({ readKeptGraph: readCreativePartnerKeptGraphV1,
      isOpen: creativePartnerSeriesTargetIsOpenV1,
      isAccountBoundBackup: (projectId) => (
        projectSyncAuthorityProjection(useLibraryStore.getState(), projectId) !== 'local-only'
      ) });
    if (typeof window !== 'undefined') window.addEventListener('pagehide', pageHidden);
  }
  return runtime;
}
