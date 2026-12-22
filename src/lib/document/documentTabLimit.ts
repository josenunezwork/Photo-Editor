import { countNoun } from '@/lib/shell/copyFormat';

/** The count cap; documentTabs.ts states the contract that moves with it. A leaf, so copy can name the cap without the tab model. */
export const MAX_DOCUMENT_TABS = 24;

/** The one sentence every refused open says at the cap. */
export function documentTabLimitMessage(): string {
  return `Up to ${countNoun(MAX_DOCUMENT_TABS, 'document')} can stay open at once. Save and close a tab before opening another.`;
}
