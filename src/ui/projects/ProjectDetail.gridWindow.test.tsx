// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { saveProject } from '@/lib/library/libraryDb';
import { snapshotBytesForRefs } from '@/lib/library/projectDocuments';
import { estimateBrowserStorage } from '@/lib/library/storageUsage';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { undoneProject } from '@/lib/library/projectChangeUndo';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  estimateBrowserStorage: vi.fn(async () => null),
}));
vi.mock('@/lib/library/projectPhotoNames', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/library/projectPhotoNames')>();
  return {
    ...actual,
    renameProjectPhotos: vi.fn(async (request, undo = false) => {
      const current = useLibraryStore.getState().projects.find(entry => entry.id === request.projectId);
      if (!current) return { status: 'missing' as const };
      const updated = actual.renamedProject(current, request, undo);
      return updated ? { status: 'changed' as const, project: updated } : { status: 'unchanged' as const, project: current };
    }),
  };
});
// Each thumbnail render is one tile render, which is what memoization must keep low.
const thumbnails = vi.hoisted(() => ({ renders: 0 }));
vi.mock('./ProjectGridThumbnail', () => ({
  ProjectGridThumbnail: () => { thumbnails.renders += 1; return null; },
}));

import { ProjectDetail } from './ProjectDetail';
import { PROJECT_DETAIL_COPY, projectVersionDescription } from './projectDetailCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { requestProjectVersionInspection } from './projectVersionInspectionRequest';
import { PROJECT_VERSION_SAVE_COPY } from './projectVersionSaveCopy';

// jsdom has no layout, so the scroll pane, the grid and the tiles get the boxes a 1200 × 800 pane would give them:
// 6 columns of 170px tiles on a 178px row stride, with the grid starting 400px down the pane.
const PANE_WIDTH = 1200;
const PANE_HEIGHT = 800;
const GRID_OFFSET = 400;
const TILE_HEIGHT = 170;
const STRIDE = TILE_HEIGHT + 8;
const COLUMNS = 6;
const COUNT = 2000;
const MOUNT_LIMIT = 150;

const scrollTops = new WeakMap<Element, number>();
const saved = {
  clientWidth: Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth'),
  clientHeight: Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight'),
  offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight'),
  scrollTop: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop'),
  rect: Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect'),
};
const isPane = (element: Element) => element.hasAttribute('data-project-detail');
const isGrid = (element: Element) => element.hasAttribute('data-project-doc-grid');
const pane = () => document.querySelector<HTMLElement>('[data-project-detail]')!;

let paneWidth = PANE_WIDTH;
let paneHeight = PANE_HEIGHT;
let stickyHeight = 0;

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'clientWidth', { configurable: true, get(this: Element) { return isPane(this) || isGrid(this) ? paneWidth : 0; } });
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get(this: Element) { return isPane(this) ? paneHeight : 0; } });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) {
    if (this.hasAttribute('data-project-triage-reason')) return 40;
    if (!this.hasAttribute('data-project-doc-tile')) return 0;
    return TILE_HEIGHT + (this.querySelector('[data-project-triage-reason]') ? 40 : 0);
  } });
  Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true,
    get(this: Element) { return scrollTops.get(this) ?? 0; },
    set(this: Element, value: number) { scrollTops.set(this, Math.max(0, value)); } });
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', { configurable: true, value(this: Element) {
    const top = isGrid(this) ? GRID_OFFSET - pane().scrollTop : 0;
    const height = isPane(this) ? paneHeight : this.hasAttribute('data-project-sticky-top') ? stickyHeight : 0;
    return { top, bottom: top + height, left: 0, right: PANE_WIDTH, width: PANE_WIDTH, height, x: 0, y: top, toJSON: () => ({}) };
  } });
});
afterAll(() => {
  for (const [key, descriptor] of Object.entries(saved)) {
    const name = key === 'rect' ? 'getBoundingClientRect' : key;
    const owner = key === 'offsetHeight' ? HTMLElement.prototype : Element.prototype;
    if (descriptor) Object.defineProperty(owner, name, descriptor);
  }
});

const scrolled = vi.fn<(element: Element, options?: ScrollIntoViewOptions | boolean) => void>();
beforeEach(() => {
  localStorage.clear();
  paneWidth = PANE_WIDTH;
  paneHeight = PANE_HEIGHT;
  stickyHeight = 0;
  thumbnails.renders = 0;
  scrolled.mockReset();
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element, options?: ScrollIntoViewOptions | boolean) { scrolled(this, options); };
  useEditorStore.setState({ hubOpen: true });
  useProjectTriageStore.setState({ view: null });
});
afterEach(() => cleanup());

function photos(count = COUNT): LibraryDocumentRef[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `ref-${(index + 1).toString()}`, title: `Product ${(index + 1).toString()}`, width: 4000, height: 3000, layerCount: 1,
    thumbnail: null, addedAt: count - index, source: { kind: 'snapshot', tileDocumentId: `tile-${index.toString()}` },
  }));
}

function LiveProjectDetail() {
  const project = useLibraryStore(state => state.projects[0]!);
  return (
    <>
      <div id="canvas-workspace" tabIndex={-1} />
      <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={project} />
    </>
  );
}

function renderLargeProject(documents = photos()): LibraryProject {
  const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents };
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, hubSearchHitRefId: null,
    cullRequest: null, projectAutomationProjectId: null });
  render(
    <CanvasActionsProvider><HostedAccessGate><TooltipProvider>
      <LiveProjectDetail />
    </TooltipProvider></HostedAccessGate></CanvasActionsProvider>,
  );
  return project;
}

const mountedIds = () => [...document.querySelectorAll<HTMLElement>('[data-project-doc-tile]')].map(tile => tile.dataset.projectDocTile);
const target = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`);
const tile = (id: string) => document.querySelector<HTMLElement>(`[data-project-doc-tile="${id}"]`);
const indexOf = (id: string | undefined) => Number(id?.slice('ref-'.length)) - 1;

function scrollPaneTo(top: number): void {
  act(() => {
    pane().scrollTop = top;
    fireEvent.scroll(pane());
  });
}

describe('project grid windowing with 2,000 photos', () => {
  it('mounts only the rows near the viewport and stands the rest in with padding', () => {
    renderLargeProject();
    const ids = mountedIds();
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThan(MOUNT_LIMIT);
    expect(ids[0]).toBe('ref-1');
    const grid = document.querySelector<HTMLElement>('[data-project-doc-grid]')!;
    expect(grid.style.overflowAnchor).toBe('none');
    expect(grid.style.paddingTop).toBe('0px');
    const rows = Math.ceil(COUNT / COLUMNS);
    const mountedRows = Math.ceil(ids.length / COLUMNS);
    expect(Number.parseFloat(grid.style.paddingBottom)).toBe((rows - mountedRows) * STRIDE);
  });

  it('keeps fewer than 150 tiles mounted and each scroll step quick across the whole project', () => {
    renderLargeProject();
    const durations: number[] = [];
    for (let top = 0; top <= Math.ceil(COUNT / COLUMNS) * STRIDE; top += 1200) {
      const started = performance.now();
      scrollPaneTo(top);
      durations.push(performance.now() - started);
      const ids = mountedIds();
      expect(ids.length).toBeLessThan(MOUNT_LIMIT);
      // Whole rows: the first mounted tile always starts a row, two rows above the viewport.
      const firstRow = Math.floor(indexOf(ids[0]) / COLUMNS);
      expect(indexOf(ids[0]) % COLUMNS).toBe(0);
      const viewportRow = Math.max(0, Math.floor((top - GRID_OFFSET) / STRIDE));
      expect(firstRow).toBe(Math.min(Math.max(0, viewportRow - 2), Math.ceil(COUNT / COLUMNS) - 3));
    }
    expect(mountedIds().at(-1)).toBe(`ref-${COUNT.toString()}`);
    durations.sort((a, b) => a - b);
    // An unwindowed grid renders all 2,000 tiles on every change; a windowed step re-renders a few dozen.
    expect(durations[Math.floor(durations.length / 2)]).toBeLessThan(250);
  });

  it('does not re-render the scroll pane when a scroll stays inside the mounted rows', () => {
    renderLargeProject(photos(600));
    scrollPaneTo(GRID_OFFSET + STRIDE * 50);
    const before = thumbnails.renders;
    scrollPaneTo(GRID_OFFSET + STRIDE * 50 + 40);
    scrollPaneTo(GRID_OFFSET + STRIDE * 50 + 80);
    expect(thumbnails.renders).toBe(before);
  });

  it('windows from the bottom of the sticky project header', () => {
    stickyHeight = STRIDE * 2;
    renderLargeProject();

    scrollPaneTo(GRID_OFFSET + STRIDE * 10);

    // Two rows are behind the header and two are kept mounted for overscan.
    expect(mountedIds()[0]).toBe(`ref-${10 * COLUMNS + 1}`);
  });

  it('re-renders only the tiles whose selection changed when a photo is clicked', () => {
    renderLargeProject(photos(300));
    fireEvent.click(target('ref-1')!);
    const before = thumbnails.renders;
    fireEvent.click(target('ref-8')!);
    // The newly selected tile and the one that lost its selection; the other mounted tiles keep their render.
    expect(thumbnails.renders - before).toBeLessThanOrEqual(3);
    expect(target('ref-8')!.getAttribute('aria-pressed')).toBe('true');
    expect(target('ref-1')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('opens on the visible rows without first mounting tiles it then throws away', () => {
    renderLargeProject();
    const opened = thumbnails.renders;
    // The first commit exists only to be measured; every tile in it past the window would read and decode a thumbnail.
    expect(opened).toBeLessThanOrEqual(2 * mountedIds().length + 6);
  });

  it('mounts only the rows that a scroll by one row brings in', () => {
    renderLargeProject();
    scrollPaneTo(GRID_OFFSET + STRIDE * 50);
    const before = thumbnails.renders;
    scrollPaneTo(GRID_OFFSET + STRIDE * 51);
    // One row of new tiles, plus the tile that gives the Tab stop away and the one that takes it.
    expect(thumbnails.renders - before).toBeLessThanOrEqual(COLUMNS + 2);
  });

  it.each([['4', 'rating', 4], ['p', 'flag', 'pick']] as const)('re-renders only the marked tile when %s marks one photo', async (key, field, value) => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    try {
      const documents = photos(300);
      await saveProject({ id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents });
      renderLargeProject(documents);
      fireEvent.click(target('ref-8')!);
      act(() => target('ref-8')!.focus());
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
      expect(mountedIds().length).toBeGreaterThan(20);
      const others = useLibraryStore.getState().projects[0]!.documents;
      const before = thumbnails.renders;
      fireEvent.keyDown(target('ref-8')!, { key });
      await waitFor(() => expect(useLibraryStore.getState().projects[0]!.documents[7]![field]).toBe(value));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
      // The write answers with a new copy of every photo record, and showing the page busy would touch every tile too.
      expect(thumbnails.renders - before).toBeLessThanOrEqual(3);
      expect(useLibraryStore.getState().projects[0]!.documents[8]).toBe(others[8]);
    } finally { cleanup(); vi.unstubAllGlobals(); }
  });

  it('walks down past the mounted rows with the arrow key, scrolling each target into view before focusing it', () => {
    renderLargeProject(photos(400));
    act(() => target('ref-1')!.focus());
    for (let step = 1; step <= 30; step += 1) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
      const id = `ref-${(1 + step * COLUMNS).toString()}`;
      expect(document.activeElement).toBe(target(id));
      expect(scrolled).toHaveBeenLastCalledWith(tile(id), { block: 'nearest' });
      expect(mountedIds().length).toBeLessThan(MOUNT_LIMIT);
    }
    expect(pane().scrollTop).toBeGreaterThan(20 * STRIDE);
    expect(target('ref-181')!.getAttribute('aria-pressed')).toBe('true');
    expect(target('ref-181')!.tabIndex).toBe(0);
  });

  it('lands Tab re-entry on a visible tile rather than an overscan or clipped row above the viewport', async () => {
    const user = userEvent.setup({ delay: null });
    renderLargeProject();
    await user.click(target('ref-1')!);
    expect(document.activeElement).toBe(target('ref-1'));
    // The selection's lazy line (Leave Alone) arrives a moment later beside the grid; let it settle before tabbing, or a
    // Tab can land on its button instead of re-entering the grid.
    await screen.findByRole('button', { name: /^Leave Alone/u });

    // Row 0 sits in the overscan two rows above the viewport; leaving and Tabbing back must enter on visible row 2.
    scrollPaneTo(GRID_OFFSET + STRIDE * 2);
    expect(mountedIds()[0]).toBe('ref-1');
    await user.tab({ shift: true });
    expect(target('ref-1')!.contains(document.activeElement)).toBe(false);
    await user.tab();
    expect(document.activeElement).toBe(target('ref-13'));
    expect(target('ref-13')!.getAttribute('aria-pressed')).toBe('false');
    expect(target('ref-1')!.getAttribute('aria-pressed')).toBe('true');

    // Leaving again and scrolling mid-row past row 200 skips both overscan row 198 and clipped row 200.
    await user.tab({ shift: true });
    scrollPaneTo(GRID_OFFSET + STRIDE * 200 + 60);
    expect(target('ref-1')).toBeNull();
    expect(mountedIds()[0]).toBe('ref-1189');
    await user.tab();
    expect(document.activeElement).toBe(target('ref-1207'));
    expect(target('ref-1207')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('Shift-click selects a range that runs through unmounted rows', () => {
    renderLargeProject();
    fireEvent.click(target('ref-3')!);
    scrollPaneTo(GRID_OFFSET + STRIDE * 150);
    fireEvent.click(target('ref-901')!, { shiftKey: true });
    scrollPaneTo(GRID_OFFSET + STRIDE * 60);
    expect(target('ref-400')!.getAttribute('aria-pressed')).toBe('true');
    expect(target(mountedIds()[0]!)!.getAttribute('aria-pressed')).toBe('true');
    scrollPaneTo(0);
    expect(target('ref-2')!.getAttribute('aria-pressed')).toBe('false');
    expect(target('ref-3')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('reveals a search hit that is not mounted by scrolling to its row first', () => {
    renderLargeProject();
    expect(target('ref-1500')).toBeNull();
    act(() => useLibraryStore.setState({ hubSearchHitRefId: 'ref-1500' }));
    expect(target('ref-1500')).not.toBeNull();
    expect(document.querySelector('[data-project-doc-tile="ref-1500"]')!.getAttribute('data-doc-search-hit')).toBe('true');
    expect(scrolled).toHaveBeenLastCalledWith(tile('ref-1500'), { block: 'center' });
    expect(mountedIds().length).toBeLessThan(MOUNT_LIMIT);
  });

  it('shows a triage result in its own order without a quadratic lookup', () => {
    const project = renderLargeProject();
    const picks = [...project.documents].reverse().map((ref, index) => ({ id: ref.id, reason: `Pick ${(index + 1).toString()}`, score: 1 }));
    const started = performance.now();
    act(() => useProjectTriageStore.setState({ view: {
      projectId: project.id, createdAt: project.createdAt, token: {}, phase: 'ready', done: COUNT, total: COUNT,
      result: { request: { kind: 'best', count: COUNT, portraits: false }, photos: picks, summary: '', flag: 'pick', measured: COUNT, unavailable: 0 },
      offer: null, undo: null, message: null, busy: false,
    } }));
    expect(performance.now() - started).toBeLessThan(2_000);
    const ids = mountedIds();
    expect(ids[0]).toBe(`ref-${COUNT.toString()}`);
    expect(ids.length).toBeLessThan(MOUNT_LIMIT);
    expect(document.querySelector(`[data-project-triage-reason="ref-${COUNT.toString()}"]`)?.textContent).toBe('Pick 1');
    // Every row carries a reason, so the stride grows by the reason box.
    const grid = document.querySelector<HTMLElement>('[data-project-doc-grid]')!;
    const mountedRows = Math.ceil(ids.length / COLUMNS);
    expect(Number.parseFloat(grid.style.paddingBottom)).toBe((Math.ceil(COUNT / COLUMNS) - mountedRows) * (STRIDE + 40));
  });

  it('steps Quick Look past the mounted window and restores focus to the new row without changing selection', () => {
    renderLargeProject();
    fireEvent.click(target('ref-1')!);
    fireEvent.click(target('ref-2')!, { shiftKey: true });
    // A photo outside the selection: Quick Look then walks every shown photo.
    act(() => target('ref-3')!.focus());
    fireEvent.keyDown(target('ref-3')!, { key: ' ' });
    expect(document.querySelector('[data-quick-look-counter]')?.textContent).toBe(PROJECT_GRID_COPY.quickLookPosition(3, COUNT));
    for (let step = 0; step < 20; step += 1) {
      fireEvent.keyDown(window, { key: 'ArrowDown' });
    }
    const finalId = `ref-${(3 + 20 * COLUMNS).toString()}`;
    expect(target(finalId)).not.toBeNull();
    fireEvent.keyDown(window, { key: ' ' });
    expect(document.querySelector('[data-quick-look-counter]')).toBeNull();
    expect(document.activeElement).toBe(target(finalId));
    expect(target(finalId)!.getAttribute('aria-pressed')).toBe('false');
    scrollPaneTo(0);
    expect(target('ref-1')!.getAttribute('aria-pressed')).toBe('true');
    expect(target('ref-2')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('moves a single selection along with Quick Look, so closing leaves one photo marked', () => {
    renderLargeProject(photos(300));
    fireEvent.click(target('ref-1')!);
    fireEvent.keyDown(target('ref-1')!, { key: ' ' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: ' ' });
    expect(document.activeElement).toBe(target('ref-3'));
    expect([...document.querySelectorAll<HTMLElement>('[data-project-photo-target][aria-pressed="true"]')].map(node => node.dataset.projectPhotoTarget))
      .toEqual(['ref-3']);
  });

  it('goes on to the next photo, selection and all, when a mark takes the photo out of the filter', async () => {
    const documents = photos(6).map(photo => ({ ...photo, flag: 'pick' as const }));
    const project = renderLargeProject(documents);
    fireEvent.click(screen.getByRole('button', { name: /^Filters/u }));
    fireEvent.click(await screen.findByRole('button', { name: /^Picks/u }));
    fireEvent.click(target('ref-2')!);
    fireEvent.keyDown(target('ref-2')!, { key: ' ' });
    act(() => useLibraryStore.setState({ projects: [{ ...project, documents: documents.map(photo => photo.id === 'ref-2' ? { ...photo, flag: 'reject' } : photo) }] }));
    expect(screen.getByRole('dialog', { name: PROJECT_GRID_COPY.quickLook }).textContent).toContain('Product 3');
    fireEvent.keyDown(window, { key: ' ' });
    expect(document.activeElement).toBe(target('ref-3'));
    expect(target('ref-3')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the photos in view when the thumbnail size changes, the selected one first', async () => {
    renderLargeProject(photos(600));
    fireEvent.click(screen.getByRole('button', { name: /^View/u }));
    const resize = async (name: string) => {
      const choice = await screen.findByRole('button', { name, hidden: true });
      scrolled.mockReset();
      fireEvent.click(choice);
    };
    // At the top nothing needs holding in place.
    await resize('Large');
    expect(scrolled).not.toHaveBeenCalled();

    scrollPaneTo(GRID_OFFSET + STRIDE * 30);
    await resize('Small');
    expect(scrolled.mock.calls.length).toBeGreaterThan(0);
    const [first, options] = scrolled.mock.calls.at(-1)!;
    expect(options).toEqual({ block: 'start' });
    expect(indexOf((first as HTMLElement).dataset.projectDocTile)).toBeGreaterThan(60);
  });

  it('closes an open details panel once its tile scrolls out of the mounted window', () => {
    renderLargeProject();
    const trigger = document.querySelector<HTMLButtonElement>('[data-project-doc-tile="ref-1"] button[aria-haspopup="dialog"]')!;
    fireEvent.click(trigger);
    expect(document.querySelector('[data-project-doc-details="ref-1"]')).not.toBeNull();
    scrollPaneTo(GRID_OFFSET + STRIDE * 30);
    expect(document.querySelector('[data-project-doc-details="ref-1"]')).toBeNull();
    scrollPaneTo(0);
    expect(document.querySelector('[data-project-doc-details="ref-1"]')).toBeNull();
  });

  it('reveals a far photo after View Versions clears a filter and reports success only once its panel mounts', async () => {
    const version = { id: 'version-1', savedAt: Date.UTC(2026, 8, 26, 12, 0, 0), tileDocumentId: 'ver-tile-1', estimatedBytes: 1024, revisionAtSave: 1, title: 'Retouched' };
    const docs = photos().map(ref => ref.id === 'ref-1800' ? { ...ref, lastOpenedAt: 1, versions: [version] } : ref);
    renderLargeProject(docs);

    fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: 'Product 1800' } });
    expect(mountedIds()).toEqual(['ref-1800']);
    fireEvent.click(target('ref-1800')!);

    act(() => useEditorStore.setState({ hubOpen: false, document: null }));
    act(() => {
      expect(requestProjectVersionInspection('catalogue', 'ref-1800')).toBe(true);
    });
    expect(screen.queryByText(PROJECT_VERSION_SAVE_COPY.shown)).toBeNull();

    await act(async () => {
      await new Promise(resolve => window.requestAnimationFrame(resolve));
    });
    expect((document.querySelector('[data-project-photo-title]') as HTMLInputElement).value).toBe('');
    expect(target('ref-1800')).not.toBeNull();
    expect(target('ref-1800')!.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-doc-versions-popover="ref-1800"]')).not.toBeNull();
    expect(screen.getByText(PROJECT_VERSION_SAVE_COPY.shown)).toBeTruthy();
  });

  it('mounts the versions panel after Restore Version View Versions clears a filter, and fails closed if unmountable', async () => {
    const version = { id: 'version-1', savedAt: Date.UTC(2026, 8, 26, 12, 0, 0), tileDocumentId: 'ver-tile-1', estimatedBytes: 1024, revisionAtSave: 1, title: 'Retouched' };
    const docs = photos().map(ref => ref.id === 'ref-1800' ? { ...ref, lastOpenedAt: 1, versions: [version] } : ref);
    const restore = vi.fn().mockRejectedValueOnce(new Error('Restore write failed.'));
    useLibraryStore.setState({ restoreDocumentVersion: restore });
    const user = userEvent.setup({ delay: null });
    renderLargeProject(docs);

    fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: 'Product 1800' } });
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Product 1800') }));
    await user.click(screen.getByRole('button', { name: 'Versions of Product 1800 (1)' }));
    const description = projectVersionDescription(version, 1, 1);
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersion(description) }));
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersionTitle }));
    expect((await screen.findByRole('alert')).textContent).toContain(PROJECT_DETAIL_COPY.restoreVersionUnconfirmed);

    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersionView }));
    expect(screen.queryByRole('alertdialog', { name: PROJECT_DETAIL_COPY.restoreVersionTitle })).toBeNull();
    expect(target('ref-1800')).not.toBeNull();
    expect(document.querySelector('[data-doc-versions-popover="ref-1800"]')).not.toBeNull();

    cleanup();
    paneWidth = 0;
    paneHeight = 0;
    renderLargeProject(docs);
    act(() => useEditorStore.setState({ hubOpen: false, document: null }));
    act(() => {
      expect(requestProjectVersionInspection('catalogue', 'ref-1800')).toBe(true);
    });
    await act(async () => {
      await new Promise(resolve => window.requestAnimationFrame(resolve));
    });
    expect(document.querySelector('[data-doc-versions-popover="ref-1800"]')).toBeNull();
    expect(screen.queryByText(PROJECT_VERSION_SAVE_COPY.shown)).toBeNull();
    expect(screen.getByText(PROJECT_VERSION_SAVE_COPY.unavailable)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    const continueAction = document.querySelector('[data-project-continue]');
    expect(continueAction).not.toBeNull();
    expect(continueAction?.getAttribute('aria-disabled')).toBeNull();
  });

  it('hands focus to a visible tile after deliberate scrolling unmounts the focused row, preserving selection', () => {
    renderLargeProject();
    fireEvent.click(target('ref-1')!);
    fireEvent.click(target('ref-2')!, { shiftKey: true });
    act(() => target('ref-2')!.focus());
    expect(document.activeElement).toBe(target('ref-2'));

    scrollPaneTo(GRID_OFFSET + STRIDE * 200);
    expect(target('ref-2')).toBeNull();
    expect(pane().scrollTop).toBe(GRID_OFFSET + STRIDE * 200);
    expect(document.activeElement).toBe(target('ref-1201'));
    expect(target('ref-1201')!.getAttribute('aria-pressed')).toBe('false');
    expect(readProjectGridView('catalogue').selected).toEqual(['ref-1', 'ref-2']);

    fireEvent.keyDown(document.activeElement!, { key: ' ' });
    expect(document.querySelector('[data-quick-look-counter]')?.textContent).toContain('1,201');
    fireEvent.keyDown(window, { key: ' ' });
    expect(document.activeElement).toBe(target('ref-1201'));

    scrollPaneTo(0);
    expect(target('ref-1')!.getAttribute('aria-pressed')).toBe('true');
    expect(target('ref-2')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('restores focus by photo id after a sort-changing rating edit unmounts the row, preserving selection', async () => {
    writeProjectGridView('catalogue', { sort: 'rating', selected: ['ref-1', 'ref-2'] });
    const setDocumentRating = vi.fn(async (projectId: string, docId: string, rating: number | null) => {
      const current = useLibraryStore.getState().projects.find(entry => entry.id === projectId)!;
      const updated: LibraryProject = {
        ...current,
        documents: current.documents.map(ref => ref.id === docId ? { ...ref, rating: rating ?? undefined } : ref),
      };
      useLibraryStore.setState({ projects: [updated] });
      return { status: 'changed' as const, project: updated };
    });
    const setDocumentFlag = vi.fn(async (projectId: string, docId: string, flag: 'pick' | 'reject' | null) => {
      const current = useLibraryStore.getState().projects.find(entry => entry.id === projectId)!;
      const updated: LibraryProject = {
        ...current,
        documents: current.documents.map(ref => ref.id === docId ? { ...ref, flag: flag ?? undefined } : ref),
      };
      useLibraryStore.setState({ projects: [updated] });
      return { status: 'changed' as const, project: updated };
    });
    useLibraryStore.setState({ setDocumentRating, setDocumentFlag });
    renderLargeProject();

    scrollPaneTo(GRID_OFFSET + STRIDE * 299);
    act(() => target('ref-1800')!.focus());
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: '5' });
    });

    expect(setDocumentRating).toHaveBeenCalledWith('catalogue', 'ref-1800', 5);
    expect(mountedIds()[0]).toBe('ref-1800');
    expect(document.activeElement).toBe(target('ref-1800'));
    expect(target('ref-1800')!.getAttribute('aria-pressed')).toBe('false');
    expect(target('ref-1')!.getAttribute('aria-pressed')).toBe('true');
    expect(target('ref-2')!.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: 'p' });
    });
    expect(setDocumentFlag).toHaveBeenCalledWith('catalogue', 'ref-1800', 'pick');
  });

  it('restores focus to the renamed photo instead of the canvas when F2 or Undo moves its row under Title sort', async () => {
    const user = userEvent.setup({ delay: null });
    writeProjectGridView('catalogue', { sort: 'title', selected: ['ref-1', 'ref-2'] });
    useLibraryStore.setState({ undoProjectChange: async change => {
      const projects = useLibraryStore.getState().projects;
      const { project: restored, outcome } = undoneProject(projects.find(entry => entry.id === change.projectId)!, change);
      useLibraryStore.setState({ projects: projects.map(entry => entry.id === change.projectId ? restored! : entry) });
      return outcome;
    } });
    renderLargeProject();

    scrollPaneTo(GRID_OFFSET + STRIDE * 166);
    expect(target('ref-999')).not.toBeNull();
    act(() => target('ref-999')!.focus());
    fireEvent.keyDown(document.activeElement!, { key: 'F2' });

    const input = await screen.findByRole('textbox', { name: PROJECT_GRID_COPY.name });
    await user.clear(input);
    await user.type(input, '000 Alpha{Enter}');
    await act(async () => {
      await new Promise(resolve => window.requestAnimationFrame(resolve));
    });

    expect(mountedIds()[0]).toBe('ref-999');
    expect(document.activeElement).toBe(target('ref-999'));
    expect(target('ref-999')!.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    });
    expect(target('ref-999')).not.toBeNull();
    expect(document.activeElement).toBe(target('ref-999'));
    expect(document.querySelector('[data-project-doc-title="ref-999"]')?.textContent).toBe('Product 999');
  });

  it('names every filter that is on beside the collapsed Filters button, each with its own way out', () => {
    writeProjectGridView('catalogue', {
      expanded: false,
      query: {
        title: 'Product',
        flag: 'pick',
        rating: 4,
        camera: 'unknown',
        capture: 'any',
        size: 'any',
        shape: 'any',
        lookState: 'held',
        from: '',
        to: '',
        fromInvalid: false,
        toInvalid: false,
        source: 'any',
        structure: 'any',
        versions: 'any',
      },
    });
    renderLargeProject(photos(12));
    const chips = () => [...document.querySelectorAll('[data-project-photo-active-filters] button')].map(chip => chip.textContent);
    // The search field shows its own words, so it has no chip.
    expect(chips()).toEqual(['Held or set aside', 'Picks', '4★ & Up', 'Unknown camera']);
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-project-photo-disclosure]')!);
    // The open drawer shows its own pressed chips; the rest stay named.
    expect(chips()).toEqual(['Held or set aside', 'Unknown camera']);
  });

  it('skips snapshot byte scans and Look job item reloads on rating, flag, and rename edits', async () => {
    const docs = photos(30);
    const job = {
      id: 'job-perf-1',
      status: 'succeeded',
      createdAt: 100,
      updatedAt: 200,
      plan: {
        kind: PROJECT_METHOD_JOB_KIND,
        recipeId: 'look-1',
        recipeVersion: 1,
        target: { kind: 'project', projectId: 'catalogue' },
        projectMethod: {
          projectCreatedAt: 1,
          targets: docs.map(doc => ({ documentRefId: doc.id })),
        },
      },
    } as unknown as AutomationJobRecord;
    const items = docs.map((doc, ordinal) => ({
      ordinal,
      documentRefId: doc.id,
      status: 'succeeded',
      startedAt: 150,
      methodResult: { resultId: `res-${ordinal}` },
    })) as unknown as AutomationJobItem[];
    const listItemsSpy = vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items, corruptCount: 0 });
    const snapshotMock = vi.mocked(snapshotBytesForRefs);
    const storageMock = vi.mocked(estimateBrowserStorage);
    snapshotMock.mockClear();
    storageMock.mockClear();
    useAutomationJobsStore.setState({ jobs: [job], hydrationState: 'ready' });
    try {
      renderLargeProject(docs);
      await waitFor(() => {
        expect(document.querySelector('[data-project-doc-tile="ref-1"] [data-project-look-state="ready"]')).not.toBeNull();
      });
      const initialSnapshots = snapshotMock.mock.calls.length;
      const initialStorage = storageMock.mock.calls.length;
      const initialListItems = listItemsSpy.mock.calls.length;
      expect(initialSnapshots).toBeGreaterThanOrEqual(1);
      expect(initialListItems).toBeGreaterThanOrEqual(1);

      // Update rating, flag, and title on the live project without changing any snapshot tile ids.
      act(() => {
        const current = useLibraryStore.getState().projects[0]!;
        useLibraryStore.setState({
          projects: [{
            ...current,
            updatedAt: current.updatedAt + 1,
            documents: current.documents.map(doc => doc.id === 'ref-1'
              ? { ...doc, rating: 5, flag: 'pick', title: 'Renamed Product 1' }
              : doc),
          }],
        });
      });
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

      expect(snapshotMock.mock.calls.length).toBe(initialSnapshots);
      expect(storageMock.mock.calls.length).toBe(initialStorage);
      expect(listItemsSpy.mock.calls.length).toBe(initialListItems);
    } finally {
      listItemsSpy.mockRestore();
      useAutomationJobsStore.setState({ jobs: [] });
    }
  });

  it('keeps ProjectGridTile memoization intact when ready tiles offer Not This One', async () => {
    const docs = photos(30);
    const job = {
      id: 'job-memo-1',
      status: 'succeeded',
      createdAt: 100,
      updatedAt: 200,
      plan: {
        kind: PROJECT_METHOD_JOB_KIND,
        recipeId: 'look-1',
        recipeVersion: 1,
        target: { kind: 'project', projectId: 'catalogue' },
        projectMethod: {
          projectCreatedAt: 1,
          targets: docs.map(doc => ({ documentRefId: doc.id })),
        },
      },
    } as unknown as AutomationJobRecord;
    const items = docs.map((doc, ordinal) => ({
      ordinal,
      documentRefId: doc.id,
      status: 'succeeded',
      startedAt: 150,
      methodResult: { resultId: `res-${ordinal}` },
    })) as unknown as AutomationJobItem[];
    const listItemsSpy = vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items, corruptCount: 0 });
    useAutomationJobsStore.setState({ jobs: [job], hydrationState: 'ready' });
    try {
      renderLargeProject(docs);
      await waitFor(() => {
        expect(document.querySelectorAll('[data-not-this-one]').length).toBeGreaterThan(10);
      });
      fireEvent.click(target('ref-1')!);
      const before = thumbnails.renders;
      fireEvent.click(target('ref-8')!);
      // Only the newly selected tile and the previously selected tile re-render, not every mounted ready tile.
      expect(thumbnails.renders - before).toBeLessThanOrEqual(3);
    } finally {
      listItemsSpy.mockRestore();
      useAutomationJobsStore.setState({ jobs: [] });
    }
  });

  it('restores saved scrollTop in By Product view once family sections measure and saves subsequent scrolls', async () => {
    const docs = Array.from({ length: 24 }, (_, index) => ({
      ...photos(1)[0]!,
      id: `ref-${(index + 1).toString()}`,
      title: `${(index + 1).toString().padStart(2, '0')}-custom-door-engraving-${index.toString()}.jpg`,
      addedAt: 100 - index,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${index.toString()}` },
    }));
    writeProjectGridView('catalogue', { groupByProduct: true, scrollTop: 900 });
    useAutomationJobsStore.setState({ jobs: [], hydrationState: 'ready' });
    renderLargeProject(docs);
    // Simulate browser clamping scrollTop to 0 before the lazy families grid mounts.
    pane().scrollTop = 0;

    await waitFor(() => {
      expect(document.querySelector('[data-project-families-grid]')).not.toBeNull();
      expect(pane().getAttribute('data-project-scroll-pending')).toBeNull();
    });
    expect(pane().scrollTop).toBe(900);

    scrollPaneTo(1400);
    cleanup();
    expect(readProjectGridView('catalogue').scrollTop).toBe(1400);
  });

  it('waits until async Look states finish loading before restoring saved scrollTop on a Look-filtered grid', async () => {
    const docs = photos(30);
    const job = {
      id: 'job-scroll-filter',
      status: 'succeeded',
      createdAt: 100,
      updatedAt: 200,
      plan: {
        kind: PROJECT_METHOD_JOB_KIND,
        recipeId: 'look-1',
        recipeVersion: 1,
        target: { kind: 'project', projectId: 'catalogue' },
        projectMethod: {
          projectCreatedAt: 1,
          targets: docs.map(doc => ({ documentRefId: doc.id })),
        },
      },
    } as unknown as AutomationJobRecord;
    const items = docs.map((doc, ordinal) => ({
      ordinal,
      documentRefId: doc.id,
      status: 'skipped',
      startedAt: 150,
      skipReason: 'not-separated',
    })) as unknown as AutomationJobItem[];
    let resolveItems!: (value: { items: AutomationJobItem[]; corruptCount: number }) => void;
    const pendingItems = new Promise<{ items: AutomationJobItem[]; corruptCount: number }>(resolve => { resolveItems = resolve; });
    const listItemsSpy = vi.spyOn(automationJobsDatabase, 'listItems').mockImplementation(() => pendingItems);
    writeProjectGridView('catalogue', {
      scrollTop: 640,
      query: {
        title: '', flag: 'any', rating: 'any', camera: 'any', capture: 'any',
        size: 'any', shape: 'any', lookState: 'needs-check', from: '', to: '',
        fromInvalid: false, toInvalid: false, source: 'any', structure: 'any', versions: 'any',
      },
    });
    useAutomationJobsStore.setState({ jobs: [job], hydrationState: 'ready' });
    try {
      renderLargeProject(docs);
      await waitFor(() => expect(listItemsSpy).toHaveBeenCalled());
      // While Look states are loading, the saved offset remains pending even if the browser clamped scrollTop to 0.
      pane().scrollTop = 0;
      expect(pane().getAttribute('data-project-scroll-pending')).toBe('true');

      await act(async () => {
        resolveItems({ items, corruptCount: 0 });
        await pendingItems;
      });
      await waitFor(() => {
        expect(pane().getAttribute('data-project-scroll-pending')).toBeNull();
      });
      expect(pane().scrollTop).toBe(640);
    } finally {
      listItemsSpy.mockRestore();
      useAutomationJobsStore.setState({ jobs: [] });
    }
  });

  it('cancels pending scroll restoration immediately on real wheel input so manual scrolling is never overwritten', async () => {
    const docs = photos(30);
    const job = {
      id: 'job-scroll-cancel',
      status: 'succeeded',
      createdAt: 100,
      updatedAt: 200,
      plan: {
        kind: PROJECT_METHOD_JOB_KIND,
        recipeId: 'look-1',
        recipeVersion: 1,
        target: { kind: 'project', projectId: 'catalogue' },
        projectMethod: {
          projectCreatedAt: 1,
          targets: docs.map(doc => ({ documentRefId: doc.id })),
        },
      },
    } as unknown as AutomationJobRecord;
    const items = docs.map((doc, ordinal) => ({
      ordinal,
      documentRefId: doc.id,
      status: 'succeeded',
      startedAt: 150,
      methodResult: { resultId: `res-${ordinal}` },
    })) as unknown as AutomationJobItem[];
    let resolveItems!: (value: { items: AutomationJobItem[]; corruptCount: number }) => void;
    const pendingItems = new Promise<{ items: AutomationJobItem[]; corruptCount: number }>(resolve => { resolveItems = resolve; });
    const listItemsSpy = vi.spyOn(automationJobsDatabase, 'listItems').mockImplementation(() => pendingItems);
    writeProjectGridView('catalogue', { scrollTop: 900 });
    useAutomationJobsStore.setState({ jobs: [job], hydrationState: 'ready' });
    try {
      renderLargeProject(docs);
      await waitFor(() => expect(listItemsSpy).toHaveBeenCalled());
      expect(pane().getAttribute('data-project-scroll-pending')).toBe('true');

      // User scrolls manually via wheel while Look states are still loading.
      pane().scrollTop = 120;
      fireEvent.wheel(pane());
      expect(pane().getAttribute('data-project-scroll-pending')).toBeNull();

      await act(async () => {
        resolveItems({ items, corruptCount: 0 });
        await pendingItems;
      });
      // Finishing async Look load must not yank the user back to 900.
      expect(pane().scrollTop).toBe(120);
    } finally {
      listItemsSpy.mockRestore();
      useAutomationJobsStore.setState({ jobs: [] });
    }
  });

  it('persists 0 when returning to the top of the grid instead of keeping the prior non-zero scrollTop', async () => {
    writeProjectGridView('catalogue', { scrollTop: 720 });
    useAutomationJobsStore.setState({ jobs: [], hydrationState: 'ready' });
    renderLargeProject(photos(60));
    await waitFor(() => {
      expect(pane().getAttribute('data-project-scroll-pending')).toBeNull();
    });
    expect(pane().scrollTop).toBe(720);

    // Scroll back to the top (0) and unmount before the 150ms debounce fires.
    pane().scrollTop = 0;
    cleanup();
    expect(readProjectGridView('catalogue').scrollTop).toBe(0);
  });
});
