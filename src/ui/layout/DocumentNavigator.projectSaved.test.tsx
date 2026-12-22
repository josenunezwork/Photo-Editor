// @vitest-environment jsdom
//
// Open Documents agrees with the tab strip: a document saved into a project
// collection reads "Saved" and is not listed under the Unsaved filter.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { TooltipProvider } from '@/ui/primitives';

import { DocumentNavigatorHost } from './DocumentNavigatorHost';
import { DOCUMENT_NAVIGATOR_COPY as copy } from './documentNavigatorCopy';

const tabs: DocumentTabSummary[] = [
  { id: 'saved', kind: 'document', title: 'Saved in project', dirty: true, memoryBytes: 1 },
  { id: 'edited', kind: 'document', title: 'Still edited', dirty: true, memoryBytes: 1 },
];
const hoisted = vi.hoisted(() => ({ savedIds: new Set<string>(), calls: 0 }));

vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActionsView: () => ({ activeDocumentTabId: 'edited', documentTabs: tabs, documentTabsBusy: false }),
}));
vi.mock('@/ui/projects/projectCollectionSaveState', () => ({
  useDocumentTabUnsaved: () => { hoisted.calls += 1; return (tab: { id: string; dirty: boolean }) => tab.dirty && !hoisted.savedIds.has(tab.id); },
}));

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
Element.prototype.scrollIntoView = () => undefined;

afterEach(() => { cleanup(); hoisted.savedIds = new Set(); });

const visit = { active: true, id: 1, hubOpen: false, opener: null };
const renderHost = () => render(<TooltipProvider><DocumentNavigatorHost visit={visit} onClose={vi.fn()} /></TooltipProvider>);

describe('Open Documents and project-saved tabs', () => {
  it('reads Saved for a project-saved tab and keeps Edited for the other', async () => {
    hoisted.savedIds = new Set(['saved']);
    renderHost();
    const rows = await screen.findAllByRole('option');
    expect(hoisted.calls).toBeGreaterThan(0);
    expect(rows[0]?.textContent).toContain(copy.savedState);
    expect(rows[0]?.textContent).not.toContain(copy.editedState);
    expect(rows[1]?.textContent).toContain(copy.editedState);
  });

  it('leaves a project-saved tab out of the Unsaved filter', async () => {
    hoisted.savedIds = new Set(['saved']);
    const user = userEvent.setup();
    renderHost();
    await user.click(await screen.findByRole('radio', { name: copy.unsaved }));
    const rows = screen.getAllByRole('option');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('Still edited');
  });
});
