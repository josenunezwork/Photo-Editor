import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { keyWhileTyping } from './commandKeys';
import { hasOpenModalLayer } from './focusLayer';
import { closeMenuAt } from './searchFromMenu';

// Which surface owns a key event: text fields, local listboxes and dialogs, the automation
// workspace, the Project Hub. `keymap.ts` asks these before it dispatches and re-exports the
// public names. The four it does not re-export (`documentHistoryShortcut`,
// `isStandardEditableTarget`, `isDocumentNavigationBoundary`, `commandChordSurvivesBoundary`)
// exist for that dispatch and for on-canvas boxes that must let its History keys through; import everything
// else through `@/lib/shell/keymap`.

// A closed menubar trigger (`button[role="menuitem"][aria-expanded="false"]`) receives focus after
// Escape closes a menu; let global editor shortcuts keep working there, matching closed Select triggers.
const LOCAL_SHORTCUT_BOUNDARY_SELECTOR = '[role="listbox"], [role="option"], [role="treegrid"], [role="row"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="menuitem"]:not(button[aria-expanded="false"]), [role="menuitemcheckbox"], [role="menuitemradio"]';
// Radix restores focus to the closed Select button after a pick. Let editor shortcuts work there.
const EDITABLE_SHORTCUT_BOUNDARY_SELECTOR = '[role="combobox"]:not(button[aria-expanded="false"]), [data-editor-notice-seat], ' + LOCAL_SHORTCUT_BOUNDARY_SELECTOR;
const EDITOR_CONTROL_SHORTCUT_BOUNDARY_SELECTOR = '[data-editor-control-shortcuts]';
/** The grid roles whose keyboard model owns row navigation. */
const GRID_NAVIGATION_BOUNDARY_SELECTOR = '[role="treegrid"], [role="row"]';
const DOCUMENT_NAVIGATION_BOUNDARY_SELECTOR = GRID_NAVIGATION_BOUNDARY_SELECTOR + ', [role="option"][data-history-index]';
/** Layered surfaces that own the WHOLE event, command chords included. */
const OVERLAY_SHORTCUT_BOUNDARY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"]';

/**
 * A menu, list or dialog fading out after Escape still holds focus for a moment. It is closed for the person, so a key
 * pressed in that moment goes where it would go once the surface is gone.
 */
function isInLeavingLayer(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && target.closest?.('[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]')?.getAttribute('data-state') === 'closed';
}

/**
 * Automation owns its own keys by default, including during document isolation.
 * The Ask column can share editor commands while it sits beside the live document.
 */
export const AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE = 'data-automation-workspace-host';
export const CREATIVE_STUDIO_WORKSPACE_BOUNDARY_ATTRIBUTE = 'data-creative-studio-root';

export function isAutomationWorkspaceTarget(target: EventTarget | null): boolean {
  // An icon-only control's pointer target is the lucide `<svg>`/`<path>`, which is an
  // SVGElement, not an HTMLElement. `closest` is defined on Element, so the narrower check
  // only made every icon button invisible to this exemption — and the canvas tab-transition
  // fence then cancelled the press at `pointerdown`, suppressing the compatibility `click`
  // altogether (R74). The boundary itself is unchanged: only targets inside the two marked
  // subtrees are exempt. `Element` is preferred; `HTMLElement` is the fallback for hosts
  // that define only it (the shell's stub test environment).
  const base = typeof Element !== 'undefined' ? Element : typeof HTMLElement !== 'undefined' ? HTMLElement : null;
  return base !== null
    && target instanceof base
    && (target.closest(`[${AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE}]`) !== null
      || target.closest(`[${CREATIVE_STUDIO_WORKSPACE_BOUNDARY_ATTRIBUTE}]`) !== null);
}

function editorControlShortcutTarget(target: EventTarget | null): Element | null {
  return typeof Element !== 'undefined' && target instanceof Element
    && target.closest(EDITOR_CONTROL_SHORTCUT_BOUNDARY_SELECTOR) ? target : null;
}

type HistoryShortcutEvent = Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'> & Partial<Pick<KeyboardEvent, 'code'>>;
type EditorKeymapEvent = HistoryShortcutEvent & Pick<KeyboardEvent, 'code' | 'defaultPrevented' | 'isComposing' | 'keyCode' | 'target'>;

export function documentHistoryShortcut(event: HistoryShortcutEvent): 'undo' | 'redo' | null {
  if (!(event.metaKey || event.ctrlKey)) return null;
  // Photoshop's Step Backward. Option changes the character on a Mac, so the physical key answers there.
  if (event.altKey) return event.metaKey && !event.ctrlKey && !event.shiftKey && event.code === 'KeyZ' ? 'undo' : null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.metaKey && !event.shiftKey) return 'redo';
  return null;
}

/** Shared session gate for Ask keyboard history: no open modal, no Hub, no isolation/quarantine, and no tab transition. */
export function askSessionAllowsDocumentHistory(): boolean {
  if (hasOpenModalLayer()) return false;
  const editor = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  return !editor.hubOpen && !editor.automationDocumentIsolationActive
    && editor.automationIsolationQuarantine === null && editor.studioPublicationTransitionQuarantine === null
    && !tabs.busy && !tabs.transitioning && tabs.automationLease === null && tabs.automationIsolation === null;
}

function askSharesEditorCommand(event: EditorKeymapEvent): boolean {
  const { target } = event;
  const helpShortcut = (event.key === '?' || event.key === 'F1') && !event.metaKey && !event.ctrlKey && !event.altKey;
  const whileTyping = keyWhileTyping(event) !== null;
  if ((!(event.metaKey || event.ctrlKey) && !helpShortcut && !whileTyping) || event.key === 'Escape' || event.defaultPrevented
    || event.isComposing || event.keyCode === 229 || typeof Element === 'undefined' || !(target instanceof Element)) return false;

  // An inner automation surface owns its keys even when it is displayed inside Ask.
  const host = target.closest(`[${AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE}]`);
  const redoShortcut = documentHistoryShortcut(event) === 'redo' && host?.hasAttribute('data-ask-redo-shortcut') === true;
  // Files, windows and the view: from Ask's own box too, and whatever Ask is showing, as they leave words and photo alone.
  if (!host
    || target.closest(`[${CREATIVE_STUDIO_WORKSPACE_BOUNDARY_ATTRIBUTE}]`)
    || target.closest(EDITABLE_SHORTCUT_BOUNDARY_SELECTOR)
    || !whileTyping && ((redoShortcut ? isStandardEditableTarget(target) : isEditableTarget(target)) || target.closest('[role="textbox"]'))) return false;

  // Read-only shortcut help (? / F1) stays reachable across Ask states (drafts, set review, engine tasks);
  // document-mutating chords below still require `data-ask-document-shortcuts` (or `data-ask-redo-shortcut` for Redo).
  if (helpShortcut) return true;
  if (!whileTyping && !host.hasAttribute('data-ask-document-shortcuts') && !redoShortcut) return false;

  // A selection in an Ask reply still has the browser's text selection shortcuts.
  const key = event.key.toLowerCase();
  if (!event.shiftKey && !event.altKey && (key === 'a' || key === 'c' || key === 'x')
    && target.ownerDocument.getSelection()?.isCollapsed === false) return false;

  const editor = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  return (whileTyping || editor.document !== null && !editor.hubOpen) && !editor.automationDocumentIsolationActive
    && editor.automationIsolationQuarantine === null && editor.studioPublicationTransitionQuarantine === null
    && !tabs.busy && !tabs.transitioning && tabs.automationLease === null && tabs.automationIsolation === null;
}

export function shouldIgnoreGlobalEditorKeymapEvent(event: EditorKeymapEvent): boolean {
  // A focusout with no destination can leave the event aimed at the body
  // while a modal still owns the keyboard.
  if (hasOpenModalLayer()) return true;
  if (isAutomationWorkspaceTarget(event.target)) return !askSharesEditorCommand(event);
  const controlTarget = editorControlShortcutTarget(event.target);
  if (!controlTarget) return false;

  // Inspector controls keep canvas keys local while sharing the document's history.
  // Nested text fields and overlays still own their shortcuts.
  return !documentHistoryShortcut(event) || event.defaultPrevented || event.isComposing || event.keyCode === 229
    || (isTextEntryTarget(controlTarget) && !isNonTextInput(controlTarget)) || Boolean(controlTarget.closest(EDITABLE_SHORTCUT_BOUNDARY_SELECTOR));
}

export function isLocalShortcutBoundary(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement) || isInLeavingLayer(target)) {
    return false;
  }

  const combobox = target.closest?.('[role="combobox"]');
  return Boolean(
    target.closest?.(LOCAL_SHORTCUT_BOUNDARY_SELECTOR)
    || combobox?.getAttribute('aria-expanded') === 'true',
  );
}

/**
 * Strict text-entry check: true only for form fields and contenteditable hosts.
 * Unlike {@link isEditableTarget} it ignores the shortcut-boundary roles
 * (dialog/listbox/option/…), so overlays that ARE dialogs/listboxes — Cull —
 * can run their own single-key models while still yielding to real typing.
 */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/**
 * A closed Select trigger preventDefaults single-key presses on purpose (to skip Radix typeahead),
 * so the global keymap must not read that as "already handled" for it.
 */
export function isClosedSelectTrigger(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.matches('button[role="combobox"][aria-expanded="false"]')
    && !isEditableTarget(target);
}

/** Input types that take no typed text: checkboxes, switches, radios, sliders, colour wells and buttons. */
const NON_TEXT_INPUT_TYPES = new Set(['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'reset', 'file', 'image']);

function isNonTextInput(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement && NON_TEXT_INPUT_TYPES.has((target.type || '').toLowerCase());
}

/** Keys every non-text control keeps: focus moves, Space activation, and value or group navigation. */
const NON_TEXT_INPUT_OWN_KEYS = new Set(['Tab', ' ', 'Spacebar', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
/** A slider or radio has no Enter of its own, so Enter there commits the canvas operation. */
const NON_TEXT_INPUT_WITHOUT_ENTER = new Set(['range', 'radio']);

/**
 * Whether a focused non-text control keeps the event the browser is dispatching to it now. The canvas
 * listeners pass only the target, so this reads `window.event`, and only when that event is aimed at
 * this control. Any other call (no event, or another element's event) answers as before: the control keeps it.
 */
function nonTextInputKeepsCurrentEvent(control: HTMLInputElement): boolean {
  const current = (globalThis as { event?: unknown }).event;
  if (typeof Event === 'undefined' || !(current instanceof Event)) return true;
  // Chromium aims a paste at the text caret, not at the focused control.
  if (current.type === 'paste') return false;
  if (current.target !== control) return true;
  if (typeof KeyboardEvent === 'undefined' || !(current instanceof KeyboardEvent)) return true;
  if (current.code === 'Space' || NON_TEXT_INPUT_OWN_KEYS.has(current.key)) return true;
  if (current.key === 'Enter') return !NON_TEXT_INPUT_WITHOUT_ENTER.has((control.type || '').toLowerCase());
  return false;
}

/**
 * The canvas listeners ask this. A focused checkbox, radio or slider stays editable for the keys it
 * needs (Space, arrows, Enter on a checkbox or button) so they never pan or nudge the canvas. Delete,
 * Escape, Enter on a slider or radio, and a paste go to the canvas as if it had focus. The global keymap
 * asks {@link isStandardEditableTarget}, which lets editor shortcuts through from those controls.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  return (isNonTextInput(target) && nonTextInputKeepsCurrentEvent(target as HTMLInputElement))
    || isEditableExceptNonTextInput(target);
}

function isEditableExceptNonTextInput(target: EventTarget | null): boolean {
  return isStandardEditableTarget(target) || editorControlShortcutTarget(target) !== null || hasOpenModalLayer();
}

export function isStandardEditableTarget(target: EventTarget | null): boolean {
  if (isInLeavingLayer(target)) return false;
  return (isTextEntryTarget(target) && !isNonTextInput(target))
    || (target instanceof HTMLElement && Boolean(target.closest?.(EDITABLE_SHORTCUT_BOUNDARY_SELECTOR)));
}

/**
 * Whether the target sits in the Layers treegrid or one of its navigable rows.
 *
 * Deliberately narrower than {@link isEditableTarget}: it excludes real text entry
 * (the same distinction {@link isTextEntryTarget} was written for) and excludes a
 * row nested inside a dialog, alert dialog or menu, because those surfaces own the
 * whole event and a Cmd+Z escaping one would undo the document behind it.
 */
export function isGridNavigationBoundary(target: EventTarget | null): boolean {
  return isDocumentNavigationBoundary(target, GRID_NAVIGATION_BOUNDARY_SELECTOR);
}

export function isDocumentNavigationBoundary(target: EventTarget | null, selector: string): boolean {
  if (isTextEntryTarget(target) || !(target instanceof HTMLElement)) {
    return false;
  }

  return Boolean(target.closest?.(selector))
    && !target.closest?.(OVERLAY_SHORTCUT_BOUNDARY_SELECTOR);
}

/**
 * Layers and History own row navigation. Their focused rows still route common
 * document commands such as Undo and Save through the editor keymap. Use the
 * History row marker so other listboxes retain their local shortcuts.
 */
export function commandChordSurvivesBoundary(
  event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'target'>,
): boolean {
  return (event.metaKey || event.ctrlKey)
    && isDocumentNavigationBoundary(event.target, DOCUMENT_NAVIGATION_BOUNDARY_SELECTOR);
}

/**
 * A focused Layers or History row takes no paste of its own, so an image pasted there goes to the
 * photo, as Cmd/Ctrl+C from the same row already does.
 */
export function rowPassesPasteToCanvas(target: EventTarget | null): boolean {
  return !hasOpenModalLayer() && isDocumentNavigationBoundary(target, DOCUMENT_NAVIGATION_BOUNDARY_SELECTOR);
}

/**
 * A popover beside the photo (Align, a tool's More, a swatch) edits the document while it stays open, so Undo and Redo
 * pressed there reach the document. It answers as its opener would: one opened from Ask, a dialog or a menu keeps its keys.
 */
export function historyChordSurvivesPopover(event: HistoryShortcutEvent & Pick<KeyboardEvent, 'target'>): boolean {
  if (!documentHistoryShortcut(event) || !(event.target instanceof HTMLElement)
    || (isTextEntryTarget(event.target) && !isNonTextInput(event.target))) return false;
  const seen = new Set<Element>();
  let from: Element | null = event.target;
  while (from && !isAutomationWorkspaceTarget(from)) {
    const owner: Element | null = from.closest(EDITABLE_SHORTCUT_BOUNDARY_SELECTOR);
    if (!owner) return true;
    if (seen.has(owner) || !owner.id || !owner.matches('[data-radix-popper-content-wrapper] [role="dialog"]')) return false;
    seen.add(owner);
    from = owner.ownerDocument.querySelector('[aria-controls="' + CSS.escape(owner.id) + '"]');
  }
  return false;
}

/** Cmd/Ctrl+S alone, wherever it is pressed. */
export function isSaveChord(event: Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'>): boolean {
  return (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's';
}

/**
 * Whether a key goes on to the editor from where the person types or chooses: Save from everywhere, the other keys of
 * `keyWhileTyping` from a text field. Before a key that takes the photo as it stands, a number just typed is taken over,
 * as when its field is left, and a menu closes, also one whose row was chosen a moment ago. The cursor stays in Ask's
 * box, and in words being typed on the photo: what the key starts applies those.
 */
export function leaveFieldForKey(event: Parameters<typeof keyWhileTyping>[0] & Pick<KeyboardEvent, 'target'>): boolean {
  const { target } = event;
  if (!(target instanceof HTMLElement)) return false;
  const key = isSaveChord(event) ? 'photo' : isTextEntryTarget(target) && !isNonTextInput(target) ? keyWhileTyping(event) : null;
  if (key !== 'photo') return key !== null;
  if (target.closest('[role="menu"], [role="listbox"]')) closeMenuAt(target);
  else if (isTextEntryTarget(target) && !target.dataset.inlineTextInput && !isAutomationWorkspaceTarget(target)) target.blur();
  return true;
}

interface CommandPaletteKeyboardEvent {
  altKey?: boolean;
  ctrlKey: boolean;
  key: string;
  metaKey: boolean;
  shiftKey?: boolean;
  target: EventTarget | null;
}

export function isCommandPaletteShortcut(event: CommandPaletteKeyboardEvent): boolean {
  return (!isEditableExceptNonTextInput(event.target) || commandChordSurvivesBoundary(event)) && isCommandPaletteChord(event);
}

/** The chord alone, wherever it is pressed. */
export function isCommandPaletteChord(event: Omit<CommandPaletteKeyboardEvent, 'target'>): boolean {
  return (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k';
}

/**
 * Canvas listeners read the live Hub state because the mounted, inert canvas
 * still receives keys through `window`. The shell keymap has its own Hub
 * allowlist in {@link editorKeymapAllowedInHub}.
 */
export function editorSurfaceKeysSuspended(): boolean {
  return useEditorStore.getState().hubOpen;
}

/** Minimal keyboard-event shape consumed by {@link editorKeymapAllowedInHub}. */
export interface HubKeymapEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * While the Project Hub is open, the global editor keymap early-returns for
 * everything outside this allowlist. Otherwise a
 * hub-focused keystroke would silently flip zen mode ('f'), swap/reset colors
 * ('x'/'d'), pick a tool, or set the background layer's opacity (digits) —
 * exactly the mutations the command palette already refuses with its "Open or
 * create a document first" gating. Pure and event-shaped so both branches are
 * unit-testable in the Node vitest env.
 *
 * Allowed in hub mode:
 * - `Cmd/Ctrl+K` — command palette;
 * - `Cmd/Ctrl+/` — open Ask;
 * - `Cmd/Ctrl+,` — open Preferences on web (desktop handles Settings… / Accounts separately);
 * - `Cmd/Ctrl+N` (no Shift) — new document (Shift+N is New Layer, which needs a
 *   live document and stays gated out);
 * - `Cmd/Ctrl+O` (no Shift/Alt) — open a photo or project file;
 * - `Cmd/Ctrl+S` — save guidance or file copy for the resident project photo;
 * - `Cmd/Ctrl+Shift+P` — toggle the Project Hub;
 * - `?` or `F1` (no command/Alt) — keyboard-shortcuts cheat-sheet.
 */
export function editorKeymapAllowedInHub(event: HubKeymapEvent, canSaveProjectPhoto = false): boolean {
  const command = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();

  if (command && !event.shiftKey && !event.altKey && key === 'k') {
    return true;
  }

  if (command && !event.shiftKey && !event.altKey && key === '/') {
    return true;
  }

  if (command && !event.shiftKey && !event.altKey && key === ',') {
    return true;
  }

  if (command && !event.shiftKey && key === 'n') {
    return true;
  }

  if (command && !event.shiftKey && !event.altKey && key === 'o') {
    return true;
  }

  if (command && !event.shiftKey && !event.altKey && key === 's') {
    return canSaveProjectPhoto;
  }

  if (command && event.shiftKey && key === 'p') {
    return true;
  }

  if ((event.key === '?' || event.key === 'F1') && !command && !event.altKey) {
    return true;
  }

  if (event.key === 'F10' && !event.shiftKey && !command && !event.altKey) {
    return true;
  }

  return false;
}
