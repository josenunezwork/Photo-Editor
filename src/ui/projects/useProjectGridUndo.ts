import { useEffect, useRef, type RefObject } from 'react';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { isAutomationWorkspaceTarget, isTextEntryTarget } from '@/lib/shell/shortcutBoundaries';
import { newestProjectChange } from '@/state/projectChangeOrder';

/** The product groups while they are shown: they keep focus on the photo that moves, and their saves hold no page reservation. */
export interface ProductFamilyUndoPort { saving: () => boolean; undo: (change: ProjectChange) => void }

interface Ports {
  project: { readonly id: string; readonly createdAt: number };
  busy: boolean;
  isCurrentView: () => boolean;
  families: RefObject<ProductFamilyUndoPort>;
  undo: (change: ProjectChange) => void;
}

/** Selection checkboxes are inputs too, but hold no text to undo. */
function ownsTextUndo(target: EventTarget | null): boolean {
  return isTextEntryTarget(target) && !(target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio'));
}

function overlayOpen(): boolean {
  return document.querySelector(
    '[role="dialog"]:not([data-project-doc-details]):not([data-state="closed"]):not([hidden]), '
    + '[role="alertdialog"]:not([data-state="closed"]):not([hidden]), '
    + '[role="menu"]:not([data-state="closed"]):not([hidden])',
  ) !== null;
}

/**
 * Cmd+Z for the whole project page: one listener and one order, so it works from a photo, a star in the details
 * panel or the selection bar alike. While a write runs the key does nothing: the newest change is not known yet.
 */
export function useProjectGridUndo(bindings: Ports): void {
  const ports = useRef(bindings);
  ports.current = bindings;
  useEffect(() => {
    const undoNewest = () => {
      const { project, busy, families, undo } = ports.current;
      if (busy || families.current?.saving()) return;
      const change = newestProjectChange(project.id, project.createdAt);
      if (!change) return;
      if (change.field === 'productFamily' && families.current) families.current.undo(change);
      else undo(change);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return;
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      // Ask beside the project owns its own keys, its buttons included.
      if (ownsTextUndo(event.target) || isAutomationWorkspaceTarget(event.target) || overlayOpen() || !ports.current.isCurrentView()) return;
      event.preventDefault();
      undoNewest();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
