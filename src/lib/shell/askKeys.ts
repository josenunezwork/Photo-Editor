/**
 * The keys Ask and the engine's result review share. Pure, like `cullKeys.ts`: the surfaces interpret a small action
 * union, so the key model is testable without a DOM and the shortcuts sheet and the in-panel Keys list come from the
 * same rows as the handlers.
 *
 * - `K` keeps the draft or result in view; `Esc` discards it; `H` held shows Before; `]` / `[` step to the next or
 *   previous look, option or set photo.
 * - Sending is the composer's own Enter (and Cmd/Ctrl+Enter), so it is listed here but not mapped.
 * - Esc leaves the Ask composer or another empty text field (`leave-field`) so review keys become reachable
 *   without the mouse. Other keys in a text field belong to that field.
 * - A menu, list box or dialog opened inside the surface owns its keys; one the surface itself sits in does not.
 * - Any Cmd, Ctrl or Alt chord, and any key during input-method composition, is left alone.
 * - The composer adds three keys of its own (`askComposerFocusKey`, `askAreaToolChord`): `/` puts the caret in the
 *   request box from anywhere that takes no typing, and Point and Brush toggle by chord, from the field too.
 */

export type AskKeyAction = 'keep' | 'discard' | 'before' | 'next' | 'previous' | 'leave-field';

export interface AskKeyEvent {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly target: EventTarget | null;
  readonly isComposing?: boolean;
  readonly keyCode?: number;
}

/** Layered controls with a keyboard model of their own; inside the surface they keep every key. */
const OWNED_KEYS_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="combobox"]';

function isTextField(target: Element): target is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  // A checkbox, radio or button input takes no typing, so the surface keys stay live on it.
  return target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(target.type);
}

/**
 * Maps a keydown inside `surface` to an action, or `null` when the key is not the surface's to take. `surface` is the
 * element the listener sits on; overlays that contain it (a modal sheet around Ask) do not silence it.
 */
export function askKeyAction(event: AskKeyEvent, surface: Element | null): AskKeyAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.keyCode === 229) return null;
  const target = event.target;
  if (!(target instanceof Element)) return null;
  if (isTextField(target) || (target instanceof HTMLElement && (target.isContentEditable || target.closest('[contenteditable]:not([contenteditable="false"])') !== null))) {
    if (event.key !== 'Escape' || target instanceof HTMLSelectElement) return null;
    if (target instanceof HTMLTextAreaElement && target.dataset.askComposer === 'true') return 'leave-field';
    const empty = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target.value.length === 0 : (target.textContent ?? '') === '';
    return empty ? 'leave-field' : null;
  }
  const owner = target.closest(OWNED_KEYS_SELECTOR);
  if (owner && (surface === null || (surface.contains(owner) && owner !== surface))) return null;
  switch (event.key) {
    case 'k': case 'K': return 'keep';
    case 'Escape': return 'discard';
    case 'h': case 'H': return 'before';
    case ']': return 'next';
    case '[': return 'previous';
    default: return null;
  }
}

/**
 * Whether Escape at `target` may first close an overlay the surface opened over the photo (the 1:1 loupe), before it
 * leaves a field or discards the draft. A plain text field gives Escape no meaning of its own, so the overlay takes it
 * there too; a select, and a menu, list box or dialog inside the surface, keep their own Escape.
 */
export function askEscapeClosesOverlay(event: AskKeyEvent, surface: Element | null): boolean {
  if (event.key !== 'Escape' || event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.keyCode === 229) return false;
  const target = event.target;
  if (!(target instanceof Element) || target instanceof HTMLSelectElement) return false;
  const owner = target.closest(OWNED_KEYS_SELECTOR);
  return !(owner && (surface === null || (surface.contains(owner) && owner !== surface)));
}

/** Whether a keyup ends a Before hold that `H` started. */
export function askKeyEndsBefore(key: string): boolean {
  return key === 'h' || key === 'H';
}

/**
 * Point and Brush chords. Cmd/Ctrl+Shift+P is the Project Hub, so Point takes O ("Object", the nearest free
 * letter); Cmd/Ctrl+Shift+B is free in the editor. Both are matched on the physical key too, so a layout that
 * changes the produced character under Shift still works.
 */
export const ASK_AREA_TOOL_CHORDS = { point: 'Cmd+Shift+O', brush: 'Cmd+Shift+B' } as const;

/** Which area tool a keydown toggles, or `null`. Needs Cmd or Ctrl with Shift, and no Alt or composition. */
export function askAreaToolChord(event: AskKeyEvent & { readonly shiftKey: boolean; readonly code?: string }): 'point' | 'brush' | null {
  if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.isComposing || event.keyCode === 229) return null;
  const key = event.key.toLowerCase();
  if (key === 'o' || event.code === 'KeyO') return 'point';
  if (key === 'b' || event.code === 'KeyB') return 'brush';
  return null;
}

/**
 * Whether `/` should put the caret in the Ask composer: no Cmd, Ctrl or Alt, no composition, a target that takes no
 * typing, and no menu, list box or dialog open (unless that dialog holds the composer itself).
 */
export function askComposerFocusKey(event: AskKeyEvent, field: Element | null): boolean {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.keyCode === 229) return false;
  const target = event.target;
  if (target instanceof Element && (isTextField(target) || (target instanceof HTMLElement
    && (target.isContentEditable || target.closest('[contenteditable]:not([contenteditable="false"])') !== null)))) return false;
  for (const overlay of Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'))) {
    if (overlay instanceof HTMLElement && overlay.hidden) continue;
    if (field && overlay.contains(field)) continue;
    return false;
  }
  return true;
}

/** The one list of Ask's keys: the shortcuts sheet, Ask's Keys list and the controls' tooltips read it. */
export const ASK_SHORTCUT_HINTS = [
  { action: 'Send the request', shortcut: 'Cmd+Enter' },
  { action: 'Keep the draft or result', shortcut: 'K' },
  { action: 'Discard the draft or result', shortcut: 'Esc' },
  { action: 'Hold to see Before', shortcut: 'H' },
  { action: 'Next or previous look, option or set photo', shortcut: '] [' },
  { action: 'Leave the request box', shortcut: 'Esc' },
  { action: 'Go to the request box', shortcut: '/' },
  { action: 'Turn Point on or off', shortcut: ASK_AREA_TOOL_CHORDS.point },
  { action: 'Turn Brush on or off', shortcut: ASK_AREA_TOOL_CHORDS.brush },
] as const satisfies ReadonlyArray<{ action: string; shortcut: string }>;

/** `aria-keyshortcuts` values for the controls the keys press. */
export const ASK_ARIA_KEYS = { keep: 'K', discard: 'Escape', before: 'H' } as const;

/** A control's tooltip naming its key, as `Keep (K)`. */
export function askKeyTitle(label: string, key: string): string {
  return `${label} (${key})`;
}
