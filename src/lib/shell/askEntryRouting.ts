import { rememberAskTriageProject } from '@/lib/library/askProjectTriageContext';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from './agentWorkspaceLayout';
import { takeEngineLinkArrival } from './engineOffer';
import { hubEnginePhoto } from '@/lib/shell/askEngineEntry';

/** Navigation only. Opening Ask captures no photo and submits no request. */
export function openAskEntry(available: boolean): boolean {
  const workspace = useAgentWorkspaceStore.getState();
  if (!available || workspace.liveRunGuard) return false;
  const library = useLibraryStore.getState();
  useAgentWorkspaceStore.setState({
    hubAskProjectId: null,
    editorAskBeforeHub: null,
    projectScopeId: useEditorStore.getState().hubOpen && library.hubSection === 'projects' ? library.hubProjectId : null,
  });
  workspace.setSurface('ask');
  workspace.openWorkspace();
  return true;
}

/** Opens Ask seated beside a project in the Hub without overwriting the editor's Ask context. */
export function openHubAskEntry(available: boolean, projectId: string): boolean {
  if (!available) return false;
  const library = useLibraryStore.getState();
  if (!useEditorStore.getState().hubOpen || library.hubSection !== 'projects') return false;
  if (library.hubProjectId !== null && library.hubProjectId !== projectId) return false;
  return useAgentWorkspaceStore.getState().openHubProjectAsk(projectId);
}

/**
 * The hub's own Ask entry on a project page, shared by the hub's Ask chip and the page's group-engine line: Ask seated
 * beside `projectId`'s page, with the project remembered for Ask's triage. `openAskEntry` is not a stand-in here: with
 * the hub open it leaves Ask un-seated, so from the hub it shows nothing.
 */
export function openHubProjectAskEntry(available: boolean, projectId: string): boolean {
  if (!openHubAskEntry(available, projectId)) return false;
  rememberAskTriageProject(projectId, useEditorStore.getState().document?.id ?? null);
  return true;
}

/**
 * UX10 F2 — the image worker's printed link lands in Ask (ADR 0097): the same navigation as Open Ask, once per
 * arrival. It reads no token and checks, captures, chooses and starts nothing; the engine panel's own offer does
 * the one prefill. Returns whether Ask opened, so the caller can leave the Start screen the way Open Ask does.
 */
export function openAskOnEngineLinkArrival(available: boolean): boolean {
  return takeEngineLinkArrival() && openAskEntry(available);
}

/** What became of a project page's open: `reported` means the page already told the person why it failed. */
export type HubAskPhotoOpenResult = 'opened' | 'reported' | 'failed' | 'gone';
export interface HubAskPhotoOpener {
  /** Opens one of the page's photos in the editor, as a double-click on its tile does. */
  readonly open: (refId: string) => Promise<HubAskPhotoOpenResult>;
  /** Tells the person, in one plain sentence, why nothing opened. */
  readonly say: (message: string) => void;
}
export const hubPhotoOpeners = new Map<string, HubAskPhotoOpener>();
export function registerHubAskPhotoOpener(projectId: string, opener: HubAskPhotoOpener): () => void {
  hubPhotoOpeners.set(projectId, opener);
  return () => { if (hubPhotoOpeners.get(projectId) === opener) hubPhotoOpeners.delete(projectId); };
}

/**
 * Whether the page would take an engine request but cannot tell which one photo it is for, so the caller can ask with a
 * control instead of ending on a message. A live run and a photo that is gone keep their own messages.
 */
export function hubAskEnginePhotoUnchosen(projectId: string): boolean {
  if (!hubPhotoOpeners.has(projectId) || useAgentWorkspaceStore.getState().liveRunGuard) return false;
  const { photos, gone, refId } = hubEnginePhoto(projectId);
  return photos.length > 1 && !gone && refId === undefined;
}

