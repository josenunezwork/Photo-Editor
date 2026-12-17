import { useSyncExternalStore } from 'react';

/** Which name for the marked area the pointer or focus is on: the composer chip, the tag on the photo, or neither. */
export type AskAreaLinkedFrom = 'chip' | 'tag' | null;

let linked: AskAreaLinkedFrom = null;
let section: HTMLElement | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const emit = () => { for (const listener of [...listeners]) listener(); };

export function setAskAreaLinked(from: AskAreaLinkedFrom): void {
  if (linked === from) return;
  linked = from;
  section?.toggleAttribute('data-ask-area-linked', linked !== null);
  emit();
}

export function useAskAreaLinked(): AskAreaLinkedFrom {
  return useSyncExternalStore(subscribe, () => linked, () => linked);
}

/**
 * The ref of the overlay's `<section>`. The store writes `data-ask-area-linked` on it directly, so hovering a chip
 * never re-renders the overlay; React leaves the attribute alone because it is not one of the section's props.
 */
export function bindAskAreaLinkSection(element: HTMLElement | null): void {
  if (section === element) return;
  section = element;
  section?.toggleAttribute('data-ask-area-linked', linked !== null);
  emit();
}

/** The overlay's section while it draws on the photo, null otherwise: the tag shows only beside a drawn mark. */
export function useAskAreaLinkSection(): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => section, () => null);
}
