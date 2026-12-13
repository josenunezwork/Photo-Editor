// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';

const pending: { resolve: (value: unknown) => void } = { resolve: () => undefined };
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [{ id: 'claude', kind: 'cli', label: 'CLI', billing: 'own-account', availability: 'offered' }],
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
import { RecordedAutomationSheet } from './RecordedAutomationSheet';
afterEach(cleanup);

it('steps cannot be deleted while a send is in flight, and the answer changes no step count', async () => {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  const steps = parsed.automation.steps.map((step, index) => (index < 2 ? { ...step, status: 'needs-decision' as const } : step));
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps} onClose={() => undefined} />);
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  const before = screen.getAllByRole('button', { name: /^Delete step/u }).length;
  // Locked while the text is leaving, so what is shown stays what left.
  expect((screen.getAllByRole('button', { name: /^Delete step/u })[0] as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getAllByRole('button', { name: /^Delete step/u })[0]!);
  expect(screen.getAllByRole('button', { name: /^Delete step/u }).length).toBe(before);
  await act(async () => { pending.resolve({ status: 'answered', turns: 1, cacheKey: 'k', answer: { answers: [] }, constraints: [] }); });
  expect(screen.getAllByRole('button', { name: /^Delete step/u }).length).toBe(before);
  fireEvent.click(screen.getAllByRole('button', { name: /^Delete step/u })[0]!);
  expect(screen.getAllByRole('button', { name: /^Delete step/u }).length).toBe(before - 1);
});
