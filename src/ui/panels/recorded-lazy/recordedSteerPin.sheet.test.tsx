// @vitest-environment jsdom
/** rec-steerpin review round 1, finding 2: a kept model rule with nothing to act on is shown as such. Synthetic steps only. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [{ id: 'claude', kind: 'cli', label: 'CLI', billing: 'own-account', availability: 'offered' }],
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedSteerGrantV1: () => ({}),
  askModelToUnderstandSteerV1: async () => ({
    status: 'answered',
    turns: 1,
    chips: [{ phraseIndex: 0, phrase: 'balance the look', constraints: [{ kind: 'tone', toneSync: 'set-median' }] }],
  }),
}));

import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { RECORDED_SHEET_COPY, RECORDED_STEER_ASK_COPY } from './recordedSheetModel';

const hueStep = (): RecordedStepV1 => ({
  id: 'h1', say: 'Hue saturation on the whole photo', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 'h1', kind: 'adjust', intent: 'Recorded hue', where: { role: 'full-frame' }, node: { type: 'hue-saturation', params: { saturation: 0.1 } } },
  binding: { kind: 'role', where: { role: 'full-frame' } }, status: 'decided',
} as unknown as RecordedStepV1);

afterEach(cleanup);

it('a kept model rule with nothing to act on is dashed and says so, and shows even when it is the only rule', async () => {
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[hueStep()]} onClose={() => undefined} raster={null} />);
  fireEvent.change(screen.getByLabelText(RECORDED_SHEET_COPY.guideLabel), { target: { value: 'balance the look' } });
  fireEvent.click(screen.getByText(RECORDED_STEER_ASK_COPY.open));
  await waitFor(() => expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(screen.getByRole('button', { name: /Keep:/u })).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: /Keep:/u }));
  const chipText = screen.getByText(/Match brightness across the set/u);
  expect(chipText.textContent).toContain(RECORDED_SHEET_COPY.nothingToApply);
  expect(chipText.closest('li')?.className).toContain('border-dashed');
});
