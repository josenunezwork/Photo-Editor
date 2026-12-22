// @vitest-environment jsdom
/** Selecting photos by dragging a box from empty space, over 2,000 photos of which only a window is mounted. */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';

vi.mock('./SyncControls', () => ({ CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null }));
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: async () => 0,
}));
vi.mock('@/lib/library/storageUsage', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: async () => null,
}));
const thumbnails = vi.hoisted(() => ({ renders: 0 }));
vi.mock('./ProjectGridThumbnail', () => ({ ProjectGridThumbnail: () => { thumbnails.renders += 1; return null; } }));

import { ProjectDetail } from './ProjectDetail';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { writeProjectGridView } from './projectGridViewState';

// A 1200 × 800 pane: six columns on a (1200 + 8) / 6 px stride, rows of 170 px tiles on a 178 px stride, 400 px down.
const COUNT = 2000;
const TOP = 400;
const ROW = 178;
const COLUMN = 1208 / 6;
const documents = Array.from({ length: COUNT }, (_, index): LibraryDocumentRef => ({
  id: `ref-${index}`, title: `Product ${index}`, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: COUNT - index,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index}` },
}));
const isPane = (element: Element) => element.hasAttribute('data-project-detail');
const isGrid = (element: Element) => element.hasAttribute('data-project-doc-grid');
const pane = () => document.querySelector<HTMLElement>('[data-project-detail]')!;
const grid = () => document.querySelector<HTMLElement>('[data-project-doc-grid]')!;
const box = () => document.querySelector<HTMLElement>('[data-project-marquee]')!;
const target = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
const selected = () => projectPhotoSelection('boxed').map(id => Number(id.slice(4))).sort((a, b) => a - b);

/** jsdom has no PointerEvent, and without one a press carries neither a button nor a place. */
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  readonly pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('PointerEvent', TestPointerEvent);
  frames = [];
  useEditorStore.setState({ hubOpen: true });
  Element.prototype.scrollIntoView = () => undefined;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => frames.push(callback));
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => { frames[id - 1] = () => undefined; });
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) { return isPane(this) || isGrid(this) ? 1200 : 0; });
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) { return isPane(this) ? 800 : 0; });
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) { return isPane(this) ? 100_000 : 0; });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.hasAttribute('data-project-doc-tile') ? 170 : 0; });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const top = isGrid(this) ? TOP - pane().scrollTop : 0;
    const height = isPane(this) ? 800 : 0;
    return { x: 0, y: top, top, left: 0, right: 1200, bottom: top + height, width: 1200, height, toJSON: () => ({}) };
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function Page() {
  const project = useLibraryStore(state => state.projects[0]!);
  return <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={project} />;
}
function open() {
  useLibraryStore.setState({ projects: [{ id: 'boxed', name: 'Boxed', createdAt: 1, updatedAt: 1, documents }], hubSection: 'projects', hubProjectId: 'boxed',
    hubSearchHitRefId: null, cullRequest: null, projectAutomationProjectId: null });
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><Page /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
}
/** A point just inside the tile at `column`, `row`. */
const at = (column: number, row: number) => ({ clientX: column * COLUMN + 20, clientY: TOP + row * ROW + 20 });
const press = (from: { clientX: number; clientY: number }, keys: object = {}, on: Element = grid()) => {
  const init = { button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', ...from, ...keys };
  fireEvent.pointerDown(on, init);
  return fireEvent.mouseDown(on, init);
};
const move = (to: { clientX: number; clientY: number }) => fireEvent.pointerMove(window, { buttons: 1, pointerId: 1, ...to });
const release = () => fireEvent.pointerUp(window, { pointerId: 1 });

it('selects the photos a box touches, follows it as it shrinks, and leaves the keyboard where it ended', () => {
  open();
  expect(press(at(0, 0))).toBe(false);
  move(at(2, 1));
  expect(selected()).toEqual([0, 1, 2, 6, 7, 8]);
  expect(box().hidden).toBe(false);
  expect(box().style.width).toBe(`${2 * COLUMN}px`);
  move(at(1, 1));
  expect(selected()).toEqual([0, 1, 6, 7]);
  release();
  expect(box().hidden).toBe(true);
  expect(document.activeElement).toBe(target('ref-7'));
  fireEvent.keyDown(target('ref-7'), { key: 'ArrowRight' });
  expect(selected()).toEqual([8]);
});

it('replaces a selection, adds with Shift, and flips with Cmd', () => {
  open();
  fireEvent.click(target('ref-20'));
  press(at(0, 0)); move(at(1, 0)); release();
  expect(selected()).toEqual([0, 1]);
  press(at(1, 1), { shiftKey: true }); move(at(2, 1)); release();
  expect(selected()).toEqual([0, 1, 7, 8]);
  press(at(1, 0), { metaKey: true }); move(at(2, 1)); release();
  expect(selected()).toEqual([0, 2]);
});

it('puts the selection back on Escape, and a plain click on empty space clears it', () => {
  open();
  fireEvent.click(target('ref-3'));
  fireEvent.click(target('ref-4'), { metaKey: true });
  press(at(0, 0)); move(at(1, 1));
  expect(selected()).toEqual([0, 1, 6, 7]);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(selected()).toEqual([3, 4]);
  move(at(5, 3));
  expect(selected()).toEqual([3, 4]);
  press(at(0, 0), { shiftKey: true }); release();
  expect(selected()).toEqual([3, 4]);
  press(at(0, 0)); release();
  expect(selected()).toEqual([]);
});

it('keeps the ticks while Select is on, where a box only adds', () => {
  writeProjectGridView('boxed', { selected: ['ref-9'], selectionMode: true });
  open();
  press(at(0, 0)); release();
  expect(selected()).toEqual([9]);
  press(at(0, 0)); move(at(1, 0)); release();
  expect(selected()).toEqual([0, 1, 9]);
});

it('starts only on empty space', () => {
  open();
  press(at(0, 0), {}, target('ref-0')); move(at(2, 2)); release();
  expect(selected()).toEqual([]);
  expect(box().hidden).toBe(true);
});

it('scrolls at the edge and reaches photos that were never mounted when the box began', () => {
  open();
  press(at(0, 0));
  move({ clientX: 5 * COLUMN + 20, clientY: 799 });
  for (let step = 0; step < 200 && frames.length > 0; step += 1) {
    const next = frames;
    frames = [];
    act(() => next.forEach(run => run(0)));
  }
  expect(pane().scrollTop).toBeGreaterThan(2000);
  const rows = Math.floor((pane().scrollTop + 799 - TOP) / ROW) + 1;
  expect(selected()).toEqual(Array.from({ length: rows * 6 }, (_, index) => index));
  release();
});

it('draws only the tiles whose selection changed, and nothing for a move inside the same photos', () => {
  open();
  press(at(0, 0)); move(at(2, 1));
  const before = thumbnails.renders;
  move({ clientX: at(2, 1).clientX + 10, clientY: at(2, 1).clientY + 10 });
  expect(thumbnails.renders).toBe(before);
  move(at(3, 1));
  expect(thumbnails.renders - before).toBeLessThanOrEqual(4);
  release();
});

it('goes to a photo on an arrow key pressed with nothing focused', () => {
  open();
  act(() => pane().focus());
  fireEvent.keyDown(pane(), { key: 'ArrowDown' });
  expect(document.activeElement).toBe(target('ref-0'));
  expect(selected()).toEqual([0]);
});

it('starts a Shift+Arrow range on the focused photo, and inverts with Shift+Cmd+I', () => {
  open();
  act(() => target('ref-1').focus());
  fireEvent.keyDown(target('ref-1'), { key: 'ArrowRight', shiftKey: true });
  expect(selected()).toEqual([1, 2]);
  fireEvent.keyDown(target('ref-2'), { key: 'I', metaKey: true, shiftKey: true });
  expect(selected()).toHaveLength(COUNT - 2);
  expect(selected()).not.toContain(1);
});

it('steps Quick Look through the selected photos when several are selected', async () => {
  open();
  fireEvent.click(target('ref-0'));
  fireEvent.click(target('ref-13'), { metaKey: true });
  fireEvent.keyDown(target('ref-13'), { key: ' ' });
  const counter = () => document.querySelector('[data-quick-look-counter]')?.textContent;
  expect(counter()).toBe('2 of 2 selected');
  fireEvent.keyDown(window, { key: 'ArrowUp' });
  expect(counter()).toBe('1 of 2 selected');
  expect(selected()).toEqual([0, 13]);
});
