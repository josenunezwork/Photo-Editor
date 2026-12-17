// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';

const state: { result: unknown; calls: number } = { result: null, calls: 0 };
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [
    { id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' },
    { id: 'other', kind: 'cli', label: 'CLI-B', billing: 'own-account', availability: 'offered' },
  ],
}));
vi.mock('@/lib/automation/recorded/recordedContextPacket', async (original) => ({
  ...(await original<object>()),
  packRecordedCompileRequestV1: async () => ({ ok: true, packet: {} }),
  recordedCompilePromptV1: () => 'PROMPT',
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: () => null,
  mintRecordedSteerGrantV1: () => null,
  askModelToUnderstandSteerV1: async () => { state.calls += 1; return state.result; },
  compileUndecidedStepsWithModelV1: async () => { state.calls += 1; return state.result; },
}));
vi.mock('@/lib/automation/recorded/recordedAnnotatedImage', async (original) => ({
  ...(await original<object>()),
  renderRecordedAnnotatedImageV1: async () => ({ jpeg: new Uint8Array([1, 2, 3]), width: 1, height: 1, quality: 80, pixelDigest: 'p', bytesDigest: 'b', legendText: 'legend' }),
}));
import { RecordedAskModelCard } from './RecordedAskModelCard';
import { RecordedSteerAskCard } from './RecordedSteerAskCard';

afterEach(() => { cleanup(); state.calls = 0; });
Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });

function automation() {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  return { ...parsed.automation, steps: parsed.automation.steps.map((step, index) => (index === 0 ? { ...step, status: 'needs-decision' as const } : step)) };
}

async function clickSend() {
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(state.calls).toBe(1));
  await screen.findByRole('button', { name: 'Send' });
}

it('A: a refused compile (consent-required, 0 turns) must not claim the text was sent', async () => {
  state.result = { status: 'refused', turns: 0, reason: 'consent-required' };
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={null} />);
  await clickSend();
  expect(document.body.textContent).toMatch(/Nothing was sent\./u);
  expect(document.body.textContent).not.toMatch(/The text above was sent/u);
});

it('A2: a refused steer ask (0 turns) must not claim the text was sent', async () => {
  state.result = { status: 'refused', turns: 0, reason: 'consent-required' };
  render(<RecordedSteerAskCard automation={automation()} documentId="d1" onKeep={() => undefined} phrases={['make it pop']} />);
  await clickSend();
  expect(document.body.textContent).not.toMatch(/The text above was sent/u);
});

it('B: after sending to CLI-A, choosing CLI-B must not say it was sent to CLI-B', async () => {
  state.result = { status: 'gave-up', turns: 1, reason: 'invalid-response' };
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={null} />);
  await clickSend();
  expect(document.body.textContent).toMatch(/Sent to CLI-A\./u);
  chooseSelectOption(screen.getByRole('combobox'), /CLI-B/u);
  expect(document.body.textContent).not.toMatch(/Sent to CLI-B\./u);
});

it('A3: a cached compile (0 turns) says nothing was sent', async () => {
  state.result = { status: 'refused', turns: 0, reason: 'stale-packet' };
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={null} />);
  await clickSend();
  expect(document.body.textContent).not.toMatch(/Sent to/u);
  expect(document.body.textContent).toMatch(/Nothing was sent/u);
});

it('B2: the steer card names the recipient actually sent to, and says when the choice changed since', async () => {
  state.result = { status: 'answered', turns: 1, chips: [] };
  render(<RecordedSteerAskCard automation={automation()} documentId="d1" onKeep={() => undefined} phrases={['make it pop']} />);
  await clickSend();
  expect(document.body.textContent).toMatch(/Sent to CLI-A\./u);
  chooseSelectOption(screen.getByRole('combobox'), /CLI-B/u);
  expect(document.body.textContent).not.toMatch(/Sent to CLI-B\./u);
  expect(document.body.textContent).toMatch(/no longer matches/u);
});

it('C: when a picture went with the text, the sent line says so; changing the picture after says the send no longer matches', async () => {
  state.result = { status: 'gave-up', turns: 1, reason: 'invalid-response' };
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={{} as never} />);
  fireEvent.click(await screen.findByRole('checkbox'));
  await screen.findByRole('img');
  await clickSend();
  expect(document.body.textContent).toMatch(/Sent to CLI-A\.[^.]*picture/u);
  expect(document.body.textContent).not.toMatch(/no longer matches/u);
  fireEvent.click(screen.getByRole('checkbox'));
  await waitFor(() => expect(document.body.textContent).toMatch(/no longer matches/u));
});
