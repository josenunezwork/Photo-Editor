// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskSetEngineSpend } from '@/ui/automation/agentRun/creative/partner/askSetEngineAllowance';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import type { AskSetCorrectionOutcome, AskSetEngineResult, AskSetPressEnd, AskSetTileView } from '@/ui/automation/agentRun/creative/partner/askSetTypes';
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
  ({ draft: 1, words: REQUEST, told: REQUEST, toCheck: null, correctUntil: 9e15, taskIds: ['task'], rounds: 1, ...overrides });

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
  readonly setKey?: number;
  readonly group?: 'first' | 'rest' | null;
  readonly engineRunning?: boolean;
  readonly spend?: AskSetEngineSpend | null;
  readonly cost?: AskSetEngineCostSummary;
}

/** The set as a made port: a correction stays out until the test ends it. */
function mountGrid(scene: Scene) {
  let end: (outcome: AskSetCorrectionOutcome) => void = () => undefined;
  const sends = {
    correctEnginePhoto: vi.fn((_tileId: string, _words: string) => new Promise<AskSetCorrectionOutcome>(resolve => { end = resolve; })),
    enginePhotoAsShown: vi.fn((_tileId: string): Promise<'as-shown' | 'changed' | 'not-sent'> => Promise.resolve('as-shown')),
    requeueEngineTile: vi.fn((_tileId: string, _words: string) => true),
    startEngine: vi.fn((_key: string, _only?: ReadonlySet<string>, _press?: unknown, _words?: string) => Promise.resolve()),
    /** What each press since the last reset of this finds, whenever it asks. */
    enginePress: vi.fn(() => (): AskSetPressEnd | null => null),
    enginePhotoGone: vi.fn((_tileId: string) => () => false),
  };
  const draw = ({ tiles, setKey = 1, group = null, engineRunning = false, spend = SPEND, cost = COST }: Scene) =>
    <AskSetTileCorrections group={group} engineCost={cost} set={{ ...sends, view: { setKey, tiles, engineRunning, engineSpend: spend, projectId: 'project' } }}>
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
/** What a press set off has run up to where the set or the person comes next. */
const settled = () => act(async () => { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); });

describe('correcting one result in the grid', () => {
  it('one press sends that one photo with the words shown, and no other can go until it has ended', async () => {
    const { sends, ends } = mountGrid({ tiles: [photo(1), photo(2)] });
    say(1);
    expect(screen.getByText('Only this photo is sent. About $0.04, never more than $0.96, what is left of your spending limit.')).toBeTruthy();
    expect(sends.correctEnginePhoto).not.toHaveBeenCalled();
    const send = screen.getByRole('button', { name: 'Send Correction' });
    // Twice in one turn, before anything is drawn again: still one send.
    act(() => { send.click(); send.click(); });
    press('Send Correction');
    expect(sends.correctEnginePhoto.mock.calls).toEqual([['tile-1', `${REQUEST}\n${WRONG}`]]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]!);
    say(2, 'too dark');
    press('Send Correction');
    expect(screen.getByText('Wait until the image engine has finished.')).toBeTruthy();
    expect(sends.correctEnginePhoto).toHaveBeenCalledTimes(1);
    await ends('sent');
    press('Send Correction');
    expect(sends.correctEnginePhoto.mock.calls[1]).toEqual(['tile-2', `${REQUEST}\ntoo dark`]);
    expect(sends.requeueEngineTile).not.toHaveBeenCalled();
    expect(sends.startEngine).not.toHaveBeenCalled();
  });

  it('a correction still out from the last set neither holds up nor reports in the next one', async () => {
    const { sends, show, ends } = mountGrid({ tiles: [photo(1)] });
    say(1);
    press('Send Correction');
    show({ tiles: [photo(1)], setKey: 2 });
    // The photo is the same tile in both sets, and nothing was said about it in this one.
    await ends('sent');
    expect(screen.queryByRole('status')).toBeNull();
    say(1, 'too dark');
    press('Send Correction');
    expect(sends.correctEnginePhoto.mock.calls[1]).toEqual(['tile-1', `${REQUEST}\ntoo dark`]);
  });

  it('a correction out in this set goes on holding it up when the last set’s ends', async () => {
    const { sends, show } = mountGrid({ tiles: [photo(1), photo(2)] });
    const outs: ((outcome: AskSetCorrectionOutcome) => void)[] = [];
    sends.correctEnginePhoto.mockImplementation(() => new Promise(resolve => { outs.push(resolve); }));
    say(1);
    press('Send Correction');
    show({ tiles: [photo(1), photo(2)], setKey: 2 });
    say(1, 'too dark');
    press('Send Correction');
    expect(outs).toHaveLength(2);
    await act(async () => { outs[0]!('sent'); await Promise.resolve(); });
    say(2, 'too light');
    expect(screen.getAllByRole('button', { name: 'Send Correction' }).at(-1)!.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getAllByRole('button', { name: 'Send Correction' }).at(-1)!);
    expect(outs).toHaveLength(2);
  });

  it('says that the round gave a new result, and the next correction starts from nothing', async () => {
    const { show, ends } = mountGrid({ tiles: [photo(1)] });
    say(1);
    press('Send Correction');
    show({ tiles: [photo(1, { engineCorrecting: true })] });
    expect(screen.getByRole('status').textContent).toBe('Correcting this photo…');
    expect(screen.queryByRole('button')).toBeNull();
    show({ tiles: [photo(1, { engineResult: result({ draft: 2, words: `${REQUEST}\n${WRONG}`, told: `${REQUEST}\n${WRONG}` }) })] });
    await ends('sent');
    expect(screen.getByRole('status').textContent).toBe('Corrected. This is the new result.');
    fireEvent.click(open(1)!);
    expect(field(1).value).toBe('');
  });

  it('a round that gave nothing new keeps what was written, and its task, which holds those words now, takes no others', async () => {
    const { sends, show, ends } = mountGrid({ tiles: [photo(1)] });
    say(1);
    press('Send Correction');
    show({ tiles: [photo(1, { engineResult: result({ told: `${REQUEST}\n${WRONG}` }) })] });
    await ends('sent');
    expect(screen.getByRole('status').textContent).toMatch(/^That correction gave no new result/);
    expect(field(1).value).toBe(WRONG);
    expect(screen.queryByRole('button', { name: 'Send Correction' })).toBeNull();
    fireEvent.change(field(1), { target: { value: 'too dark' } });
    act(() => { vi.advanceTimersByTime(700); });
    press('Send It Again from the Start');
    await settled();
    expect(sends.correctEnginePhoto).toHaveBeenCalledTimes(1);
    expect(sends.startEngine.mock.calls).toEqual([['confirmed', new Set(['tile-1']), undefined, `${REQUEST}\ntoo dark`]]);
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

  it.each<[string, Partial<AskSetEngineSpend>, string]>([
    ['cannot cover it', { remainingMicros: 0 }, 'What is left of your spending limit cannot cover another photo.'],
    ['may not be used any more', { blocked: true }, 'Nothing more is sent on this spending limit.'],
  ])('offers no send once the money left %s, and says which it is', async (_, spend, why) => {
    const { sends, show } = mountGrid({ tiles: [photo(1)], spend: { ...SPEND, ...spend } });
    fireEvent.click(open(1)!);
    expect(screen.getByText(why)).toBeTruthy();
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Cancel']);
    // The same for a photo already waiting to go again with its own words.
    show({ tiles: [photo(1, { engineResult: result({ correctUntil: null }) })] });
    fireEvent.change(field(1), { target: { value: WRONG } });
    act(() => { vi.advanceTimersByTime(700); });
    press('Send It Again from the Start');
    await settled();
    expect(sends.startEngine).toHaveBeenCalledTimes(1);
    show({ tiles: [queued(1)], spend: { ...SPEND, ...spend } });
    expect(screen.getByText(why)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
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
    await settled();
    expect(sends.requeueEngineTile.mock.calls).toEqual([['tile-1', `${REQUEST}\n${WRONG}`]]);
    expect(sends.startEngine.mock.calls).toEqual([['confirmed', new Set(['tile-1']), undefined, `${REQUEST}\n${WRONG}`]]);
    expect(sends.correctEnginePhoto).not.toHaveBeenCalled();
    // The engine turned it down: the photo is queued with nothing running, so the same send stays in reach, never by itself.
    show({ tiles: [queued(1), photo(2)] });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(sends.startEngine).toHaveBeenCalledTimes(1);
    expect(screen.getByText(`“${REQUEST} ${WRONG}”`)).toBeTruthy();
    expect(screen.getByText('Only this photo is sent. About $0.04, never more than $0.96, what is left of your spending limit.')).toBeTruthy();
    press('Send It Again from the Start');
    await settled();
    expect(sends.startEngine.mock.calls[1]).toEqual(sends.startEngine.mock.calls[0]);
    // Another limit confirmed since: the set's own prompt asks for it now and sends these words, so they stay in view.
    show({ tiles: [queued(1), photo(2)], cost: { ...COST, consentKey: 'another' } });
    expect(screen.getByText(`“${REQUEST} ${WRONG}”`)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each(['with its result on screen', 'waiting in the queue'] as const)('a photo that is not the one Before showed is not sent %s: the press says so, and only another one sends it', async where => {
    const { sends, show } = mountGrid({ tiles: [late(1)] });
    say(1);
    let shown = { beforeUrl: 'blob:before-now', enginePhotoChanged: true, engineResult: result({ correctUntil: null }) } as Partial<AskSetTileView>;
    if (where === 'waiting in the queue') {
      press('Send It Again from the Start');
      await settled();
      show({ tiles: [queued(1)] });
      shown = { ...queued(1), beforeUrl: 'blob:before-now', enginePhotoChanged: true };
    }
    const calls = sends.startEngine.mock.calls.length;
    // As the set does: it draws Before again as it answers.
    sends.enginePhotoAsShown.mockImplementationOnce(async () => { show({ tiles: [photo(1, shown)] }); return 'changed'; });
    act(() => { vi.advanceTimersByTime(700); });
    press('Send It Again from the Start');
    await settled();
    // The second press of a double click comes before anyone can have looked at the new Before.
    press('Send It Again from the Start');
    await settled();
    expect(sends.startEngine).toHaveBeenCalledTimes(calls);
    expect(screen.getByRole('status').textContent).toMatch(/^Nothing was sent, because this photo may have changed\./);
    act(() => { vi.advanceTimersByTime(700); });
    press('Send It Again from the Start');
    await settled();
    expect(sends.startEngine.mock.calls.slice(calls)).toEqual([['confirmed', new Set(['tile-1']), undefined, `${REQUEST}\n${WRONG}`]]);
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

  it('a photo the set would not queue is not started, and the result stays', async () => {
    const { sends } = mountGrid({ tiles: [late(1)] });
    sends.requeueEngineTile.mockReturnValue(false);
    say(1);
    press('Send It Again from the Start');
    await settled();
    expect(sends.startEngine).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toMatch(/^Nothing was sent\./);
    expect(field(1).value).toBe(WRONG);
  });

  // Both ends are met by the set's own checks, on its way to the engine: the press had been good until then.
  it.each([
    ['stopped', 'Stopped before anything was sent.'],
    ['limit', 'Nothing was sent, because the spending limit or the image engine connection changed.'],
  ] as const)('the engine is started and the photo has not gone when its press ends (%s): the photo says so beside its words, until the next press', async (ended, line) => {
    const { sends, show } = mountGrid({ tiles: [late(1)] });
    let end = null as AskSetPressEnd | null;
    let started = () => undefined as void;
    sends.enginePress.mockImplementation(() => () => end);
    sends.startEngine.mockImplementationOnce(() => new Promise<void>(resolve => { started = resolve; }));
    say(1);
    press('Send It Again from the Start');
    await settled();
    show({ tiles: [queued(1)] });
    end = ended;
    started();
    await settled();
    expect(screen.getByRole('status').textContent).toBe(line);
    expect(screen.getByText(`“${REQUEST} ${WRONG}”`)).toBeTruthy();
    act(() => { vi.advanceTimersByTime(700); });
    end = null;
    let read = (_shown: 'as-shown') => undefined as void;
    sends.enginePhotoAsShown.mockImplementationOnce(() => new Promise(resolve => { read = resolve; }));
    press('Send It Again from the Start');
    await settled();
    // Nothing is known of this press yet, and nothing old is said of it.
    expect(screen.queryByRole('status')).toBeNull();
    read('as-shown');
    await settled();
    expect(sends.startEngine).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it.each(['before', 'after'] as const)('a press the next set put an end to, answered %s that set is drawn, is answered once on the same photo in it, with none of its words', async when => {
    const { sends, show } = mountGrid({ tiles: [late(1), photo(2)] });
    let end = null as AskSetPressEnd | null;
    let read = (_shown: 'not-sent') => undefined as void;
    sends.enginePress.mockImplementation(() => () => end);
    sends.enginePhotoAsShown.mockImplementationOnce(() => new Promise(resolve => { read = resolve; }));
    say(1);
    press('Send It Again from the Start');
    end = 'replaced';
    if (when === 'before') { read('not-sent'); await settled(); }
    show({ tiles: [queued(1), queued(2)], setKey: 2 });
    if (when === 'after') { read('not-sent'); await settled(); }
    expect([sends.requeueEngineTile.mock.calls, sends.startEngine.mock.calls]).toEqual([[], []]);
    expect(screen.getAllByRole('status').map(line => [line.closest('article')!.dataset.photo, line.textContent])).toEqual([['1', 'Your correction was not sent, because a new request started.']]);
    expect(screen.queryByText(/the left edge is rough/)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    // Its result in this set stands for itself, and a set later it is no news.
    show({ tiles: [photo(1), queued(2)], setKey: 2 });
    expect(screen.queryByRole('status')).toBeNull();
    show({ tiles: [queued(1), queued(2)], setKey: 3 });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('another limit confirmed while the photo was read: the line takes the form’s place, and the keyboard’s', async () => {
    const { sends, show } = mountGrid({ tiles: [late(1)] });
    let end = null as AskSetPressEnd | null;
    let read = (_shown: 'as-shown') => undefined as void;
    sends.enginePress.mockImplementation(() => () => end);
    sends.enginePhotoAsShown.mockImplementationOnce(() => new Promise(resolve => { read = resolve; }));
    say(1);
    screen.getByRole('button', { name: 'Send It Again from the Start' }).focus();
    press('Send It Again from the Start');
    end = 'limit';
    show({ tiles: [late(1)], cost: { ...COST, consentKey: 'another' } });
    read('as-shown');
    await settled();
    expect([sends.requeueEngineTile.mock.calls, sends.startEngine.mock.calls]).toEqual([[], []]);
    const line = screen.getByRole('status');
    expect(line.textContent).toBe('Nothing was sent, because the spending limit or the image engine connection changed.');
    expect(document.activeElement).toBe(line);
    // Back on what was confirmed for this set, the words are still there for another press.
    show({ tiles: [late(1)] });
    expect(field(1).value).toBe(WRONG);
  });

  it('a queued photo this never sent has no send here', () => {
    mountGrid({ tiles: [queued(1)] });
    expect(screen.queryByRole('button')).toBeNull();
  });
});
