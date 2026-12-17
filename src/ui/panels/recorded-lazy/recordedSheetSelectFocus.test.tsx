// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import { RECORDED_ASK_ONE_OPEN_V1, RECORDED_SHEET_COPY, RECORDED_SHEET_SHORT_COPY } from './recordedSheetModel';

const BACKDROP: RecordedBindingV1 = { kind: 'role', where: { role: 'backdrop' } };
const WHOLE: RecordedBindingV1 = { kind: 'role', where: { role: 'full-frame' } };
const brighten = (status: 'decided' | 'needs-decision' = 'decided'): RecordedStepV1 => ({
  id: 'b1', say: 'Brighten the background', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 'b1', kind: 'adjust', intent: 'Recorded brightness', where: { role: 'backdrop' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: structuredClone(BACKDROP), candidates: [structuredClone(BACKDROP), structuredClone(WHOLE)], status,
} as unknown as RecordedStepV1);

beforeEach(() => {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
  state.listed = 0;
  state.sources = [{ id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' }];
  state.answer = null;
  state.host = { ai: null, keys: null, accounts: null };
});
afterEach(cleanup);
Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });

describe('a portaled kit Select opened from the sheet still counts as inside the sheet', () => {
  it('opening Where: Select while armed does not consume the re-probe', async () => {
    state.sources = [];
    state.host = { ai: null, keys: {}, accounts: null };
    render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[brighten()]} onClose={() => undefined} raster={null} />);
    fireEvent.click(screen.getByRole('button', { name: RECORDED_ASK_ONE_OPEN_V1 }));
    fireEvent.click(await screen.findByRole('button', { name: RECORDED_SHEET_SHORT_COPY.setUpModel }));

    const where = screen.getByRole('combobox', { name: 'Where: Brighten the background' });
    act(() => { where.focus(); });
    fireEvent.keyDown(where, { key: 'Enter' });
    await waitFor(() => expect(document.activeElement?.closest('[role="listbox"]')).not.toBeNull());
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    fireEvent.focus(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder));

    const listedBefore = state.listed;
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    try {
      state.sources = [{ id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' }];
      fireEvent.focusIn(outside);
      fireEvent.focus(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder));
      await waitFor(() => expect(state.listed).toBeGreaterThan(listedBefore), { timeout: 600 });
      expect(await screen.findByRole('button', { name: 'Send' })).toBeTruthy();
    } finally {
      outside.remove();
    }
  });

  it('Cmd+, then choosing CLI-B in Send to and focusing Send keeps CLI-B', async () => {
    state.sources = [
      { id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' },
      { id: 'ollama', kind: 'local', label: 'CLI-B', billing: 'local', availability: 'offered' },
    ];
    render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[brighten('needs-decision')]} onClose={() => undefined} raster={null} />);
    const recipient = await screen.findByRole('combobox', { name: 'Send to' });
    await waitFor(() => expect(recipient.textContent).toContain('CLI-A'));

    fireEvent.keyDown(window, { key: ',', metaKey: true });

    act(() => { recipient.focus(); });
    fireEvent.keyDown(recipient, { key: 'Enter' });
    await waitFor(() => expect(document.activeElement?.closest('[role="listbox"]')).not.toBeNull());
    fireEvent.click(screen.getByRole('option', { name: /CLI-B/u }));

    const send = screen.getByRole('button', { name: 'Send' });
    act(() => { send.focus(); });

    await new Promise((r) => setTimeout(r, 80));
    const currentRecipient = await screen.findByRole('combobox', { name: 'Send to' });
    expect(currentRecipient.textContent).toContain('CLI-B');
  });
});
