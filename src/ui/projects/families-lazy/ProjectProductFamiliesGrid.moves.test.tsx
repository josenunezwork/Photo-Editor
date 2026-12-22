// @vitest-environment jsdom
// What a move between products stores, photo by photo, against the real Library: before, after, Undo, Redo and reload.
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { newestProjectChange, newestTakenBackChange } from '@/state/projectChangeOrder';
import { useLibraryStore } from '@/state/libraryStore';
import { redoProjectGridChange, undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import { groupProductFamilies } from './productFamilies';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';
import { extractProductShape, type ScannedProductShape } from './productFamilyShapes';
import { ProjectProductFamiliesGrid } from './ProjectProductFamiliesGrid';

const shapes = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/ui/projects/ProjectGridThumbnail', () => ({ ProjectGridThumbnail: () => <span /> }));
vi.mock('./projectFamilyScan', () => ({
  // The Library hands out `gimpshop-library-thumbnail:<project>/<photo>/<revision>` for a stored thumbnail.
  cachedProductShape: (thumbnail: string) => shapes.get(/\/([^/]+)\/[^/]+$/u.exec(thumbnail)?.[1] ?? '') ?? null,
  scanProjectFamilyShapes: vi.fn(async () => new Map()),
}));

function studio(box: readonly [number, number, number, number]): ScannedProductShape {
  const data = new Uint8Array(160 * 160 * 4).fill(255);
  for (let y = box[1]; y < box[3]; y += 1) for (let x = box[0]; x < box[2]; x += 1) data.set([60, 80, 110], (y * 160 + x) * 4);
  return extractProductShape({ width: 160, height: 160, data });
}
const TALL = studio([50, 15, 110, 145]);
const WIDE = studio([15, 60, 145, 100]);

let count = 0;
let projectId = '';
function photo(id: string, title: string, shape: ScannedProductShape = null, productFamily?: LibraryDocumentRef['productFamily']): LibraryDocumentRef {
  shapes.set(id, shape);
  return { id, title, width: 1000, height: 1000, layerCount: 1, thumbnail: `data:image/png;base64,${btoa(id)}`, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    ...(productFamily ? { productFamily } : {}) };
}
/** Sage is in Chair Detail by its silhouette alone, which two named photos have to vouch for. */
const catalogue = () => [
  photo('black', 'chair-black-detail.png', TALL), photo('sage', 'chair-sage-detail.png', TALL), photo('blue', 'chair-blue-detail.png', TALL),
  photo('lamp1', 'lamp-black-front.png', WIDE), photo('lamp2', 'lamp-blue-front.png', WIDE),
  photo('hall', 'gym-hall.png'), photo('club', 'club-house.png'),
];

const documents = () => useLibraryStore.getState().projects.find(project => project.id === projectId)!.documents;
/** The stored family record of every photo that has one, read back from the database. */
const stored = async () => Object.fromEntries((await loadProjectStrict(projectId))!.documents
  .flatMap(ref => ref.productFamily ? [[ref.id, ref.productFamily.kind === 'family' ? ref.productFamily.id : 'loose']] : []));
const products = () => Object.fromEntries([
  ...[...document.querySelectorAll<HTMLElement>('[data-product-family-row]')].map(row => [row.getAttribute('aria-label')!, tiles(row)]),
  ['-', tiles(document.querySelector('[data-product-family-loose]')!)],
]) as Record<string, string[]>;
const tiles = (root: Element) => [...root.querySelectorAll<HTMLElement>('[data-product-family-tile]')].map(node => node.dataset.productFamilyTile!);

function Page({ selected, shown }: { selected: readonly string[]; shown?: (ref: LibraryDocumentRef) => boolean }) {
  const all = useLibraryStore(state => state.projects.find(project => project.id === projectId)!.documents);
  return <ProjectProductFamiliesGrid methodsRefusal={null} onActivatePhoto={vi.fn()} onMakeFamilyConsistent={vi.fn()} onOpenPhoto={vi.fn()} onQuickLookPhoto={vi.fn()}
    onRenamePhoto={vi.fn()} onToggleCheckPhoto={vi.fn()} onUndo={vi.fn()} onUndoFocusLost={vi.fn()} photos={shown ? all.filter(shown) : all} projectPhotos={all}
    projectId={projectId} selectedIds={new Set(selected)} selectionMode={false} square tileSize={{ width: 168, height: 168 }} working={false} />;
}
async function open(photos: readonly LibraryDocumentRef[], selected: readonly string[] = [], shown?: (ref: LibraryDocumentRef) => boolean) {
  const saved = await saveProject({ id: projectId, name: 'Shop', createdAt: 1, updatedAt: 1, documents: [...photos] });
  useLibraryStore.setState({ hydrated: true, projects: [saved], hubSearchHitRefId: null });
  return render(<Page selected={selected} shown={shown} />);
}

const tile = (id: string) => document.querySelector(`[data-product-family-tile="${id}"]`)!;
const product = (name: string) => screen.getByRole('region', { name });
async function drag(id: string, onto: () => Element) {
  const data = new Map<string, string>();
  const dataTransfer = { effectAllowed: 'all', dropEffect: 'move', setDragImage: vi.fn(), get types() { return [...data.keys()]; },
    setData: (type: string, value: string) => { data.set(type, value); }, getData: (type: string) => data.get(type) ?? '' };
  const before = newestProjectChange(projectId, 1);
  fireEvent.dragStart(tile(id), { dataTransfer });
  fireEvent.dragOver(onto(), { dataTransfer });
  fireEvent.drop(onto(), { dataTransfer });
  await waitFor(() => expect(newestProjectChange(projectId, 1)).not.toBe(before));
  await waitFor(() => expect(document.querySelector('[data-product-family-notice]')).not.toBeNull());
}
/** One Undo gives back exactly what was there, Redo the move, and a reload finds the same products in the database. */
async function undoRedoReload(before: { stored: object; products: object }, view: ReturnType<typeof render>) {
  const after = { stored: await stored(), products: products() };
  await act(async () => { await undoProjectGridChange(newestProjectChange(projectId, 1)!); });
  expect({ stored: await stored(), products: products() }).toEqual(before);
  await act(async () => { await redoProjectGridChange(newestTakenBackChange(projectId, 1)!); });
  expect({ stored: await stored(), products: products() }).toEqual(after);
  view.unmount();
  useLibraryStore.setState({ hydrated: false, projects: [] });
  await useLibraryStore.getState().hydrateLibrary();
  render(<Page selected={[]} />);
  expect(products()).toEqual(after.products);
}

const initialLibrary = useLibraryStore.getState();
beforeEach(() => {
  projectId = `moves-${(count += 1).toString()}`;
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); shapes.clear(); useLibraryStore.setState(initialLibrary); });

const START = { stored: {}, products: { 'Chair Detail': ['black', 'sage', 'blue'], Lamp: ['lamp1', 'lamp2'], '-': ['hall', 'club'] } };

describe('a move changes only the photos moved', () => {
  it.each(['black', 'sage', 'blue'])('out of a product of three: %s goes, the other two stay together', async id => {
    const view = await open(catalogue());
    expect(products()).toEqual(START.products);
    await drag(id, () => product(COPY.looseTitle));
    expect(await stored()).toEqual({ [id]: 'loose' });
    expect(products()).toEqual({ 'Chair Detail': ['black', 'sage', 'blue'].filter(other => other !== id), Lamp: ['lamp1', 'lamp2'],
      '-': id === 'black' ? ['black', 'hall', 'club'] : [id, 'hall', 'club'] });
    await undoRedoReload(START, view);
  });

  it('out of a product of two: the one left is not a product, and nothing is stored on it', async () => {
    const view = await open(catalogue());
    await drag('lamp1', () => product(COPY.looseTitle));
    expect(await stored()).toEqual({ lamp1: 'loose' });
    expect(products()).toEqual({ 'Chair Detail': ['black', 'sage', 'blue'], '-': ['lamp1', 'lamp2', 'hall', 'club'] });
    expect(screen.getByRole('status').textContent).toBe(`${COPY.ungrouped(1)} ${COPY.lastPhotoLeft('Lamp')}`);
    await undoRedoReload(START, view);
  });

  it('into another product: only the dragged photo is stored', async () => {
    const view = await open(catalogue());
    await drag('black', () => product('Lamp'));
    expect(await stored()).toEqual({ black: 'stem:lamp' });
    expect(products()).toEqual({ 'Chair Detail': ['sage', 'blue'], Lamp: ['black', 'lamp1', 'lamp2'], '-': ['hall', 'club'] });
    await undoRedoReload(START, view);
  });

  it('into a new product: a selection from two products, stored under one unused id', async () => {
    const view = await open(catalogue(), ['black', 'hall']);
    await drag('black', () => document.querySelector('[data-product-family-new-drop]')!);
    expect(await stored()).toEqual({ black: 'manual:black', hall: 'manual:black' });
    fireEvent.keyDown(screen.getByRole('textbox', { name: COPY.nameField }), { key: 'Escape' });
    expect(products()).toEqual({ 'Chair Detail 2': ['black', 'hall'], 'Chair Detail': ['sage', 'blue'], Lamp: ['lamp1', 'lamp2'], '-': ['club'] });
    await undoRedoReload(START, view);
  });

  it('a selection into a product: every selected photo in one step, and no other', async () => {
    const view = await open(catalogue(), ['black', 'club']);
    await drag('club', () => product('Lamp'));
    expect(await stored()).toEqual({ black: 'stem:lamp', club: 'stem:lamp' });
    expect(products()).toEqual({ 'Chair Detail': ['sage', 'blue'], Lamp: ['black', 'lamp1', 'lamp2', 'club'], '-': ['hall'] });
    await undoRedoReload(START, view);
  });

  it('out and back: the products are as they were', async () => {
    const view = await open(catalogue());
    await drag('black', () => product(COPY.looseTitle));
    const out = { stored: await stored(), products: products() };
    await drag('black', () => product('Chair Detail'));
    expect(await stored()).toEqual({ black: 'stem:chair-detail' });
    expect(products()).toEqual(START.products);
    await undoRedoReload(out, view);
  });

  it('onto the photo left alone: a named product comes back with its name, and only the dragged photo is stored', async () => {
    const brass = { kind: 'family', id: 'manual:hall', label: 'Brass' } as const;
    const view = await open([photo('hall', 'gym-hall.png', null, brass), photo('club', 'club-house.png', null, brass)]);
    await drag('hall', () => product(COPY.looseTitle));
    expect(await stored()).toEqual({ hall: 'loose', club: 'manual:hall' });
    const alone = { stored: await stored(), products: products() };
    expect(alone.products).toEqual({ '-': ['hall', 'club'] });
    await drag('hall', () => tile('club'));
    expect(newestProjectChange(projectId, 1)!.changes.map(change => change.id)).toEqual(['hall']);
    expect(products()).toEqual({ Brass: ['hall', 'club'], '-': [] });
    await undoRedoReload(alone, view);
  });

  it('two loose photos made a product bring in no third that shares the file name', async () => {
    // One cutout and one room scene of a name are no product by themselves.
    const view = await open([photo('cut', 'stool-black.png', TALL), photo('scene', 'stool-blue.png'), photo('hall', 'gym-hall.png')]);
    await drag('hall', () => tile('scene'));
    expect(products()).toEqual({ Stool: ['scene', 'hall'], '-': ['cut'] });
    await undoRedoReload({ stored: {}, products: { '-': ['cut', 'scene', 'hall'] } }, view);
  });

  it('into room scenes beside one cutout of the same name: the cutout stays out', async () => {
    await open([photo('cut', 'stool-black.png', TALL), photo('s1', 'stool-blue.png'), photo('s2', 'stool-white.png'), photo('hall', 'gym-hall.png')]);
    expect(products()).toEqual({ Stool: ['s1', 's2'], '-': ['cut', 'hall'] });
    await drag('hall', () => product('Stool'));
    expect(products()).toEqual({ Stool: ['s1', 's2', 'hall'], '-': ['cut'] });
  });

  it('a third photo onto a pair made from a room scene joins it, and the pair stays', async () => {
    const view = await open([photo('scene', 'stool-blue.png'), photo('hall', 'gym-hall.png'), photo('club', 'club-house.png')]);
    await drag('hall', () => tile('scene'));
    const pair = { stored: await stored(), products: products() };
    expect(pair.products).toEqual({ Stool: ['scene', 'hall'], '-': ['club'] });
    await drag('club', () => product('Stool'));
    expect(newestProjectChange(projectId, 1)!.changes.map(change => change.id)).toEqual(['club']);
    expect(products()).toEqual({ Stool: ['scene', 'hall', 'club'], '-': [] });
    await undoRedoReload(pair, view);
  });

  it('a photo onto room scenes that hold two moved before scenes had an id: those two stay', async () => {
    const old = { kind: 'family', id: 'stem:stool', label: 'Stool' } as const;
    const view = await open([photo('s1', 'stool-blue.png'), photo('s2', 'stool-white.png'), photo('h1', 'gym-hall.png', null, old), photo('h2', 'corridor.png', null, old), photo('club', 'club-house.png')]);
    const before = { stored: await stored(), products: products() };
    expect(before.products).toEqual({ Stool: ['s1', 's2', 'h1', 'h2'], '-': ['club'] });
    await drag('club', () => product('Stool'));
    expect(products()).toEqual({ Stool: ['s1', 's2', 'h1', 'h2', 'club'], '-': [] });
    await undoRedoReload(before, view);
  });

  it('a product merged into one known only by its shape stores both, like a move', async () => {
    const user = userEvent.setup();
    const view = await open([photo('a', 'IMG_001.png', TALL), photo('b', 'IMG_002.png', TALL), photo('lamp1', 'lamp-black-front.png', WIDE), photo('lamp2', 'lamp-blue-front.png', WIDE)]);
    const before = { stored: {}, products: { 'Product 1': ['a', 'b'], Lamp: ['lamp1', 'lamp2'], '-': [] } };
    expect(products()).toEqual(before.products);
    await user.click(screen.getByRole('button', { name: COPY.groupActions('Lamp') }));
    (await screen.findByRole('menuitem', { name: COPY.mergeInto })).focus();
    await user.keyboard('{ArrowRight}');
    await user.click(await screen.findByRole('menuitem', { name: 'Product 1' }));
    expect(await screen.findByText(COPY.merged('Lamp', 2, 'Product 1'))).toBeTruthy();
    expect(await stored()).toEqual({ a: 'shape:a', b: 'shape:a', lamp1: 'shape:a', lamp2: 'shape:a' });
    await undoRedoReload(before, view);
  });

  it('into a product known only by its shape: that product is stored too, so it outlives the photo it is named after', async () => {
    const view = await open([photo('a', 'IMG_001.png', TALL), photo('b', 'IMG_002.png', TALL), photo('c', 'IMG_003.png', TALL), photo('hall', 'gym-hall.png')]);
    const before = { stored: {}, products: { 'Product 1': ['a', 'b', 'c'], '-': ['hall'] } };
    expect(products()).toEqual(before.products);
    await drag('hall', () => product('Product 1'));
    expect(await stored()).toEqual({ a: 'shape:a', b: 'shape:a', c: 'shape:a', hall: 'shape:a' });
    expect(products()).toEqual({ 'Product 1': ['a', 'b', 'c', 'hall'], '-': [] });
    expect(groupProductFamilies(documents().filter(ref => ref.id !== 'a')).families.map(family => family.memberIds)).toEqual([['b', 'c', 'hall']]);
    await undoRedoReload(before, view);
  });
});

describe('automatic grouping never overrides a person’s arrangement', () => {
  const scanned = (refs: readonly LibraryDocumentRef[]) => new Map(refs.map(ref => [ref.id, (shapes.get(ref.id) ?? null) as ScannedProductShape]));
  const where = (refs: readonly LibraryDocumentRef[], measured = scanned(refs)) => {
    const { families, loose } = groupProductFamilies(refs, measured);
    return (id: string) => loose.some(ref => ref.id === id) ? [] : families.find(family => family.memberIds.includes(id))!.memberIds.filter(other => other !== id);
  };
  const hand = (ref: LibraryDocumentRef, id: string, label: string): LibraryDocumentRef => ({ ...ref, productFamily: { kind: 'family', id, label } });

  it('when photos are imported beside it, in any order', () => {
    const [black, sage, blue, ...rest] = catalogue();
    const arranged = [{ ...black!, productFamily: { kind: 'loose' } as const }, sage!, blue!, ...rest.map(ref => ref.id === 'hall' ? hand(ref, 'stem:lamp', 'Lamp') : ref)];
    const arrivals = [photo('n1', 'chair-white-detail.png', TALL), photo('n2', 'lamp-white-front.png', WIDE), photo('n3', 'chair-tan-detail.png', TALL)];
    for (const all of [[...arranged, ...arrivals], [...arrivals, ...arranged]]) {
      const peers = where(all);
      expect(peers('black')).toEqual([]);
      expect([...peers('sage')].sort()).toEqual(['blue', 'n1', 'n3']);
      expect([...peers('hall')].sort()).toEqual(['lamp1', 'lamp2', 'n2']);
    }
  });

  it('when the shapes have not been read yet, or a thumbnail cannot be', () => {
    const refs = [photo('s1', 'stool-blue.png'), photo('s2', 'stool-white.png'), hand(photo('hall', 'gym-hall.png'), 'stem:stool:scenes', 'Stool')];
    expect(where(refs)('hall')).toEqual(['s1', 's2']);
    expect(where(refs, new Map())('hall')).toEqual(['s1', 's2']);
    expect(where(refs, new Map([['hall', 'decode-failed']]))('hall')).toEqual(['s1', 's2']);
  });

  it('when cutouts arrive for a name that had only room scenes', () => {
    const refs = [photo('s1', 'stool-blue.png'), photo('s2', 'stool-white.png'), hand(photo('hall', 'gym-hall.png'), 'stem:stool:scenes', 'Stool'),
      photo('c1', 'stool-tan.png', TALL), photo('c2', 'stool-green.png', TALL)];
    expect(where(refs)('hall')).toEqual(['s1', 's2']);
    expect(where(refs)('c1')).toEqual(['c2']);
  });

  it('when a move was stored before room scenes had an id of their own', () => {
    const refs = [photo('s1', 'stool-blue.png'), photo('s2', 'stool-white.png'), hand(photo('hall', 'gym-hall.png'), 'stem:stool', 'Stool')];
    expect(where(refs)('hall')).toEqual(['s1', 's2']);
  });

  it('when an import makes the file names group another way', () => {
    // `stool_1` and `stool_2` are one numbered set, which takes both out of the group their words made.
    const refs = [photo('one', 'stool_1.png'), hand(photo('hall', 'gym-hall.png'), 'stem:stool', 'Stool')];
    expect(where(refs)('hall')).toEqual(['one']);
    expect(where([...refs, photo('two', 'stool_2.png')])('hall')).toEqual(['one', 'two']);
  });

  it('and never joins two products a person keeps apart', () => {
    const pair = [photo('one', 'stool_1.png'), photo('two', 'stool_2.png')];
    const numbered = groupProductFamilies(pair).families[0]!.id;
    expect(numbered).not.toBe('stem:stool');
    const refs = [hand(photo('a', 'gym-hall.png'), 'stem:stool', 'Mine'), hand(photo('b', 'club-house.png'), 'stem:stool', 'Mine'),
      ...pair, hand(photo('c', 'corridor.png'), numbered, 'Theirs'), hand(photo('d', 'library.png'), numbered, 'Theirs')];
    // The file names go with one of them; the two a person made stay two.
    expect(where(refs)('c')).toEqual(['d']);
    expect(where(refs)('a')).toEqual(['one', 'two', 'b']);
  });
});

describe('a filter hides photos, not products', () => {
  it('keeps a product with one shown photo, counts what is hidden, and moves only the photo dragged', async () => {
    await open(catalogue(), [], ref => ref.id === 'blue' || ref.id === 'lamp1' || ref.id === 'club');
    expect(products()).toEqual({ 'Chair Detail': ['blue'], Lamp: ['lamp1'], '-': ['club'] });
    expect(product('Chair Detail').textContent).toContain(COPY.productPhotos(1, 3));
    await drag('blue', () => product('Lamp'));
    expect(await stored()).toEqual({ blue: 'stem:lamp' });
    expect(groupProductFamilies(documents(), new Map(documents().map(ref => [ref.id, (shapes.get(ref.id) ?? null) as ScannedProductShape])))
      .families.map(family => family.memberIds)).toEqual([['black', 'sage'], ['lamp1', 'lamp2', 'blue']]);
  });
});
