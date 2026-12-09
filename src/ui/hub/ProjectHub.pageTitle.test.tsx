// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';

import { ProjectHub, type ProjectHubProps } from './ProjectHub';

function props(): ProjectHubProps {
  return {
    projectsSlot: null, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'),
    sampleTourItems: [],
    quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
    onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(),
    onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {}, onOpenRecent: vi.fn(),
  };
}

beforeEach(() => {
  useEditorStore.setState({ hubOpen: true, document: null });
  useLibraryStore.setState({ hydrated: true, projects: [], hubAdaptiveLandingPending: false });
});

afterEach(cleanup);

describe('Project Hub header title', () => {
  it('keeps the header heading for assistive tech but hides it visually on Projects', () => {
    useLibraryStore.setState({ hubSection: 'projects' });
    render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const heading = screen.getByRole('heading', { level: 1, name: 'Projects' });
    expect(heading.className).toContain('sr-only');
  });

  it('keeps the header title visible on other sections', () => {
    useLibraryStore.setState({ hubSection: 'start' });
    render(<TooltipProvider><ProjectHub {...props()} /></TooltipProvider>);
    const heading = screen.getByRole('heading', { level: 1, name: 'Start' });
    expect(heading.className).not.toContain('sr-only');
  });
});
