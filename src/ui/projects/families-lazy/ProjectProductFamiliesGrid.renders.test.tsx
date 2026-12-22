// @vitest-environment jsdom
/** What one press costs By Product with 500 photos: renders and layout reads, not milliseconds. */
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { ProjectProductFamiliesGrid } from './ProjectProductFamiliesGrid';
import { scanProjectFamilyShapes } from './projectFamilyScan';

const drawn = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('@/ui/projects/ProjectGridThumbnail', () => ({
  ProjectGridThumbnail: ({ photo }: { photo: LibraryDocumentRef }) => { drawn.ids.push(photo.id); return null; },
}));
vi.mock('./projectFamilyScan', () => ({ cachedProductShape: () => undefined, scanProjectFamilyShapes: vi.fn() }));

const COUNT = 500;
const PER_FAMILY = 10;
const photos = Array.from({ length: COUNT }, (_, index): LibraryDocumentRef => ({
  id: `p${index}`, title: `Photo ${index}`, width: 1000, height: 1000, layerCount: 1, thumbnail: `library-thumb://proj/p${index}?rev=r1`, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index}` },
  productFamily: { kind: 'family', id: `f${Math.floor(index / PER_FAMILY)}`, label: `Family ${Math.floor(index / PER_FAMILY)}` },
}));

let bodyReads = 0;
let bandHeight = 0;
let progress: Parameters<typeof scanProjectFamilyShapes>[2];
const activated = vi.fn();
const opened = vi.fn();
let setLookStates: (states: ReadonlyMap<string, ProjectPhotoResolvedLookState>) => void;
let renderPage: () => void;

/** The page's part: selection held above the grid and new callbacks on every render, as ProjectDetail passes them. */
function Page() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [lookStates, setStates] = useState<ReadonlyMap<string, ProjectPhotoResolvedLookState>>(new Map());
  const [version, setVersion] = useState(0);
  setLookStates = setStates;
  renderPage = () => setVersion(value => value + 1);
  return <div data-project-detail="true">
    <ProjectProductFamiliesGrid projectId="proj" photos={photos} lookStates={lookStates} selectedIds={selected} selectionMode={false}
      tileSize={{ width: 168, height: 140 }} square={false} working={false} methodsRefusal={null}
      onActivatePhoto={(photo, _event, ordered) => { activated(photo.id, version, ordered.length); setSelected(new Set([photo.id])); }}
      onOpenPhoto={photo => opened(photo.id, version)} onQuickLookPhoto={() => undefined} onRenamePhoto={() => undefined}
      onToggleCheckPhoto={() => undefined} onMakeFamilyConsistent={() => undefined} onUndo={() => undefined} onUndoFocusLost={() => undefined} />
  </div>;
}

const target = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
const mounted = () => document.querySelectorAll('[data-product-family-tile]').length;

beforeEach(() => {
  bandHeight = 0;
  useLibraryStore.setState({ hubSearchHitRefId: null });
  vi.mocked(scanProjectFamilyShapes).mockImplementation((_photos, _signal, onProgress) => { progress = onProgress; return new Promise(() => undefined); });
  // Each family is a 66 px header over its body; jsdom has no layout of its own.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const pane = this.closest<HTMLElement>('[data-project-detail]');
    const isBody = this.hasAttribute('data-product-family-body');
    let top = this.hasAttribute('data-project-detail') ? 0 : bandHeight - (pane?.scrollTop ?? 0);
    if (isBody) {
      bodyReads += 1;
      top += 80;
      for (const sibling of pane?.querySelectorAll<HTMLElement>('[data-product-family-body]') ?? []) {
        if (sibling === this) break;
        top += Number.parseFloat(sibling.style.height || '0') + 66;
      }
    }
    const height = this.hasAttribute('data-product-family-tile') ? 184 : this.hasAttribute('data-project-detail') ? 720 : 40;
    return { x: 0, y: top, top, left: 0, right: 1024, bottom: top + height, width: 1024, height, toJSON: () => ({}) };
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(720);
  render(<Page />);
  expect(mounted()).toBeGreaterThan(15);
  drawn.ids.length = 0;
  bodyReads = 0;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); activated.mockClear(); opened.mockClear(); });

it('draws only the tiles whose selection changed, and measures no product, when a photo is clicked', () => {
  fireEvent.click(target('p1'));
  expect(drawn.ids).toEqual(['p1']);
  drawn.ids.length = 0;
  fireEvent.click(target('p2'));
  expect([...drawn.ids].sort()).toEqual(['p1', 'p2']);
  expect(target('p2').getAttribute('aria-pressed')).toBe('true');
  expect(bodyReads).toBe(0);
});

it('draws only the two tiles the Tab stop moves between when focus moves', () => {
  act(() => target('p0').focus());
  drawn.ids.length = 0;
  act(() => target('p3').focus());
  expect([...drawn.ids].sort()).toEqual(['p0', 'p3']);
  expect(document.querySelectorAll('[data-project-photo-target][tabindex="0"]')).toHaveLength(1);
  expect(bodyReads).toBe(0);
});

it('draws only the tile whose look state a status tick changed', () => {
  act(() => setLookStates(new Map([['p4', 'ready']])));
  expect(drawn.ids).toEqual(['p4']);
  drawn.ids.length = 0;
  act(() => setLookStates(new Map([['p4', 'ready']])));
  expect(drawn.ids).toEqual([]);
});

it('draws no tile while a shape scan reports progress that moves no photo', () => {
  act(() => progress!(new Map(photos.slice(0, 8).map(photo => [photo.id, null])), 8, COUNT));
  expect(screen.getByRole('status').textContent).toContain('8');
  expect(drawn.ids).toEqual([]);
});

it('draws only the tile whose menu opens, with every other product to move to', async () => {
  const user = userEvent.setup();
  act(() => target('p0').focus());
  drawn.ids.length = 0;
  await user.click(document.querySelector('[data-product-family-menu="p0"]')!);
  expect(new Set(drawn.ids)).toEqual(new Set(['p0']));
  act(() => document.querySelector<HTMLElement>('[data-product-family-move="p0"]')!.focus());
  await user.keyboard('{ArrowRight}');
  expect(await screen.findAllByText(/Family \d+/u, { selector: '[role="menuitem"]' })).toHaveLength(COUNT / PER_FAMILY - 1);
});

it('gives a tile that did not draw again the page\'s newest handlers', () => {
  act(() => renderPage());
  expect(drawn.ids).toEqual([]);
  fireEvent.click(target('p5'));
  expect(activated).toHaveBeenLastCalledWith('p5', 1, COUNT);
  act(() => renderPage());
  fireEvent.doubleClick(target('p6'));
  expect(opened).toHaveBeenLastCalledWith('p6', 2);
});

it('measures the products again when the page above moves them', () => {
  bandHeight = 120;
  act(() => renderPage());
  expect(bodyReads).toBeGreaterThanOrEqual(COUNT / PER_FAMILY);
});
