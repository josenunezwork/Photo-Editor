// @vitest-environment jsdom
// rec-askone fix round 3 (orchestrator decision): the guide guard fails closed. A phrase with a forbidding word anywhere
// and a named part holds back every place that takes in, or may take in, a protected part, and the whole photo always;
// a place wholly outside every named part goes through. Mocks only; no provider is called.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { RecordedBindingV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

const state = { answer: null as unknown };
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [{ id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' }],
}));
vi.mock('@/lib/automation/provider/recordedBrowserProviderTurn', () => ({ recordedWebSourcesV1: async () => [], recordedWebAiV1: () => null }));
vi.mock('@/lib/automation/recorded/recordedContextPacket', async (original) => ({
  ...(await original<object>()),
  packRecordedCompileRequestV1: async (steps: readonly { status: string }[]) => ({ ok: true, packet: { n: steps.filter((s) => s.status === 'needs-decision').length } }),
  recordedCompilePromptV1: (packet: { n: number }) => 'PROMPT-' + String(packet.n),
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: () => ({}),
  compileUndecidedStepsWithModelV1: async () => ({ status: 'answered', turns: 1, cacheKey: 'k', answer: state.answer, constraints: [] }),
}));

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { RECORDED_CHECK_COPY, RECORDED_SHEET_COPY, recordedDecidedWithinGuideV1, recordedGuideConflictV1 } from './recordedSheetModel';

const BACKDROP: RecordedBindingV1 = { kind: 'role', where: { role: 'backdrop' } };
const SUBJECT: RecordedBindingV1 = { kind: 'role', where: { role: 'subject' } };
const WHOLE: RecordedBindingV1 = { kind: 'role', where: { role: 'full-frame' } };
const FIND: RecordedBindingV1 = { kind: 'role', where: { kind: 'find', noun: 'cap', count: 'one' } } as unknown as RecordedBindingV1;

function brighten(status: 'decided' | 'needs-decision' = 'needs-decision', candidates: readonly RecordedBindingV1[] = [BACKDROP, WHOLE]): RecordedStepV1 {
  return {
    id: 'b1', say: 'Brighten the background', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id: 'b1', kind: 'adjust', intent: 'Recorded brightness', where: { role: 'backdrop' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
    binding: structuredClone(candidates[0]!), candidates: structuredClone(candidates) as RecordedBindingV1[], status,
  } as unknown as RecordedStepV1;
}
const FILL_BACKDROP = {
  id: 'f1', say: 'Fill on the background', from: { historyIndex: 1, producer: 'operator-paint-trace' }, kind: 'role-layer',
  literal: { id: 'f1', kind: 'fill', intent: 'Recorded fill', where: { role: 'backdrop' }, color: [255, 255, 255] },
  binding: structuredClone(BACKDROP), status: 'decided',
} as unknown as RecordedStepV1;

beforeEach(() => { state.answer = null; });
afterEach(cleanup);
Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });

const step = brighten();
const steps = [step, FILL_BACKDROP];

const PRODUCT_GUARDS = [
  // review-2 agy-carbon finding 1
  'Match brightness across the set without touching the product',
  'Keep consistent lighting except on the product',
  'Keep the logo without touching the product',
  'Skip photos with people without touching the product',
  'Make it 1500 px square without touching the product',
  'Skip photos with people — never touch the product',
  'Make it 1500 px square - never the product',
  'Match brightness on only the backdrop',
  'Brighten only the white background',
  // review-2 opus (reviewOpusR2b)
  'Skip photos with people, never touch the product',
  'Skip photos with people and never touch the product',
  'Make it 1500 px square, never the product',
  'Never the product',
  'Only brighten the backdrop, never the product',
];

it.each(PRODUCT_GUARDS)('"%s": the whole photo, the product and a found object are held back', (guide) => {
  for (const binding of [WHOLE, SUBJECT, FIND]) expect(recordedGuideConflictV1(step, binding, guide, [], steps), JSON.stringify(binding)).not.toBeNull();
  const after = [{ ...step, status: 'decided', binding: structuredClone(WHOLE) } as RecordedStepV1];
  const kept = recordedDecidedWithinGuideV1([step], after, guide, []);
  expect(kept.withheld).toHaveLength(1);
  expect(kept.steps[0]!.status).toBe('needs-decision');
});

it.each([
  'Only products, one per photo',
  'Only brighten the backdrop, never the product',
  'Never the product',
  'Skip photos with people, never touch the product',
])('"%s": a place wholly on the backdrop goes through', (guide) => {
  expect(recordedGuideConflictV1(step, BACKDROP, guide, [], steps)).toBeNull();
});

it('a guide with no forbidding word guards nothing', () => {
  expect(recordedGuideConflictV1(step, WHOLE, 'Make the product brighter', [], steps)).toBeNull();
  expect(recordedGuideConflictV1(step, WHOLE, 'Skip photos with people', [], steps)).toBeNull();
});

it('decide mode: a held-back place is never announced as decided', async () => {
  state.answer = { answers: [{ stepId: 'b1', choice: 1 }] };
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[brighten()]} onClose={() => undefined} raster={null} />);
  fireEvent.change(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder), { target: { value: 'Skip photos with people — never touch the product' } });
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await screen.findByText(RECORDED_CHECK_COPY.againstGuide);
  const lines = [...document.querySelectorAll('[role="status"]')].map((node) => node.textContent ?? '').join(' | ');
  expect(lines).not.toMatch(/The model decided/u);
  expect(lines).toMatch(/goes against your guide/u);
  expect(document.querySelector('[data-step-status="needs-decision"]')).not.toBeNull();
});
