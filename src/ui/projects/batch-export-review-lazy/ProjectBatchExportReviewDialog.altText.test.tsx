// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { BATCH_EXPORT_ALT_TEXT_COPY as ALT_COPY, BATCH_EXPORT_ALT_TEXT_TOKENS } from './batchExportAltTextCopy';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

/** The kit Select is a Radix popup, so read and choose its options by their words. */
async function optionLabels(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement): Promise<string[]> {
  await user.click(trigger);
  const labels = (await screen.findAllByRole('option')).map(option => option.textContent ?? '');
  await user.keyboard('{Escape}');
  return labels;
}
async function chooseOption(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, label: string): Promise<void> {
  await user.click(trigger);
  await user.click(await screen.findByRole('option', { name: label }));
}

const photos: LibraryDocumentRef[] = Array.from({ length: 3 }, (_, index) => ({
  id: `photo-${index}`, title: `Locker ${index}`, width: 1600, height: 1200, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
  ...(index === 0 ? { product: { sku: 'LK-1', imagePosition: 1 } } : {}),
}));

beforeEach(() => {
  localStorage.clear();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

function renderDialog(initialSettings: BatchExportSettings = DEFAULT_BATCH_EXPORT_SETTINGS) {
  const onConfirm = vi.fn();
  render(
    <ProjectBatchExportReviewDialog
      documents={photos} scope="Selected" lookStates={new Map()} onCancel={vi.fn()} onConfirm={onConfirm}
      open projectName="Shop" initialSettings={initialSettings}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  return onConfirm;
}

const altField = () => screen.queryByRole<HTMLInputElement>('textbox', { name: ALT_COPY.label });
const csvBox = () => document.querySelector<HTMLInputElement>('[data-batch-export-include-csv]')!;
const exportButton = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;
const previewRows = () => within(document.querySelector('[data-batch-export-alt-text-preview]') as HTMLElement)
  .getAllByRole('listitem').map(item => item.textContent);

describe('alt text field', () => {
  it('shows only while the export list CSV is on', async () => {
    const user = userEvent.setup();
    renderDialog();
    expect(altField()).toBeNull();
    await user.click(csvBox());
    expect(altField()).not.toBeNull();
    const insert = screen.getByRole('combobox', { name: ALT_COPY.insertLabel });
    expect(await optionLabels(user, insert)).toStrictEqual([ALT_COPY.insertPrompt, ...BATCH_EXPORT_ALT_TEXT_TOKENS.map(token => ALT_COPY.tokens[token])]);
    await user.click(csvBox());
    expect(altField()).toBeNull();
  });

  it('previews the first two rows and exports the template', async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog({ ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true });
    expect(document.querySelector('[data-batch-export-alt-text-preview]')).toBeNull();
    fireEvent.change(altField()!, { target: { value: '{title} on white, {width}x{height}' } });
    expect(previewRows()).toStrictEqual(['Locker 0 on white, 1600x1200', 'Locker 1 on white, 1600x1200']);

    await chooseOption(user, screen.getByRole('combobox', { name: ALT_COPY.insertLabel }), ALT_COPY.tokens.sku);
    expect(altField()!.value).toBe('{title} on white, {width}x{height}{sku}');
    expect(previewRows()[0]).toBe('Locker 0 on white, 1600x1200LK-1');

    expect(exportButton().disabled).toBe(false);
    await user.click(exportButton());
    expect(onConfirm).toHaveBeenCalledOnce();
    const review = onConfirm.mock.calls[0]![0] as { settings: BatchExportSettings };
    expect(review.settings).toMatchObject({ includeExportListCsv: true, altTextTemplate: '{title} on white, {width}x{height}{sku}' });
  });

  it('an unknown part disables Export with the reason', () => {
    renderDialog({ ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportListCsv: true });
    fireEvent.change(altField()!, { target: { value: '{colour} box' } });
    const reason = ALT_COPY.problem({ kind: 'unknown-token', token: '{colour}' });
    expect(screen.getByRole('alert').textContent).toBe(reason);
    expect(exportButton().disabled).toBe(true);
    expect(exportButton().title).toBe(reason);
    expect(document.querySelector('[data-batch-export-alt-text-preview]')).toBeNull();

    fireEvent.change(altField()!, { target: { value: '{look} box' } });
    // Without a Look, {look} is refused with the name pattern's reason (batchExportSettings.altTextLook.test.ts).
    expect(exportButton().title).toBe(COPY.template.noLook);

    fireEvent.change(altField()!, { target: { value: '' } });
    expect(exportButton().disabled).toBe(false);
  });
});
