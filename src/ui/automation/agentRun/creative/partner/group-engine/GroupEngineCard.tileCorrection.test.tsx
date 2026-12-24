// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskSetEngineSpend } from '@/ui/automation/agentRun/creative/partner/askSetEngineAllowance';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import type { AskSetCorrectionOutcome, AskSetEngineResult, AskSetTileView } from '@/ui/automation/agentRun/creative/partner/askSetTypes';
import { AskSetTileCorrection, AskSetTileCorrections } from './GroupEngineCard';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const REQUEST = 'remove the price sticker';
const WRONG = 'the left edge is rough';

const COST: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 2_000_000, onOpenEngine: () => undefined,
  recipients: 'openai', sharePreviews: true, imageServiceEnabled: true, consentKey: 'confirmed',
};
const SPEND = { assignmentId: 'set', consentKey: 'confirmed', remainingMicros: 960_000, heldMicros: 0, calls: [] } as unknown as AskSetEngineSpend;

const result = (overrides: Partial<AskSetEngineResult> = {}): AskSetEngineResult =>
  ({ draft: 1, words: REQUEST, toCheck: null, correctUntil: 9e15, taskIds: ['task'], rounds: 1, ...overrides });

function photo(ordinal: number, overrides: Partial<AskSetTileView> = {}): AskSetTileView {
  return {
    id: `tile-${ordinal.toString()}`, ordinal, name: `Mug ${ordinal.toString()}`, projectId: 'project', projectRefId: `ref-${ordinal.toString()}`, tabId: null,
    status: 'ready', beforeUrl: 'blob:before', afterUrl: 'blob:after', checked: false, skipped: false, isReferenceSource: false, hasFace: false, isBlurry: false,
    matteConfidence: 'none', warmthScore: 0, brightnessScore: 0, note: '', busyAction: null, canUndo: false, engineDraft: true, engineResult: result(), ...overrides,
  };
}

/** Photos back in the queue with no task open, as a send from the start leaves one until the engine takes it. */
const queued = (ordinal: number) => photo(ordinal, { status: 'needs-engine', afterUrl: null, engineDraft: false, engineResult: undefined });

interface Scene {
  readonly tiles: readonly AskSetTileView[];
  readonly group?: 'first' | 'rest' | null;
  readonly engineRunning?: boolean;
  readonly spend?: AskSetEngineSpend | null;
  readonly cost?: AskSetEngineCostSummary;
}

/** The set as a made port: a correction stays out until the test ends it. */
function mountGrid(scene: Scene) {
  let end: (outcome: AskSetCorrectionOutcome) => void = () => undefined;
  const sends = {
    correctEnginePhoto: vi.fn((_tileId: string, _correction: string) => new Promise<AskSetCorrectionOutcome>(resolve => { end = resolve; })),
    requeueEngineTile: vi.fn((_tileId: string, _words: string) => true),
    startEngine: vi.fn((_key: string, _only?: ReadonlySet<string>, _press?: unknown, _words?: string) => Promise.resolve()),
  };
  const draw = ({ tiles, group = null, engineRunning = false, spend = SPEND, cost = COST }: Scene) =>
    <AskSetTileCorrections group={group} engineCost={cost} set={{ ...sends, view: { tiles, engineRunning, engineSpend: spend, projectId: 'project' } }}>
      {tiles.map(tile => <article key={tile.id} data-photo={tile.ordinal}><AskSetTileCorrection tile={tile} /></article>)}
    </AskSetTileCorrections>;
  const { rerender } = render(draw(scene));
  return { sends, show: (next: Scene) => { rerender(draw(next)); },
    ends: async (outcome: AskSetCorrectionOutcome) => { await act(async () => { end(outcome); await Promise.resolve(); }); } };
}

const open = (ordinal: number) => screen.queryByRole('button', { name: `Say what’s wrong with #${ordinal.toString()} Mug ${ordinal.toString()}` });
const field = (ordinal: number) => screen.getByRole<HTMLTextAreaElement>('textbox', { name: `Say what’s wrong with #${ordinal.toString()} Mug ${ordinal.toString()}` });
/** Opens one photo's form and writes in it; the short hold after the swap is over. */
function say(ordinal: number, words = WRONG) {
  fireEvent.click(open(ordinal)!);
  fireEvent.change(field(ordinal), { target: { value: words } });
  act(() => { vi.advanceTimersByTime(700); });
}
const press = (name: string) => { fireEvent.click(screen.getByRole('button', { name })); };

describe('correcting one result in the grid', () => {
  it('one press sends that one photo with what was written, and no other can go until it has ended', async () => {
    const { sends, ends } = mountGrid({ tiles: [photo(1), photo(2)] });
    say(1);
    expect(screen.getByText('Only this photo is sent. About $0.04, never more than $0.96, what is left of your spending limit.')).toBeTruthy();
    expect(sends.correctEnginePhoto).not.toHaveBeenCalled();
    const send = screen.getByRole('button', { name: 'Send Correction' });
    // Twice in one turn, before anything is drawn again: still one send.
    act(() => { send.click(); send.click(); });
    press('Send Correction');
    expect(sends.correctEnginePhoto.mock.calls).toEqual([['tile-1', WRONG]]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]!);
    say(2, 'too dark');
    press('Send Correction');
    expect(screen.getByText('Wait until the image engine has finished.')).toBeTruthy();
    expect(sends.correctEnginePhoto).toHaveBeenCalledTimes(1);
    await ends('sent');
    press('Send Correction');
    expect(sends.correctEnginePhoto.mock.calls[1]).toEqual(['tile-2', 'too dark']);
    expect(sends.requeueEngineTile).not.toHaveBeenCalled();
    expect(sends.startEngine).not.toHaveBeenCalled();
  });

  it('says whether the round gave a new result, and keeps the words when it did not', async () => {
    const { sends, show, ends } = mountGrid({ tiles: [photo(1)] });
    say(1);
    press('Send Correction');
    show({ tiles: [photo(1, { engineCorrecting: true })] });
    expect(screen.getByRole('status').textContent).toBe('Correcting this photo…');
    expect(screen.queryByRole('button')).toBeNull();
    show({ tiles: [photo(1)] });
    await ends('sent');
    expect(screen.getByRole('status').textContent).toMatch(/^That correction gave no new result/);
    expect(field(1).value).toBe(WRONG);
    act(() => { vi.advanceTimersByTime(700); });
    press('Send Correction');
    expect(sends.correctEnginePhoto).toHaveBeenCalledTimes(2);
    show({ tiles: [photo(1, { engineResult: result({ draft: 2 }) })] });
    await ends('sent');
    expect(screen.getByRole('status').textContent).toBe('Corrected. This is the new result.');
    // The next correction starts from nothing.
    fireEvent.click(open(1)!);
    expect(field(1).value).toBe('');
  });

  it.each<[string, Partial<Scene>, Partial<AskSetTileView>]>([
    ['another connection than the one confirmed for this set', { cost: { ...COST, consentKey: 'another' } }, {}],
    ['no connection', { cost: { ...COST, consentKey: undefined } }, {}],
    ['a spend record that cannot be read', { spend: null }, {}],
    ['a group waiting on its first photo', { group: 'first' }, {}],
    ['a kept photo', {}, { status: 'kept' }],
    ['a skipped photo', {}, { skipped: true }],
    ['a photo the engine asked something about', {}, { engineQuestion: { text: 'Which one?', intentRevision: 0 } as AskSetTileView['engineQuestion'] }],
    ['a photo whose task has not finished a round', {}, { engineResult: undefined }],
    ['a photo made on this device', {}, { engineDraft: false, engineResult: undefined }],
  ])('is not offered with %s', (_, scene, tile) => {
    mountGrid({ tiles: [photo(1, tile)], ...scene });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers no send once the money left cannot cover it', () => {
    mountGrid({ tiles: [photo(1)], spend: { ...SPEND, remainingMicros: 0 } });
    fireEvent.click(open(1)!);
    expect(screen.getByText('What is left of your spending limit cannot cover another photo.')).toBeTruthy();
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Cancel']);
  });

  it('keeps what was written while the photo is out of the window, and after Escape, which leaves only the form', () => {
    const outer = vi.fn();
    document.body.addEventListener('keydown', outer);
    const { show } = mountGrid({ tiles: [photo(1)] });
    say(1);
    show({ tiles: [] });
    show({ tiles: [photo(1)] });
    expect(field(1).value).toBe(WRONG);
    field(1).focus();
    const event = fireEvent.keyDown(field(1), { key: 'Escape' });
    expect(event).toBe(false);
    expect(document.activeElement).toBe(open(1));
    fireEvent.click(open(1)!);
    expect(document.activeElement).toBe(field(1));
    expect(field(1).value).toBe(WRONG);
    document.body.removeEventListener('keydown', outer);
  });
});

describe('a result whose task is over', () => {
  const late = (ordinal: number) => photo(ordinal, { engineResult: result({ correctUntil: null }) });

  it('goes again from the start: that photo alone, under the confirmed connection, with all the words shown', async () => {
    const { sends, show } = mountGrid({ tiles: [late(1), photo(2)] });
    say(1);
    expect(screen.getByText(/sent again from the start with “remove the price sticker” and what you write here, and this result is replaced/)).toBeTruthy();
    press('Send It Again from the Start');
    expect(sends.requeueEngineTile.mock.calls).toEqual([['tile-1', `${REQUEST}\n${WRONG}`]]);
    expect(sends.startEngine.mock.calls).toEqual([['confirmed', new Set(['tile-1']), undefined, `${REQUEST}\n${WRONG}`]]);
    expect(sends.correctEnginePhoto).not.toHaveBeenCalled();
    // The engine turned it down: the photo is queued with nothing running, so the same send stays in reach, never by itself.
    await act(async () => { await Promise.resolve(); });
    show({ tiles: [queued(1), photo(2)] });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(sends.startEngine).toHaveBeenCalledTimes(1);
    expect(screen.getByText(`“${REQUEST} ${WRONG}”`)).toBeTruthy();
    expect(screen.getByText('Only this photo is sent. About $0.04, never more than $0.96, what is left of your spending limit.')).toBeTruthy();
    press('Send It Again from the Start');
    expect(sends.startEngine.mock.calls[1]).toEqual(sends.startEngine.mock.calls[0]);
  });

  it.each<[string, Partial<Scene>]>([['while the engine works on another photo', { engineRunning: true }], ['between two of a group’s photos', { group: 'rest' }]])(
    'waits %s, because it would take the engine from it', (_, scene) => {
      const { sends } = mountGrid({ tiles: [late(1)], ...scene });
      say(1);
      press('Send It Again from the Start');
      expect(screen.getByText('Wait until the image engine has finished.')).toBeTruthy();
      expect(sends.requeueEngineTile).not.toHaveBeenCalled();
      expect(sends.startEngine).not.toHaveBeenCalled();
    });

  it('a photo the set would not queue is not started, and the result stays', () => {
    const { sends } = mountGrid({ tiles: [late(1)] });
    sends.requeueEngineTile.mockReturnValue(false);
    say(1);
    press('Send It Again from the Start');
    expect(sends.startEngine).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toMatch(/^Nothing was sent\./);
    expect(field(1).value).toBe(WRONG);
  });

  it('a queued photo this never sent has no send here', () => {
    mountGrid({ tiles: [queued(1)] });
    expect(screen.queryByRole('button')).toBeNull();
  });
});
