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

function retainSelectExitAnimation(): void {
  const nativeGetComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const styles = nativeGetComputedStyle(element, pseudo);
    if (element.getAttribute('role') !== 'listbox') return styles;
    return new Proxy(styles, {
      get(target, key) {
        if (key === 'animationName') return element.getAttribute('data-state') === 'closed' ? 'pop-out' : 'pop-in';
        return Reflect.get(target, key, target);
      },
    });
  });
}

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
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });

describe('a closing sheet Select never counts as focus going away', () => {
  it('Where: Select Escape + 10ms settle consumes Accounts re-probe via Dialog FocusScope', async () => {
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

    await new Promise((r) => setTimeout(r, 10));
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

  it('Send to pick CLI-B + 10ms settle + focus Send resets CLI-B to CLI-A via Dialog FocusScope', async () => {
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

    await new Promise((r) => setTimeout(r, 10));
    const send = screen.getByRole('button', { name: 'Send' });
    act(() => { send.focus(); });

    await new Promise((r) => setTimeout(r, 80));
    const currentRecipient = await screen.findByRole('combobox', { name: 'Send to' });
    expect(currentRecipient.textContent).toContain('CLI-B');
  });

  it('aria-controls dropped before focusSelectedItem resets CLI-B to CLI-A', async () => {
    retainSelectExitAnimation();
    state.sources = [
      { id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' },
      { id: 'ollama', kind: 'local', label: 'CLI-B', billing: 'local', availability: 'offered' },
    ];
    render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[brighten('needs-decision')]} onClose={() => undefined} raster={null} />);
    const recipient = await screen.findByRole('combobox', { name: 'Send to' });
    await waitFor(() => expect(recipient.textContent).toContain('CLI-A'));

    const send = screen.getByRole('button', { name: 'Send' });
    fireEvent.keyDown(window, { key: ',', metaKey: true });

    act(() => { recipient.focus(); });
    fireEvent.keyDown(recipient, { key: 'Enter' });
    const listbox = await screen.findByRole('listbox');
    await waitFor(() => expect(document.activeElement?.closest('[role="listbox"]')).toBe(listbox));

    fireEvent.click(screen.getByRole('option', { name: /CLI-B/u }));
    expect(listbox.getAttribute('data-state')).toBe('closed');
    expect(recipient.getAttribute('aria-controls')).toBeNull();

    act(() => { send.focus(); });

    await new Promise((r) => setTimeout(r, 80));
    const currentRecipient = screen.getByRole('combobox', { name: 'Send to', hidden: true });
    expect(currentRecipient.textContent).toContain('CLI-B');
  });
});
