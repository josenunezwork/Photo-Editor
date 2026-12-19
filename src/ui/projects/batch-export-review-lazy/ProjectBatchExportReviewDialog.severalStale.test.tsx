// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BATCH_EXPORT_PRESETS_STORAGE_KEY,
  BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY,
  readBatchExportPresets,
  writeBatchExportPresets,
  type BatchExportPreset,
} from '@/lib/library/batchExportPresets';
import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import type { ConfirmedBatchExportReview } from './ProjectBatchExportReviewDialog';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

/** The kit Select is a Radix popup, so read and choose its options by their words. */
async function chooseOption(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, label: string): Promise<void> {
  await user.click(trigger);
  await user.click(await screen.findByRole('option', { name: label }));
}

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
  { id: 'market', name: 'Market', settings: marketplace },
  { id: 'third', name: 'Third', settings: DEFAULT_BATCH_EXPORT_SETTINGS },
];

const where = () => screen.getByRole('combobox', { name: COPY.whereLabel });
const primary = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;
const presetSelect = () => screen.getByRole('combobox', { name: COPY.presets.label }) ;

function show() {
  const onConfirm = vi.fn<(review: ConfirmedBatchExportReview) => void>();
  render(
    <ProjectBatchExportReviewDialog
      documents={photos} scope="Selected" lookStates={new Map()} onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  return onConfirm;
}

async function tick(user: User, ...names: string[]) {
  await user.click(screen.getByRole('button', { name: SEVERAL.open }));
  for (const name of names) await user.click(screen.getByRole('checkbox', { name }));
}

async function deletePreset(user: User, id: string, name: string) {
  await chooseOption(user, presetSelect(), name);
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteLabel(name) }));
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteConfirmLabel(name) }));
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

describe('export dialog: several presets follow the preset row', () => {
  it('deleting a ticked preset drops its tick, so one tick left exports ordinarily and Downloads is offered again', async () => {
    const user = userEvent.setup();
    const onConfirm = show();
    await tick(user, 'Site', 'Market');
    expect(primary().textContent).toBe(SEVERAL.confirm(2, 2));
    await deletePreset(user, 'site', 'Site');
    expect(readBatchExportPresets().map(preset => preset.id)).toEqual(['market', 'third']);
    expect(screen.queryByRole('checkbox', { name: 'Site' })).toBeNull();
    expect(screen.getByText(SEVERAL.needTwo)).toBeTruthy();
    expect(primary().textContent).toBe(COPY.confirm(2));
    await user.click(where());
    const downloads = await screen.findByRole('option', { name: COPY.whereOptions.downloads });
    expect(downloads.getAttribute('aria-disabled')).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(primary());
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0]![0].presetRuns).toBeUndefined();
  });

  it('updating a ticked preset sends its new settings', async () => {
    const user = userEvent.setup();
    const onConfirm = show();
    await tick(user, 'Site', 'Market');
    await chooseOption(user, presetSelect(), 'Market');
    await user.click(screen.getByRole('checkbox', { name: /list/i }));
    await user.click(screen.getByRole('button', { name: COPY.presets.updateLabel('Market') }));
    expect(readBatchExportPresets().find(preset => preset.id === 'market')!.settings.includeExportListCsv).toBe(true);
    await user.click(primary());
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const runs = onConfirm.mock.calls[0]![0].presetRuns;
    expect(runs?.map(run => run.presetId)).toEqual(['site', 'market']);
    expect(runs?.[1]?.settings.includeExportListCsv).toBe(true);
  });

  it('deleting down to one preset removes the checklist and exports once, without presets', async () => {
    const user = userEvent.setup();
    const onConfirm = show();
    await tick(user, 'Site', 'Market', 'Third');
    expect(primary().textContent).toBe(SEVERAL.confirm(2, 3));
    await deletePreset(user, 'site', 'Site');
    expect(primary().textContent).toBe(SEVERAL.confirm(2, 2));
    await deletePreset(user, 'third', 'Third');
    expect(screen.queryByRole('button', { name: SEVERAL.open })).toBeNull();
    expect(screen.queryByRole('button', { name: SEVERAL.close })).toBeNull();
    expect(primary().textContent).toBe(COPY.confirm(2));
    await user.click(primary());
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const review = onConfirm.mock.calls[0]![0];
    expect(review.presetRuns).toBeUndefined();
    expect(review.destination).toEqual({ kind: 'downloads' });
  });
});
