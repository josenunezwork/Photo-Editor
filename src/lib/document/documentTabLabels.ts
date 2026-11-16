import type { DocumentTabSummary } from './documentTabs';

/** Presentation names follow opening order; document names and saved formats stay exact. */
export function labeledDocumentTabs(tabs: readonly DocumentTabSummary[]): DocumentTabSummary[] {
  const reserved = new Set(tabs.map((tab) => tab.title));
  const used = new Set<string>();
  const occurrences = new Map<string, number>();
  return tabs.map((tab) => {
    let ordinal = (occurrences.get(tab.title) ?? 0) + 1;
    let title = tab.title;
    if (used.has(title)) {
      title = tab.title + ' (' + ordinal.toString() + ')';
      while (used.has(title) || reserved.has(title)) {
        ordinal += 1;
        title = tab.title + ' (' + ordinal.toString() + ')';
      }
    }
    occurrences.set(tab.title, ordinal);
    used.add(title);
    return title === tab.title ? tab : { ...tab, title };
  });
}
