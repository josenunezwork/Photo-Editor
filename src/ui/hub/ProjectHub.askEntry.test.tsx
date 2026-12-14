// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import type { RecentFileEntry } from '@/lib/recent/recent';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { PROJECT_HUB_SEARCH_COPY } from './projectHubSearchCopy';

function props(): ProjectHubProps {
  return { projectsSlot: null, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'),
    sampleTourItems: [], quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
    onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(),
    onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {}, onOpenRecent: vi.fn() };
}

beforeEach(() => {
  useLibraryStore.setState({ hydrated: true, projects: [], hubSection: 'start', hubProjectId: null });
  useEditorStore.setState({ hubOpen: true, document: null });
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false, projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null });
});
afterEach(cleanup);

describe('Project Hub Ask entry placement', () => {
  it('sits at the start of the top bar, on the nav left edge, before the page title', () => {
    const { container } = render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const header = container.querySelector('[data-hub-header]') as HTMLElement;
    const nav = container.querySelector('nav[aria-label="Project Hub sections"]') as HTMLElement;
    const ask = screen.getByRole('button', { name: ASK_ENTRY_COPY.open });
    // First thing in the bar: no spacer or title pushes it right of the nav items.
    expect(header.firstElementChild).toBe(ask);
    // Same left inset as the nav (8px) and the same minimum height as a nav item (28px).
    expect(header.className).toContain('sm:pl-2');
    expect(nav.className).toContain('p-2');
    expect(ask.className).toContain('min-h-7');
    expect(nav.querySelector('[data-hub-nav]')?.className).toContain('min-h-7');
    expect(header.querySelector('[aria-hidden="true"].sm\\:w-20')).toBeNull();
    expect(ask.compareDocumentPosition(header.querySelector('h1')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

