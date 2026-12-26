import type { KeyboardEvent } from 'react';

/** A button that is one of several choices in a dialog and is the chosen one. Tiles that are not radios carry the mark. */
const CHOSEN = 'button[role="radio"][aria-checked="true"], button[data-dialog-choice][aria-pressed="true"]';

/** Controls where Enter owns its own behaviour (multiline text, popups, links, disclosures, or ordinary buttons). */
const OWNS_ENTER = [
  'textarea',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="option"]',
  '[role="menu"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="tab"]',
  '[role="treeitem"]',
  'select',
  'summary',
  'a[href]',
].join(', ');

/** Non-button controls inside a dialog where Enter has no native action and should press the dialog's main button. */
const SUBMITTABLE_CONTROL = [
  '[role="slider"]',
  'input[type="range"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
].join(', ');

const SINGLE_LINE_INPUT =
  'input:not([type="hidden"]):not([type="file"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="search"])';

function isActionableButton(button: HTMLButtonElement | null): button is HTMLButtonElement {
  return Boolean(button && !button.disabled && button.getAttribute('aria-disabled') !== 'true');
}

function formAssociatedButton(scope: Element | null, formId: string, selector: string): HTMLButtonElement | null {
  if (!scope || !formId) return null;
  for (const button of scope.querySelectorAll<HTMLButtonElement>(selector)) {
    if (button.getAttribute('form') === formId) return button;
  }
  return null;
}

function formNativeSubmit(form: HTMLFormElement, scope: Element | null): HTMLButtonElement | null {
  const inside = form.querySelector<HTMLButtonElement>('button[type="submit"], button:not([type])');
  if (inside) return inside;
  return formAssociatedButton(scope, form.id, 'button[type="submit"], button:not([type])');
}

/** Finds the primary non-destructive action button of the enclosing non-alert dialog, before filtering disabled state. */
export function findDialogPrimaryActionCandidate(
  from: Element,
  options?: { readonly includePlainFormSubmit?: boolean },
): HTMLButtonElement | null {
  const dialog = from.closest('[role="dialog"]');
  if (!dialog) return null;
  const form = from.closest('form');
  if (form) {
    const visibleFormMarked = form.querySelector<HTMLButtonElement>('button[data-dialog-form-submit]:not([aria-hidden="true"])')
      ?? formAssociatedButton(dialog, form.id, 'button[data-dialog-form-submit]:not([aria-hidden="true"])');
    if (visibleFormMarked) return visibleFormMarked;
    const visibleDialogMarked = dialog.querySelector<HTMLButtonElement>('button[data-dialog-form-submit]:not([aria-hidden="true"])');
    if (visibleDialogMarked) return visibleDialogMarked;
    const hiddenFormMarked = form.querySelector<HTMLButtonElement>('button[data-dialog-form-submit]');
    if (hiddenFormMarked) {
      // When a form holds an aria-hidden proxy beside a visible form-associated footer submit (e.g. Trim / Canvas Size),
      // prefer the visible footer button so its disabled or aria-disabled state is honoured.
      const visibleFormSubmit = formAssociatedButton(dialog, form.id, 'button[type="submit"]:not([aria-hidden="true"])');
      return visibleFormSubmit ?? hiddenFormMarked;
    }
  }
  const visibleMarked = dialog.querySelector<HTMLButtonElement>('button[data-dialog-form-submit]:not([aria-hidden="true"])');
  if (visibleMarked) return visibleMarked;
  const marked = dialog.querySelector<HTMLButtonElement>('button[data-dialog-form-submit]');
  if (marked) return marked;
  if (options?.includePlainFormSubmit !== false) {
    const submit = dialog.querySelector<HTMLButtonElement>('button[type="submit"]:not([aria-hidden="true"])');
    if (submit) return submit;
  }
  // Never fall back to a destructive button: only an explicit form submit or primary non-danger action qualifies.
  return dialog.querySelector<HTMLButtonElement>('button.btn-solid:not(.btn-danger):not([aria-hidden="true"])');
}

/** Finds the primary non-destructive action button of the enclosing non-alert dialog, if enabled. */
export function findDialogPrimaryAction(from: Element): HTMLButtonElement | null {
  const candidate = findDialogPrimaryActionCandidate(from);
  return isActionableButton(candidate) ? candidate : null;
}

/**
 * Unmodified Enter inside a dialog presses the main non-destructive action from sliders, checkboxes, input switches,
 * radios, chosen choice tiles, and single-line fields (excluding search boxes) outside a native-submitting form —
 * never inside multiline text, menus, or ordinary buttons.
 */
export function pressDialogActionFromChoice(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'Enter' || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing
    || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
    || !(event.target instanceof Element)) return;
  const target = event.target;
  // Portaled child layers bubble React events to their parent dialog; only the innermost dialog owns the key.
  if (target.closest('[role="dialog"], [role="alertdialog"]') !== event.currentTarget) return;
  if (target.closest(OWNS_ENTER)) return;

  const isChosen = Boolean(target.closest(CHOSEN));
  const isControl = Boolean(target.closest(SUBMITTABLE_CONTROL));
  const singleLineInput = target.matches(SINGLE_LINE_INPUT) ? (target as HTMLInputElement) : null;

  if (!isChosen && !isControl && !singleLineInput) return;

  // Let a native <form> handle Enter in its own single-line inputs when it already owns a submit button.
  if (singleLineInput?.form) {
    const dialog = singleLineInput.closest('[role="dialog"]');
    const nativeSubmit = formNativeSubmit(singleLineInput.form, dialog);
    if (nativeSubmit) return;
  }

  // Ordinary buttons (Cancel, Close, Reset, unselected choices) keep their own Enter click.
  if (!isChosen && !isControl && target.closest('button, [role="button"]')) return;

  const action = findDialogPrimaryAction(target);
  if (!action) return;
  event.preventDefault();
  action.click();
}
