// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { registerExportDepartureGuard } from '@/lib/shell/exportDepartureGuard';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { PROJECT_HUB_SEARCH_COPY } from './projectHubSearchCopy';

function props(): ProjectHubProps {
  return {
    projectsSlot: null, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'),
    sampleTourItems: [], quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(), onImportFolder: vi.fn(), onPasteImage: vi.fn(),
    onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(), onOpenSampleTour: vi.fn(), recentPreview: [],
    recentAssets: {}, onOpenRecent: vi.fn(),
  };
}

beforeEach(() => {
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn(), writable: true });
  useEditorStore.setState({ hubOpen: true, document: null });
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false });
  useLibraryStore.setState({
    hydrated: true, hubSection: 'projects', hubProjectId: 'p0', hubSearchHitRefId: null,
    projects: [
      { id: 'p0', name: 'Running', createdAt: 1, updatedAt: 1, documents: [] },
      { id: 'p1', name: 'Other', createdAt: 1, updatedAt: 2, documents: [{
        id: 'ref-1', title: 'Harbour', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
        source: { kind: 'snapshot', tileDocumentId: 't1' },
      }] },
    ],
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('search-result open while an export is running', () => {
  it('sets no search-hit highlight until the person answers', () => {
    const held: Array<() => void> = [];
    const unregister = registerExportDepartureGuard(proceed => { held.push(proceed); });
    render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const search = screen.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel });
    fireEvent.change(search, { target: { value: 'Harbour' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(held).toHaveLength(1);
    expect(useLibraryStore.getState().hubSearchHitRefId).toBeNull();
    expect(useLibraryStore.getState().hubProjectId).toBe('p0');
    held[0]();
    expect(useLibraryStore.getState().hubProjectId).toBe('p1');
    expect(useLibraryStore.getState().hubSearchHitRefId).toBe('ref-1');
    unregister();
  });
});
