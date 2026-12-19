const TABBABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface ModalTabKeyEvent {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  preventDefault: () => void;
}

function hasNegativeExplicitTabIndex(element: HTMLElement): boolean {
  const raw = element.getAttribute('tabindex');
  if (raw === null) return false;
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) || parsed < 0;
}

function isInertNode(node: HTMLElement): boolean {
  return node.hasAttribute('inert') || Boolean((node as HTMLElement & { inert?: boolean }).inert);
}

function isHiddenFromTabOrder(element: HTMLElement, root: HTMLElement): boolean {
  const view = element.ownerDocument?.defaultView ?? globalThis;
  const getStyle = typeof view.getComputedStyle === 'function' ? view.getComputedStyle.bind(view) : null;
  if (getStyle) {
    const { visibility } = getStyle(element);
    if (visibility === 'hidden' || visibility === 'collapse') return true;
  }

  let current: HTMLElement | null = element;
  while (current !== null && current !== root) {
    if (current.hidden || current.hasAttribute('hidden')) return true;
    if (isInertNode(current)) return true;
    if (current.getAttribute('aria-hidden') === 'true') return true;
    if (getStyle && getStyle(current).display === 'none') return true;
    const parent: HTMLElement | null = current.parentElement;
    if (parent?.tagName === 'DETAILS' && !(parent as HTMLDetailsElement).open) {
      const firstSummary = Array.from(parent.children).find((child) => child.tagName === 'SUMMARY');
      if (current !== firstSummary) return true;
    }
    current = parent;
  }
  return false;
}

function isSkippedUncheckedRadio(element: HTMLElement, root: HTMLElement): boolean {
  if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || !element.name || element.checked) {
    return false;
  }
  const scope = element.form ?? root;
  const radios = scope.querySelectorAll<HTMLInputElement>('input[type="radio"]');
  for (const radio of radios) {
    if (radio !== element && radio.name === element.name && radio.checked && !radio.matches(':disabled')) {
      return true;
    }
  }
  return false;
}

/**
 * Returns every keyboard-tabbable descendant inside `root` in DOM order,
 * skipping disabled, negative-tabindex, hidden, inert, aria-hidden, and
 * non-rendered subtrees.
 */
export function tabbableElementsIn(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)).filter((element) => {
    if (element === root) return false;
    if (hasNegativeExplicitTabIndex(element)) return false;
    if (element.matches(':disabled')) return false;
    if (isHiddenFromTabOrder(element, root)) return false;
    if (isSkippedUncheckedRadio(element, root)) return false;
    return true;
  });
}

/**
 * Wraps Tab and Shift+Tab within `root` so keyboard focus stays inside a modal
 * overlay. Returns true when it intercepted the event.
 */
export function trapModalTabKey(event: ModalTabKeyEvent, root: HTMLElement | null): boolean {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey || !root) {
    return false;
  }

  const tabbables = tabbableElementsIn(root);
  if (tabbables.length === 0) {
    event.preventDefault();
    root.focus();
    return true;
  }

  const first = tabbables[0]!;
  const last = tabbables[tabbables.length - 1]!;
  const active = (root.ownerDocument?.activeElement ?? document.activeElement) as HTMLElement | null;
  const inside = active !== null && root.contains(active);
  const inOrder = active !== null && tabbables.includes(active);

  if (event.shiftKey) {
    if (!inside || active === first || !inOrder) {
      event.preventDefault();
      last.focus();
      return true;
    }
    return false;
  }

  if (!inside || active === last || !inOrder) {
    event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}
