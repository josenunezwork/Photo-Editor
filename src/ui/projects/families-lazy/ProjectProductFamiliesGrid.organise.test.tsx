// @vitest-environment jsdom
// Organising a project into products: rename in place, moves of a whole selection, merge, split, ungroup and folding.
import { useRef, type ComponentProps } from 'react';
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore, type DocumentProductFamilyUpdate } from '@/state/libraryStore';
import { newestTakenBackChange, recordedWrite, settleProjectRedo } from '@/state/projectChangeOrder';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';
import type { ProductFamilyUndoPort } from '@/ui/projects/useProjectGridUndo';
import { ProjectProductFamiliesGrid } from './ProjectProductFamiliesGrid';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';

vi.mock('@/ui/projects/ProjectGridThumbnail', () => ({
  ProjectGridThumbnail: ({ photo }: { photo: LibraryDocumentRef }) => <span data-testid={`thumb-${photo.id}`} />,
}));
vi.mock('./projectFamilyScan', () => ({ cachedProductShape: vi.fn(() => undefined), scanProjectFamilyShapes: vi.fn(async () => new Map()) }));

function makePhoto(id: string, title: string, productFamily?: LibraryDocumentRef['productFamily']): LibraryDocumentRef {
  return { id, title, width: 1000, height: 1000, layerCount: 1, thumbnail: `library-thumb://proj/${id}?rev=r1`, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` }, ...(productFamily ? { productFamily } : {}) };
}
const door = [makePhoto('d1', '01-custom-door-engraving-silver.jpg'), makePhoto('d2', '02-custom-door-engraving-black.jpg'), makePhoto('d3', '03-custom-door-engraving-green.jpg')];
const jar = [makePhoto('j1', '04-honey-jar-silver.jpg'), makePhoto('j2', '05-honey-jar-black.jpg')];
const loose = [makePhoto('u1', '67-band-room.jpg'), makePhoto('u2', '70-club-house.jpg'), makePhoto('u3', '71-gym-hall.jpg')];
const everything = [...door, ...jar, ...loose];

const write = vi.fn();
const undone = vi.fn();
const toggled = vi.fn();
const activated = vi.fn();
let nextProject = 0;
let projectId = '';

type GridProps = ComponentProps<typeof ProjectProductFamiliesGrid>;
/** The grid on a page: it draws what the store holds, so a write moves the photos as it does in the app. */
function Page({ photos: shown, ...props }: Partial<GridProps>) {
  const port = useRef<ProductFamilyUndoPort>(null);
  const documents = useLibraryStore(state => state.projects.find(project => project.id === projectId)!.documents);
  const visible = shown ? documents.filter(photo => shown.some(other => other.id === photo.id)) : documents;
  return <ProjectProductFamiliesGrid methodsRefusal={null} projectPhotos={documents} onActivatePhoto={activated} onMakeFamilyConsistent={vi.fn()} onOpenPhoto={vi.fn()}
    onQuickLookPhoto={vi.fn()} onRenamePhoto={vi.fn()} onToggleCheckPhoto={toggled} onUndo={change => void port.current!.undo(change)}
    onUndoFocusLost={vi.fn()} photos={visible} projectId={projectId} selectedIds={new Set()} selectionMode={false} square
    tileSize={{ width: 168, height: 168 }} undoPort={port} working={false} {...props} />;
}

function setDocuments(update: (documents: readonly LibraryDocumentRef[]) => LibraryDocumentRef[]) {
  useLibraryStore.setState(state => ({ projects: state.projects.map(project => ({ ...project, documents: update(project.documents) })) }));
}

function open(photos: readonly LibraryDocumentRef[], props: Partial<GridProps> = {}) {
  useLibraryStore.setState({ projects: [{ id: projectId, documents: [...photos] } as unknown as LibraryProject] });
  return render(<Page {...props} />);
}

beforeEach(() => {
  projectId = `proj-${(nextProject += 1).toString()}`;
  const put = (id: string, productFamily: LibraryDocumentRef['productFamily'] | null) => setDocuments(documents => documents.map(photo => {
    if (photo.id !== id) return photo;
    const { productFamily: _old, ...rest } = photo;
    return productFamily ? { ...rest, productFamily } : rest;
  }));
  const save = async (_projectId: string, updates: readonly DocumentProductFamilyUpdate[]) => {
    write(updates);
    const documents = useLibraryStore.getState().projects[0]!.documents;
    const receipt: ProjectChange = { projectId, createdAt: 1, field: 'productFamily', changes: updates.map(({ refId, productFamily }) => (
      { id: refId, before: documents.find(photo => photo.id === refId)?.productFamily ?? null, after: productFamily })) };
    await recordedWrite(projectId, async () => null, () => receipt);
    for (const { refId, productFamily } of updates) put(refId, productFamily);
    return { status: 'changed', receipt };
  };
  useLibraryStore.setState({
    hubSearchHitRefId: null,
    setDocumentsProductFamily: save,
    setDocumentProductFamily: (id: string, refId: string, productFamily: LibraryDocumentRef['productFamily'] | null) => save(id, [{ refId, productFamily: productFamily ?? null }]),
    undoProjectChange: async (change: ProjectChange) => {
      undone(change);
      for (const { id, before } of change.changes) put(id, before as LibraryDocumentRef['productFamily'] | null);
      return { status: 'done', restored: change.changes.length, changedSince: 0, missing: 0 };
    },
  } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); useLibraryStore.setState({ projects: [], hubSearchHitRefId: null }); });

const group = (name: string) => screen.getByRole('region', { name });
const members = (name: string) => [...group(name).querySelectorAll<HTMLElement>('[data-product-family-tile]')].map(tile => tile.dataset.productFamilyTile);
const tile = (id: string) => document.querySelector<HTMLElement>(`[data-product-family-tile="${id}"]`)!;
const target = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
const nameField = () => screen.getByRole<HTMLInputElement>('textbox', { name: COPY.nameField });

function transfer() {
  const data = new Map<string, string>();
  return { effectAllowed: 'all', dropEffect: 'move', setDragImage: vi.fn(), get types() { return [...data.keys()]; },
    setData: (type: string, value: string) => { data.set(type, value); }, getData: (type: string) => data.get(type) ?? '' };
}
function drag(from: Element, over: () => Element) {
  const dataTransfer = transfer();
  fireEvent.dragStart(from, { dataTransfer });
  fireEvent.dragOver(over(), { dataTransfer });
  const allowed = dataTransfer.dropEffect;
  const drop = () => fireEvent.drop(over(), { dataTransfer });
  return { allowed, drop, dataTransfer };
}
async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name }));
  return screen.findByRole('menu');
}
async function submenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  (await screen.findByRole('menuitem', { name })).focus();
  await user.keyboard('{ArrowRight}');
}

describe('renaming a product in place', () => {
  it('stops saying a change was undone once Redo has made it again', async () => {
    const user = userEvent.setup();
    open(everything);
    await user.click(within(group('Door Engraving')).getByRole('button', { name: 'Door Engraving' }));
    await user.keyboard('Brass Plate{Enter}');
    await user.click(await screen.findByRole('button', { name: COPY.undo }));
    await screen.findByText(PROJECT_DOCUMENT_SELECTION_COPY.groupingUndone);
    const change = newestTakenBackChange(projectId, 1)!;
    act(() => settleProjectRedo(change, change));
    expect(screen.queryByText(PROJECT_DOCUMENT_SELECTION_COPY.groupingUndone)).toBeNull();
  });

  it('saves on Enter for every member, returns focus to the name, and one Undo restores the old name', async () => {
    const user = userEvent.setup();
    open(everything);
    await user.click(within(group('Door Engraving')).getByRole('button', { name: 'Door Engraving' }));
    expect(document.activeElement).toBe(nameField());
    await user.keyboard('Brass Plate{Enter}');
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]![0]).toEqual(door.map(photo => ({ refId: photo.id, productFamily: { kind: 'family', id: 'stem:door-engraving', label: 'Brass Plate' } })));
    expect(members('Brass Plate')).toEqual(['d1', 'd2', 'd3']);
    expect(document.activeElement?.textContent).toBe('Brass Plate');
    expect(screen.getByText(COPY.renamed('Brass Plate'))).toBeTruthy();

    await user.click(screen.getByRole('button', { name: COPY.undo }));
    await waitFor(() => expect(members('Door Engraving')).toEqual(['d1', 'd2', 'd3']));
  });

  it('saves nothing on Esc, on an empty name or on the same name, and saves on leaving the field', async () => {
    const user = userEvent.setup();
    const outer = vi.fn();
    open(everything);
    window.addEventListener('keydown', outer);
    const name = () => within(group('Door Engraving')).getByRole('button', { name: 'Door Engraving' });
    await user.click(name());
    await user.keyboard('Wrong{Escape}');
    window.removeEventListener('keydown', outer);
    // The page's own Esc and letter keys never hear the field.
    expect(outer).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(name());
    await user.keyboard('{F2}');
    await user.clear(nameField());
    await user.keyboard('{Enter}');
    await user.click(name());
    await user.tab();
    expect(write).not.toHaveBeenCalled();
    await user.click(name());
    await user.keyboard('Plate');
    await user.tab();
    expect(write).toHaveBeenCalledTimes(1);
    expect(members('Plate')).toEqual(['d1', 'd2', 'd3']);
  });

  it('also renames photos of the product that a filter hides', async () => {
    const user = userEvent.setup();
    const custom = { kind: 'family', id: 'manual:x', label: 'Set' } as const;
    const photos = [makePhoto('a', '67-band-room.jpg', custom), makePhoto('b', '70-club-house.jpg', custom), makePhoto('c', '71-gym-hall.jpg', custom)];
    open(photos, { photos: photos.slice(0, 2) });
    await openMenu(user, COPY.groupActions('Set'));
    await user.click(screen.getByRole('menuitem', { name: COPY.rename }));
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    await user.keyboard('Lobby{Enter}');
    expect((write.mock.calls[0]![0] as DocumentProductFamilyUpdate[]).map(update => update.refId)).toEqual(['a', 'b', 'c']);
  });
});

describe('moving a selection', () => {
  it('drags every selected photo in one write, badges the count, and one Undo puts all of them back', async () => {
    const user = userEvent.setup();
    open(everything, { selectedIds: new Set(['u1', 'u2', 'd1']) });
    const { allowed, drop, dataTransfer } = drag(tile('u1'), () => group('Honey Jar'));
    expect(allowed).toBe('move');
    expect((dataTransfer.setDragImage.mock.calls[0]![0] as HTMLElement).textContent).toBe('3 photos');
    drop();
    expect(await screen.findByText(COPY.movedTo(3, 'Honey Jar'))).toBeTruthy();
    expect(write).toHaveBeenCalledTimes(1);
    expect(members('Honey Jar')).toEqual(['d1', 'j1', 'j2', 'u1', 'u2']);
    await user.click(screen.getByRole('button', { name: COPY.undo }));
    await waitFor(() => expect(members('Honey Jar')).toEqual(['j1', 'j2']));
    expect(members('Door Engraving')).toEqual(['d1', 'd2', 'd3']);
  });

  it('drags only the pressed photo when it is outside the selection', async () => {
    open(everything, { selectedIds: new Set(['u1', 'u2']) });
    drag(tile('d1'), () => group('Honey Jar')).drop();
    await waitFor(() => expect(write).toHaveBeenCalledWith([{ refId: 'd1', productFamily: { kind: 'family', id: 'stem:honey-jar', label: 'Honey Jar' } }]));
  });

  it('refuses a drop that would move nothing, and marks the photo a loose photo would join', () => {
    open(everything);
    const own = drag(tile('d1'), () => group('Door Engraving'));
    expect(own.allowed).toBe('none');
    expect(screen.queryByText(COPY.dropOnFamilyHint)).toBeNull();
    fireEvent.dragEnd(tile('d1'));
    expect(drag(tile('u1'), () => tile('u1')).allowed).toBe('none');
    const pair = drag(tile('u1'), () => tile('u2'));
    expect(pair.allowed).toBe('move');
    expect(document.querySelector('[data-product-family-pair-target="u2"]')?.textContent).toBe(COPY.dropOnPhoto);
  });

  it('keeps the target lit while the pointer crosses its own tiles and clears it on leaving', () => {
    open(everything);
    drag(tile('u1'), () => group('Honey Jar'));
    const row = group('Honey Jar');
    // jsdom's drag events drop relatedTarget from their init.
    const leave = (to: Element) => {
      const event = createEvent.dragLeave(row);
      Object.defineProperty(event, 'relatedTarget', { value: to });
      fireEvent(row, event);
    };
    leave(tile('j1'));
    expect(screen.getByText(COPY.dropOnFamilyHint)).toBeTruthy();
    leave(document.body);
    expect(screen.queryByText(COPY.dropOnFamilyHint)).toBeNull();
  });

  it('moves the selection from the menu, and offers no single-photo item for it', async () => {
    const user = userEvent.setup();
    open(everything, { selectedIds: new Set(['d1', 'd2']) });
    await openMenu(user, PROJECT_GRID_COPY.details(door[0]!.title));
    expect(screen.queryByRole('menuitem', { name: COPY.notThisProduct })).toBeNull();
    await submenu(user, COPY.moveManyTo(2));
    await user.click(await screen.findByRole('menuitem', { name: COPY.moveToLoose }));
    expect(write.mock.calls[0]![0]).toEqual([{ refId: 'd1', productFamily: { kind: 'loose' } }, { refId: 'd2', productFamily: { kind: 'loose' } }]);
    expect(await screen.findByText(`${COPY.ungrouped(2)} ${COPY.lastPhotoLeft('Door Engraving')}`)).toBeTruthy();
  });
});

describe('a photo’s right-click menu', () => {
  it('moves the photo, or the selection, and lists no product they are already in', async () => {
    const user = userEvent.setup();
    open(everything, { selectedIds: new Set(['u1', 'u2']) });
    fireEvent.contextMenu(tile('d1'));
    await submenu(user, COPY.moveTo);
    expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual(expect.arrayContaining([COPY.moveToLoose, 'Honey Jar']));
    expect(screen.queryByRole('menuitem', { name: 'Door Engraving' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Honey Jar' }));
    await waitFor(() => expect(write.mock.calls.map(call => call[0])).toEqual([[{ refId: 'd1', productFamily: { kind: 'family', id: 'stem:honey-jar', label: 'Honey Jar' } }]]));
  });

  it('makes a product of the selection and asks for its name once the menu has gone', async () => {
    const user = userEvent.setup();
    open(everything, { selectedIds: new Set(['u1', 'u2']) });
    fireEvent.contextMenu(tile('u1'));
    await submenu(user, COPY.moveManyTo(2));
    await user.click(await screen.findByRole('menuitem', { name: name => name.startsWith(COPY.newProduct) }));
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    expect((write.mock.calls[0]![0] as DocumentProductFamilyUpdate[]).map(update => update.refId)).toEqual(['u1', 'u2']);
  });
});

describe('making a product', () => {
  it('splits a selection out of its product with G and asks for the name', async () => {
    const user = userEvent.setup();
    open(everything, { selectedIds: new Set(['d1', 'd2']) });
    target('d1').focus();
    await user.keyboard('g');
    await waitFor(() => expect(nameField().value).toBe('Door Engraving 2'));
    expect(document.activeElement).toBe(nameField());
    await user.keyboard('Plates{Enter}');
    expect(members('Plates')).toEqual(['d1', 'd2']);
    expect(within(screen.getByRole('region', { name: COPY.looseTitle })).getByRole('button', { name: door[2]!.title })).toBeTruthy();
  });

  it('makes one from the menu and from the drop strip, which shows only while several photos are dragged', async () => {
    const user = userEvent.setup();
    const { unmount } = open(everything, { selectedIds: new Set(['u1', 'u3']) });
    await openMenu(user, PROJECT_GRID_COPY.details(loose[0]!.title));
    await submenu(user, COPY.moveManyTo(2));
    await user.click(await screen.findByRole('menuitem', { name: name => name.startsWith(COPY.newProduct) }));
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    expect(write.mock.calls[0]![0]).toEqual(['u1', 'u3'].map(refId => ({ refId, productFamily: { kind: 'family', id: 'manual:u1', label: '67-band-room' } })));
    unmount();

    write.mockClear();
    open(everything, { selectedIds: new Set(['u1', 'u3']) });
    const strip = () => document.querySelector('[data-product-family-new-drop]')!;
    drag(tile('d1'), () => group('Honey Jar'));
    expect(strip()).toBeNull();
    fireEvent.dragEnd(tile('d1'));
    const { drop } = drag(tile('u1'), strip);
    expect(strip().textContent).toBe(COPY.dropOnNew(2));
    drop();
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(strip()).toBeNull());
  });

  it('says what G needs when one photo is chosen', async () => {
    const user = userEvent.setup();
    open(everything);
    target('u1').focus();
    await user.keyboard('g');
    expect(screen.getByRole('alert').textContent).toBe(COPY.newProductNeedsTwo);
    expect(write).not.toHaveBeenCalled();
  });
});

describe('merging and ungrouping', () => {
  it('merges from the menu or by dragging the header, and ungroups a whole product', async () => {
    const user = userEvent.setup();
    const { unmount } = open(everything);
    await openMenu(user, COPY.groupActions('Honey Jar'));
    await submenu(user, COPY.mergeInto);
    await user.click(await screen.findByRole('menuitem', { name: 'Door Engraving' }));
    expect(await screen.findByText(COPY.merged('Honey Jar', 2, 'Door Engraving'))).toBeTruthy();
    expect(members('Door Engraving')).toEqual(['d1', 'd2', 'd3', 'j1', 'j2']);
    expect(screen.queryByRole('region', { name: 'Honey Jar' })).toBeNull();
    unmount();

    open(everything);
    drag(document.querySelector('[data-product-group-header="stem:honey-jar"]')!, () => group('Door Engraving')).drop();
    await waitFor(() => expect(members('Door Engraving')).toEqual(['d1', 'd2', 'd3', 'j1', 'j2']));

    await openMenu(user, COPY.groupActions('Door Engraving'));
    await user.click(screen.getByRole('menuitem', { name: COPY.ungroup }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Door Engraving' })).toBeNull());
    expect(members(COPY.looseTitle)).toHaveLength(8);
  });

  it('merges and ungroups the whole product, whatever a filter hides', async () => {
    const user = userEvent.setup();
    open(everything, { photos: [door[0]!, jar[0]!] });
    expect(group('Door Engraving').textContent).toContain(COPY.productPhotos(1, 3));
    await openMenu(user, COPY.groupActions('Honey Jar'));
    await submenu(user, COPY.mergeInto);
    await user.click(await screen.findByRole('menuitem', { name: 'Door Engraving' }));
    expect((write.mock.calls[0]![0] as DocumentProductFamilyUpdate[]).map(update => update.refId)).toEqual(['j1', 'j2']);
    // One of the two was on the page, and the line counts both; focus goes to the one that is.
    expect(await screen.findByText(COPY.merged('Honey Jar', 2, 'Door Engraving'))).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(target('j1')));
    await openMenu(user, COPY.groupActions('Door Engraving'));
    await user.click(screen.getByRole('menuitem', { name: COPY.groupAutomatically }));
    expect(await screen.findByText(COPY.automaticAgain(2))).toBeTruthy();
    await openMenu(user, COPY.groupActions('Honey Jar'));
    await submenu(user, COPY.mergeInto);
    await user.click(await screen.findByRole('menuitem', { name: 'Door Engraving' }));
    await openMenu(user, COPY.groupActions('Door Engraving'));
    await user.click(screen.getByRole('menuitem', { name: COPY.ungroup }));
    expect(await screen.findByText(COPY.ungrouped(5))).toBeTruthy();
  });

  it('keeps the product menu focusable but shut while another action finishes', async () => {
    const user = userEvent.setup();
    open(everything, { working: true });
    const menu = screen.getByRole('button', { name: name => name.startsWith(COPY.groupActions('Honey Jar')) });
    expect(menu.getAttribute('aria-disabled')).toBe('true');
    await user.click(menu);
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(within(group('Honey Jar')).getByRole('button', { name: 'Honey Jar' }));
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('the group header', () => {
  it('counts the photos by state and says nothing before a look ran', () => {
    const { unmount } = open(everything);
    expect(document.querySelector('[data-product-group-states]')).toBeNull();
    unmount();
    open(everything, { lookStates: new Map([['d1', 'ready'], ['d2', 'needs-check'], ['d3', 'ready'], ['j1', 'none']]) });
    expect(document.querySelector('[data-product-group-states="stem:door-engraving"]')?.textContent).toBe('Needs you 1 · Ready 2');
    expect(document.querySelector('[data-product-group-states="stem:honey-jar"]')).toBeNull();
  });

  it('folds a product: its photos leave the keyboard path but still take drops, and it stays folded on return', async () => {
    const user = userEvent.setup();
    const { unmount } = open(everything);
    const toggle = () => screen.getByRole('button', { name: COPY.photosIn('Honey Jar') });
    await user.click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(members('Honey Jar')).toEqual([]);
    target('d3').focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(target('u1'));
    fireEvent.click(target('u1'), { shiftKey: true });
    expect((activated.mock.lastCall![2] as LibraryDocumentRef[]).map(photo => photo.id)).toEqual(['d1', 'd2', 'd3', 'u1', 'u2', 'u3']);
    drag(tile('u1'), () => group('Honey Jar')).drop();
    await waitFor(() => expect(group('Honey Jar').textContent).toContain('3 photos'));
    unmount();
    render(<Page />);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
  });

  it('folds every product at once, leaving Not grouped open to sort from, and a search hit unfolds its product', async () => {
    const user = userEvent.setup();
    open(everything);
    await user.click(screen.getByRole('button', { name: COPY.collapseProducts }));
    expect(members('Door Engraving')).toEqual([]);
    expect(members('Honey Jar')).toEqual([]);
    expect(members(COPY.looseTitle)).toEqual(['u1', 'u2', 'u3']);
    expect(screen.getByRole('button', { name: COPY.expandProducts })).toBeTruthy();
    useLibraryStore.setState({ hubSearchHitRefId: 'j2' });
    await waitFor(() => expect(members('Honey Jar')).toEqual(['j1', 'j2']));
    expect(members('Door Engraving')).toEqual([]);
  });
});

describe('what a drag shows while it is held', () => {
  it('scrolls the page near the top and bottom of the photos in view, and stops with the drag', async () => {
    useLibraryStore.setState({ projects: [{ id: projectId, documents: [...everything] } as unknown as LibraryProject] });
    render(<div data-project-detail=""><div data-project-sticky-top="" /><Page /></div>);
    const pane = document.querySelector<HTMLElement>('[data-project-detail]')!;
    const box = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 800, width: 800, height: bottom - top }) as DOMRect;
    pane.getBoundingClientRect = () => box(0, 800);
    pane.querySelector('[data-project-sticky-top]')!.getBoundingClientRect = () => box(0, 200);
    Object.defineProperty(pane, 'clientHeight', { value: 800 });
    pane.scrollTop = 500;
    const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
    const over = async (y: number) => {
      const event = createEvent.dragOver(tile('d1'), { dataTransfer: held.dataTransfer });
      Object.defineProperty(event, 'clientY', { value: y });
      fireEvent(tile('d1'), event);
      await settle();
    };
    const held = drag(tile('u1'), () => group('Honey Jar'));
    await over(400);
    const still = pane.scrollTop;
    await over(780);
    const down = pane.scrollTop;
    expect(down).toBeGreaterThan(still);
    await over(400);
    const between = pane.scrollTop;
    await over(210);
    expect(pane.scrollTop).toBeLessThan(between);
    fireEvent.dragEnd(tile('u1'));
    const ended = pane.scrollTop;
    await settle();
    expect(pane.scrollTop).toBe(ended);
  });

  it('fades every photo in the hand, says when they are already there, and allows no drop between groups', () => {
    open(everything);
    const dataTransfer = transfer();
    fireEvent.dragStart(tile('d1'), { dataTransfer });
    const lifted = () => [...document.querySelectorAll<HTMLElement>('[data-product-family-lifted]')].map(node => node.dataset.productFamilyTile);
    expect(lifted()).toEqual(['d1']);
    fireEvent.dragOver(tile('d2'), { dataTransfer });
    expect(dataTransfer.dropEffect).toBe('none');
    expect(within(group('Door Engraving')).getByText(COPY.alreadyInFamily)).toBeTruthy();
    fireEvent.dragLeave(group('Door Engraving'), { dataTransfer, relatedTarget: document.body });
    expect(screen.queryByText(COPY.alreadyInFamily)).toBeNull();
    dataTransfer.dropEffect = 'move';
    fireEvent.dragOver(screen.getByRole('region', { name: COPY.regionLabel }), { dataTransfer });
    expect(dataTransfer.dropEffect).toBe('none');
    fireEvent.dragEnd(tile('d1'), { dataTransfer });
    expect(lifted()).toEqual([]);
  });
});
