/**
 * Pure, React-free model helpers for the IMP8 Project Hub shell. Everything the
 * hub can decide without rendering — the fixed nav-rail section order, the
 * adaptive landing section, and the Continue-strip card projection — lives here
 * so it is exercised by node-environment vitest (see `hubModel.test.ts`) rather
 * than left to the browser pass. The React shell (`ProjectHub.tsx`) imports these
 * and renders; it owns no branching logic that isn't reflected in this module.
 */

import type { DocumentTabSummary } from '@/lib/document/documentTabs';

/** The four hub nav-rail sections, in fixed display order. */
export type HubSection = 'projects' | 'recents' | 'start' | 'review';

/** Static metadata for a single hub nav-rail entry. Icons are supplied by the React shell. */
export interface HubSectionMeta {
  section: HubSection;
  /** Rail + segmented-row label (also the button's accessible name). */
  label: string;
}

/**
 * The fixed section list, in display order. Deliberately data (not JSX) so the
 * rail and the below-`sm` segmented row render from one source and the ordering
 * is unit-testable.
 */
export const HUB_SECTION_METAS: readonly HubSectionMeta[] = [
  { section: 'projects', label: 'Projects' },
  { section: 'recents', label: 'Recents' },
  { section: 'start', label: 'Start' },
  { section: 'review', label: 'Review' },
];

/**
 * The section a fresh boot lands on, computed once when the library cache first
 * hydrates (and only if the user hasn't already navigated — see `ProjectHub`).
 * `projects` when the user has durable projects, else `start` — so an empty
 * IndexedDB (every fresh Playwright context) lands on Start and the zero-extra-
 * click "Open the layered sample document" contract survives.
 */
export function initialHubSection(projectCount: number): HubSection {
  return projectCount > 0 ? 'projects' : 'start';
}

/**
 * Whether the hub header's quick actions (New/Open/Import) should render for the
 * given section. Hidden on Start — the Start tiles *are* those three actions, so
 * showing them in the header too would duplicate the CTAs (IMP10 dedup rule).
 * Shown on Projects, Recents, and Review, where no such tiles exist.
 */
export function showHubQuickActions(section: HubSection): boolean {
  return section !== 'start';
}

/**
 * Whether the hub header search (both the sm+ field and the below-`sm` icon)
 * should render at all. Gated on the library having *any* content to search — at
 * least one durable project or one recent entry — so a fresh, empty profile shows
 * no search affordance for a corpus that is provably empty.
 */
export function showHubSearch(projectCount: number, recentCount: number): boolean {
  return projectCount > 0 || recentCount > 0;
}

/**
 * Whether Start should surface its empty-library Projects call-to-action — a
 * one-line footer card that points a projectless user at the Projects section
 * (whose own empty state carries the full pitch and create flow). Shown only when
 * the user has no durable projects; a negative count is treated defensively as
 * none. Pure so the boundary is exercised by node vitest rather than the browser.
 */
export function showStartProjectsCta(projectCount: number): boolean {
  return projectCount <= 0;
}

/** Arrow/Home/End keys that move roving focus within the hub nav rail. */
const RAIL_NAV_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
]);

/**
 * Roving-focus target for the hub nav rail: given the currently-active section
 * and a keyboard event key, returns the section focus should move to, or `null`
 * when the key isn't a rail navigation key (so the caller can let it bubble).
 * Both rail orientations share this helper — the vertical sm+ rail
 * (ArrowUp/ArrowDown) and the below-`sm` segmented row (ArrowLeft/ArrowRight) —
 * plus Home/End jump to the first/last section. Movement wraps at the ends,
 * matching the app's other roving-tabindex controls. Pure so the wrap arithmetic
 * is exercised by node vitest rather than left to the browser pass.
 */
export function nextHubSection(current: HubSection, key: string): HubSection | null {
  if (!RAIL_NAV_KEYS.has(key)) {
    return null;
  }
  const order = HUB_SECTION_METAS.map((meta) => meta.section);
  const index = order.indexOf(current);
  if (index === -1) {
    return null;
  }
  const count = order.length;
  switch (key) {
    case 'Home':
      return order[0] ?? null;
    case 'End':
      return order[count - 1] ?? null;
    case 'ArrowUp':
    case 'ArrowLeft':
      return order[(index - 1 + count) % count] ?? null;
    default: // ArrowDown | ArrowRight
      return order[(index + 1) % count] ?? null;
  }
}

/** A single Continue-strip card: one live `kind:'document'` tab. */
export interface ContinueTabCard {
  tabId: string;
  title: string;
  dirty: boolean;
  isCurrent: boolean;
  /**
   * The tab's 1-based position in the editor's tab strip, set only when another open
   * document has the same title. Each tab is its own document (opening the sample twice
   * builds two), so both cards stay; the position is what tells them apart.
   */
  tabNumber: number | undefined;
}

/**
 * Projects the open document tabs onto the Continue-strip cards: only
 * `kind:'document'` tabs qualify (an `empty` placeholder tab is not a document
 * to continue), preserving tab order. An empty result means the strip does not
 * render at all.
 */
export function continueStripCards(tabs: readonly DocumentTabSummary[], activeTabId: string | null): ContinueTabCard[] {
  const titleCounts = new Map<string, number>();
  for (const tab of tabs) {
    if (tab.kind === 'document') titleCounts.set(tab.title, (titleCounts.get(tab.title) ?? 0) + 1);
  }
  return tabs.flatMap((tab, index) => tab.kind === 'document' ? [{
    tabId: tab.id, title: tab.title, dirty: tab.dirty, isCurrent: tab.id === activeTabId,
    tabNumber: titleCounts.get(tab.title)! > 1 ? index + 1 : undefined,
  }] : []);
}
