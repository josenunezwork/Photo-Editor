import { useEffect, useRef, type RefObject } from 'react';
import { isTextEntryTarget } from '@/lib/shell/shortcutBoundaries';
import { newestProjectGridChange, retireProjectGridChange, type ProjectGridChange, type StoredGridChange } from './projectGridUndo';
import { flagProjectTriage } from './projectTriageActions';

type Change<Kind extends ProjectGridChange['kind']> = Extract<ProjectGridChange, { kind: Kind }>;
/** The product groups while they are shown: they keep focus on the photo that moves, and their saves hold no page reservation. */
export interface ProductFamilyUndoPort { saving: () => boolean; undo: (change: Change<'family'>) => void }

interface Ports {
  project: { readonly id: string; readonly createdAt: number };
  busy: boolean;
  isCurrentView: () => boolean;
  reserve: () => { finish: () => void } | null;
  families: RefObject<ProductFamilyUndoPort>;
  undoStored: (change: StoredGridChange) => void;
  undoRename: (change: Change<'rename'>) => void;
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
    const undoNewest = async () => {
      const { project, busy, reserve, families, undoStored, undoRename } = ports.current;
      if (busy || families.current?.saving()) return;
      const change = newestProjectGridChange(project.id, project.createdAt);
      if (!change) return;
      if (change.kind === 'rename') undoRename(change);
      else if (change.kind === 'family' && families.current) families.current.undo(change);
      else if (change.kind !== 'triage') undoStored(change);
      else {
        const reservation = reserve();
        if (!reservation) return;
        // The review panel reports the outcome and keeps its own Undo for a retry, so a refusal never blocks older changes here.
        try { await flagProjectTriage(true); } finally { retireProjectGridChange(change); reservation.finish(); }
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return;
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      if (ownsTextUndo(event.target) || overlayOpen() || !ports.current.isCurrentView()) return;
      event.preventDefault();
      void undoNewest();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
