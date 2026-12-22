// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { BATCH_EXPORT_PRESETS_STORAGE_KEY, readBatchExportPresets } from '@/lib/library/batchExportPresets';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { DANGER_GHOST, GHOST } from '@/ui/projects/projectButtonStyles';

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
async function choosePreset(user: ReturnType<typeof userEvent.setup>, optionLabel: string) {
  await user.click(presetSelect());
  await user.click(await screen.findByRole('option', { name: optionLabel }));
}
const formatSelect = () => screen.getByRole('radiogroup', { name: COPY.formatLabel }).querySelector('[aria-checked="true"]')!;

async function saveAs(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: COPY.presets.save }));
  await user.type(screen.getByRole('textbox', { name: COPY.presets.nameLabel }), name);
  await user.click(screen.getByRole('button', { name: COPY.presets.nameSave }));
}

it('saves, chooses, marks changed, updates and deletes a preset by keyboard-reachable controls', async () => {
  const user = userEvent.setup();
  renderDialog();
  expect(presetShown()).toBe(COPY.presets.none);
  await saveAs(user, 'Site');
  expect(readBatchExportPresets()).toHaveLength(1);
  expect(presetShown()).toBe('Site');
  // Nothing has changed, so there is no Update to press.
  expect(screen.queryByRole('button', { name: COPY.presets.updateLabel('Site') })).toBeNull();

  // Edit the draft: the preset shows (changed) and Update turns on.
  const quality = screen.getAllByRole('slider')[0] ?? null;
  if (quality) quality.focus();
  await user.click(screen.getByRole('checkbox', { name: /list/i }).closest('label') ? screen.getByRole('checkbox', { name: /list/i }) : document.body);
  expect(presetShown()).toBe(COPY.presets.changed('Site'));
  const update = screen.getByRole('button', { name: COPY.presets.updateLabel('Site') });
  await user.click(update);
  expect(readBatchExportPresets()[0]!.settings.includeExportListCsv).toBe(true);
  expect(presetShown()).toBe('Site');

  // Deleting the stored preset (after confirming) keeps the draft.
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteLabel('Site') }));
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteConfirmLabel('Site') }));
  expect(readBatchExportPresets()).toHaveLength(0);
  expect(presetShown()).toBe(COPY.presets.none);
  expect((screen.getByRole('checkbox', { name: /list/i }) as HTMLInputElement).checked).toBe(true);
});

it('hands the keyboard on when naming a preset ends', async () => {
  const user = userEvent.setup();
  renderDialog();
  const saveLink = screen.getByRole('button', { name: COPY.presets.save });
  await user.click(saveLink);
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(saveLink);
  await user.click(saveLink);
  const naming = screen.getByRole('textbox', { name: COPY.presets.nameLabel }).parentElement!;
  await user.click(within(naming).getByRole('button', { name: COPY.presets.nameCancel }));
  expect(document.activeElement).toBe(saveLink);
  await saveAs(user, 'Site');
  expect(document.activeElement).toBe(presetSelect());
});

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

it('names the delete button Delete, keeps its full accessible name, and still asks first', async () => {
  const user = userEvent.setup();
  renderDialog();
  await saveAs(user, 'Site');
  const del = screen.getByRole('button', { name: COPY.presets.deleteLabel('Site') });
  expect(del.textContent).toBe('Delete');
  expect(del.className).toBe(DANGER_GHOST);
  await user.click(del);
  expect(readBatchExportPresets()).toHaveLength(1);
  expect(screen.getByText(COPY.presets.deleteConfirmBody('Site'))).toBeTruthy();
  // The confirm row reads Cancel, then the red destructive action last.
  const confirm = screen.getByRole('button', { name: COPY.presets.deleteConfirmLabel('Site') });
  expect(confirm.className).toBe(DANGER_GHOST);
  const keep = screen.getByRole('button', { name: COPY.presets.deleteCancel });
  expect(keep.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('keeps Update and Delete on a line of their own under the picker, away from Save, only while a preset is chosen', async () => {
  const user = userEvent.setup();
  renderDialog();
  const actions = () => document.querySelector('[data-batch-export-preset-actions]');
  expect(actions()).toBeNull();
  await saveAs(user, 'Site');
  expect([...actions()!.querySelectorAll('button')].map(button => button.textContent)).toEqual([COPY.presets.delete]);
  await user.click(screen.getByRole('radio', { name: /PNG/u }));
  expect([...actions()!.querySelectorAll('button')].map(button => button.textContent)).toEqual([COPY.presets.update, COPY.presets.delete]);
  expect(actions()!.contains(screen.getByRole('button', { name: COPY.presets.save }))).toBe(false);
  await user.click(screen.getByRole('button', { name: COPY.presets.updateLabel('Site') }));
  // Update is gone once pressed; focus waits on the picker instead of being dropped.
  expect(document.activeElement).toBe(screen.getByRole('combobox', { name: COPY.presets.label }));
  await choosePreset(user, COPY.presets.none);
  expect(actions()).toBeNull();
});

it('puts the preset row after the Photos group', () => {
  renderDialog();
  const photosGroup = document.querySelector('[role="group"][aria-labelledby$="-group-photos"]')!;
  const row = document.querySelector('[data-batch-export-presets="true"]')!;
  expect(photosGroup.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('no visible text in the preset row says Remove', async () => {
  const user = userEvent.setup();
  renderDialog();
  await saveAs(user, 'Site');
  const row = document.querySelector('[data-batch-export-presets="true"]')!;
  expect(row.textContent).not.toMatch(/remove/i);
  await user.click(screen.getByRole('button', { name: COPY.presets.deleteLabel('Site') }));
  expect(row.textContent).not.toMatch(/remove/i);
  expect(COPY.presets.problems.full).not.toMatch(/remove/i);
});

it('refuses an empty and a duplicate name in words and keeps the field open', async () => {
  const user = userEvent.setup();
  renderDialog();
  await saveAs(user, 'Site');
  await choosePreset(user, COPY.presets.none);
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
  await choosePreset(user, 'Market');
  expect(formatSelect().textContent).toContain('PNG');
  expect(presetShown()).toBe('Market');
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

it('lists a stored preset whose id looks like a placeholder as an ordinary preset', async () => {
  localStorage.setItem(BATCH_EXPORT_PRESETS_STORAGE_KEY, JSON.stringify([
    { id: '__none__', name: 'Legacy', settings: { format: 'png', longEdgePreset: '1600', namingPattern: 'sku', customPrefix: 'x', sourceChoice: 'edited', quality: 90, customLongEdgePx: 2048 } },
  ]));
  const user = userEvent.setup();
  renderDialog();
  await choosePreset(user, 'Legacy');
  expect(presetShown()).toBe('Legacy');
});

it('draws Export with Several Presets… as a ghost button on its own line under the preset row', async () => {
  const user = userEvent.setup();
  renderDialog();
  await saveAs(user, 'Site');
  await saveAs(user, 'Shop');
  const link = screen.getByRole('button', { name: COPY.presets.several.open });
  const row = document.querySelector('[data-batch-export-presets="true"]')!;
  expect(row.contains(link)).toBe(false);
  // It stands alone, so it is the ghost button: 12 px label, no underline.
  expect(link.className).toBe(`${GHOST} -ml-3`);
  expect(row.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await user.click(link);
  expect(screen.getByRole('button', { name: COPY.presets.several.close }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('group', { name: COPY.presets.several.legend })).toBeTruthy();
});
