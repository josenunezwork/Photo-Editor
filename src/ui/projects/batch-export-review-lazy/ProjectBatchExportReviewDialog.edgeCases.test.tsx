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
  readRememberedBatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_BATCH_EXPORT_COPY as PROJECT_COPY } from '@/ui/projects/projectBatchExportCopy';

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
  // Product defect: ProjectBatchExportReviewDialog.tsx:974-980 compares latestKeptScope.current.documents
  // (which holds only lookStates==='kept' photos) against activeDocuments/count (which also includes
  // fixedExtras by default when fixedPhotoIds is non-empty). As a result, saving a keptOnly export to
  // a folder ALWAYS fails with COPY.keptScopeChanged even though nothing changed while picking.
  it.fails('saves a kept-only export with manually fixed photos to a picked folder without false keptScopeChanged error', async () => {
    const picker = vi.fn(async () => directory);
    vi.stubGlobal('showDirectoryPicker', picker);
    const user = userEvent.setup();
    const kept1 = makePhoto('k1');
    const kept2 = makePhoto('k2');
    const fixed1 = makePhoto('f1');
    const onConfirm = vi.fn<(review: ConfirmedBatchExportReview) => void>();

    render(
      <ProjectBatchExportReviewDialog
        documents={[kept1, kept2]}
        namingUniverse={[kept1, kept2, fixed1]}
        scope={PROJECT_COPY.lookScope('Studio')}
        lookStates={new Map([['k1', 'kept'], ['k2', 'kept']])}
        lookStatus="ready"
        fixedPhotoIds={new Set(['f1'])}
        keptOnly
        onCancel={vi.fn()}
        onConfirm={onConfirm}
        open
        projectName="Catalogue"
      />,
      { wrapper: TooltipPrimitive.Provider },
    );

    // Default includes the manually fixed photo alongside the 2 kept photos -> 3 total.
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: COPY.includeFixedLabel(1) }).checked).toBe(true);
    await user.click(where());
    await user.click(await screen.findByRole('option', { name: COPY.whereOptions.folder }));
    await user.click(primary());

    await vi.waitFor(() => expect(picker).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(primary().disabled).toBe(false));
    expect(screen.queryByText(COPY.keptScopeChanged)).toBeNull();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0]?.[0]).toMatchObject({
      destination: { kind: 'folder', directory },
      documents: [kept1, kept2, fixed1],
    });
  });

  // Product defect: ProjectBatchExportReviewDialog.tsx:937-938 (captureAuditContext) checks only
  // draft.includeExportAuditCsv !== true. When exporting several saved presets where a ticked preset
  // has includeExportAuditCsv: true while the hidden single-preset draft does not, auditContext is
  // omitted and batchExportDelivery.ts:660 silently skips writing export-audit.csv.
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

  it('never remembers conflictPolicy "replace" on reopen even after confirming a folder export with replace', async () => {
    vi.stubGlobal('showDirectoryPicker', vi.fn(async () => directory));
    const user = userEvent.setup();
    const photos = [makePhoto('p1'), makePhoto('p2')];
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
    await user.click(screen.getByRole('combobox', { name: COPY.conflictLabel }));
    await user.click(await screen.findByRole('option', { name: COPY.conflictPolicies.replace }));
    await user.click(primary());

    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0]?.[0].settings.conflictPolicy).toBe('replace');
    // Storage must not retain replace; reopening must start back at keep-both.
    expect(readRememberedBatchExportSettings().conflictPolicy).toBeUndefined();
    cleanup();

    render(
      <ProjectBatchExportReviewDialog
        documents={photos}
        scope="Selected"
        lookStates={new Map()}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
        open
        projectName="Catalogue"
      />,
      { wrapper: TooltipPrimitive.Provider },
    );
    await user.click(where());
    await user.click(await screen.findByRole('option', { name: COPY.whereOptions.folder }));
    expect(screen.getByRole('combobox', { name: COPY.conflictLabel }).textContent).toContain(COPY.conflictPolicies['keep-both']);
  });

  it('recovers cleanly from folder-picker cancel (AbortError) and non-abort error for a subsequent export', async () => {
    const picker = vi.fn<() => Promise<FileSystemDirectoryHandle>>()
      .mockRejectedValueOnce(new DOMException('User aborted', 'AbortError'))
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

    // 1. Cancel picker: no error alert, button re-enabled.
    await user.click(primary());
    await vi.waitFor(() => expect(primary().disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();

    // 2. Non-abort error: shows folderError alert, still allows retry.
    await user.click(primary());
    expect(await screen.findByText(COPY.folderError)).toBeTruthy();
    expect(primary().disabled).toBe(false);

    // 3. Retry succeeds and clears the error.
    await user.click(primary());
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0]?.[0].destination).toEqual({ kind: 'folder', directory });
  });
});
