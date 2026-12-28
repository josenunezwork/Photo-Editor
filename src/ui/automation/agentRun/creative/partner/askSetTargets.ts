import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { inShownGridOrder, shownGridPhotos } from '@/ui/projects/askSetGridBridge';
import type { AskSetResolvedScope } from './askSetTypes';
import { bindAskSet, type AskScopeFacts, type AskSetVia } from './scope/askSetScope';

/** The scope the last set was moved to by a scope change or by its words. A later plain request runs on it again. */
export interface AskSetRememberedScope {
  readonly projectId: string | null;
  readonly scope: AskSetResolvedScope;
  readonly hubFocusRequest: number | null;
}

/** Exactly these photos of this project, whatever is selected or open. */
export interface AskSetExactPhotos {
  readonly projectId: string;
  readonly refIds: readonly string[];
}

export interface AskSetTargets {
  readonly scope: AskSetResolvedScope;
  readonly project: LibraryProject | null;
  /** The covered project photos, in the grid's order where the request asks for it; empty for the open tabs. */
  readonly photos: readonly LibraryDocumentRef[];
  readonly tabs: readonly { readonly tabId: string; readonly name: string; readonly doc: Document }[];
  readonly selectedIds: ReadonlySet<string>;
  readonly hubFocusRequest: number | null;
  /** The photos are the ones Ask's own review lists on the page, not the grid's selection. */
  readonly reviewed: boolean;
}

/** The photos Ask's last question found, while the page still lists them: "make these brighter" then means those. */
export function reviewedPhotoIds(project: Pick<LibraryProject, 'id' | 'createdAt'>): readonly string[] {
  const view = useProjectTriageStore.getState().view;
  return view?.projectId === project.id && view.createdAt === project.createdAt && view.phase === 'ready' && !view.busy
    ? view.result?.photos.map(photo => photo.id) ?? [] : [];
}

/**
 * Which photos a set request runs on. `runPreparation` drafts exactly these and Ask's scope line names exactly these:
 * both must call this, since a second copy of the rule is how the line would come to name photos the request skips.
 */
export function resolveAskSetTargets({ words, onDevice, facts, via, remembered, override, only = null, excludeCurrentPhoto = false }: {
  /** The request runs wholly on this device, so its photos are numbered as the grid shows them. Engine work keeps project order. */
  readonly onDevice: boolean;
  readonly words: AskSetCompiledIntent['scope'];
  readonly facts: AskScopeFacts;
  readonly via: AskSetVia;
  readonly remembered: AskSetRememberedScope | null;
  readonly override?: AskSetResolvedScope;
  readonly only?: AskSetExactPhotos | null;
  /** Exclude the currently open photo (e.g., "now the others too", "make the others brighter"). */
  readonly excludeCurrentPhoto?: boolean;
}): AskSetTargets {
  const openDoc = useEditorStore.getState().document;
  const linkedProjectRefId = openDoc ? getProjectDocumentLink(openDoc.id)?.refId ?? null : null;
  const binding = bindAskSet(facts, { via, scope: 'project', ...(only ? { offerProjectId: only.projectId } : {}) });
  const project = binding.kind === 'project'
    ? useLibraryStore.getState().projects.find(item => item.id === binding.projectId) ?? null
    : null;
  const workspace = useAgentWorkspaceStore.getState();
  const hubFocusRequest = project && workspace.hubAskProjectId === project.id ? workspace.focusRequest : null;
  const listed = !only && !override && onDevice && words === 'auto' && project ? new Set(reviewedPhotoIds(project)) : null;
  const reviewed = listed !== null && project !== null && project.documents.some(ref => ref.source.kind !== 'placeholder' && listed.has(ref.id));
  const selectedIds = only ? new Set(only.refIds) : reviewed ? listed : project ? new Set(projectPhotoSelection(project.id)) : new Set<string>();
  const tabsState = useDocumentTabsStore.getState();
  const tabs = tabsState.tabs.flatMap(tab => {
    if (excludeCurrentPhoto && tab.id === tabsState.activeTabId) return [];
    const doc = tab.id === tabsState.activeTabId ? openDoc : tab.session?.document;
    return doc ? [{ tabId: tab.id, name: tab.title, doc }] : [];
  });

  // Double-clicking a tile in ProjectDetail leaves that 1 open photo selected; editor-mode
  // auto-scope set requests must not collapse to that single open photo.
  const implicitSingleOpenSelection = !facts.seatedProjectId
    && !workspace.hubAskProjectId
    && selectedIds.size === 1
    && linkedProjectRefId !== null
    && selectedIds.has(linkedProjectRefId);

  let scope: AskSetResolvedScope = override ?? 'project';
  if (!override) {
    if (reviewed) scope = 'selection';
    else if (words === 'tabs') scope = 'tabs';
    else if (words === 'selection' && project && selectedIds.size > 0) scope = 'selection';
    else if (words === 'project' && project) scope = 'project';
    // Opening Ask from the grid is a fresh subject choice. Scope changes inside that review can still persist,
    // provided the remembered scope still has targets (selection is non-empty, or tabs are open).
    else if (
      remembered?.projectId === (project?.id ?? null)
      && remembered.hubFocusRequest === hubFocusRequest
      && (remembered.scope !== 'selection' || (project !== null && selectedIds.size > 0))
      && (remembered.scope !== 'tabs' || tabs.length > 0)
    ) scope = remembered.scope;
    else if (project && selectedIds.size > 0 && !implicitSingleOpenSelection) scope = 'selection';
    else if (project && project.documents.some(ref => ref.source.kind !== 'placeholder')) scope = 'project';
    else scope = 'tabs';
  }

  const covered = scope !== 'tabs' && project
    ? project.documents.filter(ref => ref.source.kind !== 'placeholder'
      && !(excludeCurrentPhoto && linkedProjectRefId !== null && ref.id === linkedProjectRefId)
      && (only ? selectedIds.has(ref.id) : scope === 'project' || selectedIds.has(ref.id)))
    : [];
  const photos = onDevice && project ? inShownGridOrder(covered, shownGridPhotos(project.id)) : covered;
  return { scope, project, photos, tabs, selectedIds, hubFocusRequest, reviewed };
}
