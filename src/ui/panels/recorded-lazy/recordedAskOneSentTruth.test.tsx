// @vitest-environment jsdom
// rec-askone fix round 1 (opus finding 1): with the real packer, the places card's Send carries only the understood
// rule wording, never a Not understood phrase, so the chip's "not sent" is true. The model call is a mock.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { RecordedCompilePacketV1 } from '@/lib/automation/recorded/recordedContextPacket';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

const sent: RecordedCompilePacketV1[] = [];
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [{ id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' }],
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: () => ({}),
  compileUndecidedStepsWithModelV1: async (input: { packet: RecordedCompilePacketV1 }) => {
    sent.push(input.packet);
    return { status: 'answered', turns: 1, cacheKey: 'k', answer: { answers: [] }, constraints: [] };
  },
}));

import { recordedCompilePromptV1 } from '@/lib/automation/recorded/recordedContextPacket';
import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { RECORDED_ASK_ONE_OPEN_V1, RECORDED_SHEET_COPY } from './recordedSheetModel';

const BACKDROP = { kind: 'role', where: { role: 'backdrop' } } as const;
const WHOLE = { kind: 'role', where: { role: 'full-frame' } } as const;
const step = {
  id: 'b1', say: 'Brighten the background', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 'b1', kind: 'adjust', intent: 'Recorded brightness', where: { role: 'backdrop' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: structuredClone(BACKDROP), candidates: [structuredClone(BACKDROP), structuredClone(WHOLE)], status: 'decided',
} as unknown as RecordedStepV1;

afterEach(() => { cleanup(); sent.length = 0; });
Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });

it('the places Send carries no Not understood phrase, and the chip keeps saying "not sent"', async () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[step]} onClose={() => undefined} raster={null} />);
  fireEvent.change(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder), { target: { value: 'Skip photos with people. make it pop a lot' } });
  fireEvent.click(screen.getByRole('button', { name: RECORDED_ASK_ONE_OPEN_V1 }));
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(sent).toHaveLength(1));
  const prompt = recordedCompilePromptV1(sent[0]!);
  console.info('[rec-askone] places prompt carries the phrase: ' + String(prompt.includes('make it pop a lot')) + '; understood rule: ' + String(/person/iu.test(prompt)));
  expect(prompt).not.toContain('make it pop a lot');
  expect(prompt).toMatch(/person/iu);
  expect((document.querySelector('[data-unmapped]') as HTMLElement).dataset.unmapped).toBe('not-sent');
});
