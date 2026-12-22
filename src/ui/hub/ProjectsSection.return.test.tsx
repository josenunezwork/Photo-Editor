// @vitest-environment jsdom
/**
 * Leaving Projects for another hub section and coming back keeps the sort, the colour filter and
 * the place in the list, for this tab only. Layout is stubbed (jsdom has none): four cards a row,
 * 250 px a row, in a 600 px list whose top edge sits 100 px down the page.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi, type MockInstance } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

vi.mock('@/ui/projects/SyncControls', () => ({
  BrowserRefreshButton: () => null,
  RemoteProjectActions: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/ui/projects/ProjectDetail', () => ({
  ProjectDetail: ({ onBack, project }: { onBack: () => void; project: LibraryProject }) =>
    <button onClick={onBack} type="button">Back from {project.name}</button>,
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => true),
}));

import { ProjectsSection } from './ProjectsSection';
import * as browseState from './projectHubBrowseState';

const LIST_TOP = 100;
const LIST_HEIGHT = 600;
const ROW = 250;
const CARD_HEIGHT = 220;
const COLUMNS = 4;
let listHeight = LIST_HEIGHT;

function list(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-project-list-scroll]');
  if (!element) throw new Error('The Projects list is not showing.');
  return element;
}
function cardContentTop(wrap: Element): number {
  const index = Array.from(document.querySelectorAll('[data-project-card-wrap]')).indexOf(wrap);
  return Math.floor(index / COLUMNS) * ROW;
}
function rect(top: number, height: number): DOMRect {
  return { top, bottom: top + height, height, left: 0, right: 800, width: 800, x: 0, y: top, toJSON: () => ({}) };
}
/** The first card showing and how far its top is from the top of the list, as a person would see it. */
function topCard(): { id: string; offset: number } | null {
  for (const wrap of document.querySelectorAll<HTMLElement>('[data-project-card-wrap]')) {
    const box = wrap.getBoundingClientRect();
    if (box.bottom > LIST_TOP) return { id: wrap.dataset.projectCardWrap!, offset: box.top - LIST_TOP };
  }
  return null;
}
function scrollTo(top: number): void {
  list().scrollTop = top;
  fireEvent.scroll(list());
}
function shownIds(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-project-card]'), (card) => card.dataset.projectCard!);
}

const saved = {
  rect: Element.prototype.getBoundingClientRect,
  clientHeight: Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight'),
  scrollHeight: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight'),
  scrollIntoView: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView'),
};
beforeAll(() => {
  Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
    if (this.matches('[data-project-list-scroll]')) return rect(LIST_TOP, listHeight);
    if (this.matches('[data-project-card-wrap]')) return rect(LIST_TOP + cardContentTop(this) - list().scrollTop, CARD_HEIGHT);
    return rect(0, 0);
  };
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true,
    get(this: Element) { return this.matches('[data-project-list-scroll]') ? listHeight : 0; } });
  Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true,
    get(this: Element) {
      if (!this.matches('[data-project-list-scroll]')) return 0;
      return Math.ceil(this.querySelectorAll('[data-project-card-wrap]').length / COLUMNS) * ROW;
    } });
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});
afterAll(() => {
  Element.prototype.getBoundingClientRect = saved.rect;
  for (const key of ['clientHeight', 'scrollHeight', 'scrollIntoView'] as const) {
    const descriptor = saved[key];
    if (descriptor) Object.defineProperty(Element.prototype, key, descriptor);
    else Reflect.deleteProperty(Element.prototype, key);
  }
});

/** 37 projects; every third is blue (13 of them), so Name + blue is four rows of cards. */
function library(): LibraryProject[] {
  return Array.from({ length: 37 }, (_, index) => ({
    id: `p-${index.toString().padStart(2, '0')}`,
    name: `Catalogue ${(36 - index).toString().padStart(2, '0')}`,
    createdAt: 1_000 + index,
    updatedAt: 5_000 + ((index * 7) % 37),
    documents: [],
    ...(index % 3 === 0 ? { colorTag: 'blue' as const } : index % 3 === 1 ? { colorTag: 'red' as const } : {}),
  }));
}

const originalLibrary = useLibraryStore.getState();
const hubOpen = useEditorStore.getState().hubOpen;
let storageWrites: MockInstance<Storage['setItem']>;
let storageReads: MockInstance<Storage['getItem']>;

beforeEach(() => {
  listHeight = LIST_HEIGHT;
  browseState.resetProjectHubBrowseState();
  useEditorStore.getState().setHubOpen(true);
  useLibraryStore.setState({
    hydrated: true, hydrationStatus: 'ready', hydrationFailure: null, hubSection: 'projects', hubProjectId: null,
    projects: library(), remoteProjects: [],
  });
  storageWrites = vi.spyOn(Storage.prototype, 'setItem');
  storageReads = vi.spyOn(Storage.prototype, 'getItem');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useLibraryStore.setState(originalLibrary);
  useEditorStore.getState().setHubOpen(hubOpen);
});

function renderProjects() {
  return render(<CanvasActionsProvider><TooltipProvider><ProjectsSection /></TooltipProvider></CanvasActionsProvider>);
}

async function chooseNameAndBlue(): Promise<void> {
  const user = userEvent.setup();
  screen.getByRole('combobox', { name: 'Sort projects' }).focus();
  await user.keyboard('{Enter}');
  const name = await screen.findByRole('option', { name: 'Name' });
  await user.keyboard('n');
  await waitFor(() => expect(document.activeElement).toBe(name));
  await user.keyboard('{Enter}');
  await waitFor(() => expect(document.querySelector('[data-project-sort="name"]')).toBeTruthy());
  await user.click(screen.getByRole('button', { name: 'Filter by blue' }));
  await waitFor(() => expect(shownIds()).toHaveLength(13));
}

it('returns to the same sort, colour and place after a visit to another hub section', async () => {
  const before = structuredClone(useLibraryStore.getState().projects);
  const capture = vi.spyOn(browseState, 'rememberProjectHubBrowseState');
  const first = renderProjects();
  expect(document.querySelector('[data-project-sort]')?.getAttribute('data-project-sort')).toBe('updated');
  await chooseNameAndBlue();
  const ordered = shownIds();
  scrollTo(310);
  const place = topCard();
  expect(place).toEqual({ id: ordered[4], offset: -60 });
  expect(capture.mock.calls.length).toBeGreaterThanOrEqual(3);
  const active = document.activeElement;

  first.unmount();
  const restore = vi.spyOn(browseState, 'projectHubRestoreScrollTop');
  renderProjects();

  expect(document.querySelector('[data-project-sort]')?.getAttribute('data-project-sort')).toBe('name');
  expect(screen.getByRole('button', { name: 'Filter by blue' }).getAttribute('aria-pressed')).toBe('true');
  expect(shownIds()).toEqual(ordered);
  expect(list().scrollTop).toBe(310);
  expect(topCard()).toEqual(place);
  expect(restore).toHaveBeenCalledTimes(1);
  // Coming back never takes keyboard focus, and bookmarking changes no project and stores nothing.
  expect(document.activeElement === document.body || document.activeElement === active).toBe(true);
  expect(document.activeElement?.closest('[data-project-card-wrap]') ?? null).toBeNull();
  expect(useLibraryStore.getState().projects).toEqual(before);
  expect(useLibraryStore.getState().hubProjectId).toBeNull();
  expect(storageWrites).not.toHaveBeenCalled();
  expect(storageReads).not.toHaveBeenCalled();
});

it('starts again at Updated, every colour and the top once the session bookmark is gone', async () => {
  const first = renderProjects();
  await chooseNameAndBlue();
  scrollTo(310);
  first.unmount();
  browseState.resetProjectHubBrowseState();
  renderProjects();

  expect(document.querySelector('[data-project-sort]')?.getAttribute('data-project-sort')).toBe('updated');
  // No colour is on: every dot is unpressed and there is no reset to offer.
  screen.getAllByRole('button', { name: /^Filter by / }).forEach(dot => expect(dot.getAttribute('aria-pressed')).toBe('false'));
  expect(document.querySelector('[data-project-status-reset]')).toBeNull();
  expect(shownIds()).toHaveLength(37);
  expect(list().scrollTop).toBe(0);
});

it('waits for the Library before restoring, and clamps to a taller window', async () => {
  const first = renderProjects();
  await chooseNameAndBlue();
  scrollTo(400);
  expect(topCard()?.offset).toBe(-150);
  first.unmount();

  const projects = useLibraryStore.getState().projects;
  useLibraryStore.setState({ hydrated: false, hydrationStatus: 'loading', projects: [], hydrateLibrary: vi.fn(async () => undefined) });
  const restore = vi.spyOn(browseState, 'projectHubRestoreScrollTop');
  listHeight = 900;
  renderProjects();
  expect(document.querySelector('[data-project-list-scroll]')).toBeNull();
  expect(restore).not.toHaveBeenCalled();

  act(() => useLibraryStore.setState({ hydrated: true, hydrationStatus: 'ready', projects }));
  // Four rows are 1000 px; a 900 px list can scroll only 100.
  await waitFor(() => expect(list().scrollTop).toBe(100));
  expect(screen.getByRole('button', { name: 'Filter by blue' }).getAttribute('aria-pressed')).toBe('true');
  expect(restore).toHaveBeenCalledTimes(1);
});

it('falls back to the saved position when the anchor project was deleted or recreated', async () => {
  const first = renderProjects();
  await chooseNameAndBlue();
  const ordered = shownIds();
  scrollTo(310);
  first.unmount();

  // The anchor's id now belongs to a different project: it must not be treated as the anchor.
  useLibraryStore.setState((state) => ({ projects: state.projects.map((project) => project.id === ordered[4]
    ? { ...project, createdAt: 99_000, name: 'Aaa replacement' } : project) }));
  renderProjects();
  expect(shownIds()[0]).toBe(ordered[4]);
  expect(list().scrollTop).toBe(310);
  expect(useLibraryStore.getState().hubProjectId).toBeNull();
  cleanup();

  // Blue is no longer in use at all: the filter is cleared and the list is not scrolled in a loop.
  browseState.rememberProjectHubBrowseState({ scrollTop: 5_000 });
  useLibraryStore.setState((state) => ({ projects: state.projects.slice(0, 2).map(({ colorTag: _colorTag, ...project }) => project) }));
  const restore = vi.spyOn(browseState, 'projectHubRestoreScrollTop');
  renderProjects();
  await waitFor(() => expect(shownIds()).toHaveLength(2));
  expect(document.querySelector('[data-project-color-filter]')).toBeNull();
  expect(list().scrollTop).toBe(0);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
  expect(restore).toHaveBeenCalledTimes(1);
});

it('gives the opened project its card focus on Back, ahead of the older bookmark', async () => {
  renderProjects();
  await chooseNameAndBlue();
  const ordered = shownIds();
  scrollTo(310);
  // Hub search opens a project the bookmark was not anchored on.
  act(() => useLibraryStore.getState().selectHubProject(ordered[11]!));
  fireEvent.click(await screen.findByRole('button', { name: /^Back from/ }));

  await waitFor(() => expect((document.activeElement as HTMLElement | null)?.dataset.projectCard).toBe(ordered[11]));
  expect(document.querySelector('[data-project-sort]')?.getAttribute('data-project-sort')).toBe('name');
  expect(shownIds()).toEqual(ordered);
  expect(list().scrollTop).toBe(310);
});

it('leaves focus that is somewhere else alone when the list comes back', async () => {
  const first = renderProjects();
  await chooseNameAndBlue();
  scrollTo(310);
  first.unmount();
  const rail = document.body.appendChild(document.createElement('button'));
  rail.focus();
  renderProjects();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
  expect(list().scrollTop).toBe(310);
  expect(document.activeElement).toBe(rail);
  rail.remove();
});
