// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  readRememberedBatchExportSettings,
  type BatchExportFormat,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { parseExportFileSizeInput } from './ExportFileSizeField';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

const photos: LibraryDocumentRef[] = Array.from({ length: 2 }, (_, index) => ({
  id: `photo-${index}`, title: `photo-${index}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function remember(format: BatchExportFormat, maxFileKb?: number) {
  localStorage.setItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify({
    ...DEFAULT_BATCH_EXPORT_SETTINGS, format, ...(maxFileKb === undefined ? {} : { maxFileKb }),
  }));
}

function renderDialog(onConfirm = vi.fn()) {
  render(
    <ProjectBatchExportReviewDialog
      documents={photos} scope="Selected" lookStates={new Map()} onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  return onConfirm;
}

const field = () => screen.queryByRole('textbox', { name: COPY.fileSize.label }) as HTMLInputElement | null;
const exportButton = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm="true"]')!;

describe('Keep each file under', () => {
  it.each(['jpeg', 'webp'] as const)('is shown for %s', (format) => {
    remember(format);
    renderDialog();
    expect(field()).not.toBeNull();
    expect(field()!.value).toBe('');
    expect(exportButton().disabled).toBe(false);
  });

  it('is hidden for PNG with one plain line why, and a stored cap does not block Export', () => {
    remember('png', 300);
    renderDialog();
    expect(field()).toBeNull();
    expect(screen.getByText(COPY.fileSize.pngNote)).toBeTruthy();
    expect(exportButton().disabled).toBe(false);
  });

  it.each(['0', '-5', '100001', 'abc', '12.5'])('refuses %s in words with Export disabled', async (text) => {
    remember('jpeg');
    renderDialog();
    const user = userEvent.setup();
    await user.type(field()!, text);
    expect(screen.getByRole('alert').textContent).toBe(COPY.fileSize.invalid);
    expect(field()!.getAttribute('aria-invalid')).toBe('true');
    expect(exportButton().disabled).toBe(true);
    await user.clear(field()!);
    expect(screen.queryByText(COPY.fileSize.invalid)).toBeNull();
    expect(exportButton().disabled).toBe(false);
  });

  it('saves the value in remembered settings on export and restores it next time', async () => {
    remember('jpeg');
    const onConfirm = renderDialog();
    const user = userEvent.setup();
    await user.type(field()!, '500');
    await user.click(exportButton());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0]![0].settings.maxFileKb).toBe(500);
    expect(readRememberedBatchExportSettings().maxFileKb).toBe(500);
    cleanup();
    renderDialog();
    expect(field()!.value).toBe('500');
  });

  it('clearing the field removes the cap', async () => {
    remember('webp', 800);
    const onConfirm = renderDialog();
    const user = userEvent.setup();
    expect(field()!.value).toBe('800');
    await user.clear(field()!);
    await user.click(exportButton());
    expect('maxFileKb' in onConfirm.mock.calls[0]![0].settings).toBe(false);
  });
});

describe('parseExportFileSizeInput', () => {
  it.each([
    ['', { ok: true, maxFileKb: undefined }],
    ['  ', { ok: true, maxFileKb: undefined }],
    ['500', { ok: true, maxFileKb: 500 }],
    ['1,500', { ok: true, maxFileKb: 1500 }],
    ['100000', { ok: true, maxFileKb: 100_000 }],
    ['0', { ok: false }],
    ['100001', { ok: false }],
    ['5e2', { ok: false }],
    ['-1', { ok: false }],
  ])('%j', (text, expected) => expect(parseExportFileSizeInput(text)).toEqual(expected));
});

describe('overCapSummary copy', () => {
  it('names the photos over the cap', () => {
    expect(COPY.fileSize.overCapSummary(['a.jpg'], 500)).toBe('1 photo is over 500 KB: “a.jpg”.');
    expect(COPY.fileSize.overCapSummary(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 1500))
      .toBe('7 photos are over 1,500 KB: “a”, “b”, “c”, “d”, “e” and 2 others.');
  });
});
