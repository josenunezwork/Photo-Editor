// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_METHODS_LAUNCH } from '@/ui/projects/projectMethodsRequest';
import { AskSetStartingPoints, askSetStartPhotos } from './AskSetStartingPoints';
import { ASK_SET_STARTERS } from './askCopy';
import { ASK_SET_START_COPY } from './askSetCopy';

const THUMB = 'data:image/jpeg;base64,/9j/AA==';

function project(count: number, id = 'strip-project'): LibraryProject {
  return {
    id, name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: Array.from({ length: count }, (_, index) => ({
      id: `p${index.toString()}`, title: `Photo ${(index + 1).toString()}`, width: 4000, height: 3000, layerCount: 1,
      thumbnail: THUMB, addedAt: 1,
      source: index === count - 1 ? { kind: 'placeholder' as const } : { kind: 'snapshot' as const, tileDocumentId: `t${index.toString()}` },
    })),
  } as LibraryProject;
}

beforeEach(() => {
  useEditorStore.setState({ document: null, hubOpen: false });
  useAgentWorkspaceStore.setState({ hubAskProjectId: null, projectScopeId: 'strip-project' });
});
afterEach(() => { cleanup(); rememberProjectPhotoSelection('strip-project', []); });

it('uses the remembered selection, or every photo with pixels when nothing is selected', () => {
  const p = project(4);
  expect(askSetStartPhotos(p, []).map(doc => doc.id)).toEqual(['p0', 'p1', 'p2']);
  expect(askSetStartPhotos(p, ['p2', 'p0', 'p3']).map(doc => doc.id)).toEqual(['p0', 'p2']);
  expect(askSetStartPhotos(null, ['p0'])).toEqual([]);
});

it('shows the selected photos in a strip and previews each starting point on at most four of them', () => {
  useLibraryStore.setState({ projects: [project(12)] });
  rememberProjectPhotoSelection('strip-project', ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']);
  const onChoose = vi.fn();
  const onMakeConsistent = vi.fn();
  const view = render(<AskSetStartingPoints label="Ready" sendable onChoose={onChoose} onMakeConsistent={onMakeConsistent}
    renderChip={starter => <button key={starter.id} type="button">{starter.label}</button>} />);
  const strip = view.getByRole('list', { name: ASK_SET_START_COPY.photos });
  expect(within(strip).getAllByRole('img').map(image => image.getAttribute('alt')))
    .toEqual(['Photo 1', 'Photo 2', 'Photo 3', 'Photo 4', 'Photo 5', 'Photo 6', 'Photo 7', 'Photo 8']);
  expect(within(strip).getByLabelText(ASK_SET_START_COPY.morePhotosLabel(2))).toBeTruthy();
  const tiles = [...view.container.querySelectorAll('[data-ask-set-tile]')];
  expect(tiles.map(tile => tile.getAttribute('data-ask-set-tile'))).toEqual(['consistent', 'white', 'warmer', 'brighter']);
  for (const tile of tiles) expect(tile.querySelectorAll('img')).toHaveLength(4);
  fireEvent.click(view.getByRole('button', { name: 'Brighter' }));
  expect(onChoose).toHaveBeenCalledWith(ASK_SET_STARTERS.find(starter => starter.id === 'brighter'));
  fireEvent.click(view.getByRole('button', { name: PROJECT_METHODS_LAUNCH }));
  expect(onMakeConsistent).toHaveBeenCalledTimes(1);
});

it('keeps the project tile but offers no drafting starting points while a request cannot be sent', () => {
  useLibraryStore.setState({ projects: [project(4)] });
  const view = render(<AskSetStartingPoints label={null} sendable={false} onChoose={vi.fn()} onMakeConsistent={vi.fn()}
    renderChip={starter => <button key={starter.id} type="button">{starter.label}</button>} />);
  expect(view.getAllByRole('button').map(button => button.textContent)).toEqual([PROJECT_METHODS_LAUNCH]);
});

it('uses the project thumbnail placeholder surface before decoding every preview', () => {
  useLibraryStore.setState({ projects: [project(4)] });
  const view = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} onMakeConsistent={vi.fn()}
    renderChip={() => null} />);
  const strip = view.getByRole('list', { name: ASK_SET_START_COPY.photos });
  for (const item of within(strip).getAllByRole('listitem')) {
    expect(item.classList.contains('bg-inset')).toBe(true);
    expect(item.classList.contains('h-11')).toBe(true);
  }
  const previews = view.container.querySelectorAll('[data-ask-set-tile-preview]');
  expect(previews).toHaveLength(4);
  for (const preview of previews) {
    expect(preview.classList.contains('bg-inset')).toBe(true);
    expect(preview.classList.contains('h-10')).toBe(true);
  }
  const whiteImage = view.container.querySelector('[data-ask-set-tile="white"] img')!;
  expect(whiteImage.classList.contains('bg-white')).toBe(false);
  fireEvent.load(whiteImage);
  expect(whiteImage.classList.contains('bg-white')).toBe(true);
});

it('requires three selected photos for Make These Consistent, including photos without thumbnails', () => {
  const p = project(6);
  useLibraryStore.setState({ projects: [{ ...p, documents: p.documents.map((doc, index) => index === 2 ? { ...doc, thumbnail: null } : doc) }] });
  rememberProjectPhotoSelection(p.id, ['p0', 'p1']);
  const view = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} onMakeConsistent={vi.fn()}
    renderChip={() => null} />);
  expect(view.queryByRole('button', { name: PROJECT_METHODS_LAUNCH })).toBeNull();
  expect(view.getByText(ASK_SET_START_COPY.consistentMinimum)).toBeTruthy();
  act(() => rememberProjectPhotoSelection(p.id, ['p0', 'p1', 'p2']));
  expect(view.getByRole('button', { name: PROJECT_METHODS_LAUNCH })).toBeTruthy();
  expect(view.queryByText(ASK_SET_START_COPY.consistentMinimum)).toBeNull();
});

it('shows photos whose stored thumbnails a project read names by reference', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const stored = { ...project(4), documents: project(4).documents.map(doc => ({ ...doc, thumbnail: 'data:image/png;base64,AAAA',
    ...(doc.source.kind === 'placeholder' ? { source: { kind: 'placeholder' as const, reason: 'remote-handle' as const } } : {}) })) };
  await saveProject(stored);
  const read = (await loadProject(stored.id))!;
  expect(read.documents[0]!.thumbnail).not.toBe('data:image/png;base64,AAAA');
  useLibraryStore.setState({ projects: [read] });
  const view = render(<AskSetStartingPoints label="Ready" sendable onChoose={vi.fn()}
    renderChip={starter => <button key={starter.id} type="button">{starter.label}</button>} />);
  const strip = view.getByRole('list', { name: ASK_SET_START_COPY.photos });
  await waitFor(() => expect(within(strip).getAllByRole('img').map(image => image.getAttribute('alt'))).toEqual(['Photo 1', 'Photo 2', 'Photo 3']));
  await waitFor(() => {
    for (const tile of view.container.querySelectorAll('[data-ask-set-tile]')) expect(tile.querySelectorAll('img')).toHaveLength(3);
  });
  vi.unstubAllGlobals();
});
