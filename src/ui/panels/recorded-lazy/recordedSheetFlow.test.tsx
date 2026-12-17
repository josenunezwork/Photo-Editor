// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { RecordedBindingV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

const calls = { compile: 0 };
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [{ id: 'claude', kind: 'cli', label: 'CLI', billing: 'own-account', availability: 'offered' }],
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: () => ({}),
  compileUndecidedStepsWithModelV1: async () => {
    calls.compile += 1;
    return { status: 'answered', turns: 1, cacheKey: 'k', answer: { answers: [{ stepId: 'b1', choice: 1 }] }, constraints: [] };
  },
}));

import { recordedFromHistoryV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { sayRoleLayerV1 } from '@/lib/automation/recorded/recordedGeneralize';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import {
  RECORDED_CHECK_COPY,
  RECORDED_SHEET_COPY,
  modelDecidedStepIdsV1,
  recordedSessionStatusV1,
  recordedSheetRowsV1,
  startRecordedSessionV1,
  withStepBindingV1,
} from './recordedSheetModel';

const product: RecordedBindingV1 = { kind: 'role', where: { role: 'subject' } };
const whole: RecordedBindingV1 = { kind: 'role', where: { role: 'full-frame' } };

function brighten(id = 'b1', historyIndex = 0): Extract<RecordedStepV1, { kind: 'role-layer' }> {
  return {
    id, say: 'Brightness contrast on the whole photo', from: { historyIndex, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id, kind: 'adjust', intent: 'Recorded brightness contrast', where: { role: 'full-frame' }, node: { type: 'brightness-contrast', params: { brightness: 0.2 } } },
    binding: whole, status: 'decided',
  } as unknown as Extract<RecordedStepV1, { kind: 'role-layer' }>;
}

function toDecide(): RecordedStepV1 {
  return { ...brighten(), status: 'needs-decision', binding: { kind: 'literal' }, candidates: [product, whole] } as unknown as RecordedStepV1;
}

const unrecorded = [{ historyIndex: 0, label: 'Flip Horizontal' }, { historyIndex: 1, label: 'Rotate 90°' }, { historyIndex: 2, label: 'Gaussian Blur' }];

beforeEach(() => { calls.compile = 0; window.localStorage.clear(); });
afterEach(cleanup);

// ── F3: changes that cannot be recorded ────────────────────────────────────────────

it('F3: the host hands the unrecorded changes and the cut flag to the sheet, not just the steps', () => {
  const stack = [{ label: 'Flip Horizontal' }, { label: 'Rotate 90°' }, { label: 'Gaussian Blur' }] as never[];
  expect(recordedSessionStatusV1(startRecordedSessionV1('d1', []), 'd1', stack)).toEqual({ ok: true, count: 3 });
  const result = recordedFromHistoryV1(stack, { startIndex: 0, endIndex: 2 }, new Map());
  expect(result.steps).toEqual([]);
  expect(result.unrecorded.map((entry) => entry.label)).toEqual(unrecorded.map((entry) => entry.label));
  const host = readFileSync('src/ui/panels/recorded-lazy/RecordedAutomationHost.tsx', 'utf8');
  expect(host).not.toMatch(/recordedFromHistoryV1\([^)]*\)\.steps/u);
  expect(host).toMatch(/unrecorded=\{recorded\.unrecorded\}/u);
  expect(host).toMatch(/truncated=\{recorded\.truncated\}/u);
});

it('F3: a recording with nothing repeatable lists each change greyed, with its reason, and says none can be repeated', () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[]} onClose={() => undefined} raster={null} unrecorded={unrecorded} />);
  expect(screen.getByText(RECORDED_SHEET_COPY.noneRepeatable)).toBeTruthy();
  expect(screen.queryByText(RECORDED_SHEET_COPY.noSteps)).toBeNull();
  const rows = [...document.querySelectorAll('li[data-unrecorded]')] as HTMLElement[];
  expect(rows.map((row) => row.querySelector('span:not(.sr-only)')?.textContent)).toEqual([
    'Flip Horizontal · not recorded', 'Rotate 90° · not recorded', 'Gaussian Blur · not recorded',
  ]);
  for (const row of rows) {
    expect(row.getAttribute('title')).toBe(RECORDED_SHEET_COPY.notRecordedWhy);
    expect(row.querySelector('.sr-only')?.textContent).toBe(RECORDED_SHEET_COPY.notRecordedWhy);
    const glyph = row.querySelector('svg');
    expect(glyph?.getAttribute('aria-hidden')).toBe('true');
    expect(glyph?.getAttribute('stroke')).toBe('currentColor');
  }
  expect(document.querySelector('[data-truncated]')).toBeNull();
});

it('F3: unrecorded rows sit in History order among the steps; a cut recording says so in one line', () => {
  const steps = [brighten('s1', 1), brighten('s2', 3)];
  const rows = recordedSheetRowsV1(steps, [{ historyIndex: 2, label: 'B' }, { historyIndex: 0, label: 'A' }, { historyIndex: 4, label: 'C' }]);
  expect(rows.map((row) => (row.kind === 'step' ? row.step.id : row.entry.label))).toEqual(['A', 's1', 'B', 's2', 'C']);
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps} onClose={() => undefined} raster={null} truncated unrecorded={[{ historyIndex: 2, label: 'Flip Horizontal' }]} />);
  expect(screen.getByText(RECORDED_SHEET_COPY.truncated).textContent).toBe('Only the first 40 steps were kept. The rest were left out.');
  expect(screen.getByText('Flip Horizontal · not recorded')).toBeTruthy();
  expect(document.querySelectorAll('ol:not([data-rail]) > li')).toHaveLength(3);
});

// ── F6: the title follows the place ────────────────────────────────────────────────

it('F6: choosing another place rebuilds a role-layer title from the new place', () => {
  const base = brighten();
  const step = { ...base, binding: product, candidates: [structuredClone(product), whole], say: sayRoleLayerV1(base.literal, product) } as RecordedStepV1;
  expect(step.say).toBe('Brightness contrast on the product');
  const [next] = withStepBindingV1([step], step.id, whole);
  expect(next!.binding).toEqual(whole);
  expect(next!.say).toBe(sayRoleLayerV1(base.literal, whole));
});

it('F6: a model-supplied title holds while the place stays; other kinds of step keep their title', () => {
  const base = brighten();
  const step = { ...base, binding: product, candidates: [structuredClone(product), whole], say: 'Lift the bottle', status: 'needs-decision' } as RecordedStepV1;
  const [same] = withStepBindingV1([step], step.id, product);
  expect(same!.say).toBe('Lift the bottle');
  expect(same!.status).toBe('decided');
  const [moved] = withStepBindingV1([step], step.id, whole);
  expect(moved!.say).toBe(sayRoleLayerV1(base.literal, whole));
  const text = {
    id: 't1', say: 'Add text "SALE"', from: { historyIndex: 1, producer: 'operator-add-text' }, kind: 'document',
    literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 48 } }, binding: { kind: 'literal' },
    candidates: [{ kind: 'anchor', of: 'canvas', anchor: 'top-left', offsetX: 0, offsetY: 0, size: 0.5 }], status: 'decided',
  } as unknown as RecordedStepV1;
  const [kept] = withStepBindingV1([text], 't1', text.candidates![0]!);
  expect(kept!.binding.kind).toBe('anchor');
  expect(kept!.say).toBe('Add text "SALE"');
});

// ── F7: one ask card across decide → check ─────────────────────────────────────────

async function sendDecide(): Promise<void> {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[toDecide()]} onClose={() => undefined} raster={null} />);
  expect(screen.getByText('Decide 1 step')).toBeTruthy();
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(document.querySelector('[data-step-status="needs-decision"]')).toBeNull());
}

it('F7: when the model decides the last open step, the card stays (now a check), keeping the result line and the Sent note', async () => {
  await sendDecide();
  expect(calls.compile).toBe(1);
  await waitFor(() => expect(document.body.textContent).toMatch(/The model decided 1 step\. Check it before you save\./u));
  expect(document.body.textContent).toMatch(/Sent to CLI\./u);
  expect(screen.getByRole('heading', { name: RECORDED_CHECK_COPY.title })).toBeTruthy();
  expect(screen.queryByText('Decide 1 step')).toBeNull();
  // One card, no second link to open another.
  expect(screen.queryByRole('button', { name: RECORDED_CHECK_COPY.open })).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Send' })).toHaveLength(1);
});

it('F7: a model-decided row carries a small glyph until the person changes its place', async () => {
  await sendDecide();
  const mark = await waitFor(() => {
    const found = document.querySelector('[data-model-decided]');
    if (!found) throw new Error('no glyph');
    return found as HTMLElement;
  });
  expect(mark.getAttribute('title')).toBe(RECORDED_SHEET_COPY.modelDecided);
  expect(mark.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  expect(mark.querySelector('.sr-only')?.textContent).toBe(RECORDED_SHEET_COPY.modelDecided);
  const select = document.querySelector('[role="combobox"][aria-label^="Where: "]') as HTMLElement;
  act(() => { select.focus(); });
  fireEvent.keyDown(select, { key: 'Enter' });
  fireEvent.click(screen.getAllByRole('option')[1]!);
  await waitFor(() => expect(document.querySelector('[data-model-decided]')).toBeNull());
});

it('F7: steps decided by hand (nothing sent) still show the check link, not an unasked card', () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[toDecide()]} onClose={() => undefined} raster={null} />);
  const select = document.querySelector('[role="combobox"][aria-label^="Where: "]') as HTMLElement;
  act(() => { select.focus(); });
  fireEvent.keyDown(select, { key: 'Enter' });
  fireEvent.click(screen.getAllByRole('option')[1]!);
  expect(screen.queryByText('Decide 1 step')).toBeNull();
  expect(screen.getByRole('button', { name: RECORDED_CHECK_COPY.open })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: RECORDED_CHECK_COPY.title })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  expect(document.querySelector('[data-model-decided]')).toBeNull();
});

it('F7: modelDecidedStepIdsV1 names only steps that went from open to decided', () => {
  const open = toDecide();
  const other = brighten('b2', 1);
  expect(modelDecidedStepIdsV1([open, other], [{ ...open, status: 'decided' } as RecordedStepV1, other])).toEqual(['b1']);
  expect(modelDecidedStepIdsV1([open], [open])).toEqual([]);
});
