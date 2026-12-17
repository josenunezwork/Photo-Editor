// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { readRecordedAutomationInventory } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { recordedReplayDraftPhotoV1 } from '@/lib/automation/recorded/useRecordedReplayDraft';
import { recordedRoleProgramsNamedV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { heldBoxStepIdsV1 } from './recordedHeldBox';

const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the corner', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'relative-box', of: 'canvas', x0: 0.5, y0: 0.5, x1: 1, y1: 1 }, status: 'decided',
} as unknown as RecordedStepV1;
const frame = { kind: 'frame' as const, width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const };
const frameStep = { id: 'f', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1;
const partBox = { ...brighten, say: 'Brighten the product', binding: { kind: 'relative-box', of: { role: 'subject' }, x0: 0, y0: 0, x1: 1, y1: 1 } } as unknown as RecordedStepV1;

function shot(size = 64) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i += 1) data.set([90, 110, 130, 255], i * 4);
  return { width: size, height: size, data };
}

const saveButton = () => screen.getByRole('button', { name: 'Save as Automation' }) as HTMLButtonElement;
const fileButton = () => screen.getByRole('button', { name: 'Save to File…' }) as HTMLButtonElement;

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

it('canvas box: Save is on, the place reads plainly, the saved edit is listed and replays only inside the box', async () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[brighten]} onClose={() => undefined} raster={null} />);
  expect(saveButton().disabled).toBe(false);
  expect(fileButton().disabled).toBe(false);
  expect(screen.queryByTestId('recorded-save-reason')).toBeNull();
  const select = screen.getByRole('combobox', { name: 'Where: ' + brighten.say });
  // rec-sheetdesign: the menu says only where; the full wording is the option's tooltip.
  expect(select.textContent).toBe('Same spot');
  act(() => { select.focus(); });
  fireEvent.keyDown(select, { key: 'Enter' });
  expect(screen.getByRole('option', { name: 'Same spot' }).getAttribute('title')).toBe('Same spot on every photo');
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });

  fireEvent.click(saveButton());
  await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved/u));
  const inventory = readRecordedAutomationInventory();
  if (inventory.status !== 'readable') throw new Error('inventory');
  expect(inventory.automations).toHaveLength(1);
  const saved = inventory.automations[0]!;
  expect(recordedRoleProgramsNamedV1(saved.name)).toHaveLength(1);

  const before = shot(64);
  const result = await recordedReplayDraftPhotoV1(saved, { photoId: 'p', name: 'p', pixels: before });
  if (!result.after) throw new Error('no after');
  let inside = 0;
  let outside = 0;
  for (let y = 0; y < 64; y += 1) for (let x = 0; x < 64; x += 1) {
    const i = (y * 64 + x) * 4;
    if (result.after.data[i] === before.data[i] && result.after.data[i + 1] === before.data[i + 1] && result.after.data[i + 2] === before.data[i + 2]) continue;
    if (x >= 32 && y >= 32) inside += 1;
    else outside += 1;
  }
  expect(inside).toBeGreaterThan(0);
  expect(outside).toBe(0);
});

it('held shape: a part box after a frame step keeps Save and Save to File off with the reason', () => {
  expect(heldBoxStepIdsV1([frameStep, partBox])).toEqual(['s1']);
  expect(heldBoxStepIdsV1([frameStep, brighten])).toEqual([]);
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[frameStep, partBox]} onClose={() => undefined} raster={null} />);
  expect(saveButton().disabled).toBe(true);
  expect(fileButton().disabled).toBe(true);
  expect(screen.getByTestId('recorded-save-reason').textContent).toBe(
    '“Brighten the product” can’t repeat yet: its place is measured on the photo before the frame step, and the frame moves it. Delete it to save.',
  );
});
