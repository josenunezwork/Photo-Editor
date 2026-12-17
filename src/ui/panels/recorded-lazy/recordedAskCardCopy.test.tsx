// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';

const pending: { resolve: (value: unknown) => void } = { resolve: () => undefined };
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [
    { id: 'claude', kind: 'cli', label: 'Claude Code 2.1.37 CLI', billing: 'own-account', availability: 'offered' },
    { id: 'ollama', kind: 'local', label: 'Ollama v0.12.3', billing: 'free', availability: 'offered' },
  ],
}));
vi.mock('@/lib/automation/recorded/recordedContextPacket', async (original) => ({
  ...(await original<object>()),
  packRecordedCompileRequestV1: async () => ({ ok: true, packet: {} }),
  recordedCompilePromptV1: () => 'PROMPT',
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: () => ({}),
  compileUndecidedStepsWithModelV1: () => new Promise((resolve) => { pending.resolve = resolve; }),
}));
import { RecordedAskModelCard } from './RecordedAskModelCard';
import { askRecipientLabelV1, askWaitingCopyV1, RECORDED_CHECK_COPY, recordedCheckNoChangeCopyV1 } from './recordedSheetModel';
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('askRecipientLabelV1', () => {
  it('drops version numbers and says how it is sent', () => {
    expect(askRecipientLabelV1({ id: 'claude', label: 'Claude Code 2.1.37 CLI', billing: 'own-account' })).toBe('Claude Code (your sign-in)');
    expect(askRecipientLabelV1({ id: 'codex', label: 'Codex (v0.46.0)', billing: 'own-account' })).toBe('Codex (your sign-in)');
    expect(askRecipientLabelV1({ id: 'claude', label: 'Claude Code (your Claude sign-in)', billing: 'own-account' })).toBe('Claude Code (your sign-in)');
    expect(askRecipientLabelV1({ id: 'o', label: 'Ollama v0.12.3', billing: 'free' })).toBe('Ollama (stays on this Mac)');
  });
  it('keeps a web label, which already names the key', () => {
    expect(askRecipientLabelV1({ id: 'web-openai', label: 'OpenAI (your own key, sent from this browser)', billing: 'own-account' })).toBe('OpenAI (your own key, sent from this browser)');
  });
});

it('check copy: no suggestion says no changes, never agreement with every step', () => {
  expect(RECORDED_CHECK_COPY.agreed).toBe('The model suggested no changes.');
  expect(recordedCheckNoChangeCopyV1(['a', 'b'], { answers: [{ stepId: 'a', choice: 0 }, { stepId: 'b', choice: 0 }] })).toBe('The model suggested no changes.');
  expect(recordedCheckNoChangeCopyV1(['a', 'b', 'c'], { answers: [{ stepId: 'a', choice: 0 }] })).toBe('The model answered 1 of 3 steps and suggested no changes to them.');
  expect(recordedCheckNoChangeCopyV1(['a', 'b'], { answers: [{ stepId: 'a', choice: 0 }, { stepId: 'a', choice: 0 }, { stepId: 'zz', choice: 0 }] })).toBe('The model answered 1 of 2 steps and suggested no changes to them.');
  expect(recordedCheckNoChangeCopyV1(['a', 'b'], { answers: [] })).toBe('The model answered 0 of 2 steps and suggested no changes to them.');
});

it('recipient fallback never shows two bracket notes', () => {
  const label = askRecipientLabelV1({ id: 'x', label: '2025-finetune (Ollama, on this Mac)', billing: 'free' });
  expect(label.match(/\(/gu)?.length).toBe(1);
  expect(label).toBe('2025-finetune (stays on this Mac)');
});

it('waiting copy counts seconds', () => {
  expect(askWaitingCopyV1(0)).toBe('Waiting for the model… 0 s');
  expect(askWaitingCopyV1(12)).toBe('Waiting for the model… 12 s');
});

it('card: full-width select with Send beside it, no retry line, elapsed seconds while waiting', async () => {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  const steps = parsed.automation.steps.map((step, index) => (index < 2 ? { ...step, status: 'needs-decision' as const } : step));
  render(<RecordedAskModelCard automation={{ ...parsed.automation, steps }} contexts={new Map()} documentId="d1" onDecided={() => undefined} />);
  const select = await screen.findByRole('combobox');
  expect(select.className).toMatch(/\bw-full\b/u);
  // rec-sheetdesign: the recipient and Send share one row; the select fills what Send leaves.
  expect(select.parentElement?.className ?? '').toMatch(/\bflex-1\b/u);
  expect(select.parentElement?.parentElement?.querySelectorAll('button')[1]?.textContent).toBe('Send');
  act(() => { select.focus(); });
  fireEvent.keyDown(select, { key: 'Enter' });
  expect(screen.getByRole('option', { name: 'Claude Code (your sign-in)' })).toBeTruthy();
  expect(screen.getByRole('option', { name: 'Ollama (stays on this Mac)' })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
  expect(screen.queryByText(/Up to 2 replies/u)).toBeNull();
  const send = screen.getByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  vi.useFakeTimers();
  fireEvent.click(send);
  expect(screen.getByText('Waiting for the model… 0 s')).toBeTruthy();
  await act(async () => { vi.advanceTimersByTime(3100); });
  expect(screen.getByText('Waiting for the model… 3 s')).toBeTruthy();
  await act(async () => { pending.resolve({ status: 'answered', turns: 1, cacheKey: 'k', answer: { answers: [] }, constraints: [] }); });
  expect(screen.queryByText(/Waiting for the model… \d/u)).toBeNull();
});
