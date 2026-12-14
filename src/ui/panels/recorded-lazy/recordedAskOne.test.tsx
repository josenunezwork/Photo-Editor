// @vitest-environment jsdom
// rec-askone (media-record findings 3, 4, 5, 13): one "Ask a model" action opens both asks; a model place that goes
// against the guide is marked and never applied by itself; the model's own line sits beside "Use this"; a Not
// understood phrase says whether it left; "No model set up" offers "Set up a model…" and the models are listed again.
// No real provider is called: the model calls and the model list are mocks.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

const state = {
  listed: 0,
  sources: [{ id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' }] as unknown[],
  answer: null as unknown,
  steerTurns: 1,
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
  askModelToUnderstandSteerV1: async () => ({ status: 'answered', turns: state.steerTurns, chips: [] }),
}));

import { OPEN_SETTINGS_EVENT } from '@/ui/dialogs/accounts/settingsEntry';
import { RECORDED_SHEET_OVERLAY_CLASS_V1, RecordedAutomationSheet } from './RecordedAutomationSheet';
import {
  RECORDED_ASK_ONE_OPEN_V1,
  RECORDED_CHECK_COPY,
  RECORDED_SHEET_COPY,
  RECORDED_SHEET_SHORT_COPY,
  RECORDED_STEER_ASK_COPY,
  recordedCheckSuggestionsV1,
  recordedDecidedWithinGuideV1,
  recordedGuideConflictV1,
  recordedSentUnmappedPhrasesV1,
  recordedUnmappedChipV1,
  type RecordedSendLogEntryV1,
} from './recordedSheetModel';

const GUIDE = 'Only brighten the backdrop, never the product';
const BACKDROP = { kind: 'role', where: { role: 'backdrop' } } as const;
const WHOLE = { kind: 'role', where: { role: 'full-frame' } } as const;

function brighten(status: 'decided' | 'needs-decision' = 'decided'): RecordedStepV1 {
  return {
    id: 'b1', say: 'Brighten the background', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id: 'b1', kind: 'adjust', intent: 'Recorded brightness', where: { role: 'backdrop' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
    binding: structuredClone(BACKDROP), candidates: [structuredClone(BACKDROP), structuredClone(WHOLE)], status,
  } as unknown as RecordedStepV1;
}

beforeEach(() => {
  state.listed = 0;
  state.sources = [{ id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' }];
  state.answer = null;
  state.steerTurns = 1;
  state.host = { ai: null, keys: null, accounts: null };
});
afterEach(cleanup);
Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });

const sheet = (step = brighten()) => render(
  <RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[step]} onClose={() => undefined} raster={null} />,
);
const typeGuide = (text: string) => fireEvent.change(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder), { target: { value: text } });
const askButtons = () => screen.queryAllByText(RECORDED_SHEET_SHORT_COPY.askModel);

// --- Model ----------------------------------------------------------------------------------------

it('reads "Only brighten the backdrop, never the product" as ruling out the product, not the backdrop', () => {
  const step = brighten();
  expect(recordedGuideConflictV1(step, WHOLE, GUIDE, [])).toBe(GUIDE);
  expect(recordedGuideConflictV1(step, BACKDROP, GUIDE, [])).toBeNull();
  expect(recordedGuideConflictV1(step, { kind: 'role', where: { role: 'subject' } }, 'Leave the product alone.', [])).toBe('Leave the product alone');
  expect(recordedGuideConflictV1(step, BACKDROP, 'Only the product', [])).toBe('Only the product');
  expect(recordedGuideConflictV1(step, WHOLE, 'Skip photos with people', [])).toBeNull();
  // A kept pin for this step that places it elsewhere is guide words too.
  expect(recordedGuideConflictV1(step, WHOLE, '', [{ kind: 'pin', stepId: 'b1', binding: structuredClone(BACKDROP) }])).not.toBeNull();
});

it('a suggestion carries the model\'s own line', () => {
  const step = brighten();
  expect(recordedCheckSuggestionsV1([step], { answers: [{ stepId: 'b1', choice: 1, say: 'Brighten the whole photo' }] }))
    .toEqual([{ stepId: 'b1', binding: WHOLE, say: 'Brighten the whole photo' }]);
});

it('a decide answer against the guide is withheld: the step stays to decide and the place comes back as a suggestion', () => {
  const before = [brighten('needs-decision')];
  const after = [{ ...brighten('decided'), binding: structuredClone(WHOLE) } as RecordedStepV1];
  const kept = recordedDecidedWithinGuideV1(before, after, GUIDE, []);
  expect(kept.steps[0]!.status).toBe('needs-decision');
  expect(kept.withheld).toMatchObject([{ stepId: 'b1', binding: WHOLE }]);
  expect(recordedDecidedWithinGuideV1(before, after, '', []).steps).toBe(after);
});

it('a Not understood phrase says whether it left: only a steering send that was not refused counts', () => {
  const entry = (status: RecordedSendLogEntryV1['status']): RecordedSendLogEntryV1 => ({ id: 1, kind: 'steer', pressedAt: '', status, sourceId: 'c', recipient: 'C', text: 't', pictureDigest: null, phrases: ['make it pop'] });
  expect(recordedUnmappedChipV1('make it pop', recordedSentUnmappedPhrasesV1([]))).toContain(RECORDED_SHEET_COPY.notUnderstoodNotSent);
  expect(recordedUnmappedChipV1('make it pop', recordedSentUnmappedPhrasesV1([entry('not-sent')]))).toContain(RECORDED_SHEET_COPY.notUnderstoodNotSent);
  for (const status of ['sending', 'sent', 'unknown'] as const) {
    expect(recordedUnmappedChipV1('make it pop', recordedSentUnmappedPhrasesV1([entry(status)]))).toContain(RECORDED_SHEET_COPY.notUnderstoodSent);
  }
});

// --- Sheet ----------------------------------------------------------------------------------------

it('finding 5: one "Ask a model" opens both the guide card and the places card', async () => {
  sheet();
  typeGuide('make it pop a lot');
  expect(askButtons()).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: RECORDED_ASK_ONE_OPEN_V1 }));
  expect(await screen.findByRole('heading', { name: RECORDED_STEER_ASK_COPY.title })).toBeTruthy();
  expect(screen.getByRole('heading', { name: RECORDED_CHECK_COPY.title })).toBeTruthy();
  expect(askButtons()).toHaveLength(0);
  // Two Sends, each named for its own ask.
  expect(await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.sendLabel })).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Send' })).toBeTruthy();
});

it('finding 3: a checked place against the guide is marked, Ignore comes first, and the model\'s line shows', async () => {
  state.answer = { answers: [{ stepId: 'b1', choice: 1, say: 'Brighten the whole photo' }] };
  sheet();
  typeGuide(GUIDE);
  fireEvent.click(screen.getByRole('button', { name: RECORDED_ASK_ONE_OPEN_V1 }));
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  const row = (await screen.findByRole('button', { name: RECORDED_CHECK_COPY.use + ': Brighten the background' })).closest('[data-suggestion]') as HTMLElement;
  expect(row.dataset.suggestion).toBe('against-guide');
  expect(within(row).getByText(RECORDED_CHECK_COPY.againstGuide)).toBeTruthy();
  expect(row.textContent).toContain('Brighten the whole photo');
  const buttons = within(row).getAllByRole('button').map((button) => button.textContent);
  expect(buttons).toEqual([RECORDED_CHECK_COPY.ignore, RECORDED_CHECK_COPY.use]);
});

it('finding 3: a decide answer against the guide is not applied; the step stays to decide with the place marked', async () => {
  state.answer = { answers: [{ stepId: 'b1', choice: 1 }] };
  sheet(brighten('needs-decision'));
  typeGuide(GUIDE);
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await screen.findByText(RECORDED_CHECK_COPY.againstGuide);
  const where = screen.getByRole('combobox', { name: 'Where: Brighten the background' }) as HTMLSelectElement;
  expect(where.options[where.selectedIndex]!.textContent).not.toMatch(/whole photo/iu);
  expect(document.querySelector('[data-step-status="needs-decision"]')).not.toBeNull();
});

it('finding 3: a Not understood phrase shows "not sent", then "sent to a model" once the guide card sent it', async () => {
  sheet();
  typeGuide('make it pop a lot');
  expect(await screen.findByText(/make it pop a lot.*not sent/u)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: RECORDED_ASK_ONE_OPEN_V1 }));
  const send = await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.sendLabel });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  expect(await screen.findByText(/make it pop a lot.*sent to a model/u)).toBeTruthy();
});

it('finding 4: no model offers "Set up a model…" on the desktop, opens Accounts, and lists the models again on return', async () => {
  state.sources = [];
  state.host = { ai: null, keys: {}, accounts: null };
  const opened = vi.fn();
  window.addEventListener(OPEN_SETTINGS_EVENT, opened);
  try {
    sheet();
    fireEvent.click(screen.getByRole('button', { name: RECORDED_ASK_ONE_OPEN_V1 }));
    const setUp = await screen.findByRole('button', { name: RECORDED_SHEET_SHORT_COPY.setUpModel });
    const listedAtOpen = state.listed;
    expect(listedAtOpen).toBeGreaterThan(0);
    state.sources = [{ id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' }];
    fireEvent.click(setUp);
    expect(opened).toHaveBeenCalledTimes(1);
    // Focus goes to Accounts (outside the sheet), then Accounts closes and focus comes back into the sheet.
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    fireEvent.focusIn(outside);
    outside.remove();
    fireEvent.focus(screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder));
    await waitFor(() => expect(state.listed).toBeGreaterThan(listedAtOpen));
    console.info('[rec-askone] model lists: at open ' + String(listedAtOpen) + ', after set up ' + String(state.listed));
    expect(await screen.findByRole('button', { name: 'Send' })).toBeTruthy();
  } finally {
    window.removeEventListener(OPEN_SETTINGS_EVENT, opened);
  }
});

it('finding 4: on the web (no Accounts) the line stays without a dead button', async () => {
  state.sources = [];
  sheet();
  fireEvent.click(screen.getByRole('button', { name: RECORDED_ASK_ONE_OPEN_V1 }));
  await screen.findByText(RECORDED_SHEET_SHORT_COPY.noRecipient);
  expect(screen.queryByRole('button', { name: RECORDED_SHEET_SHORT_COPY.setUpModel })).toBeNull();
});

it('finding 13: the sheet\'s scrim is light, so the edited photo stays readable behind it', () => {
  sheet();
  expect(RECORDED_SHEET_OVERLAY_CLASS_V1).toBe('!bg-black/15');
  const overlay = document.querySelector('[data-state="open"].fixed.inset-0');
  expect(overlay?.className).toContain(RECORDED_SHEET_OVERLAY_CLASS_V1);
});
