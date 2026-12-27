import type { DocumentTabSummary } from './documentTabs';

/** Retain live labels across publications so closing a tab never renumbers its neighbours. */
export function assignDocumentTabLabels<T extends DocumentTabSummary>(tabs: readonly T[], previous: readonly DocumentTabSummary[] = []): T[] {
  const previousById = new Map(previous.map(tab => [tab.id, tab]));
  const retained = new Map(tabs.flatMap(tab => {
    const before = previousById.get(tab.id);
    const title = before ? (before.title === tab.title ? before.displayTitle : undefined) : tab.displayTitle;
    return title ? [[tab.id, title] as const] : [];
  }));
  const reserved = new Set([...tabs.map(tab => tab.title), ...retained.values()]);
  const used = new Set<string>();
  const ordinals = new Map<string, number>();
  for (const tab of [...previous, ...tabs]) {
    const suffix = tab.displayTitle?.slice(tab.title.length);
    if (suffix && /^ \(\d+\)$/.test(suffix)) {
      ordinals.set(tab.title, Math.max(ordinals.get(tab.title) ?? 1, Number(suffix.slice(2, -1))));
    }
  }
  return tabs.map(tab => {
    let title = retained.get(tab.id) ?? tab.title;
    if (used.has(title) || (!retained.has(tab.id) && [...retained].some(([id, label]) => id !== tab.id && label === title))) {
      let ordinal = (ordinals.get(tab.title) ?? 1) + 1;
      do { title = tab.title + ' (' + ordinal.toString() + ')'; ordinal += 1; }
      while (used.has(title) || reserved.has(title));
      ordinals.set(tab.title, ordinal - 1);
    }
    used.add(title);
    const displayTitle = title === tab.title ? undefined : title;
    return tab.displayTitle === displayTitle ? tab : { ...tab, displayTitle };
  });
}

/** Presentation names never flow back into document names or persisted formats. */
export function labeledDocumentTabs(tabs: readonly DocumentTabSummary[]): DocumentTabSummary[] {
  return assignDocumentTabLabels(tabs).map(tab => tab.displayTitle ? { ...tab, title: tab.displayTitle } : tab);
}

export interface OpenDocumentTab<T> {
  readonly tabId: string;
  readonly title: string;
  readonly document: T;
  readonly isOpen: boolean;
}

/** Display title without a trailing file extension, preserving any duplicate-tab ` (2)` suffix. */
export function stripDocumentTabExtension(label: string): string {
  return label.replace(/\.[a-z0-9]{2,8}(?= \(\d+\)$|$)/iu, '');
}

/** Open document tabs that hold a document, in tab order, using the live active document for the tab in front. */
export function openDocumentTabs<T>(
  tabs: readonly (DocumentTabSummary & { readonly kind?: string; readonly session?: { readonly document: T | null } | null })[],
  activeTabId: string | null,
  activeDocument: T | null,
): OpenDocumentTab<T>[] {
  return tabs.flatMap((tab) => {
    if (tab.kind !== undefined && tab.kind !== 'document') return [];
    const isOpen = tab.id === activeTabId;
    const document = isOpen ? activeDocument : tab.session?.document ?? null;
    return document ? [{ tabId: tab.id, title: stripDocumentTabExtension(tab.displayTitle ?? tab.title), document, isOpen }] : [];
  });
}
