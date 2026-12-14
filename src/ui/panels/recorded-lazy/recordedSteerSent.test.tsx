// @vitest-environment jsdom
// rec-polish bug 3: steering text the sheet marks "Not understood — ignored" never leaves the device, and the consent
// card's "Show the text" is exactly the packet Send hands over.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { recordedCompilePromptV1, type RecordedCompilePacketV1 } from '@/lib/automation/recorded/recordedContextPacket';

const sent: { packet: RecordedCompilePacketV1 }[] = [];
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [{ id: 'claude', kind: 'cli', label: 'CLI', billing: 'own-account', availability: 'offered' }],
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: () => ({}),
  compileUndecidedStepsWithModelV1: async (input: { packet: RecordedCompilePacketV1 }) => {
    sent.push(input);
    return { status: 'answered', turns: 1, cacheKey: 'k', answer: { answers: [] }, constraints: [] };
  },
}));

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { RECORDED_CHECK_COPY, RECORDED_SHEET_COPY } from './recordedSheetModel';

function steps(): readonly RecordedStepV1[] {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  return parsed.automation.steps;
}

afterEach(() => { cleanup(); sent.length = 0; });

it('sends only the understood steering phrase; the shown text is exactly what is sent', async () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps()} onClose={() => undefined} raster={null} />);
  fireEvent.change(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder), {
    target: { value: 'Skip photos with people. Boost colour on the whole photo' },
  });
  expect(await screen.findByText(/Not understood/u)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: RECORDED_CHECK_COPY.open }));
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  // rec-askone: the one "Ask a model" also opens the guide card; read the places card's own text.
  const shown = screen.getByRole('heading', { name: RECORDED_CHECK_COPY.title }).closest('section')?.querySelector('pre')?.textContent ?? '';
  fireEvent.click(send);
  await waitFor(() => expect(sent).toHaveLength(1));
  const packet = sent[0]!.packet;
  expect(packet.steer).toMatch(/Skip photos with a person/iu); // the kept chip's own wording, not the raw text
  expect(packet.steer).not.toMatch(/boost colour/iu);
  expect(recordedCompilePromptV1(packet)).not.toMatch(/boost colour/iu);
  expect(shown).toBe(recordedCompilePromptV1(packet));
});
