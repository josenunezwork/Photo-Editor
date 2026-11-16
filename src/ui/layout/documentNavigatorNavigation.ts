import { labeledDocumentTabs } from '@/lib/document/documentTabLabels';
import type { DocumentTabSummary } from '@/lib/document/documentTabs';

export interface DocumentNavigatorResult {
  tab: DocumentTabSummary;
  ordinal: number;
}

export function documentNavigatorResults(tabs: readonly DocumentTabSummary[], query: string, unsavedOnly: boolean): DocumentNavigatorResult[] {
  const needle = query.trim().toLocaleLowerCase();
  return labeledDocumentTabs(tabs).map((tab, index) => ({ tab, ordinal: index + 1 }))
    .filter(({ tab }) => tab.kind === 'document' && (!unsavedOnly || tab.dirty) && tab.title.toLocaleLowerCase().includes(needle));
}

export function initialDocumentNavigatorSelection(results: readonly DocumentNavigatorResult[], activeTabId: string | null): string | null {
  return results.find(({ tab }) => tab.id === activeTabId)?.tab.id ?? results[0]?.tab.id ?? null;
}

export function navigateDocumentResults(
  results: readonly DocumentNavigatorResult[],
  selectedId: string | null,
  key: string,
  modified: boolean,
): string | null | undefined {
  if (key !== 'ArrowDown' && key !== 'ArrowUp' && !(modified && (key === 'Home' || key === 'End'))) return undefined;
  if (results.length === 0) return null;
  if (key === 'Home') return results[0].tab.id;
  if (key === 'End') return results[results.length - 1].tab.id;
  const index = results.findIndex(({ tab }) => tab.id === selectedId);
  if (index < 0) return results[key === 'ArrowUp' ? results.length - 1 : 0].tab.id;
  const next = Math.max(0, Math.min(results.length - 1, index + (key === 'ArrowUp' ? -1 : 1)));
  return results[next].tab.id;
}
