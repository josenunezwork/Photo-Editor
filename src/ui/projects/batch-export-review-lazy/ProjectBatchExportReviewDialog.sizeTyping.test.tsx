// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_BATCH_EXPORT_SETTINGS, MAX_BATCH_EXPORT_SQUARE_EDGE_PX, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { clampNoticeText } from '@/ui/primitives/clampNotice';
import { DRAFT_SUBMIT_HELD_NOTICE } from '@/ui/primitives/useDraftSubmitGuard';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

function photo(index: number, width: number, height: number): LibraryDocumentRef {
  return {
    id: `photo-${index}`, title: `photo-${index}.png`, width, height, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
    product: { sku: 'SKU-01', imagePosition: index + 1 },
  };
}

const photos = [photo(0, 3000, 2000), photo(1, 1200, 1800), photo(2, 800, 600)];

beforeEach(() => {
  localStorage.clear();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

function openSquare(customLongEdgePx = 2000) {
  const onConfirm = vi.fn();
  const initialSettings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'square', customLongEdgePx };
  render(
    <ProjectBatchExportReviewDialog
      documents={photos} scope="Selected" lookStates={new Map()} onCancel={vi.fn()} onConfirm={onConfirm}
      open projectName="Catalogue" initialSettings={initialSettings}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  return { onConfirm, user: userEvent.setup({ delay: null }) };
}
const field = () => screen.getByRole<HTMLInputElement>('spinbutton', { name: COPY.squareEdgeLabel });
const exportButton = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;
const exported = (onConfirm: ReturnType<typeof vi.fn>) => onConfirm.mock.calls[0]?.[0].settings.customLongEdgePx as number;

describe('typing the project export size', () => {
  it('clears to empty, takes the typed number, and exports that number', async () => {
    const { onConfirm, user } = openSquare();
    await user.clear(field());
    expect(field().value).toBe('');
    await user.type(field(), '1500');
    expect(field().value).toBe('1500');
    await user.click(exportButton());
    expect(exported(onConfirm)).toBe(1500);
  });

  it('says so when a typed size is over the maximum, and waits for a second press', async () => {
    const { onConfirm, user } = openSquare();
    await user.clear(field());
    await user.type(field(), '21500');
    await user.click(exportButton());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(field().value).toBe(String(MAX_BATCH_EXPORT_SQUARE_EDGE_PX));
    const notice = clampNoticeText(COPY.squareEdgeLabel.split(' (')[0]!, 21_500, MAX_BATCH_EXPORT_SQUARE_EDGE_PX, 'px');
    expect(screen.getByText(notice + ' ' + DRAFT_SUBMIT_HELD_NOTICE)).toBeTruthy();
    await user.click(exportButton());
    expect(exported(onConfirm)).toBe(MAX_BATCH_EXPORT_SQUARE_EDGE_PX);
  });

  it('puts the size back and does not export when the field is empty', async () => {
    const { onConfirm, user } = openSquare();
    await user.clear(field());
    await user.click(exportButton());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(field().value).toBe('2000');
    expect(screen.getByText(DRAFT_SUBMIT_HELD_NOTICE)).toBeTruthy();
    fireEvent.click(exportButton());
    expect(exported(onConfirm)).toBe(2000);
  });

  it('shows the size it will export when a stored long edge is too long for a square', () => {
    openSquare(16_000);
    expect(field().value).toBe(String(MAX_BATCH_EXPORT_SQUARE_EDGE_PX));
  });

  it('drops the limit note when the size choice changes the number in the field', async () => {
    const { user } = openSquare();
    await user.clear(field());
    await user.type(field(), '99999');
    await user.tab();
    const note = clampNoticeText(COPY.squareEdgeLabel.split(' (')[0]!, 99_999, MAX_BATCH_EXPORT_SQUARE_EDGE_PX, 'px');
    expect(screen.getByText(note)).toBeTruthy();
    screen.getByRole('combobox', { name: COPY.longEdgeLabel }).focus();
    await user.keyboard('{ArrowDown}');
    fireEvent.keyDown(await screen.findByRole('option', { name: COPY.longEdgePresets.custom }), { key: 'Enter' });
    expect(screen.getByRole('spinbutton', { name: COPY.customLongEdgeLabel })).toBeTruthy();
    expect(screen.queryByText(note)).toBeNull();
  });
});
