import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { Search, X } from 'lucide-react';

import { leavesMenuForSearch } from '@/lib/shell/searchFromMenu';

import { MENU_FILTER_COPY as COPY } from './menuFilterCopy';

/** A list longer than this gets a filter line at its top; a shorter one keeps plain type-ahead. */
export const MENU_FILTER_ROWS = 12;

export function menuFilterWords(query: string): string[] {
  return query.trim().toLocaleLowerCase('en-US').split(/\s+/).filter(Boolean);
}

/**
 * The rows with every typed word in their own name or, for all but one word, in the name of the group they live in
 * ("mask hide"). Only when no row answers does a group's name alone bring in its rows: "li" must not list all of Lighten.
 */
export function menuFilterFind<Row>(rows: readonly Row[], words: readonly string[], names: (row: Row) => { own: string; group: string }): Row[] {
  const texts = rows.map((row) => {
    const { group, own } = names(row);
    return { group: group.toLocaleLowerCase('en-US'), own: own.toLocaleLowerCase('en-US') };
  });
  const matching = (needsOwn: boolean) => rows.filter((_, index) => {
    const { group, own } = texts[index] ?? { group: '', own: '' };
    return words.every((word) => own.includes(word) || group.includes(word)) && (!needsOwn || words.some((word) => own.includes(word)));
  });
  const own = matching(true);
  return own.length > 0 ? own : matching(false);
}

/** The row Enter should run: the one that starts with what was typed, then one with a word that does, then the first. */
function bestRow(rows: readonly HTMLElement[], query: string): HTMLElement | undefined {
  const typed = query.trim().toLocaleLowerCase('en-US');
  const text = (row: HTMLElement) => (row.textContent ?? '').trim().toLocaleLowerCase('en-US');
  return rows.find((row) => text(row).startsWith(typed)) ?? rows.find((row) => text(row).includes(' ' + typed)) ?? rows[0];
}

interface MenuFilterOptions {
  active: boolean;
  /** The menu or listbox element; it exists by the time this component's layout effects run. */
  surface: () => HTMLElement | null;
  /** The rows that can take focus now, in order. */
  rows: (surface: HTMLElement) => HTMLElement[];
  /** Where focus returns when the last letter is taken back. */
  home?: (surface: HTMLElement) => HTMLElement | null;
  /** Nothing matches, so no row is in hand: a list that previews its rows puts the document back. */
  onNone?: () => void;
}

interface MenuFilter {
  query: string;
  clear: () => void;
}

/**
 * Type-to-filter for a menu or listbox. Focus stays on the rows and never moves to a text field: Radix gives the row
 * under the pointer the focus, so a real field would lose it at the first mouse move, and a hover preview follows
 * focus. The listener is native, on the surface itself, because React also delivers a submenu's keys to its parent.
 */
export function useMenuFilter({ active, home, onNone, rows, surface }: MenuFilterOptions): MenuFilter {
  const [query, setQuery] = useState('');
  const queryRef = useRef('');
  const reads = useRef({ home, onNone, rows, surface });
  reads.current = { home, onNone, rows, surface };
  const change = useCallback((next: string) => { queryRef.current = next; setQuery(next); }, []);
  const clear = useCallback(() => { change(''); }, [change]);

  useLayoutEffect(() => {
    const node = active ? reads.current.surface() : null;
    if (!node) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // Fading out after Escape it still has focus, but the next key is no longer for it.
      if (event.isComposing || node.closest('[data-state="closed"]')) return;
      const typed = queryRef.current;
      const { offsetHeight: height, offsetWidth: width } = node;
      if (event.key === 'Backspace' && typed) change(event.metaKey || event.altKey || event.ctrlKey ? '' : typed.slice(0, -1));
      // Space runs the row in hand until something has been typed; then it is a letter of the query.
      else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey && (typed || event.key !== ' ')) change(typed + event.key);
      else return;
      event.preventDefault();
      event.stopPropagation();
      // The menu keeps its width while its rows come and go.
      if (!node.style.minWidth) node.style.minWidth = `${width.toString()}px`;
      // One that opened upwards keeps its height too: shorter, it would slide down or drop below its button.
      if (!node.style.minHeight && node.dataset.side === 'top') node.style.minHeight = `${height.toString()}px`;
    };
    node.addEventListener('keydown', onKeyDown, true);
    return () => { node.removeEventListener('keydown', onKeyDown, true); };
  }, [active, change]);

  const filtered = useRef(false);
  useLayoutEffect(() => {
    if (!query && !filtered.current) return;
    filtered.current = query !== '';
    const node = reads.current.surface();
    if (!node) return;
    const ready = reads.current.rows(node);
    const target = query ? bestRow(ready, query) : reads.current.home?.(node) ?? ready[0];
    // With no row to hold it, focus waits on the filter line: on the page it would no longer reach this menu's keys. Not
    // on the surface, where Radix passes it on to a row that this same commit removed.
    (target ?? node.querySelector<HTMLElement>('[data-menu-filter]'))?.focus({ preventScroll: true });
    if (query && !target) reads.current.onNone?.();
    target?.scrollIntoView?.({ block: 'nearest' });
  }, [query]);

  return { clear, query };
}

/** The line at the top of a long list. It shows what has been typed; `useMenuFilter` does the listening. */
export function MenuFilterLine({ count, filter }: { count: number; filter: MenuFilter }) {
  const { clear, query } = filter;
  return (
    <div className="sticky -top-1 z-[1] -mx-1 -mt-1 mb-1 flex h-8 shrink-0 items-center gap-1.5 border-b border-hairline bg-panel-raised px-3 text-[12px] outline-none" data-menu-filter={query} role="presentation" tabIndex={-1}>
      <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
      <span aria-hidden="true" className={'min-w-0 flex-1 truncate ' + (query ? 'whitespace-pre text-primary' : 'text-muted')}>{query || COPY.placeholder}</span>
      {query ? (
        // Pointer only: Backspace and Escape do this from the keyboard, and a button is not a valid child of a menu.
        <span aria-hidden="true" className="-mr-1 grid h-5 w-5 shrink-0 place-items-center rounded-inner text-muted hover:bg-control-fill-hover hover:text-primary" onClick={clear}>
          <X className="h-3 w-3" />
        </span>
      ) : null}
      <span aria-live="polite" className="sr-only">{query ? COPY.found(count) : ''}</span>
    </div>
  );
}

export function MenuFilterEmpty() {
  return <div aria-hidden="true" className="px-2 py-3 text-center text-secondary">{COPY.none}</div>;
}

/** Radix closes a menu on Escape from a document listener; with something typed, Escape takes that back first. */
export function escapeClearsFilter(filter: RefObject<MenuFilter | null>, event: { preventDefault: () => void }): boolean {
  if (!filter.current?.query || leavesMenuForSearch(event)) return false;
  event.preventDefault();
  filter.current.clear();
  return true;
}

export type { MenuFilter };
