import { useEffect, useState } from 'react';

import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { openingDocumentBusyLabel } from '@/ui/canvas/busyOverlayCopy';

/** A photo that opens faster than this shows no notice, so ordinary opens do not flash one. */
export const OPENING_NOTICE_DELAY_MS = 400;

/** Titles that name no file: the resting empty tab, and a new canvas. */
const UNNAMED_TITLES: ReadonlySet<string> = new Set([createEmptyDocumentTab('').title, 'Untitled']);

/**
 * The busy label for a file still on its way into its tab, or null. The tab route publishes the pending tab,
 * already named, before it decodes, so the active empty tab under the busy fence is that file.
 */
export function useOpeningDocumentLabel(): string | null {
  const title = useDocumentTabsStore((state) => {
    if (!state.busy) return null;
    const tab = state.tabs.find((candidate) => candidate.id === state.activeTabId);
    return tab?.kind === 'empty' && !UNNAMED_TITLES.has(tab.title) ? tab.title : null;
  });
  const [due, setDue] = useState<string | null>(null);
  useEffect(() => {
    if (title === null) return undefined;
    const timer = window.setTimeout(() => setDue(title), OPENING_NOTICE_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      setDue(null);
    };
  }, [title]);
  return title !== null && due === title ? openingDocumentBusyLabel(title) : null;
}
