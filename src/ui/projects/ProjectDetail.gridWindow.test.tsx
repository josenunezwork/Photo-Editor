// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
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
// Each thumbnail render is one tile render, which is what memoization must keep low.
const thumbnails = vi.hoisted(() => ({ renders: 0 }));
vi.mock('./ProjectGridThumbnail', () => ({
  ProjectGridThumbnail: () => { thumbnails.renders += 1; return null; },
}));

import { ProjectDetail } from './ProjectDetail';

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

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'clientWidth', { configurable: true, get(this: Element) { return isPane(this) || isGrid(this) ? PANE_WIDTH : 0; } });
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get(this: Element) { return isPane(this) ? PANE_HEIGHT : 0; } });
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
    return { top, bottom: top + (isPane(this) ? PANE_HEIGHT : 0), left: 0, right: PANE_WIDTH, width: PANE_WIDTH, height: 0, x: 0, y: top, toJSON: () => ({}) };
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
  thumbnails.renders = 0;
  scrolled.mockReset();
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element, options?: ScrollIntoViewOptions | boolean) { scrolled(this, options); };
  useEditorStore.setState({ hubOpen: true });
  useProjectTriageStore.setState({ view: null });
});
afterEach(() => cleanup());

function photos(): LibraryDocumentRef[] {
  return Array.from({ length: COUNT }, (_, index) => ({
    id: `ref-${(index + 1).toString()}`, title: `Product ${(index + 1).toString()}`, width: 4000, height: 3000, layerCount: 1,
    thumbnail: null, addedAt: COUNT - index, source: { kind: 'snapshot', tileDocumentId: `tile-${index.toString()}` },
  }));
}

function renderLargeProject(): LibraryProject {
  const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: photos() };
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, hubSearchHitRefId: null,
    cullRequest: null, projectAutomationProjectId: null });
  render(
    <CanvasActionsProvider><HostedAccessGate><TooltipProvider>
      <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={project} />
    </TooltipProvider></HostedAccessGate></CanvasActionsProvider>,
  );
  return project;
}

const mountedIds = () => [...document.querySelectorAll<HTMLElement>('[data-project-doc-tile]')].map(tile => tile.dataset.projectDocTile);
const target = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`);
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
    for (let top = 0; top <= Math.ceil(COUNT / COLUMNS) * STRIDE; top += 600) {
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
    renderLargeProject();
    scrollPaneTo(GRID_OFFSET + STRIDE * 50);
    const before = thumbnails.renders;
    scrollPaneTo(GRID_OFFSET + STRIDE * 50 + 40);
    scrollPaneTo(GRID_OFFSET + STRIDE * 50 + 80);
    expect(thumbnails.renders).toBe(before);
  });

  it('re-renders only the tiles whose selection changed when a photo is clicked', () => {
    renderLargeProject();
    fireEvent.click(target('ref-1')!);
    const before = thumbnails.renders;
    fireEvent.click(target('ref-8')!);
    // The newly selected tile and the one that lost its selection; the other mounted tiles keep their render.
    expect(thumbnails.renders - before).toBeLessThanOrEqual(3);
    expect(target('ref-8')!.getAttribute('aria-pressed')).toBe('true');
    expect(target('ref-1')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('walks down past the mounted rows with the arrow key, scrolling each target into view before focusing it', () => {
    renderLargeProject();
    act(() => target('ref-1')!.focus());
    for (let step = 1; step <= 30; step += 1) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
      const id = `ref-${(1 + step * COLUMNS).toString()}`;
      expect(document.activeElement).toBe(target(id));
      expect(scrolled).toHaveBeenLastCalledWith(target(id), { block: 'nearest' });
      expect(mountedIds().length).toBeLessThan(MOUNT_LIMIT);
    }
    expect(pane().scrollTop).toBeGreaterThan(20 * STRIDE);
    expect(target('ref-181')!.getAttribute('aria-pressed')).toBe('true');
    expect(target('ref-181')!.tabIndex).toBe(0);
  });

  it('keeps the grid reachable by Tab after the focused photo scrolls out of the window', () => {
    renderLargeProject();
    fireEvent.click(target('ref-2')!);
    scrollPaneTo(GRID_OFFSET + STRIDE * 200);
    expect(target('ref-2')).toBeNull();
    const stops = [...document.querySelectorAll<HTMLButtonElement>('[data-project-photo-target]')].filter(button => button.tabIndex === 0);
    expect(stops).toHaveLength(1);
    expect(stops[0]!.dataset.projectPhotoTarget).toBe(mountedIds()[0]);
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
    expect(scrolled).toHaveBeenLastCalledWith(target('ref-1500'), { block: 'center' });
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
    act(() => target('ref-2')!.focus());
    fireEvent.keyDown(target('ref-2')!, { key: ' ' });
    expect(document.querySelector('[data-quick-look-counter]')?.textContent).toContain('2');
    for (let step = 0; step < 20; step += 1) {
      fireEvent.keyDown(window, { key: 'ArrowDown' });
    }
    const finalId = `ref-${(2 + 20 * COLUMNS).toString()}`;
    expect(target(finalId)).not.toBeNull();
    fireEvent.keyDown(window, { key: ' ' });
    expect(document.querySelector('[data-quick-look-counter]')).toBeNull();
    expect(document.activeElement).toBe(target(finalId));
    expect(target(finalId)!.getAttribute('aria-pressed')).toBe('false');
    scrollPaneTo(0);
    expect(target('ref-1')!.getAttribute('aria-pressed')).toBe('true');
    expect(target('ref-2')!.getAttribute('aria-pressed')).toBe('true');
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
});
