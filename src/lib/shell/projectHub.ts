/**
 * `openProjectHub` — the single cross-store facade for entering the IMP8 Project
 * Hub. The hub's open/closed flag lives on {@link useEditorStore} (`hubOpen`, the
 * orthogonal zenMode-style UI-mode flag) while its section + selected project live
 * on {@link useLibraryStore} (`hubSection`/`hubProjectId`). Every call-site that
 * wants to *show* the hub — the MenuBar wordmark, the Window▸Project Hub command,
 * the tab-strip Home button, the Pro Project panel's open-in-browser button, and
 * the wave-1 deprecated `openProjectsBrowser` shim — funnels through here so the
 * two stores can never drift out of sync.
 */

import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { guardExportDeparture } from './exportDepartureGuard';

/** Options for {@link openProjectHub}; omitted fields leave that store slice untouched. */
export interface OpenProjectHubOptions {
  /** Nav-rail section to land on. When omitted, the current section is kept. */
  section?: 'projects' | 'recents' | 'start';
  /**
   * Projects-section detail-view project to select (`null` returns to the grid).
   * When omitted, the current selection is kept.
   */
  projectId?: string | null;
  /** Runs once the hub has actually moved: at once, or after the export-departure confirmation. Never runs if the person declines. */
  onApplied?: () => void;
}

/**
 * Shows the Project Hub, optionally navigating to a section and/or a project's
 * detail view. Opening is unconditional (unlike leaving, which is guarded by
 * {@link useEditorStore}'s `setHubOpen` invariant); a section/project is only
 * applied when explicitly provided.
 */
export function openProjectHub(options?: OpenProjectHubOptions): void {
  const { section, projectId } = options ?? {};
  // A call that would move an open hub off the page showing a running export asks once first.
  // Anything that changes nothing (the hub is closed, or already on the target) never asks.
  const editor = useEditorStore.getState();
  const library = useLibraryStore.getState();
  const leavesCurrent = editor.hubOpen
    && ((section !== undefined && section !== library.hubSection)
      || (projectId !== undefined && projectId !== library.hubProjectId));
  if (leavesCurrent) {
    guardExportDeparture(() => applyOpenProjectHub(options));
    return;
  }
  applyOpenProjectHub(options);
}

/** Long enough for the project page to load and scroll there; it is also how long the photo keeps its ring. */
const SHOWN_PHOTO_MS = 4_000;

/** Scrolls the open project page to one photo and rings it, as a search result does. */
export function showPhotoInProject(photoId: string): void {
  useLibraryStore.getState().setHubSearchHit(photoId);
  setTimeout(() => {
    const library = useLibraryStore.getState();
    if (library.hubSearchHitRefId === photoId) library.setHubSearchHit(null);
  }, SHOWN_PHOTO_MS);
}

function applyOpenProjectHub(options?: OpenProjectHubOptions): void {
  const { section, projectId, onApplied } = options ?? {};
  useEditorStore.getState().setHubOpen(true);
  const library = useLibraryStore.getState();
  if (section !== undefined) {
    library.setHubSection(section);
  }
  if (projectId !== undefined) {
    library.selectHubProject(projectId);
  }
  onApplied?.();
}

/** Storage notifications leave a project's detail view so the library's storage controls are reachable. */
export function openProjectsForStorage(): void {
  openProjectHub({ section: 'projects', projectId: null });
}
