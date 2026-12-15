// @vitest-environment jsdom
// rec-askone fix round 1: review findings (opus 1-2, agy-carbon 1-5). Mocks only; no provider is called.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { RecordedBindingV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

const state = {
  listed: 0,
  sources: [{ id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' }] as unknown[],
  answer: null as unknown,
  host: { ai: null, keys: null, accounts: null } as Record<string, unknown>,
};
vi.mock('@/lib/platform/host/platformHost', async (original) => ({
  ...(await original<object>()),
  getPlatformHost: () => state.host,
}));
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => { state.listed += 1; return state.sources; },
}));
vi.mock('@/lib/automation/provider/recordedBrowserProviderTurn', () => ({
  recordedWebSourcesV1: async () => [],
  recordedWebAiV1: () => null,
}));
vi.mock('@/lib/automation/recorded/recordedContextPacket', async (original) => ({
  ...(await original<object>()),
  packRecordedCompileRequestV1: async (steps: readonly { status: string }[]) => ({ ok: true, packet: { n: steps.filter((s) => s.status === 'needs-decision').length } }),
  recordedCompilePromptV1: (packet: { n: number }) => 'PROMPT-' + String(packet.n),
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: () => null,
  mintRecordedSteerGrantV1: () => null,
  compileUndecidedStepsWithModelV1: async () => ({ status: 'answered', turns: 1, cacheKey: 'k', answer: state.answer, constraints: [] }),
  askModelToUnderstandSteerV1: async () => ({ status: 'answered', turns: 1, chips: [] }),
}));

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import {
  RECORDED_ASK_ONE_OPEN_V1,
  RECORDED_CHECK_COPY,
  RECORDED_SHEET_COPY,
  RECORDED_SHEET_SHORT_COPY,
  recordedDecidedWithinGuideV1,
  recordedGuideConflictV1,
  recordedSentUnmappedPhrasesV1,
  type RecordedSendLogEntryV1,
} from './recordedSheetModel';

const GUIDE = 'Only brighten the backdrop, never the product';
const BACKDROP: RecordedBindingV1 = { kind: 'role', where: { role: 'backdrop' } };
const SUBJECT: RecordedBindingV1 = { kind: 'role', where: { role: 'subject' } };
const WHOLE: RecordedBindingV1 = { kind: 'role', where: { role: 'full-frame' } };
const ON_PRODUCT_BOX: RecordedBindingV1 = { kind: 'relative-box', of: { role: 'subject' }, x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 };
const SPANS_CANVAS_EPS: RecordedBindingV1 = { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 0.999, y1: 0.999 };
const NOT_HOLES: RecordedBindingV1 = { kind: 'role', where: { not: { role: 'interior-holes' } } };
const NOT_SUBJECT: RecordedBindingV1 = { kind: 'role', where: { not: { role: 'subject' } } };

function brighten(status: 'decided' | 'needs-decision' = 'decided', candidates: readonly RecordedBindingV1[] = [BACKDROP, WHOLE]): RecordedStepV1 {
  return {
    id: 'b1', say: 'Brighten the background', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id: 'b1', kind: 'adjust', intent: 'Recorded brightness', where: { role: 'backdrop' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
    binding: structuredClone(candidates[0]!), candidates: structuredClone(candidates) as RecordedBindingV1[], status,
  } as unknown as RecordedStepV1;
}

beforeEach(() => {
  state.listed = 0;
  state.sources = [{ id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' }];
  state.answer = null;
  state.host = { ai: null, keys: null, accounts: null };
});
afterEach(cleanup);
Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });

const sheet = (step: RecordedStepV1) => render(
  <RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[step]} onClose={() => undefined} raster={null} />,
);
const typeGuide = (text: string) => fireEvent.change(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder), { target: { value: text } });
const entry = (kind: 'steer' | 'compile', status: RecordedSendLogEntryV1['status'], text: string, phrases?: string[]): RecordedSendLogEntryV1 =>
  ({ id: 1, kind, pressedAt: '', status, sourceId: 'c', recipient: 'C', text, pictureDigest: null, ...(phrases ? { phrases } : {}) });

it('opus 1: any send whose text carried a Not understood phrase counts it as sent, whatever card sent it', () => {
  const shown = ['make it pop a lot'];
  expect(recordedSentUnmappedPhrasesV1([entry('compile', 'sent', 'GUIDANCE unmapped [{text:"make it pop a lot"}]')], shown).has('make it pop a lot')).toBe(true);
  expect(recordedSentUnmappedPhrasesV1([entry('compile', 'unknown', '… make it pop a lot …')], shown).has('make it pop a lot')).toBe(true);
  expect(recordedSentUnmappedPhrasesV1([entry('compile', 'not-sent', '… make it pop a lot …')], shown).has('make it pop a lot')).toBe(false);
  expect(recordedSentUnmappedPhrasesV1([entry('compile', 'sent', 'PROMPT-1')], ['make it pop a lot']).has('make it pop a lot')).toBe(false);
});

// Round 3 (fail closed, orchestrator decision): both named parts are guarded, so the product place is held back too;
// holding back costs one click.
it('opus 2 (round 3: fails closed): both named parts are guarded', () => {
  expect(recordedGuideConflictV1(brighten(), SUBJECT, 'Brighten the product and not the background', [])).not.toBeNull();
  expect(recordedGuideConflictV1(brighten(), BACKDROP, 'Brighten the product and not the background', [])).not.toBeNull();
});

it('agy 1: product-relative boxes, near-full canvas boxes and partial complements count as taking in the product', () => {
  const step = brighten('needs-decision', [BACKDROP, ON_PRODUCT_BOX, SPANS_CANVAS_EPS, NOT_HOLES]);
  expect(recordedGuideConflictV1(step, ON_PRODUCT_BOX, GUIDE, [])).toBe(GUIDE);
  expect(recordedGuideConflictV1(step, SPANS_CANVAS_EPS, GUIDE, [])).toBe(GUIDE);
  expect(recordedGuideConflictV1(step, NOT_HOLES, GUIDE, [])).toBe(GUIDE);
  // Round 3: "everything except the product" may take in a person, which "only the backdrop" protects; held back.
  expect(recordedGuideConflictV1(step, NOT_SUBJECT, GUIDE, [])).not.toBeNull();
  const after = [{ ...step, status: 'decided' as const, binding: structuredClone(ON_PRODUCT_BOX) } as RecordedStepV1];
  expect(recordedDecidedWithinGuideV1([step], after, GUIDE, []).steps[0]!.status).toBe('needs-decision');
});

// Round 3: these phrases name the product with a forbidding word, so the whole photo is held back; a backdrop place
// (wholly outside the product) still goes through.
it('agy 2 (round 3: fails closed): count and margin rules hold back the whole photo, never a backdrop place', () => {
  const step = brighten('needs-decision', [WHOLE, BACKDROP]);
  for (const phrase of ['Only photos with one product', 'Only one product', 'Only a single product', 'Leave 8% margin around the product']) {
    expect(recordedGuideConflictV1(step, BACKDROP, phrase, []), phrase).toBeNull();
    // "Leave 8% margin" has no forbidding word ("leave … alone" would), so it guards nothing.
    if (phrase.startsWith('Leave')) expect(recordedGuideConflictV1(step, WHOLE, phrase, []), phrase).toBeNull();
    else expect(recordedGuideConflictV1(step, WHOLE, phrase, []), phrase).not.toBeNull();
  }
  expect(recordedGuideConflictV1(step, SUBJECT, 'Leave the product alone', [])).not.toBeNull();
});

it('agy 4: a withheld decide answer is not announced as decided, and the stale mark goes once the step is decided', async () => {
  state.answer = { answers: [{ stepId: 'b1', choice: 1 }] };
  sheet(brighten('needs-decision'));
  typeGuide(GUIDE);
  let send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await screen.findByText(RECORDED_CHECK_COPY.againstGuide);
  expect(document.body.textContent ?? '').not.toContain('The model decided 1 step.');
  state.answer = { answers: [{ stepId: 'b1', choice: 0 }] };
  send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(document.querySelector('[data-step-status="needs-decision"]')).toBeNull());
  expect(screen.queryByText(RECORDED_CHECK_COPY.againstGuide)).toBeNull();
});

it('agy 4: a manual place choice drops the withheld suggestion', async () => {
  state.answer = { answers: [{ stepId: 'b1', choice: 1 }] };
  sheet(brighten('needs-decision'));
  typeGuide(GUIDE);
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await screen.findByText(RECORDED_CHECK_COPY.againstGuide);
  const where = screen.getByRole('combobox', { name: 'Where: Brighten the background' });
  act(() => { where.focus(); });
  fireEvent.keyDown(where, { key: 'Enter' });
  fireEvent.click(screen.getAllByRole('option')[1]!);
  await waitFor(() => expect(screen.queryByText(RECORDED_CHECK_COPY.againstGuide)).toBeNull());
});

it('agy 4: Use this on a withheld answer applies the model\'s own place, noun included', () => {
  const find = { kind: 'role', where: { kind: 'find', noun: 'cap', count: 'one' } } as unknown as RecordedBindingV1;
  const named = { kind: 'role', where: { kind: 'find', noun: 'bottle cap', count: 'one' } } as unknown as RecordedBindingV1;
  const before = [brighten('needs-decision', [BACKDROP, find])];
  const after = [{ ...before[0]!, status: 'decided', binding: named } as RecordedStepV1];
  const pin = { kind: 'pin', stepId: 'b1', binding: structuredClone(BACKDROP) } as const;
  const kept = recordedDecidedWithinGuideV1(before, after, '', [pin]);
  expect(kept.withheld).toHaveLength(1);
  expect(kept.withheld[0]!.step).toEqual(after[0]);
});

it('agy 5: focus moving inside the sheet before Accounts opens does not use up the re-probe', async () => {
  state.sources = [];
  state.host = { ai: null, keys: {}, accounts: null };
  sheet(brighten());
  fireEvent.click(screen.getByRole('button', { name: RECORDED_ASK_ONE_OPEN_V1 }));
  const setUp = await screen.findByRole('button', { name: RECORDED_SHEET_SHORT_COPY.setUpModel });
  fireEvent.click(setUp);
  // Still in the sheet: Accounts has not opened yet.
  fireEvent.focus(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder));
  const listedBefore = state.listed;
  const outside = document.createElement('input');
  document.body.appendChild(outside);
  try {
    // The person signs in inside Accounts (focus away from the sheet), then comes back.
    state.sources = [{ id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' }];
    fireEvent.focusIn(outside);
    fireEvent.focus(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder));
    await waitFor(() => expect(state.listed).toBeGreaterThan(listedBefore));
    expect(await screen.findByRole('button', { name: 'Send' })).toBeTruthy();
  } finally {
    outside.remove();
  }
});
