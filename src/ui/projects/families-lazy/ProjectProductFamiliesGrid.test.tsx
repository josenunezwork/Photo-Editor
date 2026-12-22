// @vitest-environment jsdom
import { Profiler, useRef, useState, type ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { recordedWrite } from '@/state/projectChangeOrder';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';
import type { ProductFamilyUndoPort } from '@/ui/projects/useProjectGridUndo';
import { ProjectProductFamiliesGrid as FamiliesGrid } from './ProjectProductFamiliesGrid';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';
import * as windowGeometry from './productFamilyWindow';
import { groupProductFamilies } from './productFamilies';
import * as familyModel from './productFamilies';
import type { ProductShapeSignature } from './productFamilyShapes';
import { cachedProductShape, scanProjectFamilyShapes } from './projectFamilyScan';

const tileRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock('@/ui/projects/ProjectGridThumbnail', () => ({
  ProjectGridThumbnail: ({ photo }: { photo: LibraryDocumentRef }) => (
    (tileRenders.count++, <span data-testid={`thumb-${photo.id}`} />)
  ),
}));

vi.mock('./projectFamilyScan', () => ({
  cachedProductShape: vi.fn(() => undefined),
  scanProjectFamilyShapes: vi.fn(),
}));

/** The grid on a page whose Undo goes straight back to it. */
function ProjectProductFamiliesGrid(props: Omit<ComponentProps<typeof FamiliesGrid>, 'onUndo' | 'onUndoFocusLost'>) {
  const port = useRef<ProductFamilyUndoPort>(null);
  return <FamiliesGrid onUndo={change => void port.current!.undo(change)} onUndoFocusLost={() => undefined} undoPort={port} {...props} />;
}

const setDocumentProductFamilyMock = vi.fn();
const setDocumentsProductFamilyMock = vi.fn();
const undoProjectChangeMock = vi.fn();
type Grouping = LibraryDocumentRef['productFamily'] | null;
/** Records the change, as the store does when a grouping lands. */
async function grouped(updates: readonly { refId: string; productFamily: Grouping }[]) {
  const receipt: ProjectChange = { projectId: 'proj', createdAt: 1, field: 'productFamily',
    changes: updates.map(({ refId, productFamily }) => ({ id: refId, before: null, after: productFamily ?? null })) };
  await recordedWrite('proj', async () => null, () => receipt);
  return { status: 'changed', receipt };
}

beforeEach(() => {
  setDocumentProductFamilyMock.mockReset();
  setDocumentProductFamilyMock.mockImplementation(async (_id: string, refId: string, productFamily: Grouping) => grouped([{ refId, productFamily }]));
  setDocumentsProductFamilyMock.mockReset();
  setDocumentsProductFamilyMock.mockImplementation(async (_id: string, updates: Parameters<typeof grouped>[0]) => grouped(updates));
  undoProjectChangeMock.mockReset();
  undoProjectChangeMock.mockImplementation(async (change: ProjectChange) => ({ status: 'done', restored: change.changes.length, changedSince: 0, missing: 0 }));
  useLibraryStore.setState({
    hubSearchHitRefId: null,
    setDocumentProductFamily: setDocumentProductFamilyMock,
    setDocumentsProductFamily: setDocumentsProductFamilyMock,
    undoProjectChange: undoProjectChangeMock,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function makePhoto(id: string, title: string, width = 1000, height = 1000): LibraryDocumentRef {
  return {
    id,
    title,
    width,
    height,
    layerCount: 1,
    thumbnail: `library-thumb://proj/${id}?rev=r1`,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
  };
}

function makeShape(fill: number, centreY = 0.5): ProductShapeSignature {
  return {
    box: { x: (1 - fill) / 2, y: centreY - fill / 2, width: fill, height: fill },
    pixelAspect: 1,
    fill,
    centreX: 0.5,
    centreY,
    baselineY: centreY + fill / 2,
    grid: new Float32Array(256).fill(1),
    solidness: 0.9,
    bottomBandFill: 0.85,
    plainStudio: true,
  };
}

it('renders product rows and Not grouped as a read-only view, flags inconsistent framing, and shows Make These Consistent only for families of 3 or more', async () => {
  const doorSilver = makePhoto('d1', '01-custom-door-engraving-silver.jpg');
  const doorGreen = makePhoto('d2', '28-custom-door-engraving-green.jpg');
  const doorBlack = makePhoto('d3', '31-custom-door-engraving-black.jpg');
  const lockerGray = makePhoto('l1', '01-61362GY-A_f1.jpg', 320, 320);
  const lockerTan = makePhoto('l2', '02-62362TN-A_f.jpg', 320, 320);
  const singletonManual: LibraryDocumentRef = {
    ...makePhoto('m1', '99-lone-custom-item.jpg'),
    productFamily: { kind: 'family', id: 'manual:lone', label: 'Lone Item' },
  };
  const looseScene = makePhoto('s1', '67-band-room-installation.jpg', 1800, 1200);
  const photos = [doorSilver, doorGreen, doorBlack, lockerGray, lockerTan, singletonManual, looseScene];

  const shapes = new Map<string, ProductShapeSignature | null>([
    ['d1', makeShape(0.62, 0.5)],
    ['d2', makeShape(0.63, 0.5)],
    ['d3', makeShape(0.84, 0.57)],
    ['l1', makeShape(0.76, 0.5)],
    ['l2', makeShape(0.77, 0.5)],
    ['m1', makeShape(0.7, 0.5)],
    ['s1', null],
  ]);
  vi.mocked(cachedProductShape).mockReturnValue(undefined);
  vi.mocked(scanProjectFamilyShapes).mockResolvedValue(shapes);

  const onMakeFamilyConsistent = vi.fn();
  const user = userEvent.setup();
  const { unmount } = render(
    <ProjectProductFamiliesGrid
      methodsRefusal={null}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={onMakeFamilyConsistent}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={photos}
      projectId="proj"
      selectedIds={new Set()}
      selectionMode={false}
      square={false}
      tileSize={{ width: 168, height: 140 }}
      working={false}
    />,
  );

  await waitFor(() => {
    expect(screen.getByText(COPY.findingTitle)).toBeTruthy();
  });

  // Viewing grouped families writes nothing to stored project records.
  expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
  expect(COPY.looseTitle).toBe('Not grouped');
  expect(screen.getByText(COPY.summary(2, 5, 2))).toBeTruthy();
  const targets = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-photo-target]'));
  expect(targets.filter(target => target.tabIndex === 0)).toEqual(targets.slice(0, 1));
  targets[1]!.scrollIntoView = vi.fn();
  targets[0]!.focus();
  await user.keyboard('{ArrowRight}');
  expect(document.activeElement).toBe(targets[1]);
  expect(targets.filter(target => target.tabIndex === 0)).toEqual(targets.slice(1, 2));

  const doorRow = screen.getByRole('region', { name: 'Door Engraving' });
  const lockerRow = screen.getByRole('region', { name: 'Models 61362 – 62362' });
  const notGroupedRow = screen.getByRole('region', { name: 'Not grouped' });
  expect(screen.queryByRole('region', { name: 'Lone Item' })).toBeNull();

  expect(doorRow.getAttribute('data-product-family-framed-differently')).toBe('true');
  expect(lockerRow.getAttribute('data-product-family-framed-differently')).toBeNull();
  expect(notGroupedRow.textContent).toContain('67-band-room-installation.jpg');
  expect(notGroupedRow.textContent).toContain('99-lone-custom-item.jpg');

  // Make These Consistent… appears on the 3-photo family and is omitted on the 2-photo family.
  expect(within(lockerRow).queryByRole('button', { name: COPY.makeFamilyConsistentLabel('Models 61362 – 62362') })).toBeNull();
  await user.click(within(doorRow).getByRole('button', { name: COPY.makeFamilyConsistentLabel('Door Engraving') }));
  expect(onMakeFamilyConsistent).toHaveBeenCalledTimes(1);
  expect(onMakeFamilyConsistent.mock.calls[0]?.[0]).toEqual([doorSilver, doorGreen, doorBlack]);

  const scanSignal = vi.mocked(scanProjectFamilyShapes).mock.calls[0]?.[1];
  unmount();
  expect(scanSignal?.aborted).toBe(true);
});

it('passes displayed grouped order for range selection and supports rating and flag shortcuts on visible tiles', async () => {
  const doorA: LibraryDocumentRef = { ...makePhoto('d1', '01-custom-door-engraving-silver.jpg'), rating: 4, flag: 'pick' };
  const lockerA = makePhoto('l1', '01-61362GY-A_f1.jpg', 320, 320);
  const doorB = makePhoto('d2', '31-custom-door-engraving-black.jpg');
  const photos = [doorA, lockerA, doorB];

  const doorShape = makeShape(0.75, 0.5);
  const lockerShape: ProductShapeSignature = { ...makeShape(0.75, 0.5), pixelAspect: 0.45 };
  const shapeByThumb = new Map<string | null | undefined, ProductShapeSignature | null>([
    [doorA.thumbnail, doorShape],
    [doorB.thumbnail, doorShape],
    [lockerA.thumbnail, lockerShape],
  ]);
  vi.mocked(cachedProductShape).mockImplementation(thumb => shapeByThumb.get(thumb));
  vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map([
    ['d1', doorShape],
    ['d2', doorShape],
    ['l1', lockerShape],
  ]));

  const onActivatePhoto = vi.fn();
  const onToggleCheckPhoto = vi.fn();
  const onRatePhoto = vi.fn();
  const onFlagPhoto = vi.fn();
  const onOrderChange = vi.fn();
  const user = userEvent.setup();

  render(
    <ProjectProductFamiliesGrid
      methodsRefusal={null}
      onActivatePhoto={onActivatePhoto}
      onFlagPhoto={onFlagPhoto}
      onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()}
      onOrderChange={onOrderChange}
      onQuickLookPhoto={vi.fn()}
      onRatePhoto={onRatePhoto}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={onToggleCheckPhoto}
      photos={photos}
      projectId="proj"
      selectedIds={new Set(['d1'])}
      selectionMode={true}
      square={false}
      tileSize={{ width: 168, height: 140 }}
      working={false}
    />,
  );

  // Grouped order places the Door Engraving pair ahead of the ungrouped locker singleton.
  expect(onOrderChange).toHaveBeenLastCalledWith([doorA, doorB, lockerA]);

  const tileD1 = document.querySelector<HTMLElement>('[data-project-doc-tile="d1"]')!;
  expect(tileD1.getAttribute('data-project-doc-rating')).toBe('4');
  expect(tileD1.getAttribute('data-project-doc-flag')).toBe('pick');
  // The main grid's own badge: a small circle with the word kept for assistive tech.
  const badge = tileD1.querySelector<HTMLElement>('[data-project-doc-flag-badge="pick"]')!;
  expect(badge.classList).toContain('rounded-full');
  expect(badge.querySelector('svg')).not.toBeNull();
  expect(badge.querySelector('.sr-only')?.textContent).toBe('Pick');

  const secondDoorButton = document.querySelector<HTMLButtonElement>('[data-project-photo-target="d2"]')!;
  fireEvent.click(secondDoorButton, { shiftKey: true });
  expect(onActivatePhoto).toHaveBeenCalledTimes(1);
  expect(onActivatePhoto.mock.calls[0]?.[0]).toBe(doorB);
  expect(onActivatePhoto.mock.calls[0]?.[2]).toEqual([doorA, doorB, lockerA]);

  secondDoorButton.focus();
  await user.keyboard('5');
  expect(onRatePhoto).toHaveBeenCalledWith(doorB, 5);
  await user.keyboard('0');
  expect(onRatePhoto).toHaveBeenCalledWith(doorB, null);
  await user.keyboard('x');
  expect(onFlagPhoto).toHaveBeenCalledWith(doorB, 'reject');
  await user.keyboard('u');
  expect(onFlagPhoto).toHaveBeenCalledWith(doorB, null);
});

it('persists Not This Product from the tile menu, reaches Move to… by keyboard, and keeps drag-between-families without bubbling to outer file-drop handlers', async () => {
  const doorSilver = makePhoto('d1', '01-custom-door-engraving-silver.jpg');
  const doorBlack = makePhoto('d2', '31-custom-door-engraving-black.jpg');
  const lockerGray = makePhoto('l1', '01-61362GY-A_f1.jpg', 320, 320);
  const lockerTan = makePhoto('l2', '02-62362TN-A_f.jpg', 320, 320);
  const photos = [doorSilver, doorBlack, lockerGray, lockerTan];

  const consistentShape = makeShape(0.75, 0.5);
  vi.mocked(cachedProductShape).mockReturnValue(consistentShape);
  vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map(photos.map(photo => [photo.id, consistentShape])));

  const outerDropSpy = vi.fn();
  const user = userEvent.setup();
  render(
    <div onDrop={outerDropSpy}>
      <ProjectProductFamiliesGrid
        methodsRefusal={null}
        onActivatePhoto={vi.fn()}
        onMakeFamilyConsistent={vi.fn()}
        onOpenPhoto={vi.fn()}
        onQuickLookPhoto={vi.fn()}
        onRenamePhoto={vi.fn()}
        onToggleCheckPhoto={vi.fn()}
        photos={photos}
        projectId="proj"
        selectedIds={new Set()}
        selectionMode={false}
        square={true}
        tileSize={{ width: 168, height: 168 }}
        working={false}
      />
    </div>,
  );

  // Quiet when every family is already framed consistently, with no inline strip buttons under tiles.
  expect(screen.queryByText(COPY.findingTitle)).toBeNull();
  expect(screen.queryByText(COPY.notThisProduct)).toBeNull();
  expect(screen.queryByText(COPY.moveTo)).toBeNull();
  const tileD1 = document.querySelector<HTMLElement>('[data-product-family-tile="d1"]')!;
  expect(tileD1.children).toHaveLength(2);

  await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details(doorBlack.title) }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.notThisProduct }));
  expect(setDocumentProductFamilyMock).toHaveBeenCalledWith('proj', 'd2', { kind: 'loose' });

  // Reach Move to… submenu purely by keyboard from the tile's "…" button.
  setDocumentProductFamilyMock.mockClear();
  screen.getByRole('button', { name: PROJECT_GRID_COPY.details(lockerTan.title) }).focus();
  await user.keyboard('{Enter}');
  (await screen.findByRole('menuitem', { name: COPY.moveTo })).focus();
  await user.keyboard('{ArrowRight}');
  const moveTargetItem = await screen.findByRole('menuitem', { name: COPY.moveToFamily('Door Engraving') });
  moveTargetItem.focus();
  await user.keyboard('{Enter}');
  expect(setDocumentProductFamilyMock).toHaveBeenCalledWith('proj', 'l2', {
    kind: 'family',
    id: 'stem:door-engraving',
    label: 'Door Engraving',
  });

  setDocumentProductFamilyMock.mockClear();
  const sourceTile = document.querySelector<HTMLElement>('[data-product-family-tile="d1"]')!;
  const targetRow = screen.getByRole('region', { name: 'Models 61362 – 62362' });

  const store = new Map<string, string>();
  const dataTransfer = {
    effectAllowed: 'all',
    dropEffect: 'move',
    get types() { return [...store.keys()]; },
    setData: (type: string, value: string) => { store.set(type, value); },
    getData: (type: string) => store.get(type) ?? '',
  };

  fireEvent.dragStart(sourceTile, { dataTransfer });
  fireEvent.dragOver(targetRow, { dataTransfer });
  fireEvent.drop(targetRow, { dataTransfer });

  await waitFor(() => {
    expect(setDocumentProductFamilyMock).toHaveBeenCalledWith('proj', 'd1', {
      kind: 'family',
      id: 'sku-series:6-36',
      label: 'Models 61362 – 62362',
    });
  });
  expect(outerDropSpy).not.toHaveBeenCalled();
});

it('ignores a drop of an already-ungrouped photo on Not grouped, but still ungroups a grouped photo dropped there', async () => {
  const doorSilver = makePhoto('d1', '01-custom-door-engraving-silver.jpg');
  const doorGreen = makePhoto('d2', '28-custom-door-engraving-green.jpg');
  const doorBlack = makePhoto('d3', '31-custom-door-engraving-black.jpg');
  const lockerGray = makePhoto('l1', '01-61362GY-A_f1.jpg', 320, 320);
  const lockerTan = makePhoto('l2', '02-62362TN-A_f.jpg', 320, 320);
  const looseScene = makePhoto('s1', '67-band-room-installation.jpg', 1800, 1200);
  const photos = [doorSilver, doorGreen, doorBlack, lockerGray, lockerTan, looseScene];
  const consistentShape = makeShape(0.75, 0.5);
  vi.mocked(cachedProductShape).mockReturnValue(undefined);
  vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map(photos.map(photo => [photo.id, photo.id === 's1' ? null : consistentShape])));
  setDocumentProductFamilyMock.mockClear();

  render(
    <ProjectProductFamiliesGrid
      methodsRefusal={null}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={photos}
      projectId="proj"
      selectedIds={new Set()}
      selectionMode={false}
      square={true}
      tileSize={{ width: 168, height: 168 }}
      working={false}
    />,
  );

  await waitFor(() => {
    expect(document.querySelector('[data-product-family-loose="true"] [data-product-family-tile="s1"]')).not.toBeNull();
  });
  const looseSection = document.querySelector<HTMLElement>('[data-product-family-loose="true"]')!;
  const makeTransfer = () => {
    const store = new Map<string, string>();
    return {
      effectAllowed: 'all',
      dropEffect: 'move',
      get types() { return [...store.keys()]; },
      setData: (type: string, value: string) => { store.set(type, value); },
      getData: (type: string) => store.get(type) ?? '',
    };
  };

  const looseTile = document.querySelector<HTMLElement>('[data-product-family-tile="s1"]')!;
  const looseTransfer = makeTransfer();
  fireEvent.dragStart(looseTile, { dataTransfer: looseTransfer });
  fireEvent.dragOver(looseSection, { dataTransfer: looseTransfer });
  fireEvent.drop(looseSection, { dataTransfer: looseTransfer });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
  expect(screen.queryByText(/grouping updated/i)).toBeNull();

  const groupedTile = document.querySelector<HTMLElement>('[data-product-family-tile="d1"]')!;
  const groupedTransfer = makeTransfer();
  fireEvent.dragStart(groupedTile, { dataTransfer: groupedTransfer });
  fireEvent.dragOver(looseSection, { dataTransfer: groupedTransfer });
  fireEvent.drop(looseSection, { dataTransfer: groupedTransfer });
  await waitFor(() => {
    expect(setDocumentProductFamilyMock).toHaveBeenCalledWith('proj', 'd1', { kind: 'loose' });
  });
});

it('reserves the uniform two-line SKU footer slot across grouped tiles when matched product metadata is present', async () => {
  const matchedLocker: LibraryDocumentRef = {
    ...makePhoto('l1', '01-61362GY-A_f1.jpg', 1000, 1000),
    product: {
      sku: '61362GY-A',
      title: 'Standard Metal Locker - Single Tier - Gray',
    },
  };
  const unmatchedPeer = makePhoto('l2', '02-62362TN-A_f.jpg', 1000, 1000);
  const consistentShape = makeShape(0.75, 0.5);
  vi.mocked(cachedProductShape).mockReturnValue(consistentShape);

  const { rerender } = render(
    <ProjectProductFamiliesGrid
      methodsRefusal={null}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={[matchedLocker, unmatchedPeer]}
      projectId="proj"
      selectedIds={new Set()}
      selectionMode={false}
      square={false}
      tileSize={{ width: 168, height: 140 }}
      working={false}
    />,
  );

  const matchedFooter = document.querySelector<HTMLElement>('[data-project-doc-footer="l1"]')!;
  const unmatchedFooter = document.querySelector<HTMLElement>('[data-project-doc-footer="l2"]')!;
  expect(matchedFooter.className).toContain('h-10');
  expect(unmatchedFooter.className).toContain('h-10');

  const skuBadge = document.querySelector<HTMLElement>('[data-project-doc-sku="l1"]')!;
  expect(skuBadge.textContent).toBe('61362GY-A');
  const matchedTitle = screen.getByRole('button', {
    name: PROJECT_GRID_COPY.renameNamed(PROJECT_GRID_COPY.photoIdentity(matchedLocker.title, '61362GY-A')),
  });
  expect(matchedTitle.contains(skuBadge)).toBe(true);
  expect(matchedTitle.getAttribute('title')).toContain('61362GY-A · Standard Metal Locker - Single Tier - Gray');
  const user = userEvent.setup();
  await user.click(within(matchedFooter).getByRole('button', { name: PROJECT_GRID_COPY.details(matchedLocker.title) }));
  expect((await screen.findByRole('menu')).textContent).toContain(PROJECT_GRID_COPY.photoIdentity(matchedLocker.title, '61362GY-A'));
  await user.keyboard('{Escape}');
  expect(document.querySelector('[data-project-doc-sku="l2"]')).toBeNull();

  rerender(
    <ProjectProductFamiliesGrid
      methodsRefusal={null}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={[unmatchedPeer]}
      projectId="proj"
      selectedIds={new Set()}
      selectionMode={false}
      square={false}
      tileSize={{ width: 168, height: 140 }}
      working={false}
    />,
  );

  expect(document.querySelector<HTMLElement>('[data-project-doc-footer="l2"]')?.className).toContain('h-7');
});

it('pairs two ungrouped photos in one all-or-nothing batch write and surfaces failure if a target is missing', async () => {
  const firstLoose = makePhoto('u1', '67-band-room-installation.jpg', 1800, 1200);
  const secondLoose = makePhoto('u2', '70-club-house-corridor.jpg', 1800, 1200);
  vi.mocked(cachedProductShape).mockReturnValue(null);
  vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map([['u1', null], ['u2', null]]));

  const user = userEvent.setup();
  render(
    <ProjectProductFamiliesGrid
      methodsRefusal={null}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={[firstLoose, secondLoose]}
      projectId="proj"
      selectedIds={new Set()}
      selectionMode={false}
      square={false}
      tileSize={{ width: 168, height: 140 }}
      working={false}
    />,
  );

  screen.getByRole('button', { name: PROJECT_GRID_COPY.details(firstLoose.title) }).focus();
  await user.keyboard('{Enter}');
  (await screen.findByRole('menuitem', { name: COPY.moveTo })).focus();
  await user.keyboard('{ArrowRight}');
  await user.click(await screen.findByRole('menuitem', { name: COPY.newFamilyWith(secondLoose.title) }));

  expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
  expect(setDocumentsProductFamilyMock).toHaveBeenCalledTimes(1);
  expect(setDocumentsProductFamilyMock).toHaveBeenCalledWith('proj', [
    { refId: 'u2', productFamily: { kind: 'family', id: 'manual:u2', label: '70-club-house-corridor' } },
    { refId: 'u1', productFamily: { kind: 'family', id: 'manual:u2', label: '70-club-house-corridor' } },
  ]);

  setDocumentsProductFamilyMock.mockResolvedValueOnce({ status: 'no-op' });
  screen.getByRole('button', { name: PROJECT_GRID_COPY.details(secondLoose.title) }).focus();
  await user.keyboard('{Enter}');
  (await screen.findByRole('menuitem', { name: COPY.moveTo })).focus();
  await user.keyboard('{ArrowRight}');
  await user.click(await screen.findByRole('menuitem', { name: COPY.newFamilyWith(firstLoose.title) }));

  expect((await screen.findByRole('alert')).textContent).toBe(COPY.failedCorrection);
});

it('shows a toast line with Undo after family overrides and takes back exactly the change it saved', async () => {
  const doorSilver = makePhoto('d1', '01-custom-door-engraving-silver.jpg');
  const doorBlack: LibraryDocumentRef = {
    ...makePhoto('d2', '31-custom-door-engraving-black.jpg'),
    productFamily: { kind: 'family', id: 'stem:door-engraving', label: 'Door Engraving' },
  };
  const loosePriorOverride: LibraryDocumentRef = {
    ...makePhoto('u1', '67-band-room-installation.jpg', 1800, 1200),
    productFamily: { kind: 'loose' },
  };
  const looseClean = makePhoto('u2', '70-club-house-corridor.jpg', 1800, 1200);
  vi.mocked(cachedProductShape).mockReturnValue(null);
  vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map([
    ['d1', makeShape(0.75, 0.5)],
    ['d2', makeShape(0.75, 0.5)],
    ['u1', null],
    ['u2', null],
  ]));

  const user = userEvent.setup();
  render(
    <ProjectProductFamiliesGrid
      methodsRefusal={null}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={[doorSilver, doorBlack, loosePriorOverride, looseClean]}
      projectId="proj"
      selectedIds={new Set()}
      selectionMode={false}
      square={false}
      tileSize={{ width: 168, height: 140 }}
      working={false}
    />,
  );

  // Pull out one photo.
  await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details(doorSilver.title) }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.notThisProduct }));
  expect(setDocumentProductFamilyMock).toHaveBeenLastCalledWith('proj', 'd1', { kind: 'loose' });
  expect(screen.getByText(COPY.savedCorrection)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: COPY.undo }));
  expect(undoProjectChangeMock).toHaveBeenLastCalledWith(expect.objectContaining({ changes: [{ id: 'd1', before: null, after: { kind: 'loose' } }] }));
  expect(await screen.findByText(PROJECT_DOCUMENT_SELECTION_COPY.groupingUndone)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.undo })).toBeNull();

  // Pair two photos -> Undo takes both back in one write.
  screen.getByRole('button', { name: PROJECT_GRID_COPY.details(loosePriorOverride.title) }).focus();
  await user.keyboard('{Enter}');
  (await screen.findByRole('menuitem', { name: COPY.moveTo })).focus();
  await user.keyboard('{ArrowRight}');
  await user.click(await screen.findByRole('menuitem', { name: COPY.newFamilyWith(looseClean.title) }));
  expect(setDocumentsProductFamilyMock).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: COPY.undo })).toBeTruthy();

  await user.click(screen.getByRole('button', { name: COPY.undo }));
  await waitFor(() => {
    expect(undoProjectChangeMock).toHaveBeenCalledTimes(2);
  });
  expect((undoProjectChangeMock.mock.lastCall![0] as ProjectChange).changes.map(change => change.id)).toEqual(['u2', 'u1']);
});

it('shows Group Automatically only for overridden photos and custom families, clearing back to null', async () => {
  const autoA = makePhoto('d1', '01-custom-door-engraving-silver.jpg');
  const autoB = makePhoto('d2', '28-custom-door-engraving-green.jpg');
  const movedIntoAuto: LibraryDocumentRef = {
    ...makePhoto('x1', '99-special-finish.jpg'),
    productFamily: { kind: 'family', id: 'stem:door-engraving', label: 'Door Engraving' },
  };
  const customA: LibraryDocumentRef = {
    ...makePhoto('c1', '67-band-room-installation.jpg', 1800, 1200),
    productFamily: { kind: 'family', id: 'manual:c1', label: 'Custom Pair' },
  };
  const customB: LibraryDocumentRef = {
    ...makePhoto('c2', '70-club-house-corridor.jpg', 1800, 1200),
    productFamily: { kind: 'family', id: 'manual:c1', label: 'Custom Pair' },
  };
  const forcedLoose: LibraryDocumentRef = {
    ...makePhoto('d3', '31-custom-door-engraving-black.jpg'),
    productFamily: { kind: 'loose' },
  };
  vi.mocked(cachedProductShape).mockReturnValue(null);
  vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map());

  const user = userEvent.setup();
  render(
    <ProjectProductFamiliesGrid
      methodsRefusal={null}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={[autoA, autoB, movedIntoAuto, customA, customB, forcedLoose]}
      projectId="proj"
      selectedIds={new Set()}
      selectionMode={false}
      square={false}
      tileSize={{ width: 168, height: 140 }}
      working={false}
    />,
  );

  const autoRow = screen.getByRole('region', { name: 'Door Engraving' });
  const customRow = screen.getByRole('region', { name: 'Custom Pair' });

  // Automatic family row has no row-level Group Automatically button; custom family row does.
  expect(within(autoRow).queryByRole('button', { name: COPY.groupFamilyAutomaticallyLabel('Door Engraving') })).toBeNull();
  const customRowButton = within(customRow).getByRole('button', { name: COPY.groupFamilyAutomaticallyLabel('Custom Pair') });

  // Automatic member `d1` does NOT offer Group Automatically in its tile menu, while Not This Product and Move to… are present.
  await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details(autoA.title) }));
  expect(await screen.findByRole('menuitem', { name: COPY.notThisProduct })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: COPY.moveTo })).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: COPY.groupAutomatically })).toBeNull();
  await user.keyboard('{Escape}');

  // Overridden member `x1` inside an automatic family DOES offer Group Automatically and clears to `null`.
  await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details(movedIntoAuto.title) }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.groupAutomatically }));
  expect(setDocumentProductFamilyMock).toHaveBeenLastCalledWith('proj', 'x1', null);

  // Forced-loose photo `d3` in Not grouped omits Not This Product, offers Group Automatically, and clears to `null`.
  await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details(forcedLoose.title) }));
  expect(screen.queryByRole('menuitem', { name: COPY.notThisProduct })).toBeNull();
  await user.click(await screen.findByRole('menuitem', { name: COPY.groupAutomatically }));
  expect(setDocumentProductFamilyMock).toHaveBeenLastCalledWith('proj', 'd3', null);

  // Row-level Group Automatically on the custom family clears every overridden member in one batch write.
  await user.click(customRowButton);
  expect(setDocumentsProductFamilyMock).toHaveBeenCalledTimes(1);
  expect(setDocumentsProductFamilyMock).toHaveBeenCalledWith('proj', [
    { refId: 'c1', productFamily: null },
    { refId: 'c2', productFamily: null },
  ]);
});

it('passes only real non-placeholder photos to Make These Consistent and matches the 3-photo count', async () => {
  const real1 = makePhoto('d1', '01-custom-door-engraving-silver.jpg');
  const real2 = makePhoto('d2', '28-custom-door-engraving-green.jpg');
  const real3 = makePhoto('d3', '31-custom-door-engraving-black.jpg');
  const placeholderDoor: LibraryDocumentRef = {
    ...makePhoto('d4', '32-custom-door-engraving-bronze.jpg'),
    source: { kind: 'placeholder', reason: 'remote-pending' },
  };
  const lockerReal1 = makePhoto('l1', '01-61362GY-A_f1.jpg', 320, 320);
  const lockerReal2 = makePhoto('l2', '02-62362TN-A_f.jpg', 320, 320);
  const lockerPlaceholder: LibraryDocumentRef = {
    ...makePhoto('l3', '03-63362BL-A_f1.jpg', 320, 320),
    source: { kind: 'placeholder', reason: 'remote-pending' },
  };
  vi.mocked(cachedProductShape).mockReturnValue(null);
  vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map());

  const onMakeFamilyConsistent = vi.fn();
  const user = userEvent.setup();
  render(
    <ProjectProductFamiliesGrid
      methodsRefusal={null}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={onMakeFamilyConsistent}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={[real1, real2, real3, placeholderDoor, lockerReal1, lockerReal2, lockerPlaceholder]}
      projectId="proj"
      selectedIds={new Set()}
      selectionMode={false}
      square={false}
      tileSize={{ width: 168, height: 140 }}
      working={false}
    />,
  );

  const lockerRow = screen.getByRole('region', { name: 'Models 61362 – 63362' });
  expect(within(lockerRow).queryByRole('button', { name: COPY.makeFamilyConsistentLabel('Models 61362 – 63362') })).toBeNull();

  const doorRow = screen.getByRole('region', { name: 'Door Engraving' });
  await user.click(within(doorRow).getByRole('button', { name: COPY.makeFamilyConsistentLabel('Door Engraving') }));
  expect(onMakeFamilyConsistent).toHaveBeenCalledTimes(1);
  expect(onMakeFamilyConsistent.mock.calls[0]?.[0]).toEqual([real1, real2, real3]);
});

it('shows per-photo look state pills, compact dimensions, and middle-truncated titles on grouped tiles', () => {
  const kept: LibraryDocumentRef = {
    ...makePhoto('k1', '63-S-54368TN-standard-metal-locker_f2', 1000, 1000),
    versions: [{ id: 'v1', tileDocumentId: 'old-1', savedAt: 1, estimatedBytes: 512, revisionAtSave: 1 }],
  };
  const ready = makePhoto('r1', '63-S-54368TN-standard-metal-locker_f3', 1000, 1000);
  const check = makePhoto('c1', '67-band-room-installation-scene', 525, 639);
  vi.mocked(cachedProductShape).mockReturnValue(null);
  vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map());

  render(
    <ProjectProductFamiliesGrid
      lookStates={new Map([['k1', 'kept'], ['r1', 'ready'], ['c1', 'needs-check']])}
      methodsRefusal={null}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={[kept, ready, check]}
      projectId="proj"
      selectedIds={new Set()}
      selectionMode={false}
      square={true}
      tileSize={{ width: 168, height: 168 }}
      working={false}
    />,
  );

  expect(document.querySelector('[data-project-doc-tile="k1"] [data-project-look-state="kept"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.kept);
  expect(document.querySelector('[data-project-doc-tile="r1"] [data-project-look-state="ready"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.ready);
  expect(document.querySelector('[data-project-doc-tile="c1"] [data-project-look-state="needs-check"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates['needs-check']);
  expect(document.querySelector('[data-project-doc-meta="k1"]')).toBeNull();
  expect(document.querySelector('[data-project-doc-meta="c1"]')).toBeNull();
  const titleButton = document.querySelector<HTMLButtonElement>('[data-project-doc-title="k1"]')!;
  expect(titleButton.textContent).toBe(kept.title);
  expect(titleButton.textContent).toContain('_f2');
  expect(titleButton.getAttribute('title')).toContain(kept.title);
});

it('opens Photo Info from I on a tile', () => {
  const photo = makePhoto('i1', 'locker', 100, 100);
  vi.mocked(cachedProductShape).mockReturnValue(null);
  vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map());
  const onInfoPhoto = vi.fn();
  render(
    <ProjectProductFamiliesGrid methodsRefusal={null} onActivatePhoto={vi.fn()} onInfoPhoto={onInfoPhoto} onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()} onQuickLookPhoto={vi.fn()} onRenamePhoto={vi.fn()} onToggleCheckPhoto={vi.fn()} photos={[photo]} projectId="proj"
      selectedIds={new Set()} selectionMode={false} square tileSize={{ width: 168, height: 168 }} working={false} />,
  );
  const target = document.querySelector<HTMLButtonElement>('[data-project-photo-target="i1"]')!;
  fireEvent.keyDown(target, { key: 'i', repeat: true });
  expect(onInfoPhoto).not.toHaveBeenCalled();
  fireEvent.keyDown(target, { key: 'i' });
  expect(onInfoPhoto).toHaveBeenCalledWith(photo);
});

it("gives a photo the plain grid's right-click menu, which acts through the page", async () => {
  const photo = makePhoto('m1', 'locker', 100, 100);
  vi.mocked(cachedProductShape).mockReturnValue(null);
  vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map());
  const host = {
    open: vi.fn(), quickLook: vi.fn(), menuTargets: () => 1, menuMarks: () => ({ flag: 'reject' as const, rating: 3 }), flagFromMenu: vi.fn(),
    rateFromMenu: vi.fn(), renameFromMenu: vi.fn(), info: vi.fn(), removeFromMenu: vi.fn(),
  };
  render(
    <ProjectProductFamiliesGrid methodsRefusal={null} onActivatePhoto={vi.fn()} onMakeFamilyConsistent={vi.fn()} onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()} onRenamePhoto={vi.fn()} onToggleCheckPhoto={vi.fn()} photoMenu={{ current: host }} photos={[photo]} projectId="proj"
      selectedIds={new Set()} selectionMode={false} square tileSize={{ width: 168, height: 168 }} working={false} />,
  );
  const target = document.querySelector<HTMLButtonElement>('[data-project-photo-target="m1"]')!;
  const choose = async (name: RegExp) => {
    fireEvent.contextMenu(target);
    fireEvent.click(await screen.findByRole('menuitem', { name }));
  };
  await choose(/^Pick/u);
  expect(host.flagFromMenu).toHaveBeenCalledWith(photo, 'pick');
  await choose(/^Open/u);
  expect(host.open).toHaveBeenCalledWith(photo, target);
  await choose(/^Remove from Project/u);
  expect(host.removeFromMenu).toHaveBeenCalledWith(photo, target);
});

describe('famwindow', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const pane = this.closest<HTMLElement>('[data-project-detail]');
      const scroll = pane?.scrollTop ?? 0;
      const body = this.hasAttribute('data-product-family-body');
      const tile = this.hasAttribute('data-product-family-tile');
      let top = body ? 80 - scroll : 0;
      if (body) {
        for (const sibling of pane?.querySelectorAll<HTMLElement>('[data-product-family-body]') ?? []) {
          if (sibling === this) break;
          top += Number.parseFloat(sibling.style.height || '0') + 66;
        }
      }
      const width = body ? 1024 : 1120;
      const height = tile ? 184 : this.hasAttribute('data-project-detail') ? 720 : 40;
      return { x: 0, y: top, top, left: 0, right: width, bottom: top + height, width, height, toJSON: () => ({}) };
    });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(720);
  });
  afterEach(() => vi.restoreAllMocks());

  function setup(count: number, transform?: (photo: LibraryDocumentRef, index: number) => LibraryDocumentRef) {
    const photos = Array.from({ length: count }, (_, index): LibraryDocumentRef => ({
      ...makePhoto(`w${index}`, `Photo ${index}`),
      productFamily: { kind: 'family', id: 'window', label: 'Window' },
    })).map((photo, index) => transform?.(photo, index) ?? photo);
    let progress = null as Parameters<typeof scanProjectFamilyShapes>[2] | null;
    let scanSignal = null as AbortSignal | null;
    let finish = null as ((value: Map<string, ProductShapeSignature | null>) => void) | null;
    vi.mocked(cachedProductShape).mockReturnValue(undefined);
    vi.mocked(scanProjectFamilyShapes).mockImplementation((_photos, _signal, callback) => {
      progress = callback;
      scanSignal = _signal;
      return new Promise(resolve => { finish = resolve; });
    });
    const onOrderChange = vi.fn();
    const onToggleCheckPhoto = vi.fn();
    const onMoveSelection = vi.fn();
    const commits: number[] = [];
    const view = (currentPhotos = photos, projectId = 'proj') => <div data-project-detail="true">
      <Profiler id="window" onRender={() => commits.push(document.querySelectorAll('[data-product-family-tile]').length)}>
        <ProjectProductFamiliesGrid projectId={projectId} photos={currentPhotos} selectedIds={new Set()} selectionMode={false}
          tileSize={{ width: 168, height: 140 }} square={false} working={false} methodsRefusal={null}
          onActivatePhoto={vi.fn()} onOpenPhoto={vi.fn()} onQuickLookPhoto={vi.fn()} onRenamePhoto={vi.fn()}
          onMakeFamilyConsistent={vi.fn()} onOrderChange={onOrderChange} onToggleCheckPhoto={onToggleCheckPhoto} onMoveSelection={onMoveSelection} />
      </Profiler>
    </div>;
    const result = render(view());
    return { ...result, photos, commits, onOrderChange, onMoveSelection,
      scan() { return { progress: progress!, signal: scanSignal! }; },
      replacePhotos(next: LibraryDocumentRef[], projectId = 'proj') { result.rerender(view(next, projectId)); },
      reveal(id: string) { act(() => { useLibraryStore.setState({ hubSearchHitRefId: null }); });
        act(() => { useLibraryStore.setState({ hubSearchHitRefId: id }); }); },
      update(map: Map<string, ProductShapeSignature | null>, done: number) { act(() => progress!(map, done, count)); },
      async finish(map: Map<string, ProductShapeSignature | null>) { await act(async () => finish!(map)); },
      pane: result.container.firstElementChild as HTMLElement,
    };
  }

  for (const count of [300, 1000]) {
    it(`bounds ${count} tiles and renders over ${Math.ceil(count / 8)} scan updates`, async () => {
      const selectionCalls = vi.spyOn(windowGeometry, 'selectProductFamilyRows');
      const fixture = setup(count);
      const bootstrapMaximum = Math.max(...fixture.commits);
      const before = JSON.stringify(fixture.photos);
      fixture.commits.length = 0;
      tileRenders.count = 0;
      const times: number[] = [];
      let map = new Map<string, null>();
      for (let done = 8; done < count + 8; done += 8) {
        map = new Map(fixture.photos.slice(0, Math.min(done, count)).map(photo => [photo.id, null]));
        const start = performance.now();
        fixture.update(map, Math.min(done, count));
        times.push(performance.now() - start);
      }
      await fixture.finish(map);
      const renders = tileRenders.count;
      tileRenders.count = 0;
      const start = performance.now();
      act(() => fixture.container.querySelectorAll<HTMLButtonElement>('[data-project-photo-target]')[1]!.focus());
      const focusMs = performance.now() - start;
      const ordered = fixture.onOrderChange.mock.calls.at(-1)![0] as LibraryDocumentRef[];
      console.info('FAMWINDOW_PROBE', JSON.stringify({ count, updates: times.length, maxMounted: Math.max(...fixture.commits),
        bootstrapMaximum, selectionCalls: selectionCalls.mock.calls.length, renders, focusRenders: tileRenders.count, focusMs, totalMs: times.reduce((a, b) => a + b, 0),
        medianMs: [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)], times }));
      expect(ordered).toEqual(fixture.photos);
      expect(JSON.stringify(fixture.photos)).toBe(before);
      expect(bootstrapMaximum).toBeLessThanOrEqual(96);
      expect(selectionCalls.mock.calls.length).toBeGreaterThan(times.length);
      expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
      expect(setDocumentsProductFamilyMock).not.toHaveBeenCalled();
      expect(Math.max(...fixture.commits)).toBeLessThanOrEqual(80);
      expect(renders).toBeLessThanOrEqual(80 * (times.length + 1));
      expect(tileRenders.count).toBeLessThanOrEqual(80);
    });
  }

  it('reveals End then Home and passes the full list for a range across absent rows', () => {
    const fixture = setup(300);
    const first = fixture.container.querySelector<HTMLButtonElement>('[data-project-photo-target="w0"]')!;
    act(() => first.focus());
    fireEvent.keyDown(first, { key: 'End', shiftKey: true });
    expect((document.activeElement as HTMLElement).dataset.projectPhotoTarget).toBe('w299');
    expect(fixture.onMoveSelection).toHaveBeenLastCalledWith(fixture.photos[299], 'w0', fixture.photos);
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect((document.activeElement as HTMLElement).dataset.projectPhotoTarget).toBe('w0');
    expect(fixture.onMoveSelection).toHaveBeenLastCalledWith(fixture.photos[0], null, fixture.photos);
    expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
  });

  it('crosses the ArrowRight window edge and keeps the roving tab stop mounted on scroll', async () => {
    const fixture = setup(300);
    const buttons = [...fixture.container.querySelectorAll<HTMLButtonElement>('[data-project-photo-target]')];
    const last = buttons.at(-1)!;
    const nextId = `w${Number(last.dataset.projectPhotoTarget!.slice(1)) + 1}`;
    expect(fixture.container.querySelector(`[data-project-photo-target="${nextId}"]`)).toBeNull();
    act(() => last.focus());
    fireEvent.keyDown(last, { key: 'ArrowRight' });
    expect((document.activeElement as HTMLElement).dataset.projectPhotoTarget).toBe(nextId);
    fixture.pane.scrollTop = 10000;
    fireEvent.scroll(fixture.pane);
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    expect(fixture.container.querySelector(`[data-project-photo-target="${nextId}"]`)).toBe(document.activeElement);
    expect(fixture.container.querySelectorAll('[data-project-photo-target][tabindex="0"]')).toHaveLength(1);
    expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
  });

  it.each(['dropdown', 'context'])('keeps an open %s menu owner across scrolling and ten progress updates', async kind => {
    const fixture = setup(300);
    const user = userEvent.setup();
    const owner = fixture.container.querySelector<HTMLElement>('[data-product-family-tile="w10"]')!;
    if (kind === 'dropdown') await user.click(owner.querySelector('[data-product-family-menu]')!);
    else fireEvent.contextMenu(owner);
    expect(await screen.findByRole('menu')).toBeTruthy();
    fixture.pane.scrollTop = 10000;
    fireEvent.scroll(fixture.pane);
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    for (let index = 1; index <= 10; index++) fixture.update(new Map(fixture.photos.slice(0, index * 8).map(photo => [photo.id, null])), index * 8);
    expect(fixture.container.querySelector('[data-product-family-tile="w10"]')).toBe(owner);
    expect(screen.getByRole('menu')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
  });

  it('consumes each store hit once and waits for a missing photo to enter the projection', () => {
    const reveals = vi.spyOn(windowGeometry, 'productFamilyRevealOffset');
    const fixture = setup(300);
    expect(fixture.container.querySelector('[data-project-photo-target="w299"]')).toBeNull();
    fixture.reveal('w299');
    expect((document.activeElement as HTMLElement).dataset.projectPhotoTarget).toBe('w299');
    expect(reveals).toHaveBeenCalledTimes(1);
    act(() => useLibraryStore.setState({ hubSearchHitRefId: 'w299' }));
    fixture.replacePhotos([...fixture.photos]);
    expect(reveals).toHaveBeenCalledTimes(1);
    fixture.reveal('later');
    expect(reveals).toHaveBeenCalledTimes(1);
    fixture.replacePhotos([...fixture.photos, { ...fixture.photos[0]!, id: 'later' }]);
    expect((document.activeElement as HTMLElement).dataset.projectPhotoTarget).toBe('later');
    expect(reveals).toHaveBeenCalledTimes(2);
    fixture.reveal('later');
    expect(reveals).toHaveBeenCalledTimes(3);
    expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
    expect(setDocumentsProductFamilyMock).not.toHaveBeenCalled();
  });

  it('drags a pinned source to an offscreen family with one override and its inverse Undo', async () => {
    const fixture = setup(300, (photo, index) => index < 200 ? photo : {
      ...photo, productFamily: { kind: 'family', id: 'destination', label: 'Destination' },
    });
    const before = JSON.stringify(fixture.photos);
    useLibraryStore.setState({ projects: [] });
    const source = fixture.container.querySelector<HTMLElement>('[data-product-family-tile="w0"]')!;
    const payload = new Map<string, string>();
    const dataTransfer = { types: ['application/x-gimpshop-family-photo'], effectAllowed: '', dropEffect: '',
      setData: (key: string, value: string) => payload.set(key, value), getData: (key: string) => payload.get(key) ?? '' };
    fireEvent.dragStart(source, { dataTransfer });
    fixture.reveal('w299');
    expect(fixture.container.querySelector('[data-product-family-tile="w0"]')).toBe(source);
    const destination = screen.getByRole('region', { name: 'Destination' });
    fireEvent.dragOver(destination, { dataTransfer });
    fireEvent.drop(destination, { dataTransfer });
    await waitFor(() => expect(setDocumentProductFamilyMock).toHaveBeenCalledTimes(1));
    expect(setDocumentProductFamilyMock).toHaveBeenLastCalledWith('proj', 'w0', { kind: 'family', id: 'destination', label: 'Destination' });
    await waitFor(() => expect(fixture.container.querySelector('[data-product-family-undo]')).toBeTruthy());
    fireEvent.click(fixture.container.querySelector('[data-product-family-undo]')!);
    await waitFor(() => expect(undoProjectChangeMock).toHaveBeenCalledTimes(1));
    expect(undoProjectChangeMock).toHaveBeenLastCalledWith(expect.objectContaining({ changes: [{ id: 'w0', before: null,
      after: { kind: 'family', id: 'destination', label: 'Destination' } }] }));
    expect(setDocumentProductFamilyMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(fixture.photos)).toBe(before);
  });


  it('preserves complete family and loose membership and finding-jumps beyond the window', async () => {
    const fixture = setup(300, (photo, index) => index < 200 ? photo : index < 295 ? {
      ...photo, productFamily: { kind: 'family', id: 'destination', label: 'Destination' },
    } : { ...photo, productFamily: { kind: 'loose' } });
    const before = JSON.stringify(fixture.photos);
    const shapes = new Map(fixture.photos.map((photo, index) => [photo.id, makeShape(index === 290 ? 0.95 : 0.55)]));
    fixture.update(shapes, 300);
    const expected = groupProductFamilies(fixture.photos, shapes);
    expect(fixture.onOrderChange).toHaveBeenLastCalledWith([...expected.families.flatMap(family => family.photos), ...expected.loose]);
    expect(fixture.container.querySelectorAll('[data-product-family-row]')).toHaveLength(expected.families.length);
    expect(fixture.container.querySelector('[data-project-families-summary]')?.textContent).toBe(COPY.summary(2, 295, 5));
    expect(fixture.container.querySelector('[data-project-photo-target="w200"]')).toBeNull();
    const jump = screen.getByRole('button', { name: COPY.jumpToFamilyLabel('Destination') });
    fireEvent.click(jump);
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.productFamilyMakeConsistent).toBe('destination'));
    expect(fixture.container.querySelector('[data-project-photo-target="w200"]')).toBeTruthy();
    fixture.reveal('w299');
    expect((document.activeElement as HTMLElement).dataset.projectPhotoTarget).toBe('w299');
    expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
    expect(setDocumentsProductFamilyMock).not.toHaveBeenCalled();
    expect(JSON.stringify(fixture.photos)).toBe(before);
  });

  it.each(['dropdown', 'context'])('keeps the %s menu open when scan moves its owner into a new family', async kind => {
    const fixture = setup(30, photo => ({ ...photo, title: `IMG_${photo.id.slice(1).padStart(4, '0')}.jpg`, productFamily: undefined }));
    const owner = fixture.container.querySelector<HTMLElement>('[data-product-family-tile="w0"]')!;
    if (kind === 'dropdown') await userEvent.setup().click(owner.querySelector('[data-product-family-menu]')!);
    else fireEvent.contextMenu(owner);
    expect(await screen.findByRole('menu')).toBeTruthy();
    const shapes = new Map(fixture.photos.map(photo => [photo.id, makeShape(0.6)]));
    fixture.update(shapes, 30);
    expect(fixture.container.querySelectorAll('[data-product-family-row]')).toHaveLength(1);
    expect(screen.queryByRole('menu')).toBeTruthy();
  });


  it('uses the current scroll position when revealing before the queued scroll frame', () => {
    const fixture = setup(300);
    fixture.pane.scrollTop = 9000;
    fixture.reveal('w0');
    expect(fixture.pane.scrollTop).toBeLessThan(100);
    expect((document.activeElement as HTMLElement).dataset.projectPhotoTarget).toBe('w0');
  });

  it('does not collide a persisted family named loose with the Not grouped window', () => {
    const fixture = setup(300, (photo, index) => ({ ...photo, productFamily: index < 200
      ? { kind: 'family', id: 'loose', label: 'Actual family' } : { kind: 'loose' } }));
    fixture.reveal('w299');
    const ids = [...fixture.container.querySelectorAll<HTMLElement>('[data-product-family-tile]')].map(node => node.dataset.productFamilyTile);
    expect(new Set(ids).size).toBe(ids.length);
    expect((document.activeElement as HTMLElement).dataset.projectPhotoTarget).toBe('w299');
    expect(within(screen.getByRole('region', { name: 'Not grouped' })).getByTestId('thumb-w299')).toBeTruthy();
  });


  it('keeps the focused tile node when a resize changes its wrapped row', async () => {
    const fixture = setup(300);
    const tile = fixture.container.querySelector<HTMLElement>('[data-project-photo-target="w24"]')!;
    act(() => tile.focus());
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const rect = measure.call(this);
      return this.hasAttribute('data-product-family-body') ? { ...rect, width: 700, right: 700 } : rect;
    });
    fireEvent(window, new Event('resize'));
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    expect(fixture.container.querySelector('[data-project-photo-target="w24"]')).toBe(tile);
    expect(document.activeElement).toBe(tile);
  });

  function dragFixture(count = 300) {
    const fixture = setup(count, (photo, index) => ({ ...photo,
      title: `IMG_${index.toString().padStart(4, '0')}.jpg`,
      productFamily: index >= 200 ? { kind: 'family', id: 'destination', label: 'Destination' } : undefined,
    }));
    fixture.reveal('w0');
    const source = fixture.container.querySelector<HTMLElement>('[data-product-family-tile="w0"]')!;
    const body = source.closest('[data-product-family-body]');
    const payload = new Map<string, string>();
    const dataTransfer = { types: ['application/x-gimpshop-family-photo'], effectAllowed: '', dropEffect: '',
      setData: (key: string, value: string) => payload.set(key, value), getData: (key: string) => payload.get(key) ?? '' };
    const shapes = new Map(fixture.photos.map(photo => [photo.id, makeShape(0.6)]));
    fireEvent.dragStart(source, { dataTransfer });
    return { ...fixture, source, body, dataTransfer, shapes };
  }

  it('j1 preserves the native source node through partial and final scan regroups', async () => {
    const grouping = vi.spyOn(familyModel, 'groupProductFamilies');
    const f = dragFixture(30);
    f.update(f.shapes, 16);
    expect(f.source.isConnected).toBe(true);
    expect(f.source.closest('[data-product-family-body]')).toBe(f.body);
    expect(f.source.dataset.productFamilyTile).toBe('w0');
    await f.finish(f.shapes);
    expect(f.source.isConnected).toBe(true);
    expect(f.source.closest('[data-product-family-body]')).toBe(f.body);
    expect(grouping.mock.calls.filter(([, map]) => map?.has('w0'))).toHaveLength(0);
    fireEvent.dragEnd(f.source, { dataTransfer: f.dataTransfer });
    const applies = grouping.mock.calls.filter(([, map]) => map?.get('w0') === f.shapes.get('w0')).length;
    expect(applies).toBeGreaterThan(0);
    expect(f.container.querySelector('[data-product-family-tile="w0"]')!.closest('[data-product-family-body]')).not.toBe(f.body);
    console.info('FAMWINDOW_BUFFERED_APPLIES', applies);
    expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
    expect(setDocumentsProductFamilyMock).not.toHaveBeenCalled();
  });

  it('j2 drops once onto the revealed family during a buffered scan and undoes once', async () => {
    const f = dragFixture();
    f.update(f.shapes, 150);
    f.reveal('w299');
    expect(f.source.isConnected).toBe(true);
    const destination = screen.getByRole('region', { name: 'Destination' });
    fireEvent.dragOver(destination, { dataTransfer: f.dataTransfer });
    fireEvent.drop(destination, { dataTransfer: f.dataTransfer });
    fireEvent.dragEnd(f.source, { dataTransfer: f.dataTransfer });
    await waitFor(() => expect(setDocumentProductFamilyMock).toHaveBeenCalledTimes(1));
    expect(setDocumentProductFamilyMock).toHaveBeenLastCalledWith('proj', 'w0', { kind: 'family', id: 'destination', label: 'Destination' });
    expect(setDocumentsProductFamilyMock).not.toHaveBeenCalled();
    f.reveal('w0');
    expect(f.container.querySelector('[data-product-family-tile="w0"]')!.closest('[data-product-family-body]')).not.toBe(f.body);
    fireEvent.click(f.container.querySelector('[data-product-family-undo]')!);
    await waitFor(() => expect(undoProjectChangeMock).toHaveBeenCalledTimes(1));
    expect(undoProjectChangeMock).toHaveBeenLastCalledWith(expect.objectContaining({ changes: [{ id: 'w0', before: null,
      after: { kind: 'family', id: 'destination', label: 'Destination' } }] }));
  });

  it.each(['pointermove', 'drop', 'dragend'])('j3 flushes from window %s when the source dragend is missing', async kind => {
    const f = dragFixture(30);
    f.update(f.shapes, 16);
    fireEvent.mouseMove(window, { buttons: 1 });
    expect(f.source.isConnected).toBe(true);
    if (kind === 'pointermove') {
      const event = new Event('pointermove');
      Object.defineProperty(event, 'buttons', { value: 0 });
      fireEvent(window, event);
    } else fireEvent(window, new Event(kind));
    await act(async () => {});
    expect(f.container.querySelector('[data-product-family-tile="w0"]')!.closest('[data-product-family-body]')).not.toBe(f.body);
    expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
  });

  it('j4 discards aborted scan buffers on photos change and defers the replacement scan', async () => {
    const f = dragFixture(30);
    const oldScan = f.scan();
    f.update(f.shapes, 16);
    f.replacePhotos([...f.photos]);
    expect(oldScan.signal.aborted).toBe(true);
    fireEvent.mouseMove(window, { buttons: 0 });
    expect(f.source.isConnected).toBe(true);
    // A second drag keeps deferral active through another photos replacement.
    fireEvent.dragStart(f.source, { dataTransfer: f.dataTransfer });
    f.update(f.shapes, 16);
    f.replacePhotos([...f.photos]);
    act(() => oldScan.progress(f.shapes, 30, 30));
    f.update(f.shapes, 20);
    expect(f.source.isConnected).toBe(true);
    fireEvent.mouseMove(window, { buttons: 0 });
    expect(f.container.querySelector('[data-product-family-tile="w0"]')!.closest('[data-product-family-body]')).not.toBe(f.body);
    expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
    expect(setDocumentsProductFamilyMock).not.toHaveBeenCalled();
  });

  it('j5 never writes a family for a buffered scan and removes fallback listeners on project change and unmount', async () => {
    const f = dragFixture(30);
    f.update(f.shapes, 16);
    f.replacePhotos([...f.photos], 'next');
    fireEvent.mouseMove(window, { buttons: 0 });
    expect(f.container.querySelector('[data-product-family-row]')).toBeNull();
    f.update(f.shapes, 30);
    expect(f.container.querySelector('[data-product-family-row]')).not.toBeNull();
    f.unmount();
    fireEvent.drop(window);
    expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
    expect(setDocumentsProductFamilyMock).not.toHaveBeenCalled();
  });

});

describe('refusal reasons', () => {
  function doorFamilyPhotos(): LibraryDocumentRef[] {
    const shapes = new Map<string, ProductShapeSignature | null>([
      ['d1', makeShape(0.62, 0.5)],
      ['d2', makeShape(0.63, 0.5)],
      ['d3', makeShape(0.84, 0.57)],
    ]);
    vi.mocked(cachedProductShape).mockReturnValue(undefined);
    vi.mocked(scanProjectFamilyShapes).mockResolvedValue(shapes);
    return [
      makePhoto('d1', '01-custom-door-engraving-silver.jpg'),
      makePhoto('d2', '28-custom-door-engraving-green.jpg'),
      makePhoto('d3', '31-custom-door-engraving-black.jpg'),
    ];
  }

  function renderGrid(photos: readonly LibraryDocumentRef[], props: { working?: boolean; methodsRefusal?: string | null; onMake?: () => void }) {
    return render(
      <ProjectProductFamiliesGrid
        methodsRefusal={props.methodsRefusal ?? null}
        onActivatePhoto={vi.fn()}
        onMakeFamilyConsistent={props.onMake ?? vi.fn()}
        onOpenPhoto={vi.fn()}
        onQuickLookPhoto={vi.fn()}
        onRenamePhoto={vi.fn()}
        onToggleCheckPhoto={vi.fn()}
        photos={photos}
        projectId="proj"
        selectedIds={new Set()}
        selectionMode={false}
        square={false}
        tileSize={{ width: 168, height: 140 }}
        working={props.working ?? false}
      />,
    );
  }

  it('names Make These Consistent with its visible words first', async () => {
    renderGrid(doorFamilyPhotos(), {});
    await waitFor(() => expect(screen.getByText(COPY.findingTitle)).toBeTruthy());
    const make = within(screen.getByRole('region', { name: 'Door Engraving' })).getByRole('button', { name: /^Make These Consistent/u });
    expect(make.getAttribute('aria-label')).toBe(COPY.makeFamilyConsistentLabel('Door Engraving'));
    expect(make.getAttribute('aria-label')?.startsWith(COPY.makeConsistent.replace('…', ''))).toBe(true);
  });

  it('shows why Make These Consistent is refused in its name and tooltip', async () => {
    const reason = 'Add at least 3 photos to use Looks';
    const onMake = vi.fn();
    const user = userEvent.setup();
    renderGrid(doorFamilyPhotos(), { methodsRefusal: reason, onMake });
    await waitFor(() => expect(screen.getByText(COPY.findingTitle)).toBeTruthy());
    const make = screen.getByRole('button', { name: name => name.startsWith('Make These Consistent') && name.endsWith(' — ' + reason) });
    expect(make.getAttribute('aria-disabled')).toBe('true');
    act(() => make.focus());
    expect((await screen.findByRole('tooltip')).textContent).toContain(reason);
    await user.click(make);
    expect(onMake).not.toHaveBeenCalled();
  });

  it('keeps Group Automatically focusable but refused while another action finishes', async () => {
    const customA: LibraryDocumentRef = {
      ...makePhoto('c1', '67-band-room-installation.jpg', 1800, 1200),
      productFamily: { kind: 'family', id: 'manual:c1', label: 'Custom Pair' },
    };
    const customB: LibraryDocumentRef = {
      ...makePhoto('c2', '70-club-house-corridor.jpg', 1800, 1200),
      productFamily: { kind: 'family', id: 'manual:c1', label: 'Custom Pair' },
    };
    vi.mocked(cachedProductShape).mockReturnValue(null);
    vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map());
    const user = userEvent.setup();
    renderGrid([customA, customB], { working: true });
    const group = within(screen.getByRole('region', { name: 'Custom Pair' }))
      .getByRole('button', { name: name => name.startsWith(COPY.groupFamilyAutomaticallyLabel('Custom Pair')) && name.endsWith(' — Unavailable while another action finishes') });
    expect((group as HTMLButtonElement).disabled).toBe(false);
    expect(group.getAttribute('aria-disabled')).toBe('true');
    act(() => group.focus());
    expect(document.activeElement).toBe(group);
    expect((await screen.findByRole('tooltip')).textContent).toContain('Unavailable while another action finishes');
    await user.click(group);
    expect(setDocumentsProductFamilyMock).not.toHaveBeenCalled();
    expect(setDocumentProductFamilyMock).not.toHaveBeenCalled();
  });
});

describe('group Select All', () => {
  it('sits left of Make These Consistent and on Not grouped, adds that group, and turns to Deselect All that removes only it', async () => {
    const door = [
      makePhoto('d1', '01-custom-door-engraving-silver.jpg'),
      makePhoto('d2', '28-custom-door-engraving-green.jpg'),
      makePhoto('d3', '31-custom-door-engraving-black.jpg'),
    ];
    const scene = makePhoto('s1', '67-band-room-installation.jpg', 1800, 1200);
    vi.mocked(cachedProductShape).mockReturnValue(undefined);
    vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map<string, ProductShapeSignature | null>([
      ['d1', makeShape(0.62)], ['d2', makeShape(0.63)], ['d3', makeShape(0.64)], ['s1', null],
    ]));
    const calls: { ids: string[]; selected: boolean }[] = [];
    function Host({ initial, working = false }: { initial: readonly string[]; working?: boolean }) {
      const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set(initial));
      return (
        <ProjectProductFamiliesGrid
          methodsRefusal={null}
          onActivatePhoto={vi.fn()}
          onMakeFamilyConsistent={vi.fn()}
          onOpenPhoto={vi.fn()}
          onQuickLookPhoto={vi.fn()}
          onRenamePhoto={vi.fn()}
          onSelectGroup={(group, selected) => {
            calls.push({ ids: group.map(photo => photo.id), selected });
            setIds(current => {
              const next = new Set(current);
              for (const photo of group) if (selected) next.add(photo.id); else next.delete(photo.id);
              return next;
            });
          }}
          onToggleCheckPhoto={vi.fn()}
          photos={[...door, scene]}
          projectId="proj"
          selectedIds={ids}
          selectionMode={false}
          square={false}
          tileSize={{ width: 168, height: 140 }}
          working={working}
        />
      );
    }
    const user = userEvent.setup();
    const { unmount } = render(<Host initial={['s1']} />);
    const doorRow = await screen.findByRole('region', { name: 'Door Engraving' });
    const looseRow = screen.getByRole('region', { name: COPY.looseTitle });

    const selectDoor = within(doorRow).getByRole('button', { name: COPY.selectGroupLabel('Door Engraving') });
    expect(selectDoor.textContent).toBe(COPY.selectAll);
    // Immediately left of Make These Consistent, in the same header group.
    const make = within(doorRow).getByRole('button', { name: COPY.makeFamilyConsistentLabel('Door Engraving') });
    expect(selectDoor.parentElement).toBe(make.parentElement);
    expect(selectDoor.nextElementSibling).toBe(make);
    // Not grouped already fully selected: it offers Deselect All.
    expect(within(looseRow).getByRole('button', { name: COPY.deselectGroupLabel(COPY.looseTitle) }).textContent).toBe(COPY.deselectAll);

    await user.click(selectDoor);
    expect(calls.at(-1)).toEqual({ ids: ['d1', 'd2', 'd3'], selected: true });
    const deselectDoor = within(doorRow).getByRole('button', { name: COPY.deselectGroupLabel('Door Engraving') });
    expect(deselectDoor.textContent).toBe(COPY.deselectAll);

    await user.click(within(looseRow).getByRole('button', { name: COPY.deselectGroupLabel(COPY.looseTitle) }));
    expect(calls.at(-1)).toEqual({ ids: ['s1'], selected: false });
    // Removing Not grouped left the product selected.
    expect(within(doorRow).getByRole('button', { name: COPY.deselectGroupLabel('Door Engraving') })).toBeTruthy();
    expect(within(looseRow).getByRole('button', { name: COPY.selectGroupLabel(COPY.looseTitle) })).toBeTruthy();
    unmount();

    // Refused while the page is working, like the tick boxes.
    calls.length = 0;
    render(<Host initial={[]} working />);
    const refused = within(await screen.findByRole('region', { name: 'Door Engraving' }))
      .getByRole('button', { name: name => name.startsWith(COPY.selectGroupLabel('Door Engraving')) });
    expect(refused.getAttribute('aria-disabled')).toBe('true');
    await user.click(refused);
    expect(calls).toEqual([]);
  });
});
