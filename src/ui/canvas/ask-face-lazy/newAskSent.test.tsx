// @vitest-environment jsdom
/** What leaves the page before a press, with everything that can send or pay behind one counter. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskSends } from '@/lib/automation/askFace/askFace';
import { useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { openProgramForWish, useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const fake = vi.hoisted(() => ({ calls: [] as string[], choice: { on: true, isForced: false, isKnown: false }, isStored: true, fails: false, asks: false }));
vi.mock('@/lib/platform/host/platformHost', async (original) => {
  const own = await original<{ getPlatformHost: () => object }>(), ok = (value: unknown) => Promise.resolve({ ok: true, value });
  const noted = (name: string, value: unknown) => () => { fake.calls.push(name); return ok(value); };
  const choose = (part: object) => { if (!fake.isStored) return Promise.resolve({ ok: false, code: 'failed' }); fake.choice = { ...fake.choice, ...part }; return ok(fake.choice); };
  return { ...own, getPlatformHost: () => ({
    ...own.getPlatformHost(),
    ai: { list: noted('ai.list', { providers: [] }), run: noted('ai.run', null), cancel: noted('ai.cancel', null) },
    models: { status: noted('models.status', { available: ['isnet'] }), segment: noted('models.segment', null) },
    programBox: { status: () => ok(fake.choice), choose, known: () => choose({ isKnown: true }), start: noted('box.start', null), step: noted('box.step', null), end: () => ok(null) },
  }) };
});
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), consentToWrite: () => ({}),
  programWriters: () => { fake.calls.push('ai.list'); return Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered', paidBy: 'plan' }]); },
  askConnected: () => () => { fake.calls.push('writer'); return fake.fails ? Promise.reject(new Error('no answer')) : new Promise(() => undefined); },
}));
vi.mock('@/lib/automation/generalImage/chainClient', () => ({
  chainCan: () => { fake.calls.push('engine.can'); return Promise.resolve({ ask: fake.asks, paint: false, say: '' }); },
  engineAsk: () => { fake.calls.push('engine.ask'); return new Promise(() => undefined); }, enginePaint: () => { fake.calls.push('engine.paint'); return new Promise(() => undefined); },
}));
vi.mock('./photoPorts', async original => ({ ...await original<object>(), readOpenPhoto: () => Promise.resolve({ width: 1, height: 1, data: new Uint8ClampedArray(4).fill(255) }) }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({}) }));
vi.mock('@/lib/export/encoderWorker', () => ({ encodeInWorker: () => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(1)) }) }));

import { rememberKeptWish } from '@/lib/automation/askFace/editBefore';
import { lookAhead } from './askAhead';
import { AskFaceWindow } from './AskFaceWindow';
import { chooseNewAsk, whatIsNotKept } from './newAskSetting';
import { programRoad } from './programRoad';

/**
 * These only look at what is on this Mac. `models.segment` is the cut-out model: it runs on this Mac, only after the press on Ask, and nothing leaves by it
 * (allowed for this one name on 30 December, when wishes about photos came to be written as lines). `beforeAsk` holds that it never runs earlier.
 */
const LOOKS = ['ai.list', 'models.status', 'engine.can', 'models.segment'], sent = (): string[] => fake.calls.filter(name => !LOOKS.includes(name));
/** Nothing has gone out, and the cut-out model has not run either. */
const beforeAsk = (): void => { expect(sent()).toEqual([]); expect(fake.calls).not.toContain('models.segment'); };
const press = async (name: string): Promise<void> => { if (name === 'Ask') beforeAsk(); const button = await screen.findByRole('button', { name }); await waitFor(() => { expect(button.hasAttribute('disabled')).toBe(false); }); await act(async () => { fireEvent.click(button); await Promise.resolve(); }); };

beforeEach(() => {
  Object.assign(fake, { calls: [], choice: { on: true, isForced: false, isKnown: false }, isStored: true, fails: false, asks: false });
  HTMLElement.prototype.checkVisibility = () => true;
  URL.createObjectURL = () => 'blob:none'; URL.revokeObjectURL = () => undefined;
  vi.stubGlobal('fetch', () => { fake.calls.push('fetch'); return Promise.reject(new Error('no net')); });
  document.body.innerHTML = '<div id="canvas-workspace"></div>';
  useEditorStore.setState({ resourceBridge: { captureCompositeSample: () => ({ width: 1, height: 1, data: new Uint8Array(4) }) } as never });
  useEditorStore.getState().setDocument(createBlankDocument(20, 20));
  useProgramBoxWindow.setState({ on: true, isNew: true, isAlive: false, older: false, open: true, wish: 'Paint the wall', files: null, begun: null, wantsEarlier: false, unsaid: '' });
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useEditorStore.setState({ resourceBridge: null }); });

it('sends nothing until the person has read the first card and then pressed Ask', async () => {
  render(<AskFaceWindow />);
  await screen.findByRole('button', { name: 'Go On' });
  expect(fake.calls).toEqual([]);
  await press('Go On');
  expect(fake.choice.isKnown).toBe(true);
  await screen.findByRole('button', { name: 'See What Is Sent' });
  beforeAsk();
  await press('Ask');
  await waitFor(() => { expect(sent()).toEqual(['writer']); });
});

it('names on the first card, before anything else, all that can go: names, places at full size, the address of the account', async () => {
  useProgramBoxWindow.setState({ isPartlyHere: true });
  render(<AskFaceWindow />);
  const card = (await screen.findByRole('button', { name: 'Go On' })).closest('[data-new-ask-card]')!.textContent;
  for (const told of ['your words', 'names of your files and layers', 'small pictures', 'full size', 'e-mail address and number of your account', 'a number for this Mac', 'This Mac can do only a part of this by itself']) expect(card, told).toContain(told);
  await press('Go On');
  // The bar says the same of this very wish, as long as these are the words.
  await screen.findByText(/only a part of this by itself/u);
  await press('See What Is Sent');
  await screen.findByText(/e-mail address and number of your account/u);
  beforeAsk();
  useProgramBoxWindow.setState({ isPartlyHere: false });
});

it('says before Ask that Claude looks at the result with the photos once more, and none of that goes out before', async () => {
  useProgramBoxWindow.setState({ isNew: false });
  fake.asks = true;
  render(<AskFaceWindow />);
  // The line that one press in Ask's box sends by says it, too.
  const says = (await lookAhead({} as never, null, new AbortController().signal))!.says;
  expect(says).toMatch(/^Sends your words, the names of the photo and its layers and pictures of this photo and of the result, some close up at full size, to Claude\. It uses your Claude plan; past its limit it may cost money\.$/u);
  await screen.findByText(says);
  await press('See What Is Sent');
  await screen.findByText(/Before you see the result, Claude looks at it close up.*the photos you gave once more, small/su);
  // The first line names the plan alone; what it may cost stands here, with its condition.
  await screen.findByText(/adds the e-mail address and number of your account, a number for this Mac and which system it runs/u);
  await screen.findByText(/If usage credits are switched on for your account, it may cost money past your plan’s limit\./u);
  beforeAsk();
  await press('Ask');
  // The look waits for a result: until there is one, only the writer has been asked.
  await waitFor(() => { expect(sent()).toEqual(['writer']); });
});

it('names no pictures and nobody who looks at them in the line over Ask once they are left out, and still the cost', async () => {
  useProgramBoxWindow.setState({ isNew: false });
  fake.asks = true;
  render(<AskFaceWindow />);
  await press('See What Is Sent');
  expect(document.querySelector('[data-ask-under]')?.textContent).toMatch(/pictures of this photo/u);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Send the small pictures, too' }));
  expect(document.querySelector('[data-ask-under]')?.textContent).toMatch(/^Sends your words, the names of the photo and its layers and what was made of them to Claude\. It uses your Claude plan; past its limit it may cost money\./u);
  beforeAsk();
});

it('names a chosen list in the line over Ask, for what stands in it goes out', async () => {
  const on = new AbortController().signal, file = (name: string): File => new File(['x'], name);
  expect((await lookAhead({} as never, [file('a.jpg'), file('prices.csv')], on))?.says).toMatch(/^Sends your words, your list.* to Claude\./u);
  expect((await lookAhead({} as never, [file('a.jpg')], on))?.says).not.toMatch(/your list/u);
});

it('goes off from the first card without having looked at anything', async () => {
  render(<AskFaceWindow />);
  await press('Turn Off');
  await waitFor(() => { expect(useProgramBoxWindow.getState()).toMatchObject({ on: false, open: false }); });
  expect(fake.choice.on).toBe(false);
  expect(fake.calls).toEqual([]);
});

it('leaves work in the bar where it is when it goes off in the middle, and goes with the end of it', async () => {
  useProgramBoxWindow.setState({ isNew: false });
  render(<AskFaceWindow />);
  await press('Ask');
  expect(await whatIsNotKept()).toEqual({ is: 'bar' });
  fake.isStored = false;
  expect(await chooseNewAsk(false)).toBe(false);
  expect(useProgramBoxWindow.getState().on).toBe(true);
  fake.isStored = true;
  await act(async () => { await chooseNewAsk(false); });
  expect(useProgramBoxWindow.getState()).toMatchObject({ on: false, open: true, isAlive: true });
  await press('Stop');
  await press('Try Again');
  await waitFor(() => { expect(useProgramBoxWindow.getState().open).toBe(false); });
});

const inBox = (): string | undefined => useAskWorkspaceDraftStore.getState().pending?.text;
it('gives unsent words back to the panel, whether it is closed or turned off, and drops none for want of room', async () => {
  useProgramBoxWindow.setState({ isNew: false });
  render(<AskFaceWindow />);
  await press('Close');
  await waitFor(() => { expect(inBox()).toBe('Paint the wall'); });
  expect(useProgramBoxWindow.getState()).toMatchObject({ open: false, wantsEarlier: false });
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: true });
  act(() => { useProgramBoxWindow.setState({ open: true }); });
  await screen.findByRole('button', { name: 'Ask' });
  await act(async () => { await chooseNewAsk(false); });
  await waitFor(() => { expect(useProgramBoxWindow.getState().unsaid).toBe('Paint the wall'); });
  beforeAsk();
});

it('goes on with what a press in the box has begun: it is sent once, and never again by a bar put up anew', async () => {
  useProgramBoxWindow.setState({ isNew: false, open: false });
  const ahead = await lookAhead({} as never, null, new AbortController().signal);
  expect(ahead?.says).toMatch(/^Sends your words.* to Claude\. It uses your Claude plan/u);
  // The photo tools are not there in this one, and a result that looks wrong goes back to the writer all the same.
  expect(ahead?.says).toMatch(/and of the result/u);
  beforeAsk();
  act(() => { openProgramForWish('Paint the wall', null, ahead!.begin('Paint the wall')); });
  expect(useProgramBoxWindow.getState().isAlive).toBe(true);
  render(<StrictMode><AskFaceWindow /></StrictMode>);
  await screen.findByRole('button', { name: 'Stop' });
  await waitFor(() => { expect(sent()).toEqual(['writer']); });
  expect(useProgramBoxWindow.getState()).toMatchObject({ begun: null, isAlive: true });
  cleanup();
  useProgramBoxWindow.setState({ open: true });
  render(<AskFaceWindow />);
  await screen.findByRole('button', { name: 'Ask' });
  expect(sent()).toEqual(['writer']);
});

it('offers the earlier Ask when it gives up: the words go there once, by a press, and nothing is sent by it', async () => {
  useProgramBoxWindow.setState({ isNew: false });
  fake.fails = true;
  render(<AskFaceWindow />);
  await press('Ask');
  await screen.findByRole('button', { name: 'Use Earlier Ask' });
  const before = sent().length;
  useAskWorkspaceDraftStore.setState({ composerOccupied: true });
  await press('Use Earlier Ask');
  await screen.findByText(/has other words in its box/u);
  expect(useProgramBoxWindow.getState()).toMatchObject({ open: true, wantsEarlier: false });
  useAskWorkspaceDraftStore.setState({ composerOccupied: false });
  await press('Use Earlier Ask');
  await waitFor(() => { expect(useProgramBoxWindow.getState()).toMatchObject({ open: false, wantsEarlier: true }); });
  expect(inBox()).toBe('Paint the wall');
  expect(sent()).toHaveLength(before);
});

it('tells the maker which edit "a bit less" means while that edit is the newest one, and shows the same in what is sent', async () => {
  const text = async (words: string) => (await programRoad({} as never).sends(null, new AbortController().signal) as AskSends).text({ words, files: null, pictures: false });
  const step = { undo: () => undefined, redo: () => undefined }, { history } = useEditorStore.getState();
  useEditorStore.setState({ history: { ...history, undoStack: [step] } as never });
  expect(await text('a bit less')).not.toContain('Give the mug a soft glow');
  rememberKeptWish(step, 'Give the mug a soft glow');
  expect(await text('a bit less')).toContain('Give the mug a soft glow');
  expect(await text('Make it blue')).not.toContain('Give the mug a soft glow');
  useEditorStore.setState({ history: { ...history, undoStack: [step, {}] } as never });
  expect(await text('a bit less')).not.toContain('Give the mug a soft glow');
  useEditorStore.setState({ history });
});
