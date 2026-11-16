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
