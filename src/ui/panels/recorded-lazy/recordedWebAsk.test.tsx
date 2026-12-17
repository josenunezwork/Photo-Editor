// @vitest-environment jsdom
// rec-webmodel: on the web (no desktop shell) the Ask card offers the person's own stored-key provider and sends
// only on Send; "Ask a model to understand these" maps Not understood phrases into chips that apply only on Keep.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

const WEB = { id: 'web-openai', kind: 'cli', label: 'OpenAI (your own key)', billing: 'own-account', availability: 'offered' };
const webAi = { list: vi.fn(), run: vi.fn(), cancel: vi.fn() };
const sent: { compile: { source: unknown; ai: unknown }[]; steer: { phrases: readonly string[]; source: unknown; ai: unknown }[] } = { compile: [], steer: [] };

vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [],
}));
vi.mock('@/lib/automation/provider/recordedBrowserProviderTurn', () => ({
  recordedWebSourcesV1: async () => [WEB],
  recordedWebAiV1: () => webAi,
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: () => ({}),
  mintRecordedSteerGrantV1: () => ({}),
  compileUndecidedStepsWithModelV1: async (input: { source: unknown; ai: unknown }) => {
    sent.compile.push(input);
    return { status: 'answered', turns: 1, cacheKey: 'k', answer: { answers: [] }, constraints: [] };
  },
  askModelToUnderstandSteerV1: async (input: { phrases: readonly string[]; source: unknown; ai: unknown }) => {
    sent.steer.push(input);
    return {
      status: 'answered', turns: 1,
      chips: [{ phraseIndex: 0, phrase: input.phrases[0], template: 'never-enlarge', values: {}, constraints: [{ kind: 'policy', maxEnlargement: 1, whenTooSmall: 'keep-size' }] }],
    };
  },
}));

import { RecordedAutomationSheet } from './RecordedAutomationSheet';

/** The card passes the web adapter on (raced, rec-askstuck): its run and cancel reach the stored-key adapter. */
async function expectSendsThroughWebAi(ai: unknown) {
  const adapter = ai as { run: (request: unknown) => Promise<unknown>; cancel: (request: unknown) => Promise<unknown> };
  webAi.run.mockResolvedValueOnce({ ok: true, value: { text: '{}' } });
  webAi.cancel.mockResolvedValueOnce({ ok: true, value: null });
  const request = { runId: 'r'.repeat(32), id: WEB.id, prompt: 'p', timeoutMs: 1000 };
  expect(await adapter.run(request)).toEqual({ ok: true, value: { text: '{}' } });
  expect(webAi.run).toHaveBeenLastCalledWith(request);
  await adapter.cancel({ runId: request.runId });
  expect(webAi.cancel).toHaveBeenLastCalledWith({ runId: request.runId });
}
import { RECORDED_CHECK_COPY, RECORDED_SHEET_COPY, RECORDED_STEER_ASK_COPY } from './recordedSheetModel';

function steps(): readonly RecordedStepV1[] {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  return parsed.automation.steps;
}

afterEach(() => { cleanup(); sent.compile.length = 0; sent.steer.length = 0; });

it('web: the check card offers the stored-key provider and sends through it only on Send', async () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps()} onClose={() => undefined} raster={null} />);
  fireEvent.click(screen.getByRole('button', { name: RECORDED_CHECK_COPY.open }));
  const recipient = await screen.findByRole('combobox', { name: 'Send to' });
  await waitFor(() => expect(recipient.textContent).toMatch(/your own key/u));
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  expect(sent.compile).toHaveLength(0);
  fireEvent.click(send);
  await waitFor(() => expect(sent.compile).toHaveLength(1));
  expect(sent.compile[0]!.source).toEqual(WEB);
  await expectSendsThroughWebAi(sent.compile[0]!.ai);
});

it('steer: sends only the not understood phrases on Send, and the mapped rule applies only on Keep', async () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps()} onClose={() => undefined} raster={null} />);
  fireEvent.change(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder), {
    target: { value: 'Skip photos with people. Leave small pictures at their size' },
  });
  fireEvent.click(await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.open }));
  expect(screen.getAllByText(/Leave small pictures at their size/u).length).toBeGreaterThan(0);
  expect(sent.steer).toHaveLength(0);
  const send = await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.sendLabel });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(sent.steer).toHaveLength(1));
  expect(sent.steer[0]!.phrases).toEqual(['Leave small pictures at their size']);
  await expectSendsThroughWebAi(sent.steer[0]!.ai);
  const keep = within(await screen.findByRole('list', { name: RECORDED_STEER_ASK_COPY.suggested })).getByRole('button', { name: /^Keep/u });
  // Not applied yet: the phrase is still marked not understood.
  expect(screen.getByText(/Leave small pictures at their size.*Not understood/u)).toBeTruthy();
  fireEvent.click(keep);
  await waitFor(() => expect(screen.queryByText(/Leave small pictures at their size.*Not understood/u)).toBeNull());
});

it('steer: Remove drops the suggestion and nothing is applied', async () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps()} onClose={() => undefined} raster={null} />);
  fireEvent.change(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder), { target: { value: 'Leave small pictures at their size' } });
  fireEvent.click(await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.open }));
  const send = await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.sendLabel });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  fireEvent.click(within(await screen.findByRole('list', { name: RECORDED_STEER_ASK_COPY.suggested })).getByRole('button', { name: /^Remove/u }));
  expect(screen.queryByRole('list', { name: RECORDED_STEER_ASK_COPY.suggested })).toBeNull();
  expect(screen.getByText(/Leave small pictures at their size.*Not understood/u)).toBeTruthy();
});
