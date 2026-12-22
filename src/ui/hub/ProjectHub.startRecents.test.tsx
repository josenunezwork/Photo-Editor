// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import type { LibraryProject } from '@/lib/library/types';
import type { RecentFileEntry } from '@/lib/recent/recent';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

import { FIRST_RUN_COPY } from './firstRunCopy';
import { SAMPLE_PRODUCT_FOLDER_NAME, SAMPLE_PRODUCT_SPECS } from './hubSampleProductSpecs';
import { SAMPLE_PHOTO } from './samplePhoto';
import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { RECENTS_SECTION_COPY } from './recentsSectionCopy';

const image = (name: string, timestamp: number): RecentFileEntry => ({ id: `image:${name}`, name, kind: 'image', timestamp });

function renderHub(recentPreview: RecentFileEntry[]) {
  const input: ProjectHubProps = {
    projectsSlot: null, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'), sampleTourItems: [],
    quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(), onImportFolder: vi.fn(), onPasteImage: vi.fn(),
    onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(), onOpenSampleTour: vi.fn(),
    recentPreview, recentAssets: { 'image:a.jpg': { id: 'image:a.jpg', thumbnail: 'data:image/png;base64,AAAA', updatedAt: 1 } }, onOpenRecent: vi.fn(),
  };
  render(<TooltipProvider><ProjectHub {...input} /></TooltipProvider>);
  return input;
}

beforeEach(() => {
  localStorage.clear();
  useEditorStore.setState({ hubOpen: true, document: null });
  useLibraryStore.setState({ hydrated: true, projects: [], hubSection: 'start', hubProjectId: null, hubAdaptiveLandingPending: false });
});
afterEach(cleanup);

const row = () => document.querySelector<HTMLElement>('[data-start-recent-row="true"]');
const sampleRow = () => document.querySelector('[data-start-sample-row="true"]');

it('shows the samples and no recent row to someone new, also after they only opened the sample photo', () => {
  renderHub([]);
  expect(row()).toBeNull();
  expect(sampleRow()).not.toBeNull();
  cleanup();
  renderHub([image(SAMPLE_PHOTO.fileName, 1)]);
  expect(row()).toBeNull();
  expect(sampleRow()).not.toBeNull();
});

it('puts the three newest files of a returning person in the sample row’s place, and opens one on click', () => {
  const files = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'].map((name, index) => image(name, 10 - index));
  const input = renderHub([image(SAMPLE_PHOTO.fileName, 11), ...files]);
  expect(sampleRow()).toBeNull();
  const cards = within(row()!).getAllByRole('listitem').map((item) => item.querySelector('button')!);
  expect(cards.map((card) => card.dataset.recentCard)).toEqual(['image:a.jpg', 'image:b.jpg', 'image:c.jpg']);
  expect(cards[0]!.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
  fireEvent.click(cards[1]!);
  expect(input.onOpenRecent).toHaveBeenCalledExactlyOnceWith(files[1]);
});

it('keeps both samples under More for a returning person', () => {
  renderHub([image('a.jpg', 1)]);
  expect(document.querySelector('[data-sample-tile]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: FIRST_RUN_COPY.more }));
  const samples = screen.getByRole('region', { name: FIRST_RUN_COPY.groupSamples });
  expect([...samples.querySelectorAll('[data-sample-tile]')].map((tile) => tile.getAttribute('data-sample-tile'))).toEqual(['photo', 'project']);
});

it('offers Show All only past three files, and hands focus to the Recents rail item', () => {
  renderHub(['a.jpg', 'b.jpg', 'c.jpg'].map((name, index) => image(name, 10 - index)));
  expect(screen.queryByRole('button', { name: RECENTS_SECTION_COPY.showAllLabel })).toBeNull();
  cleanup();
  renderHub(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'].map((name, index) => image(name, 10 - index)));
  const all = screen.getByRole('button', { name: RECENTS_SECTION_COPY.showAllLabel });
  all.focus();
  fireEvent.click(all);
  expect(useLibraryStore.getState().hubSection).toBe('recents');
  expect(document.activeElement).toBe(document.querySelector('[data-hub-nav="recents"]'));
});

const project = (id: string, change: Partial<LibraryProject> = {}): LibraryProject => ({ id, name: id, createdAt: 1, updatedAt: 1,
  documents: [{ id: `${id}-1`, title: 'One.jpg', addedAt: 1, source: { kind: 'handle' } }], ...change } as unknown as LibraryProject);
const projectRow = () => document.querySelector<HTMLElement>('[data-start-project-row="true"]');
const projectIds = () => [...projectRow()!.querySelectorAll<HTMLElement>('[data-start-project]')].map((card) => card.dataset.startProject);

it('shows the three projects last worked in when no file is recent, and opens one on click', async () => {
  useLibraryStore.setState({ projects: [project('old', { updatedAt: 2 }), project('edited', { updatedAt: 40 }), project('opened', { updatedAt: 3, lastOpenedAt: 50 }),
    project('third', { updatedAt: 30 }), project('archived', { updatedAt: 90, archivedAt: 90 }), project('deleted', { updatedAt: 99, deletedAt: 99 })] });
  renderHub([]);
  expect(sampleRow()).toBeNull();
  await waitFor(() => expect(projectRow()).not.toBeNull());
  expect(projectIds()).toEqual(['opened', 'edited', 'third']);
  fireEvent.click(within(projectRow()!).getByRole('button', { name: RECENTS_SECTION_COPY.openProjectLabel('edited') }));
  expect(useLibraryStore.getState()).toMatchObject({ hubSection: 'projects', hubProjectId: 'edited' });
});

it('leaves the place to recent files, and Show All to more than three projects', async () => {
  useLibraryStore.setState({ projects: ['a', 'b', 'c'].map((id) => project(id)) });
  renderHub([image('a.jpg', 1)]);
  expect(projectRow()).toBeNull();
  cleanup();
  renderHub([]);
  await waitFor(() => expect(projectRow()).not.toBeNull());
  expect(screen.queryByRole('button', { name: RECENTS_SECTION_COPY.showAllProjectsLabel })).toBeNull();
  cleanup();
  useLibraryStore.setState({ projects: ['a', 'b', 'c', 'd'].map((id) => project(id)) });
  renderHub([]);
  fireEvent.click(await screen.findByRole('button', { name: RECENTS_SECTION_COPY.showAllProjectsLabel }));
  expect(useLibraryStore.getState()).toMatchObject({ hubSection: 'projects', hubProjectId: null });
  expect(document.activeElement).toBe(document.querySelector('[data-hub-nav="projects"]'));
});

it('keeps offering the samples to someone whose only project is the sample one', () => {
  useLibraryStore.setState({ projects: [project('sample', { name: SAMPLE_PRODUCT_FOLDER_NAME,
    documents: SAMPLE_PRODUCT_SPECS.map((spec, index) => ({ id: String(index), title: spec.file, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'x' } })) as unknown as LibraryProject['documents'] })] });
  renderHub([]);
  expect(projectRow()).toBeNull();
  expect(sampleRow()).not.toBeNull();
});
