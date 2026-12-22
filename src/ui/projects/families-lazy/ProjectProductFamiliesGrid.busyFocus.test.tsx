// @vitest-environment jsdom
// A tile's details button keeps focus while a family correction saves, and cannot reopen the menu to save twice.
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';
import { ProjectProductFamiliesGrid } from './ProjectProductFamiliesGrid';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';
import type { ProductShapeSignature } from './productFamilyShapes';
import { cachedProductShape, scanProjectFamilyShapes } from './projectFamilyScan';

vi.mock('@/ui/projects/ProjectGridThumbnail', () => ({
  ProjectGridThumbnail: ({ photo }: { photo: LibraryDocumentRef }) => <span data-testid={`thumb-${photo.id}`} />,
}));
vi.mock('./projectFamilyScan', () => ({
  cachedProductShape: vi.fn(() => undefined),
  scanProjectFamilyShapes: vi.fn(),
}));

const hold = { release: null as (() => void) | null };
const setDocumentProductFamily = vi.fn(() => new Promise<{ status: 'changed' }>(resolve => { hold.release = () => resolve({ status: 'changed' }); }));

beforeEach(() => {
  useLibraryStore.setState({
    hubSearchHitRefId: null,
    setDocumentProductFamily,
    setDocumentsProductFamily: vi.fn(async () => ({ status: 'changed' })),
  } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); hold.release = null; });

function makePhoto(id: string, title: string): LibraryDocumentRef {
  return { id, title, width: 1000, height: 1000, layerCount: 1, thumbnail: `library-thumb://proj/${id}?rev=r1`, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } };
}
const shape: ProductShapeSignature = {
  box: { x: 0.125, y: 0.125, width: 0.75, height: 0.75 }, pixelAspect: 1, fill: 0.75, centreX: 0.5, centreY: 0.5,
  baselineY: 0.875, grid: new Float32Array(256).fill(1), solidness: 0.9, bottomBandFill: 0.85, plainStudio: true,
};

describe('product family busy controls', () => {
  it('keeps the details button focusable while Not This Product saves; Enter and clicks do not reopen the menu or save again', async () => {
    const photos = [makePhoto('d1', '01-custom-door-engraving-silver.jpg'), makePhoto('d2', '31-custom-door-engraving-black.jpg')];
    vi.mocked(cachedProductShape).mockReturnValue(shape);
    vi.mocked(scanProjectFamilyShapes).mockResolvedValue(new Map(photos.map(photo => [photo.id, shape])));
    const user = userEvent.setup();
    render(
      <ProjectProductFamiliesGrid methodsRefusal={null} onUndo={vi.fn()} onUndoFocusLost={vi.fn()} onActivatePhoto={vi.fn()} onMakeFamilyConsistent={vi.fn()} onOpenPhoto={vi.fn()}
        onQuickLookPhoto={vi.fn()} onRenamePhoto={vi.fn()} onToggleCheckPhoto={vi.fn()} photos={photos} projectId="proj"
        selectedIds={new Set()} selectionMode={false} square={true} tileSize={{ width: 168, height: 168 }} working={false} />,
    );

    const details = screen.getByRole('button', { name: PROJECT_GRID_COPY.details(photos[1]!.title) });
    details.focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: COPY.notThisProduct }));
    expect(setDocumentProductFamily).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();

    details.focus();
    expect(document.activeElement).toBe(details);
    expect((details as HTMLButtonElement).disabled).toBe(false);
    expect(details.getAttribute('aria-disabled')).toBe('true');
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(details);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('menuitem', { name: COPY.notThisProduct })).toBeNull();
    expect(setDocumentProductFamily).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(details);

    await act(async () => { hold.release!(); });
    await screen.findByText(COPY.ungrouped(1), { exact: false });
    const after = screen.getByRole('button', { name: PROJECT_GRID_COPY.details(photos[1]!.title) });
    expect(after.getAttribute('aria-disabled')).toBeNull();
    after.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menu')).toBeTruthy();
  });
});
