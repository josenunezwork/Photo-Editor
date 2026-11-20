// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  readRememberedBatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

async function chooseSelectOption(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  optionLabel: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: optionLabel }));
}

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
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
});

describe('ProjectBatchExportReviewDialog', () => {
  it('reviews format, long-edge size, quality, and naming pattern, and remembers confirmed choices', async () => {
    const user = userEvent.setup();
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

    await chooseSelectOption(user, COPY.formatLabel, COPY.formats.webp);
    await chooseSelectOption(user, COPY.longEdgeLabel, COPY.longEdgePresets['2048']);
    fireEvent.change(screen.getByLabelText(COPY.qualityLabel), { target: { value: '82' } });
    await chooseSelectOption(user, COPY.namingLabel, COPY.namingPatterns['prefix-seq']);
    fireEvent.change(screen.getByLabelText(COPY.prefixLabel), { target: { value: 'lookbook' } });

    expect(screen.getByText('lookbook_001.webp (+1 more file)')).toBeTruthy();

    const confirmButton = screen.getByRole('button', { name: COPY.confirm(2) });
    expect(confirmButton.className).toContain('rounded');
    expect(confirmButton.className).not.toContain('rounded-full');
    await user.click(confirmButton);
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
    expect(screen.getByRole('combobox', { name: COPY.formatLabel }).textContent).toContain(COPY.formats.webp);
    expect(screen.getByRole('combobox', { name: COPY.longEdgeLabel }).textContent).toContain(COPY.longEdgePresets['2048']);
    expect(screen.getByRole('combobox', { name: COPY.namingLabel }).textContent).toContain(COPY.namingPatterns['prefix-seq']);
    expect(screen.queryByRole('combobox', { name: COPY.sourceLabel })).toBeNull();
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

  it('presents edited vs original photo source choice when snapshot-backed photos have saved edits', async () => {
    const user = userEvent.setup();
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

    const sourceSelect = screen.getByRole('combobox', { name: COPY.sourceLabel });
    expect(sourceSelect.textContent).toContain(COPY.sourceEdited);
    expect(screen.getByText(COPY.sourceHelp)).toBeTruthy();

    await chooseSelectOption(user, COPY.sourceLabel, COPY.sourceOriginals);
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ sourceChoice: 'originals' }),
    );
  });

  it('offers Name files by SKU and optional exported-files CSV list', async () => {
    const user = userEvent.setup();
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

    await chooseSelectOption(user, COPY.namingLabel, COPY.namingPatterns.sku);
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

  it('offers Photos to include scope choices at project scope and passes the chosen subset to onConfirm', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const third: LibraryDocumentRef = { ...docs[0]!, id: 'c', title: 'locker-3.png' };
    const allDocs = [...docs, third];
    const editedKept = [docs[0]!];
    const selectedDocs = [docs[1]!, third];

    render(
      <TooltipPrimitive.Provider>
        <ProjectBatchExportReviewDialog
          documents={allDocs}
          hasEdits={true}
          initialScopeId="all"
          onCancel={vi.fn()}
          onConfirm={onConfirm}
          open={true}
          projectName="Catalogue"
          scopeOptions={[
            { id: 'all', documents: allDocs, hasEdits: true },
            { id: 'edited-kept', documents: editedKept, hasEdits: true },
            { id: 'selected', documents: selectedDocs, hasEdits: false },
          ]}
        />
      </TooltipPrimitive.Provider>,
    );

    expect(screen.getByRole('dialog', { name: COPY.projectTitle })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: COPY.scopeLabel }).textContent).toContain(COPY.scopeAll(3));
    expect(screen.getByRole('button', { name: COPY.zip })).toBeTruthy();

    await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeEditedKept(1));
    expect(screen.getByRole('button', { name: COPY.confirm(1) })).toBeTruthy();

    await chooseSelectOption(user, COPY.scopeLabel, COPY.scopeSelected(2));
    expect(screen.queryByRole('combobox', { name: COPY.sourceLabel })).toBeNull();
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ format: 'jpeg' }),
      undefined,
      selectedDocs,
    );
  });
});
