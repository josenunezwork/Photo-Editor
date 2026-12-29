// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { planConfiguredBatchExportNames } from '@/lib/library/batchExportNamePlanner';
import {
  BATCH_EXPORT_PRESETS_STORAGE_KEY,
  BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY,
  readRememberedSeveralPresetIds,
  writeBatchExportPresets,
  type BatchExportPreset,
} from '@/lib/library/batchExportPresets';
import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  MAX_BATCH_EXPORT_SQUARE_EDGE_PX,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { runConfiguredBatchExport, type ConfiguredBatchExportInput } from './batchExportDelivery';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { catalogueExportPresets, catalogueExportSettings, catalogueExportSummary, catalogueQuickExport } from './catalogueQuickExport';
import type { ConfirmedBatchExportReview } from './ProjectBatchExportReviewDialog';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';
import { suggestedSecondEdge, twoSizePresets } from './twoSizeExport';

type User = ReturnType<typeof userEvent.setup>;

const photos: LibraryDocumentRef[] = Array.from({ length: 2 }, (_, index) => ({
  id: `p${index}`, title: `p${index}.png`, width: 3000, height: 2000, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index}` },
}));
const directory = { kind: 'directory', name: 'Out' } as unknown as FileSystemDirectoryHandle;
const SEVERAL = COPY.presets.several;
const site: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: '2048', namingPattern: 'project-seq' };
const marketplace: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png', longEdgePreset: 'square', customLongEdgePx: 1600 };
const presets: BatchExportPreset[] = [
  { id: 'site', name: 'Site', settings: site },
  { id: 'market', name: 'Market/Place', settings: marketplace },
  { id: 'third', name: 'Third', settings: DEFAULT_BATCH_EXPORT_SETTINGS },
];

const where = () => screen.getByRole('combobox', { name: COPY.whereLabel });
const primary = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;

function show(projectId = 'shop') {
  const onConfirm = vi.fn<(review: ConfirmedBatchExportReview) => void>();
  render(
    <ProjectBatchExportReviewDialog
      documents={photos} scope="Selected" lookStates={new Map()} onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
      projectId={projectId}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  return onConfirm;
}

async function tick(user: User, ...names: string[]) {
  await user.click(screen.getByRole('button', { name: SEVERAL.open }));
  for (const name of names) await user.click(screen.getByRole('checkbox', { name }));
}

/** The production path after the dialog: ProjectDetail hands the confirmed review to runConfiguredBatchExport. */
async function exportReview(review: ConfirmedBatchExportReview) {
  const runBatch = vi.fn<ConfiguredBatchExportInput['runBatch']>(async (_project, _scope, refs) => ({
    summary: { total: refs.length, succeeded: refs.length, failed: [] }, processed: refs.length, termination: 'completed',
    unrequested: 0, current: () => true,
  }));
  const settled = vi.fn();
  await runConfiguredBatchExport({
    project: { id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: photos },
    scope: review.scope, refs: review.documents, names: review.names, settings: review.settings,
    destination: review.destination.kind === 'folder'
      ? { kind: 'folder', directory: { getDirectoryHandle: async () => directory } as unknown as FileSystemDirectoryHandle }
      : review.destination,
    ...(review.presetRuns ? { presetRuns: review.presetRuns, onPresetsSettled: settled } : {}),
    resolveDocumentFile: async () => null, runBatch, request: { current: () => true },
  });
  return { runBatch, settled };
}

beforeEach(() => {
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY);
  writeBatchExportPresets(presets);
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.stubGlobal('showDirectoryPicker', vi.fn(async () => directory));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_PRESETS_STORAGE_KEY);
  window.localStorage.removeItem(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY);
});

describe('export dialog: several presets', () => {
  it('runs one export per ticked preset, each planned with its own settings and folder', async () => {
    const user = userEvent.setup();
    const onConfirm = show();
    await tick(user, 'Site', 'Market/Place');
    expect(screen.getByText(SEVERAL.chosen(2))).toBeTruthy();
    // Two photos would go to Downloads; several presets need a folder or a ZIP, so the ZIP is chosen.
    expect(where().textContent).toContain(COPY.whereOptions.zip);
    await user.click(where());
    const downloads = await screen.findByRole('option', { name: SEVERAL.downloadsRefused });
    expect(downloads.getAttribute('aria-disabled')).toBe('true');
    await user.keyboard('{Escape}');
    expect(primary().textContent).toBe(SEVERAL.confirm(2, 2));
    await user.click(primary());
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const review = onConfirm.mock.calls[0]![0];
    expect(review.destination).toEqual({ kind: 'zip' });
    expect(review.presetRuns?.map(run => [run.presetName, run.folderName])).toEqual([['Site', 'Site'], ['Market/Place', 'Market_Place']]);
    expect(review.presetRuns?.[0]?.settings).toEqual({ ...site, sourceChoice: 'edited' });
    expect(review.presetRuns?.[0]?.names).toEqual(planConfiguredBatchExportNames(photos, 'Catalogue', site));
    expect(review.presetRuns?.[1]?.names.map(entry => entry.fileName)).toEqual(['p0.png', 'p1.png']);

    const { runBatch, settled } = await exportReview(review);
    // Counter: the dialog's Export reaches the single-preset export once per ticked preset.
    expect(runBatch).toHaveBeenCalledTimes(2);
    expect(runBatch.mock.calls.map(call => call[1])).toEqual([SEVERAL.progress(1, 2, 'Site'), SEVERAL.progress(2, 2, 'Market/Place')]);
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('with one preset ticked exports exactly as without the checklist', async () => {
    const user = userEvent.setup();
    const plain = show();
    await user.click(primary());
    await vi.waitFor(() => expect(plain).toHaveBeenCalledTimes(1));
    const ordinary = plain.mock.calls[0]![0];
    cleanup();

    const onConfirm = show();
    await tick(user, 'Site');
    expect(screen.getByText(SEVERAL.needTwo)).toBeTruthy();
    expect(primary().textContent).toBe(COPY.confirm(2));
    await user.click(primary());
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const review = onConfirm.mock.calls[0]![0];
    expect(review).toEqual(ordinary);
    expect(review.presetRuns).toBeUndefined();
    const { runBatch } = await exportReview(review);
    expect(runBatch).toHaveBeenCalledTimes(1);
  });

  it('hiding the checklist clears the ticks, and a folder export sends every ticked preset', async () => {
    const user = userEvent.setup();
    const onConfirm = show();
    await tick(user, 'Site', 'Third');
    await user.click(screen.getByRole('button', { name: SEVERAL.close }));
    expect(primary().textContent).toBe(COPY.confirm(2));
    await tick(user, 'Site', 'Third');
    await user.click(where());
    await user.click(await screen.findByRole('option', { name: COPY.whereOptions.folder }));
    await user.click(primary());
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const review = onConfirm.mock.calls[0]![0];
    expect(review.destination).toEqual({ kind: 'folder', directory });
    expect(review.presetRuns?.map(run => run.folderName)).toEqual(['Site', 'Third']);
    const { runBatch } = await exportReview(review);
    expect(runBatch).toHaveBeenCalledTimes(2);
  });

  it('does not offer the checklist with fewer than two saved presets', () => {
    writeBatchExportPresets(presets.slice(0, 1));
    show();
    expect(screen.queryByRole('button', { name: SEVERAL.open })).toBeNull();
  });

  it('remembers ticked presets across dialog reopens and clears them after a single-preset export', async () => {
    const user = userEvent.setup();
    const firstConfirm = show();
    await tick(user, 'Site', 'Market/Place', 'Third');
    await user.click(primary());
    await vi.waitFor(() => expect(firstConfirm).toHaveBeenCalledTimes(1));
    expect(readRememberedSeveralPresetIds('shop')).toEqual(['site', 'market', 'third']);
    cleanup();

    // Reopening pre-ticks all 3 remembered presets without re-opening the checklist.
    show();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Site' }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Market/Place' }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Third' }).checked).toBe(true);
    expect(primary().textContent).toBe(SEVERAL.confirm(2, 3));
    cleanup();

    // The choice belongs to this project: another project's dialog starts with nothing ticked.
    show('other-shop');
    expect(primary().textContent).toBe(COPY.confirm(2));
    cleanup();

    const secondConfirm = show();
    expect(primary().textContent).toBe(SEVERAL.confirm(2, 3));

    // Hiding the checklist and confirming a single-preset export clears the remembered IDs.
    await user.click(screen.getByRole('button', { name: SEVERAL.close }));
    expect(primary().textContent).toBe(COPY.confirm(2));
    await user.click(primary());
    await vi.waitFor(() => expect(secondConfirm).toHaveBeenCalledTimes(1));
    expect(secondConfirm.mock.calls[0]![0].presetRuns).toBeUndefined();
    expect(readRememberedSeveralPresetIds('shop')).toEqual([]);
    cleanup();

    // Reopening now starts clean without multi-preset active.
    show();
    expect(primary().textContent).toBe(COPY.confirm(2));
  });

  it('exports both sizes again in one click after an export in two sizes', async () => {
    const user = userEvent.setup();
    const onConfirm = show();
    await user.click(screen.getByRole('button', { name: COPY.secondSize.add }));
    await user.click(primary());
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(catalogueExportSummary(catalogueExportSettings(), 2, catalogueExportPresets('shop')!)).toBe('JPEG, full size and 1200 px');
    const again = catalogueQuickExport({
      documents: photos, namingUniverse: photos, projectName: 'Catalogue', scope: 'Selected', lookStates: new Map(), projectId: 'shop',
    });
    expect(again?.presetRuns).toEqual(onConfirm.mock.calls[0]![0].presetRuns);
    cleanup();
    show();
    expect(primary().textContent).toBe(COPY.secondSize.confirm(2));
  });

  it('names each of two sizes after the files it writes, and offers none too small to write', () => {
    expect(suggestedSecondEdge({ ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'custom', customLongEdgePx: 64 })).toBe(1200);
    // The number typed for a long edge stays when Square is chosen, whose limit is lower.
    const [first] = twoSizePresets({ ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'square', customLongEdgePx: 14_000 }, 500);
    expect(first!.name).toBe(`${MAX_BATCH_EXPORT_SQUARE_EDGE_PX.toString()} px`);
  });

  it('does not apply remembered multi-preset IDs to Look-only exports or non-preset resumes', async () => {
    const user = userEvent.setup();
    const firstConfirm = show();
    await tick(user, 'Site', 'Market/Place');
    await user.click(primary());
    await vi.waitFor(() => expect(firstConfirm).toHaveBeenCalledTimes(1));
    expect(readRememberedSeveralPresetIds('shop')).toEqual(['site', 'market']);
    cleanup();

    const lookConfirm = vi.fn<(review: ConfirmedBatchExportReview) => void>();
    render(
      <ProjectBatchExportReviewDialog
        documents={photos} scope="Kept" lookName="Warm Studio" lookStates={new Map()} onCancel={vi.fn()}
        onConfirm={lookConfirm} open projectName="Catalogue" projectId="shop"
      />,
      { wrapper: TooltipPrimitive.Provider },
    );
    expect(primary().textContent).toBe(COPY.confirm(2));
    await user.click(primary());
    await vi.waitFor(() => expect(lookConfirm).toHaveBeenCalledTimes(1));
    expect(lookConfirm.mock.calls[0]![0].presetRuns).toBeUndefined();
    // Look-only export leaves the catalogue's remembered multi-preset setup untouched.
    expect(readRememberedSeveralPresetIds('shop')).toEqual(['site', 'market']);
    cleanup();

    const resumeConfirm = vi.fn<(review: ConfirmedBatchExportReview) => void>();
    render(
      <ProjectBatchExportReviewDialog
        documents={photos} scope="Selected" lookStates={new Map()} onCancel={vi.fn()} onConfirm={resumeConfirm}
        open projectName="Catalogue" projectId="shop"
        resume={{ settings: DEFAULT_BATCH_EXPORT_SETTINGS, names: planConfiguredBatchExportNames(photos, 'Catalogue', DEFAULT_BATCH_EXPORT_SETTINGS), destination: 'zip' }}
      />,
      { wrapper: TooltipPrimitive.Provider },
    );
    expect(primary().textContent).toBe(COPY.zip(2));
    await user.click(primary());
    await vi.waitFor(() => expect(resumeConfirm).toHaveBeenCalledTimes(1));
    expect(resumeConfirm.mock.calls[0]![0].presetRuns).toBeUndefined();
  });

  it('does not let an invalid hidden single-preset draft ({look} template or bad KB) disable a valid multi-preset export', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn<(review: ConfirmedBatchExportReview) => void>();
    render(
      <ProjectBatchExportReviewDialog
        documents={photos} scope="Selected" lookStates={new Map()} onCancel={vi.fn()} onConfirm={onConfirm} open
        projectName="Catalogue"
        initialSettings={{ ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate: '{look}-{title}' }}
      />,
      { wrapper: TooltipPrimitive.Provider },
    );
    // Single-preset mode is blocked by {look} without a Look.
    expect(primary().disabled).toBe(true);

    // Ticking 2 valid presets unblocks Export even though the unused draft still has {look}.
    await tick(user, 'Site', 'Market/Place');
    expect(primary().disabled).toBe(false);
    await user.click(primary());
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0]![0].presetRuns?.map(run => run.presetId)).toEqual(['site', 'market']);
    cleanup();

    // Same for an invalid file-size KB input typed before ticking 2 presets.
    window.localStorage.removeItem(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY);
    const kbConfirm = show();
    const kbInput = screen.getByLabelText(COPY.fileSize.label);
    await user.type(kbInput, '0');
    expect(primary().disabled).toBe(true);
    await tick(user, 'Site', 'Market/Place');
    expect(primary().disabled).toBe(false);
    await user.click(primary());
    await vi.waitFor(() => expect(kbConfirm).toHaveBeenCalledTimes(1));
    expect(kbConfirm.mock.calls[0]![0].presetRuns?.map(run => run.presetId)).toEqual(['site', 'market']);
  });

  it('shows the preset folders summary and collapses single-preset fields until editing a preset', async () => {
    const user = userEvent.setup();
    show();
    // Single-preset controls and Save as Preset… start visible.
    expect(document.querySelector('[data-batch-export-save-preset]')).not.toBeNull();
    expect(screen.getByRole('combobox', { name: COPY.namingLabel })).toBeTruthy();

    await tick(user, 'Site', 'Market/Place');
    const summary = document.querySelector('[data-batch-export-several-summary]');
    expect(summary).not.toBeNull();
    expect(summary?.textContent).toContain('Site/Catalogue_001.jpg · JPEG, 2048 px');
    expect(summary?.textContent).toContain('Market_Place/p0.png · PNG, 1600 px square');

    // Unused single-preset controls and footer Save as Preset… stay collapsed.
    expect(screen.queryByRole('combobox', { name: COPY.namingLabel })).toBeNull();
    expect(document.querySelector('[data-batch-export-save-preset]')).toBeNull();

    // Choosing a preset in ExportPresetRow auto-expands the single-preset editor and restores Save as Preset….
    await user.click(screen.getByRole('combobox', { name: COPY.presets.label }));
    await user.click(await screen.findByRole('option', { name: 'Site' }));
    expect(screen.getByRole('combobox', { name: COPY.namingLabel })).toBeTruthy();
    expect(document.querySelector('[data-batch-export-save-preset]')).not.toBeNull();
  });
});
