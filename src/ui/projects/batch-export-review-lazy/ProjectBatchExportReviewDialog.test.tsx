// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  readRememberedBatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

const docs: LibraryDocumentRef[] = [
  {
    id: 'a',
    title: 'shoe-front.png',
    width: 5760,
    height: 3840,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'tile-a' },
  },
  {
    id: 'b',
    title: 'bottle.png',
    width: 4000,
    height: 6000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 2,
    source: { kind: 'snapshot', tileDocumentId: 'tile-b' },
  },
];

beforeEach(() => {
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
});

describe('ProjectBatchExportReviewDialog', () => {
  it('reviews format, long-edge size, quality, and naming pattern, and remembers confirmed choices', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const { unmount } = render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={docs}
          hasEdits={true}
          onCancel={onCancel}
          onConfirm={onConfirm}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );

    fireEvent.change(screen.getByLabelText(COPY.formatLabel), { target: { value: 'webp' } });
    fireEvent.change(screen.getByLabelText(COPY.longEdgeLabel), { target: { value: '2048' } });
    fireEvent.change(screen.getByLabelText(COPY.qualityLabel), { target: { value: '82' } });
    fireEvent.change(screen.getByLabelText(COPY.namingLabel), { target: { value: 'prefix-seq' } });
    fireEvent.change(screen.getByLabelText(COPY.prefixLabel), { target: { value: 'lookbook' } });

    expect(screen.getByText('lookbook_001.webp (+1 more file)')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        format: 'webp',
        longEdgePreset: '2048',
        quality: 82,
        namingPattern: 'prefix-seq',
        customPrefix: 'lookbook',
      }),
    );
    expect(readRememberedBatchExportSettings().format).toBe('webp');
    expect(readRememberedBatchExportSettings().longEdgePreset).toBe('2048');

    unmount();

    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={docs}
          hasEdits={false}
          onCancel={onCancel}
          onConfirm={vi.fn()}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );
    expect((screen.getByLabelText(COPY.formatLabel) as HTMLSelectElement).value).toBe('webp');
    expect((screen.getByLabelText(COPY.longEdgeLabel) as HTMLSelectElement).value).toBe('2048');
    expect((screen.getByLabelText(COPY.namingLabel) as HTMLSelectElement).value).toBe('prefix-seq');
    expect(screen.queryByLabelText(COPY.sourceLabel)).toBeNull();
  });

  it('offers one ZIP for a larger selection', () => {
    const onConfirm = vi.fn();
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={[...docs, { ...docs[0]!, id: 'c' }]}
          hasEdits={false}
          onCancel={vi.fn()}
          onConfirm={onConfirm}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );
    expect(screen.queryByRole('button', { name: COPY.confirm(3) })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.zip }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ format: 'jpeg' }), { kind: 'zip' });
  });

  it('opens the directory picker from the folder button and keeps the review open after cancellation', async () => {
    const onConfirm = vi.fn();
    const directory = { name: 'Destination' };
    const picker = vi.fn()
      .mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
      .mockResolvedValueOnce(directory);
    vi.stubGlobal('showDirectoryPicker', picker);
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={[...docs, { ...docs[0]!, id: 'c' }]}
          hasEdits={false}
          onCancel={vi.fn()}
          onConfirm={onConfirm}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );

    const folder = screen.getByRole<HTMLButtonElement>('button', { name: COPY.saveToFolder });
    fireEvent.click(folder);
    expect(picker).toHaveBeenCalledExactlyOnceWith({ mode: 'readwrite' });
    await waitFor(() => expect(folder.disabled).toBe(false));
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(folder);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ format: 'jpeg' }),
      { kind: 'folder', directory },
    ));
  });

  it('presents edited vs original photo source choice when snapshot-backed photos have saved edits', () => {
    const onConfirm = vi.fn();
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={docs}
          hasEdits={true}
          onCancel={vi.fn()}
          onConfirm={onConfirm}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );

    const sourceSelect = screen.getByLabelText(COPY.sourceLabel) as HTMLSelectElement;
    expect(sourceSelect.value).toBe('edited');
    expect(screen.getByText(COPY.sourceHelp)).toBeTruthy();

    fireEvent.change(sourceSelect, { target: { value: 'originals' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ sourceChoice: 'originals' }),
    );
  });

  it('offers Name files by SKU and optional exported-files CSV list', () => {
    const onConfirm = vi.fn();
    const skuDocs: LibraryDocumentRef[] = [
      { ...docs[0]!, title: '67-band-room-1' },
      { ...docs[1]!, product: { sku: '61362GY-A', title: 'Standard Metal Locker', imagePosition: 1 } },
      { ...docs[1]!, id: 'doc-3', product: { sku: '61362GY-A', imagePosition: 2 } },
    ];

    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={skuDocs}
          hasEdits={false}
          onCancel={vi.fn()}
          onConfirm={onConfirm}
          open={true}
          projectName="Spring Lockers"
        />
      </TooltipPrimitive.Provider>,
    );

    expect(screen.getByText('67-band-room-1.jpg (+2 more files)')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(COPY.namingLabel), { target: { value: 'sku' } });
    expect(screen.getByText(COPY.skuNamingHelp)).toBeTruthy();
    expect(screen.getByText('61362GY-A.jpg (+2 more files)')).toBeTruthy();

    const csvCheckbox = document.querySelector<HTMLInputElement>('[data-batch-export-include-csv="true"]')!;
    fireEvent.click(csvCheckbox);
    fireEvent.click(screen.getByRole('button', { name: COPY.zip }));

    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        namingPattern: 'sku',
        includeExportListCsv: true,
      }),
      { kind: 'zip' },
    );
  });

  it('shows the look context line when opened from a kept look', () => {
    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={docs}
          hasEdits={true}
          lookName="White Catalogue"
          onCancel={vi.fn()}
          onConfirm={vi.fn()}
          open={true}
          projectName="Autumn Catalogue"
        />
      </TooltipPrimitive.Provider>,
    );

    expect(screen.getByText(COPY.lookContext(2, 'White Catalogue'))).toBeTruthy();
  });
});
