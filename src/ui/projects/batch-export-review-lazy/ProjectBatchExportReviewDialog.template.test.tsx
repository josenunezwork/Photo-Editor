// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { planConfiguredBatchExportNames, type BatchExportResume } from '@/lib/library/batchExportNamePlanner';
import { readBatchExportPresets } from '@/lib/library/batchExportPresets';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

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

const photos: LibraryDocumentRef[] = Array.from({ length: 5 }, (_, index) => ({
  id: `photo-${index}`, title: `photo-${index}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
  ...(index < 3 ? { product: { sku: 'SKU-9', imagePosition: index + 1 } } : {}),
}));

beforeEach(() => {
  localStorage.clear();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

function renderDialog(extra: { initialSettings?: BatchExportSettings; resume?: BatchExportResume; documents?: LibraryDocumentRef[] } = {}) {
  const onConfirm = vi.fn();
  render(
    <ProjectBatchExportReviewDialog
      documents={extra.documents ?? photos} scope="Selected" lookStates={new Map()} onCancel={vi.fn()} onConfirm={onConfirm}
      open projectName="Catalogue" initialSettings={extra.initialSettings} resume={extra.resume}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  return onConfirm;
}

async function chooseCustom(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('combobox', { name: COPY.namingLabel }));
  await user.click(await screen.findByRole('option', { name: COPY.namingPatterns.template }));
}

const templateField = () => screen.getByRole<HTMLInputElement>('textbox', { name: COPY.template.label });
const firstNames = () => within(document.querySelector('[data-batch-export-template-names]') as HTMLElement)
  .getAllByRole('listitem').map(item => item.textContent);
const exportButton = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;

describe('custom name template', () => {
  it('shows nothing new for the six patterns', () => {
    renderDialog();
    expect(screen.queryByRole('textbox', { name: COPY.template.label })).toBeNull();
    expect(screen.queryByRole('combobox', { name: COPY.template.insertLabel })).toBeNull();
    expect(document.querySelector('[data-batch-export-preview]')).not.toBeNull();
  });

  it('Custom shows one field, an Insert menu in words and the first three names live', async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();
    await chooseCustom(user);
    expect(templateField().value).toBe(COPY.template.defaultText);
    expect(firstNames()).toStrictEqual(['photo-0-001.jpg', 'photo-1-002.jpg', 'photo-2-003.jpg']);
    expect(document.querySelector('[data-batch-export-preview]')).toBeNull();

    const insert = screen.getByRole('combobox', { name: COPY.template.insertLabel });
    expect(await optionLabels(user, insert))
      .toStrictEqual([COPY.template.insertPrompt, ...Object.values(COPY.template.tokens)]);

    await user.clear(templateField());
    await chooseOption(user, insert, COPY.template.tokens.sku);
    expect(templateField().value).toBe('{sku}');
    await user.type(templateField(), '-{{seq:2}-1600', { initialSelectionStart: 5, initialSelectionEnd: 5 });
    expect(templateField().value).toBe('{sku}-{seq:2}-1600');
    expect(firstNames()).toStrictEqual(['SKU-9-01-1600.jpg', 'SKU-9-02-1600.jpg', 'SKU-9-03-1600.jpg']);

    await user.click(exportButton());
    expect(onConfirm).toHaveBeenCalledOnce();
    const review = onConfirm.mock.calls[0]![0] as { settings: BatchExportSettings; names: { fileName: string }[] };
    expect(review.settings).toMatchObject({ namingPattern: 'template', nameTemplate: '{sku}-{seq:2}-1600' });
    expect(review.names.map(entry => entry.fileName)).toStrictEqual([
      'SKU-9-01-1600.jpg', 'SKU-9-02-1600.jpg', 'SKU-9-03-1600.jpg', 'photo-3-04-1600.jpg', 'photo-4-05-1600.jpg',
    ]);
  });

  it('an invalid template shows its reason and disables Export with it', async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();
    await chooseCustom(user);
    await user.clear(templateField());
    await user.type(templateField(), '{{colour}');
    const reason = COPY.template.problem({ kind: 'unknown-token', token: '{colour}' });
    expect(screen.getByRole('alert').textContent).toBe(reason);
    expect(exportButton().disabled).toBe(true);
    expect(exportButton().title).toBe(reason);
    expect(document.getElementById(exportButton().getAttribute('aria-describedby')!)?.textContent).toBe(reason);
    expect(document.querySelector('[data-batch-export-template-names]')).toBeNull();
    await user.clear(templateField());
    expect(screen.getByRole('alert').textContent).toBe(COPY.template.problem({ kind: 'empty' }));
    await user.click(exportButton());
    expect(onConfirm).not.toHaveBeenCalled();
    await user.type(templateField(), 'x');
    expect(exportButton().disabled).toBe(false);
    expect(exportButton().title).toBe('');
  });

  it('says when every photo gets the same name and shows the numbers', async () => {
    const user = userEvent.setup();
    renderDialog();
    await chooseCustom(user);
    await user.clear(templateField());
    await user.type(templateField(), 'shop');
    expect(screen.getByText(COPY.template.sameName)).toBeTruthy();
    expect(firstNames()).toStrictEqual(['shop.jpg', 'shop (2).jpg', 'shop (3).jpg']);
  });

  it('a preset carries the template', async () => {
    const user = userEvent.setup();
    renderDialog();
    await chooseCustom(user);
    await user.clear(templateField());
    await user.type(templateField(), '{{sku}_{{seq}');
    await user.click(screen.getByRole('button', { name: COPY.presets.save }));
    await user.type(screen.getByRole('textbox', { name: COPY.presets.nameLabel }), 'Sheet');
    await user.click(screen.getByRole('button', { name: COPY.presets.nameSave }));
    expect(readBatchExportPresets()[0]!.settings).toMatchObject({ namingPattern: 'template', nameTemplate: '{sku}_{seq}' });
    cleanup();
    renderDialog();
    await chooseOption(user, screen.getByRole('combobox', { name: COPY.presets.label }), readBatchExportPresets()[0]!.name);
    expect(templateField().value).toBe('{sku}_{seq}');
    expect(firstNames()).toStrictEqual(['SKU-9_001.jpg', 'SKU-9_002.jpg', 'SKU-9_003.jpg']);
  });

  it('a resumed export keeps its names until the template changes', async () => {
    const user = userEvent.setup();
    const settings: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate: 'p{seq}' };
    const names = planConfiguredBatchExportNames(photos, 'Catalogue', settings);
    const onConfirm = renderDialog({ documents: photos.slice(3), resume: { destination: 'zip', settings, names } });
    expect(firstNames()).toStrictEqual(['p004.jpg', 'p005.jpg']);
    await user.type(templateField(), 'x');
    expect(firstNames()).toStrictEqual(['p001x.jpg', 'p002x.jpg']);
    await user.click(exportButton());
    const review = onConfirm.mock.calls[0]![0] as { names: { fileName: string }[] };
    expect(review.names.map(entry => entry.fileName)).toStrictEqual(['p001x.jpg', 'p002x.jpg']);
  });
});
