// @vitest-environment jsdom
// Organising a project into products: rename in place, moves of a whole selection, merge, split, ungroup and folding.
import { useRef, type ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore, type DocumentProductFamilyUpdate } from '@/state/libraryStore';
import { recordedWrite } from '@/state/projectChangeOrder';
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
const tile = (id: string) => document.querySelector<HTMLElement>(`[data-product-family-tile="${id}"]`)!;
const target = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name }));
  return screen.findByRole('menu');
}
async function submenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  (await screen.findByRole('menuitem', { name })).focus();
  await user.keyboard('{ArrowRight}');
}

describe('renaming a product in place', () => {
});

describe('moving a selection', () => {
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
});

describe('making a product', () => {
});

describe('merging and ungrouping', () => {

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
});

describe('the group header', () => {
});

describe('what a drag shows while it is held', () => {
});
