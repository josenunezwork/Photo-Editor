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
import { placeChoiceLabelV1 as describeRecordedBindingV1 } from './recordedSheetModel';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { RECORDED_CHECK_COPY, recordedCheckSuggestionsV1, recordedCheckViewV1, stepBindingChoicesV1, withStepBindingV1 } from './recordedSheetModel';

function steps(): readonly RecordedStepV1[] {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  return parsed.automation.steps;
}

beforeEach(() => { calls.compile.length = 0; calls.answer = null; });
afterEach(cleanup);

it('the check view asks about decided steps with more than one place, offering exactly the sheet choices', () => {
  const all = steps();
  expect(all.every((step) => step.status !== 'needs-decision')).toBe(true);
  const view = recordedCheckViewV1(all);
  const checked = view.filter((step) => step.status === 'needs-decision');
  expect(checked.length).toBeGreaterThan(0);
  for (const step of checked) {
    const original = all.find((entry) => entry.id === step.id)!;
    expect(step.candidates).toEqual(stepBindingChoicesV1(original));
    expect(step.binding).toEqual(original.binding);
  }
  for (const step of view.filter((entry) => entry.status !== 'needs-decision')) {
    expect(stepBindingChoicesV1(step).length).toBeLessThan(2);
  }
});

it('the real packer and parser take the check view (the lib needs no change)', async () => {
  const view = recordedCheckViewV1(steps());
  const packed = await packRecordedCompileRequestV1(view, new Map());
  if (!packed.ok) throw new Error('pack refused');
  const ref = packed.packet.steps.find((entry) => entry.status === 'needs-decision')!;
  const base = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!base.ok) throw new Error('fixture');
  const parsed = parseRecordedCompileAnswerV1({ answers: [{ stepId: ref.packetId, choice: 1 }] }, packed.packet, { ...base.automation, steps: view });
  expect(parsed?.answer.answers).toEqual([{ stepId: ref.stepId, choice: 1 }]);
  const suggestions = recordedCheckSuggestionsV1(steps(), parsed!.answer);
  expect(suggestions).toHaveLength(1);
  expect(suggestions[0]!.binding).toEqual(stepBindingChoicesV1(steps().find((step) => step.id === ref.stepId)!)[1]);
  expect(recordedCheckSuggestionsV1(steps(), { answers: [{ stepId: ref.stepId, choice: 0 }] })).toEqual([]);
});

it('no card and no compile before the check link is clicked; the click opens the same consent card', async () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps()} onClose={() => undefined} raster={null} />);
  expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: RECORDED_CHECK_COPY.open }));
  const send = await screen.findByRole('button', { name: 'Send' });
  expect(screen.getByText(/What is sent/u)).toBeTruthy();
  expect(calls.compile).toHaveLength(0);
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
});

it('suggestions change nothing until Use this is clicked', async () => {
  const all = steps();
  const target = recordedCheckViewV1(all).find((step) => step.status === 'needs-decision')!;
  const suggested = stepBindingChoicesV1(all.find((step) => step.id === target.id)!)[1]!;
  calls.answer = { answers: [{ stepId: target.id, choice: 1 }] };
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={all} onClose={() => undefined} raster={null} />);
  fireEvent.click(screen.getByRole('button', { name: RECORDED_CHECK_COPY.open }));
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(calls.compile).toHaveLength(1));
  expect(calls.compile[0]!.automation.steps.find((step) => step.id === target.id)?.status).toBe('needs-decision');
  const use = await screen.findByRole('button', { name: RECORDED_CHECK_COPY.use + ': ' + target.say });
  const select = screen.getByRole('combobox', { name: 'Where: ' + target.say }) as HTMLSelectElement;
  expect(select.options[0]!.text).toBe(describeRecordedBindingV1(target.binding));
  expect(screen.getByText(new RegExp(describeRecordedBindingV1(suggested).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'), { selector: 'span' })).toBeTruthy();
  fireEvent.click(use);
  // rec-sheetflow F6: a role-layer step's title follows its new place.
  const moved = withStepBindingV1(all, target.id, suggested).find((step) => step.id === target.id)!;
  await waitFor(() => expect((screen.getByRole('combobox', { name: 'Where: ' + moved.say }) as HTMLSelectElement).options[0]!.text)
    .toBe(describeRecordedBindingV1(suggested)));
  expect(screen.queryByRole('button', { name: RECORDED_CHECK_COPY.use + ': ' + moved.say })).toBeNull();
});

it('Ignore drops the suggestion and leaves the step as it was', async () => {
  const all = steps();
  const target = recordedCheckViewV1(all).find((step) => step.status === 'needs-decision')!;
  calls.answer = { answers: [{ stepId: target.id, choice: 1 }] };
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={all} onClose={() => undefined} raster={null} />);
  fireEvent.click(screen.getByRole('button', { name: RECORDED_CHECK_COPY.open }));
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  fireEvent.click(await screen.findByRole('button', { name: RECORDED_CHECK_COPY.ignore + ': ' + target.say }));
  expect(screen.queryByRole('button', { name: RECORDED_CHECK_COPY.use + ': ' + target.say })).toBeNull();
  expect((screen.getByRole('combobox', { name: 'Where: ' + target.say }) as HTMLSelectElement).options[0]!.text).toBe(describeRecordedBindingV1(target.binding));
});
