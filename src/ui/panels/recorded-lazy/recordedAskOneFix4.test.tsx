// @vitest-environment jsdom
// rec-askone fix round 4 (review-r3 opus finding 1): the guard reads the guide text the person sees, so removing a chip never drops a guard.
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
import { RECORDED_CHECK_COPY, RECORDED_SHEET_COPY } from './recordedSheetModel';

const BACKDROP: RecordedBindingV1 = { kind: 'role', where: { role: 'backdrop' } };
const WHOLE: RecordedBindingV1 = { kind: 'role', where: { role: 'full-frame' } };

function brighten(status: 'decided' | 'needs-decision' = 'needs-decision', candidates: readonly RecordedBindingV1[] = [BACKDROP, WHOLE]): RecordedStepV1 {
  return {
    id: 'b1', say: 'Brighten the background', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id: 'b1', kind: 'adjust', intent: 'Recorded brightness', where: { role: 'backdrop' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
    binding: structuredClone(candidates[0]!), candidates: structuredClone(candidates) as RecordedBindingV1[], status,
  } as unknown as RecordedStepV1;
}

beforeEach(() => { state.answer = null; });
afterEach(cleanup);
Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });


const two = () => {
  const a = brighten();
  const b = { ...brighten(), id: 'b2', say: 'Darken the background', literal: { ...(brighten() as unknown as { literal: object }).literal, id: 'b2' } } as unknown as RecordedStepV1;
  return [a, b];
};
async function sendDecide(guide: string, steps: RecordedStepV1[]) {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps} onClose={() => undefined} raster={null} />);
  fireEvent.change(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder), { target: { value: guide } });
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
}
it('all held back -> card never says decided', async () => {
  state.answer = { answers: [{ stepId: 'b1', choice: 1 }, { stepId: 'b2', choice: 1 }] };
  await sendDecide('Only brighten the backdrop, never the product', two());
  await screen.findAllByText(RECORDED_CHECK_COPY.againstGuide);
  await waitFor(() => expect(document.body.textContent).toMatch(/against your guide\. Check below/u));
  console.info('[rec-askone r4] all-held: ' + (document.body.textContent!.match(/The model[^.]*\.[^.]*\./gu) ?? []).join(' | '));
  expect(document.body.textContent).not.toMatch(/model decided/iu);
  expect(document.querySelectorAll('[data-step-status="needs-decision"]').length).toBe(2);
});
it('one held, one applied -> decided 1, held 1', async () => {
  state.answer = { answers: [{ stepId: 'b1', choice: 1 }, { stepId: 'b2', choice: 0 }] };
  await sendDecide('Only brighten the backdrop, never the product', two());
  await waitFor(() => expect(document.body.textContent).toMatch(/against your guide\. Check below/u));
  console.info('[rec-askone r4] mixed: ' + (document.body.textContent!.match(/The model decided[^]*?Use this\./gu) ?? []).join(' | '));
  expect(document.body.textContent).toMatch(/The model decided 1 step\./u);
  expect(document.body.textContent).not.toMatch(/decided 2/u);
});
it('removing the understood chip of a mixed phrase keeps the product guard', async () => {
  state.answer = { answers: [{ stepId: 'b1', choice: 1 }] };
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[brighten()]} onClose={() => undefined} raster={null} />);
  fireEvent.change(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder), { target: { value: 'Skip photos with people, never touch the product' } });
  const removes = screen.queryAllByRole('button', { name: new RegExp('^' + RECORDED_SHEET_COPY.removeRule, 'u') });
  console.info('[rec-askone r4] remove buttons: ' + removes.length);
  expect(removes.length).toBeGreaterThan(0);
  fireEvent.click(removes[0]!);
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(document.body.textContent).toMatch(/model/iu));
  await new Promise((r) => setTimeout(r, 50));
  const where = screen.getByRole('combobox', { name: 'Where: Brighten the background' }) as HTMLSelectElement;
  console.info('[rec-askone r4] after removal: selected=' + where.options[where.selectedIndex]!.textContent + ' marked=' + String(document.body.textContent!.includes(RECORDED_CHECK_COPY.againstGuide)));
  expect(where.options[where.selectedIndex]!.textContent).not.toMatch(/whole photo/iu);
});
