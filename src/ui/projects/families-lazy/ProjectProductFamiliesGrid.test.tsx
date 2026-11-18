// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { ProjectProductFamiliesGrid } from './ProjectProductFamiliesGrid';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';
import type { ProductShapeSignature } from './productFamilyShapes';
import { cachedProductShape, scanProjectFamilyShapes } from './projectFamilyScan';

vi.mock('@/ui/projects/ProjectGridThumbnail', () => ({
  ProjectGridThumbnail: ({ photo }: { photo: LibraryDocumentRef }) => (
    <span data-testid={`thumb-${photo.id}`} />
  ),
}));

vi.mock('./projectFamilyScan', () => ({
  cachedProductShape: vi.fn(() => undefined),
  scanProjectFamilyShapes: vi.fn(),
}));

const setDocumentProductFamilyMock = vi.fn();

beforeEach(() => {
  setDocumentProductFamilyMock.mockReset();
  setDocumentProductFamilyMock.mockResolvedValue({ status: 'changed' });
  useLibraryStore.setState({ setDocumentProductFamily: setDocumentProductFamilyMock });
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

  const doorRow = screen.getByRole('region', { name: 'Door Engraving' });
  const lockerRow = screen.getByRole('region', { name: 'Models 61362 – 62362' });
  const notGroupedRow = screen.getByRole('region', { name: 'Not grouped' });
  expect(screen.queryByRole('region', { name: 'Lone Item' })).toBeNull();

  expect(doorRow.getAttribute('data-product-family-framed-differently')).toBe('true');
  expect(lockerRow.getAttribute('data-product-family-framed-differently')).toBeNull();
  expect(within(notGroupedRow).getByText('67-band-room-installation.jpg')).toBeTruthy();
  expect(within(notGroupedRow).getByText('99-lone-custom-item.jpg')).toBeTruthy();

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

  const secondDoorButton = document.querySelector<HTMLButtonElement>('[data-project-photo-target="d2"]')!;
  fireEvent.click(secondDoorButton, { shiftKey: true });
  expect(onActivatePhoto).toHaveBeenCalledTimes(1);
  expect(onActivatePhoto.mock.calls[0]?.[0]).toBe(doorB);
  expect(onActivatePhoto.mock.calls[0]?.[2]).toEqual([doorA, doorB, lockerA]);

  secondDoorButton.focus();
  await user.keyboard('5');
  expect(onRatePhoto).toHaveBeenCalledWith(doorB, 5);
  await user.keyboard('x');
  expect(onFlagPhoto).toHaveBeenCalledWith(doorB, 'reject');
});

it('persists Not this product and drag-between-families overrides without bubbling to outer file-drop handlers', async () => {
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

  // Quiet when every family is already framed consistently.
  expect(screen.queryByText(COPY.findingTitle)).toBeNull();

  await user.click(screen.getByRole('button', { name: COPY.notThisProductLabel(doorBlack.title) }));
  expect(setDocumentProductFamilyMock).toHaveBeenCalledWith('proj', 'd2', { kind: 'loose' });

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

it('reserves the uniform two-line SKU footer slot across grouped tiles when matched product metadata is present', () => {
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
  expect(skuBadge.getAttribute('title')).toBe('61362GY-A · Standard Metal Locker - Single Tier - Gray');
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
