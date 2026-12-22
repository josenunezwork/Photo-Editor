// @vitest-environment jsdom
import { exactTimeText } from '@/lib/shell/timeFormat';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LastExport } from '@/lib/library/exportRecord/exportChanged';
import { recordProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef } from '@/lib/library/types';

const recordView = vi.hoisted(() => ({ last: null as unknown }));
const exportSheetLoad = vi.hoisted(() => ({ failuresLeft: 0 }));
vi.mock('@/ui/projects/export-record/useExportRecord', () => ({
  useExportRecord: () => ({ sameContent: new Set<string>(), last: recordView.last }),
}));
vi.mock('@/ui/projects/batch-export-review-lazy/export-record/ExportRecordSheet', async (importActual) => {
  const actual = await importActual<{ default: unknown }>();
  return {
    get default() {
      if (exportSheetLoad.failuresLeft > 0) {
        exportSheetLoad.failuresLeft -= 1;
        throw new TypeError('Failed to fetch dynamically imported module: /assets/ExportRecordSheet.js');
      }
      return actual.default;
    },
  };
});

import { LAZY_SURFACE_COPY } from '@/ui/layout/lazySurfaceCopy';
import { CatalogueBand, catalogueExportFileRows, LINE_LINK, useCatalogueDelivery, type CatalogueBandHandlers, type CatalogueExportFiles } from './CatalogueBand';
import { CATALOGUE_BAND_COPY as COPY } from './catalogueBandCopy';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';

afterEach(() => { cleanup(); recordView.last = null; exportSheetLoad.failuresLeft = 0; localStorage.clear(); vi.restoreAllMocks(); });

const base: CatalogueStageInputs = {
  photoCount: 4, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 4, delivery: null, canChooseLook: true,
};
const delivered = { ...base, delivery: { when: 'Just now', summary: 'Folder · 3 photos', changed: 0 } };

function handlers(): CatalogueBandHandlers {
  return { onOpenWaiting: vi.fn(), onStopImport: vi.fn(), onStopExport: vi.fn(), onExport: vi.fn(),
    onExportChanged: vi.fn(), onDismissNewPhotos: vi.fn() };
}

const last: LastExport = {
  receiptId: 'receipt-1', at: new Date(new Date().getFullYear(), 11, 17, 14, 5).getTime(), destination: 'folder', outcome: 'completed',
  counts: { receiptId: 'receipt-1', destination: 'folder', outcome: 'completed', inProject: 4, asked: 3, written: 3, failed: 0,
    notReached: 0, leftOut: 1, unhashed: 0 },
  files: [{ photoId: 'p-2', fileName: 'b.jpg' }, { photoId: 'p-1', fileName: 'a.jpg' }, { photoId: 'gone', fileName: 'c.jpg' }],
};
const documents = [{ id: 'p-1', title: 'Mug', addedAt: 1 }, { id: 'p-2', title: 'Cup', addedAt: 1 }, { id: 'p-3', title: 'Jug', addedAt: 1 }];
const files: CatalogueExportFiles = { last, documents };

describe('CatalogueBand: Show Files beside the last export', () => {
  it('names each file with its photo now, a photo that has left, and the photos not in that export', () => {
    expect(catalogueExportFileRows(files)).toEqual({
      files: [{ fileName: 'b.jpg', photoName: 'Cup' }, { fileName: 'a.jpg', photoName: 'Mug' }, { fileName: 'c.jpg', photoName: null }],
      notInIt: ['Jug'],
    });
  });

  it('never names a photo added after that export, nor any photo when some files have no row', () => {
    const later = [...documents, { id: 'p-4', title: 'Bowl', addedAt: last.at + 1 }];
    expect(catalogueExportFileRows({ last, documents: later }).notInIt).toEqual(['Jug']);
    // One file went out with no row: it may have been Jug's, so nobody is named as left out.
    const unlisted: LastExport = { ...last, files: last.files.slice(1), counts: { ...last.counts, unhashed: 1 } };
    expect(catalogueExportFileRows({ last: unlisted, documents }).notInIt).toEqual([]);
  });

  it('contains a failed ExportRecordSheet load in its own dialog boundary and retries cleanly', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    exportSheetLoad.failuresLeft = 1;
    const { container } = render(
      <CatalogueBand model={catalogueStage(delivered)} details={{}} exportFiles={files} handlers={handlers()} />,
      { wrapper: TooltipPrimitive.Provider },
    );

    fireEvent.click(screen.getByRole('button', { name: COPY.showFiles }));
    expect((await screen.findByRole('alert')).textContent).toBe(LAZY_SURFACE_COPY.message('Exported Files'));
    // CatalogueBand stays mounted behind the contained failure dialog.
    expect(container.querySelector('[data-catalogue-band-export-files="true"]')).not.toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: LAZY_SURFACE_COPY.retry }));
    });
    expect(await screen.findByRole('dialog', { name: `Last export · ${exactTimeText(new Date(2026, 11, 17, 14, 5).getTime())}` })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens the list of the last export, loaded on the click, and closes it with Close', async () => {
    render(<CatalogueBand model={catalogueStage(delivered)} details={{}} exportFiles={files} handlers={handlers()} />,
      { wrapper: TooltipPrimitive.Provider });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.showFiles }));
    const dialog = await screen.findByRole('dialog', { name: `Last export · ${exactTimeText(new Date(2026, 11, 17, 14, 5).getTime())}` });
    const rows = within(dialog).getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell').map(cell => cell.textContent));
    expect(rows).toEqual([['a.jpg', 'Mug'], ['b.jpg', 'Cup'], ['c.jpg', 'No longer in the project']]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('is beside the line only when it names the last export, and only once the record has one', () => {
    const { rerender } = render(<CatalogueBand model={catalogueStage({ ...delivered, delivery: { ...delivered.delivery, changed: 2 } })}
      details={{}} exportFiles={files} handlers={handlers()} />);
    expect(screen.getByRole('button', { name: COPY.showFiles })).toBeTruthy();
    // A control inside the status line is the one text link, with no extra padding or underline offset of its own.
    expect(screen.getByRole('button', { name: COPY.showFiles }).className).toBe(LINE_LINK);
    // The link reads as part of its line, not as smaller print beside it.
    expect(LINE_LINK).toContain('!text-[13px]');
    rerender(<CatalogueBand model={catalogueStage(delivered)} details={{}} exportFiles={null} handlers={handlers()} />);
    expect(screen.queryByRole('button', { name: COPY.showFiles })).toBeNull();
    rerender(<CatalogueBand model={catalogueStage(base)} details={{}} exportFiles={files} handlers={handlers()} />);
    expect(screen.queryByRole('button', { name: COPY.showFiles })).toBeNull();
  });

  it('useCatalogueDelivery hands the page the recorded last export beside the receipt', () => {
    const project = { id: 'library-project-files', createdAt: 3 };
    recordProjectExportReceipt({ id: 'receipt-1', projectId: project.id, projectCreatedAt: project.createdAt, at: 5, delivery: 'folder',
      total: 3, requested: 3, failed: 0, unrequested: 0, outcome: 'completed' });
    recordView.last = last;
    const refs: LibraryDocumentRef[] = [];
    const { result } = renderHook(() => useCatalogueDelivery(project, refs));
    expect(result.current?.record).toBe(last);
  });

  it('useCatalogueDelivery offers no files beside an interrupted export, whose newest record is an earlier export', () => {
    const project = { id: 'library-project-interrupted', createdAt: 3 };
    recordProjectExportReceipt({ id: 'receipt-2', projectId: project.id, projectCreatedAt: project.createdAt, at: 9, delivery: 'folder',
      total: 3, requested: 1, failed: 0, unrequested: 2, outcome: 'interrupted' });
    recordView.last = last;
    const refs: LibraryDocumentRef[] = [];
    const { result } = renderHook(() => useCatalogueDelivery(project, refs));
    expect(result.current).toMatchObject({ status: 'interrupted', record: null });
  });
});
