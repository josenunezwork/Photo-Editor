// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { readBatchExportPresets, writeBatchExportPresets } from '@/lib/library/batchExportPresets';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

const photos: LibraryDocumentRef[] = Array.from({ length: 5 }, (_, index) => ({
  id: `photo-${index}`, title: `photo-${index}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

beforeEach(() => {
  localStorage.clear();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

function renderDialog(onConfirm = vi.fn()) {
  render(
    <ProjectBatchExportReviewDialog
      documents={photos} scope="Selected" lookStates={new Map()} onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue"
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  return onConfirm;
}

const presetSelect = () => screen.getByRole('combobox', { name: COPY.presets.label });
const presetShown = () => presetSelect().textContent;

async function saveAs(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: COPY.presets.save }));
  await user.type(screen.getByRole('textbox', { name: COPY.presets.nameLabel }), name);
  await user.click(screen.getByRole('button', { name: COPY.presets.nameSave }));
}

it('asks before deleting a preset, and Cancel keeps it', async () => {
  const user = userEvent.setup();
  renderDialog();
  await saveAs(user, 'Site');
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteLabel('Site') }));
  expect(readBatchExportPresets()).toHaveLength(1);
  expect(screen.getByText(COPY.presets.deleteConfirmBody('Site'))).toBeTruthy();
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteCancel }));
  expect(readBatchExportPresets()).toHaveLength(1);
  expect(screen.queryByText(COPY.presets.deleteConfirmBody('Site'))).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.presets.deleteLabel('Site') }));
});

it('after confirming, deletes the stored preset, says so and moves focus to the Preset select', async () => {
  const user = userEvent.setup();
  renderDialog();
  await saveAs(user, 'Site');
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteLabel('Site') }));
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteConfirmLabel('Site') }));
  expect(readBatchExportPresets()).toHaveLength(0);
  expect(screen.getByRole('status').textContent).toBe(COPY.presets.deleted('Site'));
  expect(document.activeElement).toBe(presetSelect());
  expect(presetShown()).toBe(COPY.presets.none);
});

it('shows Update only for a changed preset, and writes only when it is clicked', async () => {
  const user = userEvent.setup();
  renderDialog();
  await saveAs(user, 'Site');
  const update = () => screen.queryByRole('button', { name: COPY.presets.updateLabel('Site') });
  expect(update()).toBeNull();
  const before = JSON.stringify(readBatchExportPresets());
  await user.click(screen.getByRole('checkbox', { name: /list/i }));
  expect(update()).not.toBeNull();
  expect(JSON.stringify(readBatchExportPresets())).toBe(before);
  await user.click(update()!);
  expect(JSON.stringify(readBatchExportPresets())).not.toBe(before);
  expect(update()).toBeNull();
});

it('does not carry an open delete confirm over to a preset saved afterwards', async () => {
  const user = userEvent.setup();
  renderDialog();
  await saveAs(user, 'A');
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteLabel('A') }));
  expect(screen.getByText(COPY.presets.deleteConfirmBody('A'))).toBeTruthy();
  await saveAs(user, 'B');
  expect(screen.queryByText(COPY.presets.deleteConfirmBody('B'))).toBeNull();
  expect(screen.queryByText(COPY.presets.deleteConfirmBody('A'))).toBeNull();
  expect(readBatchExportPresets()).toHaveLength(2);
  expect(screen.getByRole('button', { name: COPY.presets.deleteLabel('B') })).toBeTruthy();
});

it('keeps a preset another window saved while this one was open', async () => {
  const user = userEvent.setup();
  renderDialog();
  await saveAs(user, 'Site');
  const [site] = readBatchExportPresets();
  writeBatchExportPresets([site!, { ...site!, id: 'other-window', name: 'Shop' }]);
  await saveAs(user, 'Print');
  expect(readBatchExportPresets().map(preset => preset.name)).toEqual(['Site', 'Shop', 'Print']);
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteLabel('Print') }));
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteConfirmLabel('Print') }));
  expect(readBatchExportPresets().map(preset => preset.name)).toEqual(['Site', 'Shop']);
});
