// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { getPlatformHost, installPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { beginAskAreaPendingRequest, cancelAskAreaPendingRequest, getAskAreaRawState, resetAskAreaState, subscribeAskAreaPendingRequestComplete } from './area/askAreaState';
import type { AskAreaThing } from './area/askAreaThings';
import type { FoundOnPhoto } from './namedThingOnPhoto';

const W = 40, H = 30;
const finds = vi.hoisted(() => ({ answer: null as unknown, words: [] as string[] }));
vi.mock('./namedThingOnPhoto', () => ({
  mayFindByName: () => true,
  findOnPhoto: async (_document: unknown, name: string, _takesOut: boolean, _signal: AbortSignal, onLooking: () => void) => { finds.words.push(name); onLooking(); return finds.answer; },
  markOfFound: async () => new Float32Array(40 * 30).fill(1, 0, 90),
}));
const { AskNamedAreaSeat } = await import('./useAskTap');

const thing = (id: string): AskAreaThing => ({ id, name: 'the bottle', area: .1, alpha: new Uint8Array(W * H), person: false, x: .5, y: .5, box: { left: 0, top: 0, width: .5, height: .5 }, picture: { size: 0, rgba: new Uint8ClampedArray(0) } });
const found = (how: FoundOnPhoto['found'], ...things: AskAreaThing[]): FoundOnPhoto => ({ found: how, things, all: things[0] ?? null, width: W, height: H });
const request = (text: string) => ({ key: 'one', text, prompt: 'Click it.', mode: 'point' as const });
const web = getPlatformHost(), completed = vi.fn();
const withFinder = (available: string[]): PlatformHost => ({ ...web, models: { status: async () => ({ ok: true, value: { available } }), segment: vi.fn() } as unknown as PlatformHost['models'] });
const Seat = ({ text, arm = null }: { text: string; arm?: (() => void) | null }) => <AskNamedAreaSeat pending={getAskAreaRawState().pendingRequest} request="one" words={text} arm={arm} />;
let stop = () => undefined as void;

beforeEach(() => {
  document.body.innerHTML = '<div id="canvas-workspace"></div>';
  useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Photo'));
  installPlatformHost(withFinder(['sam31']));
  resetAskAreaState(); finds.words = []; completed.mockClear(); stop = subscribeAskAreaPendingRequestComplete(completed);
});
afterEach(() => { cleanup(); stop(); installPlatformHost(web); });

it('goes on by itself where one thing fits and it is sure', async () => {
  finds.answer = found('one', thing('a')); beginAskAreaPendingRequest(request('make the bottle brighter'));
  render(<Seat text="make the bottle brighter" />);
  await waitFor(() => { expect(completed).toHaveBeenCalledTimes(1); });
  expect(finds.words).toEqual(['the bottle']);
  expect(getAskAreaRawState()).toMatchObject({ pendingRequest: null, toolMode: 'idle' });
  expect(getAskAreaRawState().entry).not.toBeNull();
});

it('numbers what fits, and waits for the person to choose', async () => {
  finds.answer = found('ask', thing('a'), thing('b')); beginAskAreaPendingRequest(request('make the bottle brighter'));
  render(<Seat text="make the bottle brighter" />);
  await screen.findByText('More than one could be the bottle. Press its number.');
  expect(completed).not.toHaveBeenCalled();
  fireEvent.click(document.querySelector('[data-ask-number="2"]')!);
  await waitFor(() => { expect(completed).toHaveBeenCalledTimes(1); });
});

it('asks about one it is unsure of', async () => {
  finds.answer = found('ask', thing('a')); beginAskAreaPendingRequest(request('make the bottle brighter'));
  render(<Seat text="make the bottle brighter" />);
  await screen.findByText('Is this the bottle?');
  expect(completed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
  await waitFor(() => { expect(completed).toHaveBeenCalledTimes(1); });
});

it('says it when the thing is not there, and still waits for the click', async () => {
  finds.answer = found('none'); beginAskAreaPendingRequest(request('make the umbrella brighter'));
  render(<Seat text="make the umbrella brighter" />);
  await screen.findByText('I can’t find the umbrella in the photo.');
  expect(getAskAreaRawState().pendingRequest?.key).toBe('one');
});

it('starts the wait itself once, only where things are found by name, and not again after Cancel', async () => {
  const arm = vi.fn(() => { beginAskAreaPendingRequest(request('make the umbrella brighter')); }), text = 'make the umbrella brighter';
  finds.answer = found('none');
  installPlatformHost(withFinder([]));
  const view = render(<Seat text={text} arm={arm} />);
  await act(async () => { await Promise.resolve(); });
  expect(arm).not.toHaveBeenCalled();
  view.unmount(); installPlatformHost(withFinder(['sam31']));
  const again = render(<Seat text={text} arm={arm} />);
  await waitFor(() => { expect(arm).toHaveBeenCalledTimes(1); });
  again.rerender(<Seat text={text} />);
  act(() => { cancelAskAreaPendingRequest('one'); });
  again.rerender(<Seat text={text} arm={arm} />);
  await act(async () => { await Promise.resolve(); });
  expect(arm).toHaveBeenCalledTimes(1);
});
