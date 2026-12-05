import { useCallback, useState, type FocusEvent } from 'react';

interface RovingState {
  readonly active: string | null;
  readonly order: readonly string[];
}

const sameOrder = (a: readonly string[], b: readonly string[]) => a === b || (a.length === b.length && a.every((id, index) => id === b[index]));

/** The card that takes over a section's tab stop: the last one focused, else its nearest surviving neighbour, else the first. */
function resolveActive(state: RovingState, ids: readonly string[]): string | null {
  if (state.active !== null && ids.includes(state.active)) return state.active;
  const index = state.active === null ? -1 : state.order.indexOf(state.active);
  if (index < 0) return ids[0] ?? null;
  const mounted = new Set(ids);
  return [...state.order.slice(index + 1), ...state.order.slice(0, index).reverse()].find(id => mounted.has(id)) ?? ids[0] ?? null;
}

/**
 * Roving focus for one Review results section: one card, and only that card's controls, sit in the Tab order.
 *
 * Cards are named by their `data-project-method-result` id and never by position, because cards mount, unmount
 * and move between sections while a person reviews. `ids` lists the cards the section shows now, in order.
 * Spread `onFocus` on an element that contains every card; give each card and each control inside it `tabIndex(id)`.
 */
export function useRovingResultSection(ids: readonly string[]) {
  const [state, setState] = useState<RovingState>(() => ({ active: ids[0] ?? null, order: ids }));
  const active = resolveActive(state, ids);
  // Adjusting state while rendering keeps the successor lookup one step behind the list, which is what it needs.
  if (active !== state.active || !sameOrder(state.order, ids)) setState({ active, order: ids });
  const onFocus = useCallback((event: FocusEvent<HTMLElement>) => {
    const id = event.target.closest<HTMLElement>('[data-project-method-result]')?.dataset.projectMethodResult;
    if (id) setState(current => current.active === id || !current.order.includes(id) ? current : { ...current, active: id });
  }, []);
  const tabIndex = useCallback((id: string): 0 | -1 => id === active ? 0 : -1, [active]);
  return { active, onFocus, tabIndex };
}
