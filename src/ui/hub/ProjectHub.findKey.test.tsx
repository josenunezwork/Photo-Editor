// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { shortcutSectionsForContext } from '@/lib/shell/shortcutHelp';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';
import { PAGE_FIND_FIELD } from '@/ui/projects/findField';
import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { PROJECT_HUB_SEARCH_COPY } from './projectHubSearchCopy';

// Stand-in for the projects page: an open project has its own photo search.
function Slot() {
  const projectId = useLibraryStore(state => state.hubProjectId);
  return <><button type="button">Card</button><textarea aria-label="Notes" />
    {projectId ? <input {...PAGE_FIND_FIELD} aria-label="Photos" defaultValue="red" /> : null}</>;
}

const props: ProjectHubProps = {
  projectsSlot: <Slot />, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
  newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
  pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'),
  sampleTourItems: [], quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
  onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(), onImportFolder: vi.fn(), onPasteImage: vi.fn(),
  onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(), onOpenSampleTour: vi.fn(), recentPreview: [],
  recentAssets: {}, onOpenRecent: vi.fn(),
};
const show = (hubProjectId: string | null) => {
  useLibraryStore.setState({ hydrated: true, hubSection: 'projects', hubProjectId,
    projects: [{ id: 'p0', name: 'Chairs', createdAt: 1, updatedAt: 1, documents: [] }] });
  render(<TooltipProvider><ProjectHub {...props} /></TooltipProvider>);
  return screen.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel });
};

beforeEach(() => {
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  useEditorStore.setState({ hubOpen: true, document: null });
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('goes to the Hub search with / from the projects list, and types nothing', () => {
  const search = show(null);
  // fireEvent answers false when the key was taken, so the browser adds no "/" to the field.
  expect(fireEvent.keyDown(screen.getByRole('button', { name: 'Card' }), { key: '/' })).toBe(false);
  expect(document.activeElement).toBe(search);
  expect(document.querySelectorAll('[data-find-field-key]')).toHaveLength(1);
});

it('goes to the photo search on a project page, with its words selected for replacing', () => {
  show('p0');
  fireEvent.keyDown(screen.getByRole('button', { name: 'Card' }), { key: '/' });
  const photos = screen.getByRole<HTMLInputElement>('textbox', { name: 'Photos' });
  expect(document.activeElement).toBe(photos);
  expect([photos.selectionStart, photos.selectionEnd]).toEqual([0, 3]);
  // The Hub's field shows no key it would not answer to here.
  expect(document.querySelector('[data-find-field-key]')).toBeNull();
});

it('leaves / alone while typing, with a modifier, during composition and under a dialog', () => {
  show(null);
  const notes = screen.getByRole('textbox', { name: 'Notes' });
  notes.focus();
  expect(fireEvent.keyDown(notes, { key: '/' })).toBe(true);
  const card = screen.getByRole('button', { name: 'Card' });
  for (const event of [{ key: '/', metaKey: true }, { key: '/', ctrlKey: true }, { key: '/', altKey: true }, { key: '/', keyCode: 229 }, { key: 'f', metaKey: true }]) {
    fireEvent.keyDown(card, event);
  }
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  document.body.append(dialog);
  fireEvent.keyDown(card, { key: '/' });
  expect(document.activeElement).toBe(notes);
  dialog.remove();
});

it('lists / once on each screen of the shortcuts sheet', () => {
  const rows = (context: 'hub' | 'project') => shortcutSectionsForContext(context).flatMap(section => section.rows)
    .filter(row => row.shortcut === '/').map(row => row.action);
  expect(rows('hub')).toEqual(['Find a project or photo']);
  expect(rows('project')).toEqual(['Find a photo']);
});
