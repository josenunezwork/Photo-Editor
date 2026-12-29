import type { KeyboardEvent } from 'react';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { redoCanvasDraft, undoCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

/** The last value each Ask box held after a person's own edit; a box with no entry was never edited by hand. */
const askBoxTypedValue = new WeakMap<HTMLTextAreaElement, string>();

/** Starts noting a person's own edits in Ask's box (a value set by Ask, as after a send, fires no input event). */
export function watchAskBox(box: HTMLTextAreaElement | null): HTMLTextAreaElement | null {
  if (box && !askBoxTypedValue.has(box)) {
    askBoxTypedValue.set(box, '\u0000');
    box.addEventListener('input', () => { askBoxTypedValue.set(box, box.value); });
  }
  return box;
}

/**
 * Cmd+Z / Cmd+Shift+Z (Ctrl+Z / Ctrl+Shift+Z, Ctrl+Y) pressed in Ask's empty box when the box has no words of its own to
 * take back: the press belongs to the photo. A box the person emptied by hand keeps its own undo, so the words come back.
 */
export function askEmptyBoxHistory(event: KeyboardEvent<HTMLElement>, box: HTMLTextAreaElement | null): 'undo' | 'redo' | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || box === null || event.target !== box || box.value !== ''
    || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || askBoxTypedValue.get(box) === '') return null;
  const key = event.key.toLowerCase();
  return key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey ? 'redo' : null;
}

/** No open modal, no Hub, no isolation or quarantine, and no tab on its way. */
function askSessionAllowsDocumentHistory(): boolean {
  if (hasOpenModalLayer()) return false;
  const editor = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  return !editor.hubOpen && !editor.automationDocumentIsolationActive
    && editor.automationIsolationQuarantine === null && editor.studioPublicationTransitionQuarantine === null
    && !tabs.busy && !tabs.transitioning && tabs.automationLease === null && tabs.automationIsolation === null;
}

/**
 * Runs the photo's Undo or Redo from Ask's empty box under the same safety guards as the global keymap:
 * what is open or running goes first, and no older step goes from under a draft that is not registered for Undo.
 * Non-text Ask controls and the draft bar route through `shortcutBoundaries.ts` and `keymap.ts` instead.
 */
export function runAskEmptyBoxHistory<C extends { readonly id: string; readonly enabled: boolean; readonly run: () => unknown }>(
  event: KeyboardEvent<HTMLElement>,
  box: HTMLTextAreaElement | null,
  commands: readonly C[] | undefined,
  hasOpenDraft: boolean,
): boolean {
  const history = askEmptyBoxHistory(event, box);
  if (!history) return false;
  if (!askSessionAllowsDocumentHistory() || fullResolutionBlockReason(useEditorStore.getState().document?.id) !== null) return false;
  if (history === 'redo' ? redoCanvasDraft() : undoCanvasDraft()) {
    event.preventDefault();
    return true;
  }
  if (history === 'undo' && hasOpenDraft) return false;
  const command = commands?.find(entry => entry.id === `editor.edit.${history}` && entry.enabled);
  if (!command) return false;
  event.preventDefault();
  void command.run();
  return true;
}
