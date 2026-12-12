// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

const calls: { compile: { automation: { steps: RecordedStepV1[] } }[]; answer: unknown } = { compile: [], answer: null };
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [{ id: 'claude', kind: 'cli', label: 'CLI', billing: 'own-account', availability: 'offered' }],
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: () => ({}),
  compileUndecidedStepsWithModelV1: async (input: { automation: { steps: RecordedStepV1[] } }) => {
    calls.compile.push(input);
    return { status: 'answered', turns: 1, cacheKey: 'k', answer: calls.answer, constraints: [] };
  },
}));

import { packRecordedCompileRequestV1 } from '@/lib/automation/recorded/recordedContextPacket';
import { parseRecordedCompileAnswerV1 } from '@/lib/automation/recorded/recordedModelCompile';
import { describeRecordedBindingV1 } from '@/lib/automation/recorded/recordedAutomationCopy';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { RECORDED_CHECK_COPY, recordedCheckSuggestionsV1, recordedCheckViewV1, stepBindingChoicesV1 } from './recordedSheetModel';

function steps(): readonly RecordedStepV1[] {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  return parsed.automation.steps;
}

beforeEach(() => { calls.compile.length = 0; calls.answer = null; });
afterEach(cleanup);


it('save after choice: after Use this, the automation can still be saved', async () => {
  const all = steps();
  const target = recordedCheckViewV1(all).find((step) => step.status === 'needs-decision')!;
  calls.answer = { answers: [{ stepId: target.id, choice: 1 }] };
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={all} onClose={() => undefined} raster={null} />);
  fireEvent.click(screen.getByRole('button', { name: RECORDED_CHECK_COPY.open }));
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  fireEvent.click(await screen.findByRole('button', { name: RECORDED_CHECK_COPY.use + ': ' + target.say }));
  await waitFor(() => expect(screen.queryByRole('button', { name: RECORDED_CHECK_COPY.use + ': ' + target.say })).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Save as Automation' }));
  await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved|could not be saved|could not be read|no room|did not finish/u));
  expect(document.body.textContent!.match(/Automation saved|This automation could not be saved because part of it is not valid\.|could not be read|no room|did not finish/u)![0]).toBe('Automation saved');
});

it('save after choice: picking the same place from the menu (no model), then saving', async () => {
  const all = steps();
  const target = recordedCheckViewV1(all).find((step) => step.status === 'needs-decision')!;
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={all} onClose={() => undefined} raster={null} />);
  const select = screen.getByRole('combobox', { name: 'Where: ' + target.say }) as HTMLSelectElement;
  fireEvent.change(select, { target: { value: select.options[1]!.value } });
  fireEvent.click(screen.getByRole('button', { name: 'Save as Automation' }));
  await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved|could not be saved|could not be read|no room|did not finish/u));
  expect(document.body.textContent!.match(/Automation saved|This automation could not be saved because part of it is not valid\.|could not be read|no room|did not finish/u)![0]).toBe('Automation saved');
});

it('save baseline: saving untouched works in this harness', async () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps()} onClose={() => undefined} raster={null} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save as Automation' }));
  await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved|could not be saved|could not be read|no room|did not finish/u));
  expect(document.body.textContent).toContain('Automation saved');
});
