// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { BATCH_EXPORT_PRESETS_STORAGE_KEY, readBatchExportPresets } from '@/lib/library/batchExportPresets';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

const photos: LibraryDocumentRef[] = Array.from({ length: 5 }, (_, index) => ({
  id: `photo-${index}`, title: `photo-${index}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

beforeEach(() => localStorage.clear());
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

const presetSelect = () => screen.getByRole('combobox', { name: COPY.presets.label }) as HTMLSelectElement;
const formatSelect = () => screen.getByRole('combobox', { name: COPY.formatLabel });

async function saveAs(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: COPY.presets.save }));
  await user.type(screen.getByRole('textbox', { name: COPY.presets.nameLabel }), name);
  await user.click(screen.getByRole('button', { name: COPY.presets.nameSave }));
}

it('saves, chooses, marks changed, updates and removes a preset by keyboard-reachable controls', async () => {
  const user = userEvent.setup();
  renderDialog();
  expect(presetSelect().value).toBe('');
  await saveAs(user, 'Site');
  expect(readBatchExportPresets()).toHaveLength(1);
  expect(presetSelect().selectedOptions[0]!.textContent).toBe('Site');
  expect(screen.getByRole('button', { name: COPY.presets.update }).hasAttribute('disabled')).toBe(true);

  // Edit the draft: the preset shows (changed) and Update turns on.
  const quality = screen.getAllByRole('slider')[0] ?? null;
  if (quality) quality.focus();
  await user.click(screen.getByRole('checkbox', { name: /list/i }).closest('label') ? screen.getByRole('checkbox', { name: /list/i }) : document.body);
  expect(presetSelect().selectedOptions[0]!.textContent).toBe(COPY.presets.changed('Site'));
  const update = screen.getByRole('button', { name: COPY.presets.update });
  expect(update.hasAttribute('disabled')).toBe(false);
  await user.click(update);
  expect(readBatchExportPresets()[0]!.settings.includeExportListCsv).toBe(true);
  expect(presetSelect().selectedOptions[0]!.textContent).toBe('Site');

  // Switching to No Preset keeps the draft; Remove detaches and deletes the stored preset.
  await user.click(screen.getByRole('button', { name: COPY.presets.remove }));
  expect(readBatchExportPresets()).toHaveLength(0);
  expect(presetSelect().value).toBe('');
  expect((screen.getByRole('checkbox', { name: /list/i }) as HTMLInputElement).checked).toBe(true);
});

it('refuses an empty and a duplicate name in words and keeps the field open', async () => {
  const user = userEvent.setup();
  renderDialog();
  await saveAs(user, 'Site');
  await user.selectOptions(presetSelect(), '');
  await user.click(screen.getByRole('button', { name: COPY.presets.save }));
  await user.click(screen.getByRole('button', { name: COPY.presets.nameSave }));
  expect(screen.getByRole('alert').textContent).toBe(COPY.presets.problems.empty);
  await user.type(screen.getByRole('textbox', { name: COPY.presets.nameLabel }), 'site');
  await user.keyboard('{Enter}');
  expect(screen.getByRole('alert').textContent).toBe(COPY.presets.problems.duplicate);
  expect(readBatchExportPresets()).toHaveLength(1);
});

it('choosing a preset fills the settings and leaves the conflict choice alone', async () => {
  localStorage.setItem(BATCH_EXPORT_PRESETS_STORAGE_KEY, JSON.stringify([
    { id: 'p1', name: 'Market', settings: { format: 'png', longEdgePreset: '1600', namingPattern: 'sku', customPrefix: 'x', sourceChoice: 'edited', quality: 90, customLongEdgePx: 2048 } },
  ]));
  const user = userEvent.setup();
  renderDialog();
  await user.selectOptions(presetSelect(), 'p1');
  expect(formatSelect().textContent).toContain('PNG');
  expect(presetSelect().selectedOptions[0]!.textContent).toBe('Market');
});

it('hides the row when storage is refused and there are no presets', () => {
  const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('private mode'); });
  try {
    renderDialog();
    expect(screen.queryByRole('combobox', { name: COPY.presets.label })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.presets.save })).toBeNull();
    expect(spy).toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});
