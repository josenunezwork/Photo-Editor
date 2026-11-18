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

it('renders product rows and loose photos as a read-only view, flags inconsistent framing, and scopes Make These Consistent to that family', async () => {
  const doorSilver = makePhoto('d1', '01-custom-door-engraving-silver.jpg');
  const doorBlack = makePhoto('d2', '31-custom-door-engraving-black.jpg');
  const lockerGray = makePhoto('l1', '01-61362GY-A_f1.jpg', 320, 320);
  const lockerTan = makePhoto('l2', '02-62362TN-A_f.jpg', 320, 320);
  const looseScene = makePhoto('s1', '67-band-room-installation.jpg', 1800, 1200);
  const photos = [doorSilver, doorBlack, lockerGray, lockerTan, looseScene];

  const shapes = new Map<string, ProductShapeSignature | null>([
    ['d1', makeShape(0.62, 0.5)],
    ['d2', makeShape(0.84, 0.57)],
    ['l1', makeShape(0.76, 0.5)],
    ['l2', makeShape(0.77, 0.5)],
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
  expect(screen.getByText(COPY.summary(2, 4, 1))).toBeTruthy();

  const doorRow = screen.getByRole('region', { name: 'Door Engraving' });
  const lockerRow = screen.getByRole('region', { name: 'Models 61362 – 62362' });
  const looseRow = screen.getByRole('region', { name: COPY.looseTitle });

  expect(doorRow.getAttribute('data-product-family-framed-differently')).toBe('true');
  expect(lockerRow.getAttribute('data-product-family-framed-differently')).toBeNull();
  expect(within(looseRow).getByText('67-band-room-installation.jpg')).toBeTruthy();

  await user.click(within(doorRow).getByRole('button', { name: COPY.makeFamilyConsistentLabel('Door Engraving') }));
  expect(onMakeFamilyConsistent).toHaveBeenCalledTimes(1);
  expect(onMakeFamilyConsistent.mock.calls[0]?.[0]).toEqual([doorSilver, doorBlack]);

  const scanSignal = vi.mocked(scanProjectFamilyShapes).mock.calls[0]?.[1];
  unmount();
  expect(scanSignal?.aborted).toBe(true);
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
