// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { recordedBatchRouteV1 } from '@/lib/automation/recorded/recordedBatch';
import { compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';
import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { readRecordedAutomationInventory } from '@/lib/automation/recorded/recordedAutomationStorage';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { fixedPlaceStepIdsV1 } from './recordedSheetModel';

const PICK = 'Pick where this goes on other photos — a part of the photo or the whole photo — to save.';

function fixedStep(): RecordedStepV1 {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  const brighten = parsed.automation.steps.find((step) => step.id === 'brighten')!;
  return {
    ...brighten,
    binding: { kind: 'relative-box', of: 'canvas', x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 },
    candidates: [{ kind: 'role', where: { role: 'full-frame' } }],
    status: 'decided',
  } as RecordedStepV1;
}

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

it('fixed place: only role-layer steps at a fixed place block saving', () => {
  const step = fixedStep();
  expect(fixedPlaceStepIdsV1([step])).toEqual(['brighten']);
  const doc = { id: 'text', say: 'Text', kind: 'document', from: step.from, literal: { type: 'add-text-layer', text: { content: 'A', align: 'center', fontSize: 48 } }, binding: step.binding, status: 'decided' } as unknown as RecordedStepV1;
  expect(fixedPlaceStepIdsV1([doc])).toEqual([]);
});

it('fixed place: Save is disabled with a plain line; choosing the whole photo enables it and the saved automation repeats', async () => {
  const step = fixedStep();
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[step]} onClose={() => undefined} raster={null} />);
  const save = screen.getByRole('button', { name: 'Save as Automation' }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  expect(screen.getByText(PICK)).toBeTruthy();

  const select = screen.getByRole('combobox', { name: 'Where: ' + step.say }) as HTMLSelectElement;
  fireEvent.change(select, { target: { value: '1' } });
  await waitFor(() => expect((screen.getByRole('button', { name: 'Save as Automation' }) as HTMLButtonElement).disabled).toBe(false));
  expect(screen.queryByText(PICK)).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Save as Automation' }));
  await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved/u));
  const inventory = readRecordedAutomationInventory();
  if (inventory.status !== 'readable') throw new Error('inventory');
  expect(inventory.automations).toHaveLength(1);
  expect(recordedBatchRouteV1(compileRecordedV1(inventory.automations[0]!))).toBe('role-method');
});

it('fixed place: Save to File… is disabled like Save; choosing the whole photo enables it', async () => {
  const step = fixedStep();
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[step]} onClose={() => undefined} raster={null} />);
  const toFile = () => screen.getByRole('button', { name: 'Save to File…' }) as HTMLButtonElement;
  expect(toFile().disabled).toBe(true);
  expect(screen.getByText(PICK)).toBeTruthy();

  fireEvent.change(screen.getByRole('combobox', { name: 'Where: ' + step.say }), { target: { value: '1' } });
  await waitFor(() => expect(toFile().disabled).toBe(false));
  expect(screen.queryByText(PICK)).toBeNull();
});
