// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BATCH_EXPORT_PRESETS_STORAGE_KEY,
  BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY,
  writeBatchExportPresets,
  type BatchExportPreset,
} from '@/lib/library/batchExportPresets';
import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import {
  ProjectBatchExportReviewDialog,
  type ConfirmedBatchExportReview,
} from './ProjectBatchExportReviewDialog';

const makePhoto = (id: string): LibraryDocumentRef => ({
  id,
  title: `${id}.png`,
  width: 3000,
  height: 2000,
  layerCount: 1,
  thumbnail: null,
  addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
});

const directory = { kind: 'directory', name: 'PickedOut' } as unknown as FileSystemDirectoryHandle;
const where = () => screen.getByRole('combobox', { name: COPY.whereLabel });
const primary = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;

beforeEach(() => {
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_PRESETS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY);
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_PRESETS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY);
});

describe('ProjectBatchExportReviewDialog edge cases', () => {
  // Product defect: ProjectBatchExportReviewDialog.tsx:939 (captureAuditContext) checks only
  // draft.includeExportAuditCsv !== true. When exporting several saved presets where a ticked preset
  // has includeExportAuditCsv: true while the hidden single-preset draft does not, auditContext is
  // omitted and batchExportDelivery.ts:623 silently skips writing export-audit.csv.
  it.fails('captures auditContext in multi-preset export when a ticked preset enables export-audit.csv', async () => {
    const user = userEvent.setup();
    const photos = [makePhoto('p1'), makePhoto('p2')];
    const presets: BatchExportPreset[] = [
      { id: 'site', name: 'Site', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportAuditCsv: true } },
      { id: 'thumb', name: 'Thumb', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: '1080' } },
    ];
    writeBatchExportPresets(presets);
    const onConfirm = vi.fn<(review: ConfirmedBatchExportReview) => void>();

    render(
      <ProjectBatchExportReviewDialog
        documents={photos}
        scope="Selected"
        lookStates={new Map([['p1', 'kept']])}
        lookStatus="ready"
        onCancel={vi.fn()}
        onConfirm={onConfirm}
        open
        projectName="Catalogue"
        projectId="proj-audit"
      />,
      { wrapper: TooltipPrimitive.Provider },
    );

    await user.click(screen.getByRole('button', { name: COPY.presets.several.open }));
    await user.click(screen.getByRole('checkbox', { name: 'Site' }));
    await user.click(screen.getByRole('checkbox', { name: 'Thumb' }));
    await user.click(primary());

    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const review = onConfirm.mock.calls[0]![0];
    expect(review.presetRuns?.map(run => run.presetId)).toEqual(['site', 'thumb']);
    expect(review.auditContext).toBeDefined();
    expect(review.auditContext?.selectedIds).toEqual(new Set(['p1', 'p2']));
  });

  it('shows folderError on non-abort picker failure and recovers for a subsequent folder export', async () => {
    const picker = vi.fn<() => Promise<FileSystemDirectoryHandle>>()
      .mockRejectedValueOnce(new DOMException('Security refusal', 'SecurityError'))
      .mockResolvedValueOnce(directory);
    vi.stubGlobal('showDirectoryPicker', picker);
    const user = userEvent.setup();
    const photos = [makePhoto('p1')];
    const onConfirm = vi.fn<(review: ConfirmedBatchExportReview) => void>();

    render(
      <ProjectBatchExportReviewDialog
        documents={photos}
        scope="Selected"
        lookStates={new Map()}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
        open
        projectName="Catalogue"
      />,
      { wrapper: TooltipPrimitive.Provider },
    );

    await user.click(where());
    await user.click(await screen.findByRole('option', { name: COPY.whereOptions.folder }));

    // 1. Non-abort error: shows folderError alert and re-enables the export button.
    await user.click(primary());
    expect(await screen.findByText(COPY.folderError)).toBeTruthy();
    expect(primary().disabled).toBe(false);
    expect(onConfirm).not.toHaveBeenCalled();

    // 2. Retry succeeds and clears the error.
    await user.click(primary());
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(COPY.folderError)).toBeNull();
    expect(onConfirm.mock.calls[0]?.[0].destination).toEqual({ kind: 'folder', directory });
  });
});
