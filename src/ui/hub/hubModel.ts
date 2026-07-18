/**
 * Pure, React-free model helpers for the IMP8 Project Hub shell. Everything the
 * hub can decide without rendering — the fixed nav-rail section order, the
 * adaptive landing section, and the Continue-strip card projection — lives here
 * so it is exercised by node-environment vitest (see `hubModel.test.ts`) rather
 * than left to the browser pass. The React shell (`ProjectHub.tsx`) imports these
 * and renders; it owns no branching logic that isn't reflected in this module.
 */

import type { DocumentTabSummary } from '@/lib/documentTabs';

/** The three hub nav-rail sections, in fixed display order (Projects → Recents → Start). */
export type HubSection = 'projects' | 'recents' | 'start';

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

/** A single Continue-strip card: one live `kind:'document'` tab. */
export interface ContinueTabCard {
  tabId: string;
  title: string;
  dirty: boolean;
}

/**
 * Projects the open document tabs onto the Continue-strip cards: only
 * `kind:'document'` tabs qualify (an `empty` placeholder tab is not a document
 * to continue), preserving tab order. An empty result means the strip does not
 * render at all.
 */
export function continueStripCards(tabs: readonly DocumentTabSummary[]): ContinueTabCard[] {
  return tabs
    .filter((tab) => tab.kind === 'document')
    .map((tab) => ({ tabId: tab.id, title: tab.title, dirty: tab.dirty }));
}
