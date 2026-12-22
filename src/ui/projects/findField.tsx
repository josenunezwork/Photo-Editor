import { isAutomationWorkspaceTarget, isTextEntryTarget } from '@/lib/shell/shortcutBoundaries';
import { KEY_CAP } from './projectButtonStyles';

/** Marks the page's own search field, which `/` reaches before the Hub's. */
export const PAGE_FIND_FIELD = { 'data-page-find-field': 'true' } as const;

/** Surfaces that own the keyboard while they are open. The Hub's results list is not one: it belongs to the field. */
const KEY_OWNERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]:not([data-hub-search-results]), [data-ask-set-review]';

/**
 * Whether this key is the Hub's `/`, which moves to the search field. `/` alone: Cmd+/ opens Ask, and Cmd+F stays the
 * browser's here and Repeat Last Filter in the editor. Never while something is being typed, inside Ask, or under a dialog or menu.
 */
export function isFindFieldKey(event: KeyboardEvent): boolean {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented
    || event.isComposing || event.keyCode === 229) return false;
  if (isTextEntryTarget(event.target) || isAutomationWorkspaceTarget(event.target)) return false;
  return !Array.from(document.querySelectorAll(KEY_OWNERS)).some(owner => owner.closest('[hidden], [inert]') === null);
}

/** Focuses the page's own search field inside `root`, or else `fallback`, with its text selected for replacing. */
export function focusFindField(root: ParentNode | null, fallback: HTMLInputElement | null): boolean {
  const field = Array.from(root?.querySelectorAll<HTMLInputElement>('[data-page-find-field]') ?? [])
    .find(candidate => candidate.closest('[hidden], [inert]') === null) ?? fallback;
  if (!field) return false;
  field.focus();
  field.select();
  return true;
}

/** The `/` at the right edge of an empty search field that is not in use; the field needs `peer`. */
export function FindFieldKeyCap({ className = '' }: { readonly className?: string }) {
  return <span aria-hidden="true" data-find-field-key="true"
    className={`${KEY_CAP} pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 peer-focus:hidden [@media(pointer:coarse)]:hidden ${className}`}>/</span>;
}
