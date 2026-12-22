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
  onInvertShown?: () => void;
  /** Moves focus onto a photo when no control has it; false when there is none to take it. */
  onEnterPhotos?: () => boolean;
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

/** Focus on the page itself, as a click on empty space leaves it: no control owns the arrow keys. */
const onPageItself = (target: EventTarget | null): boolean => target === document.body
  || (target instanceof Element && target.hasAttribute('data-project-detail'));

/**
 * Cmd+Z, Shift+Cmd+Z, Cmd+A and Shift+Cmd+I for the whole project page: one listener, so they work from a photo, a star
 * in the details panel or the selection bar alike. Undo and Redo are the editor's own chords (`documentHistoryShortcut`),
 * scoped to this page while the editor is behind it; they never reach the document's History. An arrow key pressed with
 * nothing focused goes to the photos.
 */
export function useProjectGridUndo(bindings: Ports): void {
  const ports = useRef(bindings);
  ports.current = bindings;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const history = documentHistoryShortcut(event);
      const command = event.ctrlKey || event.metaKey;
      if (!history && !command && !event.altKey) {
        if (!/^(?:Arrow(?:Left|Right|Up|Down)|Home|End)$/u.test(event.key) || !onPageItself(event.target)) return;
        if (ports.current.covered || overlayOpen() || !ports.current.isCurrentView()) return;
        if (ports.current.onEnterPhotos?.()) event.preventDefault();
        return;
      }
      const key = event.key.toLowerCase();
      const chord = !history && command && !event.altKey;
      const selectAll = chord && !event.shiftKey && key === 'a' && ports.current.onSelectAllShown !== undefined;
      // The same chord inverts the selection in the editor.
      const invert = chord && event.shiftKey && key === 'i' && ports.current.onInvertShown !== undefined;
      if (!history && !selectAll && !invert) return;
      // Ask beside the project owns its own keys, its buttons included.
      if (ownsTextUndo(event.target) || isAutomationWorkspaceTarget(event.target) || overlayOpen() || !ports.current.isCurrentView()) return;
      if (selectAll || invert) {
        if (ports.current.covered) return;
        event.preventDefault();
        if (invert) ports.current.onInvertShown?.();
        else ports.current.onSelectAllShown?.();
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
