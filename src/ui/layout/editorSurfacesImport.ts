/** The one download that holds the editor's chrome: the bars and panels `AppShell` seats and the controls over the photo. */
import { SurfaceGroup } from './LazySurfaceBoundary';

let pending: Promise<typeof import('./lazyEditorSurfaces')> | null = null;

export function importEditorSurfaces(): Promise<typeof import('./lazyEditorSurfaces')> {
  pending ??= import('./lazyEditorSurfaces').catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}

/** One file holds them all, so a missing file is one notice with one Try Again. */
export const editingTools = new SurfaceGroup('Editing Tools');
