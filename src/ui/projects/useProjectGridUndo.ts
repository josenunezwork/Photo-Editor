import { useEffect, useRef } from 'react';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { documentHistoryShortcut, isAutomationWorkspaceTarget, isTextEntryTarget } from '@/lib/shell/shortcutBoundaries';

/** The product groups while they are shown: they put a grouping back themselves, to keep focus on the photo that moves. */
export interface ProductFamilyUndoPort { undo: (change: ProjectChange) => Promise<void> }

interface Ports {
  /** Something in front of the grid owns the keys: a dialog, a version preview or the rename form. */
  covered: boolean;
  isCurrentView: () => boolean;
  undoNewest: () => void;
  redoNewest: () => void;
  onSelectAllShown?: () => void;
}

/** Selection checkboxes are inputs too, but hold no text to undo. */
function ownsTextUndo(target: EventTarget | null): boolean {
  return (isTextEntryTarget(target) && !(target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio')))
    || (typeof Element !== 'undefined' && target instanceof Element
      && target.closest('[role="textbox"], [contenteditable]:not([contenteditable="false"])') !== null);
}

function overlayOpen(): boolean {
  return document.querySelector(
    '[role="dialog"]:not([data-project-doc-details]):not([data-state="closed"]):not([hidden]), '
    + '[role="alertdialog"]:not([data-state="closed"]):not([hidden]), '
    + '[role="menu"]:not([data-state="closed"]):not([hidden])',
  ) !== null;
}

/**
 * Cmd+Z, Shift+Cmd+Z and Cmd+A for the whole project page: one listener, so they work from a photo, a star in the
 * details panel or the selection bar alike. Undo and Redo are the editor's own chords (`documentHistoryShortcut`),
 * scoped to this page while the editor is behind it; they never reach the document's History.
 */
export function useProjectGridUndo(bindings: Ports): void {
  const ports = useRef(bindings);
  ports.current = bindings;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const history = documentHistoryShortcut(event);
      const selectAll = !history && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
        && event.key.toLowerCase() === 'a' && Boolean(ports.current.onSelectAllShown);
      if (!history && !selectAll) return;
      // Ask beside the project owns its own keys, its buttons included.
      if (ownsTextUndo(event.target) || isAutomationWorkspaceTarget(event.target) || overlayOpen() || !ports.current.isCurrentView()) return;
      if (selectAll) {
        if (ports.current.covered) return;
        event.preventDefault();
        ports.current.onSelectAllShown?.();
        return;
      }
      event.preventDefault();
      if (ports.current.covered) return;
      if (history === 'redo') ports.current.redoNewest();
      else ports.current.undoNewest();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
