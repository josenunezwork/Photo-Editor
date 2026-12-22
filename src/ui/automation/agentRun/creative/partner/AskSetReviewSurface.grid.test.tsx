// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { AskSetReviewSurface } from './AskSetReviewSurface';
import { askSetGridFor, askSetGridResults, hostAskSetGrid, publishAskSetGrid } from './askSetGridResults';
import { useAskSetController } from './useAskSetController';

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return { ...real, refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]) => refs.map(ref => ({ ...ref, thumbnail: null })) };
});
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ warmSubjectCutoutRuntime: async () => {}, computeSubjectCutout: async () => null }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : 140)) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: 6 }, (_, i) => ({ id: `photo-${i + 1}`, title: `Photo ${i + 1}`, width: 4000, height: 3000, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i + 1}` } })) };

beforeEach(() => {
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: 'project' });
  rememberProjectPhotoSelection('project', []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { next += 1; return `blob:preview-${next}`; }
    static revokeObjectURL() {}
  });
});
afterEach(() => { cleanup(); publishAskSetGrid(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

type Controller = ReturnType<typeof useAskSetController>;

/** Ask's panel as the host lays it out: the thread and composer, then the set review under them. */
function Panel({ onController, onReply, grid }: { onController: (c: Controller) => void; onReply: (text: string) => void; grid: boolean }) {
  useEffect(() => grid ? hostAskSetGrid('project') : undefined, [grid]);
  const controller = useAskSetController({ actions: null, onReply });
  onController(controller);
  const { view } = controller;
  return <section data-testid="panel" className="flex flex-col">
    <div data-panel-thread className={view.open && !view.onGrid ? 'h-[42%]' : 'flex-1'}><textarea data-ask-composer="true" aria-label="Ask" /></div>
    <AskSetReviewSurface view={view} inline onToggleChecked={controller.toggleChecked} onKeepTile={() => {}} onKeepAll={() => {}}
      onToggleSkipTile={() => {}} onUndoTile={() => {}} onInspectTile100={() => {}} onCloseInspection={() => {}} onChangeScope={() => {}}
      onChangeFidelity={() => {}} onStop={() => {}} onClose={() => {}} />
  </section>;
}

async function askWarmer(grid: boolean) {
  let controller!: Controller;
  const replies: string[] = [];
  render(<Panel grid={grid} onController={c => { controller = c; }} onReply={text => { replies.push(text); }} />);
  const intent = readAskSetRequest('make these warmer', { hasOpenDocument: false, availableSetCount: 6 });
  if (!intent) throw new Error('Expected a set request');
  await act(() => controller.startSetDraft(intent));
  return { controller: () => controller, replies };
}

it('with set drafts and a grid, no in-panel review node is rendered and the composer is the last element of the panel', async () => {
  const { replies } = await askWarmer(true);
  await waitFor(() => expect(askSetGridFor('project')?.tiles.filter(tile => tile.status === 'ready')).toHaveLength(6));
  const panel = screen.getByTestId('panel');
  expect(panel.querySelector('[data-ask-set-review]')).toBeNull();
  expect(document.querySelector('[data-ask-set-review]')).toBeNull();
  // The thread keeps the panel (no jump) and the composer is the panel's last element.
  expect(panel.querySelector('[data-panel-thread]')!.className).toBe('flex-1');
  const elements = panel.querySelectorAll('*');
  expect(elements[elements.length - 1]).toBe(screen.getByRole('textbox', { name: 'Ask' }));
  // The grid gets six drafts, all ticked; the panel says one line.
  const results = askSetGridResults(askSetGridFor('project')!.tiles);
  expect(results.drafts).toBe(6);
  expect(results.keepAllTileIds).toHaveLength(6);
  expect(replies.at(-1)).toBe('Made all 6 warmer. Check them on the grid.');
  expect(replies.join(' ')).not.toMatch(/initially included|Set Draft Review/u);
});

it('Discard takes back the line that announced the drafts and says no photo changed', async () => {
  const { replies } = await askWarmer(true);
  await waitFor(() => expect(askSetGridFor('project')?.tiles.filter(tile => tile.status === 'ready')).toHaveLength(6));
  act(() => { askSetGridFor('project')!.onDiscard(); });
  expect(replies.at(-1)).toBe('Drafts discarded. No photo changed.');
  expect(askSetGridFor('project')).toBeNull();
});

it('a grid tick reaches the set: un-ticking one leaves five for Keep All', async () => {
  await askWarmer(true);
  await waitFor(() => expect(askSetGridFor('project')?.tiles.filter(tile => tile.status === 'ready')).toHaveLength(6));
  const first = askSetGridFor('project')!.tiles[0]!;
  act(() => { askSetGridFor('project')!.onToggle(first.id, false); });
  expect(askSetGridResults(askSetGridFor('project')!.tiles).keepAllTileIds).toHaveLength(5);
});

it('without a grid on screen the set still opens its review in the panel', async () => {
  await askWarmer(false);
  await waitFor(() => expect(document.querySelector('[data-ask-set-review]')).not.toBeNull());
  expect(askSetGridFor('project')).toBeNull();
});

it('a set on the grid stays live, so follow-up words reach it and leave the other drafts and their ticks alone', async () => {
  const { controller } = await askWarmer(true);
  await waitFor(() => expect(askSetGridFor('project')?.tiles.filter(tile => tile.status === 'ready')).toHaveLength(6));
  // The host routes Ask's words to the set while `view.open` is true; the panel's review stands aside on `onGrid`.
  expect(controller().view.open).toBe(true);
  expect(controller().view.onGrid).toBe(true);
  const [first, , third] = askSetGridFor('project')!.tiles;
  act(() => { askSetGridFor('project')!.onToggle(first!.id, false); });
  let handled = false;
  await act(async () => { handled = await controller().handleFollowUp('skip 3'); });
  expect(handled).toBe(true);
  await waitFor(() => expect(askSetGridResults(askSetGridFor('project')!.tiles).keepAllTileIds).not.toContain(third!.id));
  const tiles = askSetGridFor('project')!.tiles;
  // Still the same six drafts: no new set was started over them, and the person's own untick stands.
  expect(tiles.filter(tile => tile.status === 'ready')).toHaveLength(6);
  expect(askSetGridResults(tiles).keepAllTileIds).not.toContain(first!.id);
  expect(askSetGridResults(tiles).keepAllTileIds).toHaveLength(4);
});

it('after Discard the request says the drafts are gone, never that they are on the grid', async () => {
  const { replies } = await askWarmer(true);
  await waitFor(() => expect(replies.at(-1)).toBe('Made all 6 warmer. Check them on the grid.'));
  act(() => { askSetGridFor('project')!.onDiscard(); });
  expect(askSetGridFor('project')).toBeNull();
  expect(replies.at(-1)).toBe('Drafts discarded. No photo changed.');
});
