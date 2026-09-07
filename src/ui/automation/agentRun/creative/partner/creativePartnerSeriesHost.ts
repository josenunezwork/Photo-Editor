import { createCreativePartnerSeriesRuntimeV1, type CreativePartnerSeriesRuntimeV1 } from '@/automationRuntime/creativePartnerSeriesRuntime';
import type { CreativePartnerKeptGraphSnapshotV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';

let source: Readonly<{ read: () => CreativePartnerKeptGraphSnapshotV1 | null }> | null = null;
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
  const binding = Object.freeze({ read }); source = binding;
  return () => { if (source === binding) source = null; };
}

function pageHidden(event: PageTransitionEvent) {
  // A cached page returns stopped. A destroyed page releases every retained native artifact.
  if (event.persisted) runtime?.stop(); else disposeCreativePartnerSeriesHostV1();
}
export function disposeCreativePartnerSeriesHostV1(): void {
  const held = runtime; runtime = null; source = null;
  if (typeof window !== 'undefined') window.removeEventListener('pagehide', pageHidden);
  held?.dispose();
}

/** Created only after explicit Series navigation; never hydrates stored records into runnable work. */
export function getCreativePartnerSeriesRuntimeV1(): CreativePartnerSeriesRuntimeV1 {
  if (!runtime) {
    runtime = createCreativePartnerSeriesRuntimeV1({ readKeptGraph: () => {
      const held = source?.read(); return held?.isCurrent() ? held : null;
    }, isOpen: creativePartnerSeriesTargetIsOpenV1 });
    if (typeof window !== 'undefined') window.addEventListener('pagehide', pageHidden);
  }
  return runtime;
}
