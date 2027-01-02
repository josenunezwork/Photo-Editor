// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskRoadRun, AskFaceEvent, AskRoad } from '@/lib/automation/askFace/askFace';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { AskFace } from './AskFace';
import { lensPlace } from './AskFaceOnPhoto';

let send: (event: AskFaceEvent) => void = () => undefined;
const run = { sendsAtNo: false, goWithout: vi.fn(), agree: vi.fn(), stop: vi.fn(), still: vi.fn(), before: vi.fn(), keep: vi.fn((): ReturnType<AskRoadRun['keep']> => Promise.resolve(null)), drop: vi.fn(), leave: vi.fn(), holds: vi.fn(() => false), stillGoes: { to: 'Codex and Claude', hasPictures: true } };
const begin = vi.fn((_wish: unknown, to: typeof send) => { send = to; return run; });
const road: AskRoad = { sends: () => Promise.resolve({ short: () => 'Claude gets your words.', full: () => 'All of it.', pictures: [], text: () => 'the text' }), begin };
const file = (name: string) => new File([new Uint8Array(4)], name, { type: 'text/csv' });

beforeEach(() => { const host = document.createElement('div'); host.id = 'canvas-workspace'; document.body.append(host); });
afterEach(() => { run.holds.mockReturnValue(false); cleanup(); document.body.replaceChildren(); vi.clearAllMocks(); });

it('pays only by a press on Send, says the price before it, and lets a file in doubt be left out', async () => {
  const onClose = vi.fn();
  const { container } = render(<AskFace firstWish="" onClose={onClose} road={road} />);
  const chooser = document.querySelector('[data-ask-face-files]')!;
  await act(async () => { fireEvent.change(chooser, { target: { files: [file('a.csv'), file('b.csv')] } }); await Promise.resolve(); });
  const wish = screen.getByRole('textbox', { name: 'What should happen?' });
  fireEvent.change(wish, { target: { value: 'Sort them' } });
  fireEvent.keyDown(wish, { key: 'Enter' });
  expect(begin).toHaveBeenCalledTimes(1);
  act(() => { send({ kind: 'started', who: 'Claude', files: ['a.csv', 'b.csv'] }); send({ kind: 'plans', plan: { words: 'Paint two pictures.', aboutUsd: 0.12, mostUsd: 0.5, gets: 'Google gets both.' } }); });
  expect(screen.getByText('About 12 cents. Ask begins no picture that takes this past 50 cents. Google gets both.')).toBeTruthy();
  // The keyboard stands on the bar: a held Enter buys nothing.
  expect(document.activeElement?.getAttribute('data-ask-face')).toBe('plans');
  expect(run.agree).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(run.agree).toHaveBeenCalledWith(0.5);
  // Stopped after a paid reply: what it cost is still said.
  act(() => { send({ kind: 'spent', usd: 0.04 }); send({ kind: 'done', how: 'stopped' }); });
  expect(screen.getByRole('status').textContent).toContain('Paid so far: 4 cents.');
  act(() => { send({ kind: 'started', who: null, files: ['a.csv', 'b.csv'] }); });
  act(() => { for (const name of ['a.csv', 'b.csv']) send({ kind: 'made', name, from: name }); send({ kind: 'did', lines: ['Both are sorted.'], doubts: [{ name: 'b.csv', why: 'One row is empty.' }] }); send({ kind: 'done', how: 'finished' }); });
  fireEvent.click(screen.getByRole('button', { name: 'Leave Out' }));
  // Refused, as when the disk is full: it is said, and the result stays.
  run.keep.mockResolvedValueOnce('There is no room left on this Mac.');
  const save = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save 1 File' })); await Promise.resolve(); });
  await save();
  expect(screen.getByRole('alert').textContent).toBe('There is no room left on this Mac.');
  expect(onClose).not.toHaveBeenCalled();
  await save();
  expect(run.keep.mock.calls[0]).toEqual([['b.csv'], expect.any(Function), []]);
  expect(onClose).toHaveBeenCalledWith(true);
  expect(container).toBeTruthy();
});

it('puts the card up anew where it no longer holds: with why, the words, and what it costs now', async () => {
  const pays = ['Claude plan', 'Claude account billed by use · costs money'], changing: AskRoad = { begin, sends: () => Promise.resolve({ short: () => 'Claude gets your words.', full: () => 'All of it.', pays: pays.shift()!, pictures: [], text: () => 'the text' }) };
  render(<AskFace firstWish="A white ground" onClose={() => undefined} road={changing} />);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('Claude plan')).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  act(() => { send({ kind: 'started', who: 'Claude' }); });
  await act(async () => { send({ kind: 'card anew', why: 'Another sign-in pays.' }); await Promise.resolve(); });
  expect([screen.getByRole('alert').textContent, (screen.getByRole('textbox', { name: 'What should happen?' }) as HTMLTextAreaElement).value, screen.queryByText('Claude plan')]).toEqual(['Another sign-in pays.', 'A white ground', null]);
  expect(screen.getByText('Claude account billed by use · costs money')).toBeTruthy();
  // Nothing goes without another press.
  expect(begin).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  expect(begin).toHaveBeenCalledTimes(2);
});

it('hands out nothing unfinished as if it were done: the first button goes on', async () => {
  render(<AskFace firstWish="Take the cable away" onClose={() => undefined} road={road} />);
  await act(async () => { await Promise.resolve(); });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  expect(begin).toHaveBeenCalledTimes(1);
  const shown = (isUnfinished: boolean): void => act(() => { send({ kind: 'started', who: null }); send({ kind: 'did', lines: ['A state.'], keeps: [null], ...(isUnfinished ? { isUnfinished: true } : {}) }); send({ kind: 'done', how: 'finished' }); });
  shown(true);
  expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Keep Anyway' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Go On' }));
  expect(run.still).toHaveBeenCalledWith('Go on from there until all that I asked for is done.', 0);
  shown(false);
  expect(screen.queryByRole('button', { name: 'Go On' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Keep' })).toBeTruthy();
});

it('names what a press costs at most by key before it can be made: under Go On, and under Fix It', async () => {
  const costs = 'API key · up to 41 cents more for this wish', document = createBlankDocument(20, 20);
  useEditorStore.getState().setDocument(document);
  Object.assign(run, { nextPays: costs });
  try {
    render(<AskFace firstWish="Take the cable away" onClose={() => undefined} road={road} />);
    await act(async () => { await Promise.resolve(); });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
    act(() => { send({ kind: 'started', who: null }); send({ kind: 'did', lines: ['A state.'], keeps: [null], isUnfinished: true }); send({ kind: 'done', how: 'finished' }); });
    expect(screen.getByRole('button', { name: 'Go On' })).toBeTruthy();
    expect(screen.getByText(new RegExp(costs, 'u')).textContent).toContain('Go On sends your words again');
    act(() => { send({ kind: 'started', who: null }); send({ kind: 'did', lines: ['Done.'], keeps: [null], doubts: [{ why: 'An edge is rough.', box: { left: 1, top: 1, width: 4, height: 4 } }] }); send({ kind: 'done', how: 'finished' }); });
    const told = screen.getByRole('region', { name: 'An edge is rough.' }).textContent;
    for (const one of [costs, 'Codex and Claude', 'whole photo', 'the result', 'this place']) expect(told).toContain(one);
    expect(run.still).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Fix It' }));
    expect(run.still).toHaveBeenCalledTimes(1);
  } finally { Reflect.deleteProperty(run, 'nextPays'); }
});

it('has the way back to the earlier Ask before sending and after a result, and does not lose the result without a question', async () => {
  const onEarlier = vi.fn(() => null), onClose = vi.fn();
  render(<AskFace firstWish="Take the cable away" onClose={onClose} onEarlier={onEarlier} road={road} />);
  await act(async () => { await Promise.resolve(); });
  fireEvent.click(screen.getByRole('button', { name: 'See What Is Sent' }));
  expect(screen.getByRole('button', { name: 'Use Earlier Ask' })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  act(() => { send({ kind: 'started', who: null }); send({ kind: 'did', lines: ['Done.'], keeps: [null] }); send({ kind: 'done', how: 'finished' }); });
  run.holds.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Details' }));
  fireEvent.click(screen.getByRole('button', { name: 'Use Earlier Ask' }));
  expect(onEarlier).not.toHaveBeenCalled();
  expect(run.drop).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Discard and Use Earlier Ask' }));
  expect(onEarlier).toHaveBeenCalledWith('Take the cable away');
  expect(run.drop).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledWith(false);
});

it('puts the close look beside the photo, and over it only where there is no room', () => {
  const canvas = { width: 1300, height: 700 }, box = { left: 100, top: 300, width: 200, height: 100 };
  expect(lensPlace(box, { width: 1600 }, { panX: 250, panY: 40, zoom: 0.5 }, canvas, 340)).toMatchObject({ left: 26, line: { left: 234, width: 63 } });
  expect(lensPlace(box, { width: 2500 }, { panX: 20, panY: 40, zoom: 0.5 }, canvas, 340)).toMatchObject({ left: 1080, line: null });
});

it('shows what was not touched, counts what is saved, and has nothing to keep after an answer in words', async () => {
  const onClose = vi.fn(), names = ['a', 'b', 'c', 'd', 'e'].map(name => `${name}.csv`);
  render(<AskFace firstWish="Sort them" onClose={onClose} road={road} />);
  await act(async () => { fireEvent.change(document.querySelector('[data-ask-face-files]')!, { target: { files: names.map(file) } }); await Promise.resolve(); });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  // Three first, and one of them was not touched.
  act(() => { send({ kind: 'started', who: 'Claude', files: names.slice(0, 3) }); for (const name of ['a.csv', 'b.csv']) send({ kind: 'made', name, from: name }); send({ kind: 'plans', plan: { words: 'These three first.', aboutUsd: 0, mostUsd: 0, gets: '', files: 2 } }); });
  expect(screen.getAllByRole('button', { name: /not changed/ })).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'e.csv, waiting' })).toBeTruthy();
  // Read one after the other, and nothing given back yet: only the last one is in hand.
  act(() => { send({ kind: 'started', who: 'Claude', files: names }); for (const name of names.slice(0, 4)) send({ kind: 'touching', places: [{ file: name }] }); });
  expect(screen.getAllByRole('button', { name: /in hand/ }).map(tile => tile.getAttribute('aria-label'))).toEqual(['d.csv, in hand']);
  act(() => {
    for (const name of ['a.csv', 'b.csv']) send({ kind: 'made', name, from: name });
    send({ kind: 'did', lines: ['Two are sorted.'], keeps: ['a.csv', 'b.csv', null] }); send({ kind: 'done', how: 'finished' });
  });
  expect(screen.getByRole('button', { name: 'Save 3 Files' })).toBeTruthy();
  act(() => { send({ kind: 'started', who: 'Claude', files: names }); send({ kind: 'did', lines: ['Three of them have empty rows.'], keeps: [] }); send({ kind: 'done', how: 'finished' }); });
  expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(onClose).toHaveBeenCalledWith(false);
});

it('Back at a price goes to what is in hand, and to the words only when nothing is; while it saves nothing else begins', async () => {
  const onClose = vi.fn();
  render(<AskFace firstWish="Sort them" onClose={onClose} road={road} />);
  await act(async () => { fireEvent.change(document.querySelector('[data-ask-face-files]')!, { target: { files: [file('a.csv')] } }); await Promise.resolve(); });
  const ask = () => { fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' }); }, plan = { words: 'Paint one picture.', aboutUsd: 0.07, mostUsd: 0.5, gets: 'Google gets it.' };
  ask();
  act(() => { send({ kind: 'started', who: 'Claude', files: ['a.csv'] }); send({ kind: 'plans', plan }); });
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect([run.drop.mock.calls.length, run.stop.mock.calls.length]).toEqual([1, 0]);
  await act(async () => { await Promise.resolve(); });
  ask();
  run.holds.mockReturnValue(true);
  act(() => { send({ kind: 'started', who: 'Claude', files: ['a.csv'] }); send({ kind: 'plans', plan }); });
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect([run.drop.mock.calls.length, run.stop.mock.calls.length]).toEqual([1, 1]);
  act(() => { send({ kind: 'made', name: 'a.csv', from: 'a.csv' }); send({ kind: 'did', lines: ['It is sorted.'], keeps: ['a.csv'] }); send({ kind: 'done', how: 'finished' }); });
  let isSaved = (_: string | null): void => undefined;
  run.keep.mockReturnValueOnce(new Promise((done) => { isSaved = done; }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save 1 File' })); await Promise.resolve(); });
  fireEvent.click(screen.getByRole('button', { name: 'Say More' }));
  const still = screen.getByRole('textbox', { name: 'Still wrong? Say what' });
  fireEvent.change(still, { target: { value: 'By name' } }); fireEvent.keyDown(still, { key: 'Enter' });
  expect(run.still).not.toHaveBeenCalled();
  // Thrown away meanwhile: the end of that save closes no other bar.
  fireEvent.keyDown(still, { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
  expect([run.drop.mock.calls.length, onClose.mock.calls]).toEqual([2, [[false]]]);
  await act(async () => { isSaved(null); await Promise.resolve(); });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('draws what the work has in hand and says that it is not finished; the one before stays until the next can be drawn', async () => {
  const picture = (width: number) => Promise.resolve({ width, height: 320, close: () => undefined } as unknown as ImageBitmap), drawn = (): number[] => [...document.querySelectorAll<HTMLCanvasElement>('[data-ask-on-the-way] canvas')].map(({ width }) => width);
  render(<AskFace firstFiles={[file('a.png')]} firstWish="White ground" onClose={vi.fn()} road={road} />);
  await act(async () => { await Promise.resolve(); });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  let show: (one: ImageBitmap) => void = () => undefined;
  await act(async () => { send({ kind: 'started', who: 'Claude' }); send({ kind: 'on the way', picture: () => picture(480) }); await Promise.resolve(); });
  expect([drawn(), screen.getByText('Not finished yet').tagName]).toEqual([[192], 'FIGCAPTION']);
  await act(async () => { send({ kind: 'on the way', picture: () => Promise.reject(new Error('Gone.')) }); await Promise.resolve(); });
  await act(async () => { send({ kind: 'on the way', picture: () => new Promise((done) => { show = done; }) }); await Promise.resolve(); });
  expect(drawn()).toEqual([192]);
  await act(async () => { show(await picture(320)); await Promise.resolve(); });
  expect(drawn()).toEqual([128]);
  act(() => { send({ kind: 'did', lines: ['It is white.'] }); send({ kind: 'done', how: 'finished' }); });
  expect([drawn(), screen.queryByText('Not finished yet')]).toEqual([[], null]);
});

it('remembers what was answered about the first three, and keeps nothing that nobody has decided about', async () => {
  const names = ['a', 'b', 'c', 'd', 'e'].map(name => `${name}.jpg`), doubts = [{ name: 'a.jpg', why: 'Cut off at the edge.' }, { name: 'b.jpg', why: 'Rough.' }];
  render(<AskFace firstWish="White ground" onClose={vi.fn()} road={road} />);
  await act(async () => { fireEvent.change(document.querySelector('[data-ask-face-files]')!, { target: { files: names.map(file) } }); await Promise.resolve(); });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  act(() => { send({ kind: 'started', who: 'Claude', files: names.slice(0, 3) }); for (const name of names.slice(0, 3)) send({ kind: 'made', name, from: name }); send({ kind: 'plans', plan: { words: 'These three first.', aboutUsd: 0, mostUsd: 0, gets: '', files: 2, doubts } }); });
  fireEvent.click(screen.getByRole('button', { name: 'Leave Out' }));
  expect(screen.getByText('Rough.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Do All 5' }));
  act(() => { send({ kind: 'started', who: null, files: names }); for (const name of names) send({ kind: 'made', name, from: name }); send({ kind: 'did', lines: ['Done.'], keeps: names, doubts }); send({ kind: 'done', how: 'finished' }); });
  expect(screen.getByText('1 waits for you')).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save 3 Files' })); await Promise.resolve(); });
  expect(run.keep.mock.calls[0]).toEqual([['a.jpg'], expect.any(Function), ['b.jpg']]);
});

it('takes a photo back in as it was, doubt and all, and the keyboard stays on the sheet, also after a Save that leaves one waiting', async () => {
  const names = ['a', 'b', 'c'].map(name => `${name}.jpg`), doubts = [{ name: 'b.jpg', why: 'Rough.' }];
  render(<AskFace firstWish="White ground" onClose={vi.fn()} road={road} />);
  await act(async () => { fireEvent.change(document.querySelector('[data-ask-face-files]')!, { target: { files: names.map(file) } }); await Promise.resolve(); });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  act(() => { send({ kind: 'started', who: null, files: names }); for (const name of names) send({ kind: 'made', name, from: name }); send({ kind: 'did', lines: ['Done.'], keeps: names, doubts }); send({ kind: 'done', how: 'finished' }); });
  fireEvent.click(screen.getByRole('button', { name: 'Leave Out' }));
  expect(screen.queryByText('1 waits for you')).toBeNull();
  const back = screen.getByRole('button', { name: 'Take It Back In' });
  back.focus(); fireEvent.click(back);
  expect(screen.getByText('1 waits for you')).toBeTruthy();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('b.jpg, please look');
  const save = screen.getByRole('button', { name: 'Save 2 Files' });
  // A browser takes the keyboard from a button that is switched off.
  save.blur();
  run.keep.mockImplementationOnce(() => { send({ kind: 'did anew', lines: ['2 are saved.'], keeps: ['b.jpg'] }); return Promise.resolve({ went: '', waits: 1 }); });
  await act(async () => { fireEvent.click(save); (document.activeElement as HTMLElement).blur(); await Promise.resolve(); await Promise.resolve(); });
  expect(run.keep.mock.calls[0]).toEqual([[], expect.any(Function), ['b.jpg']]);
  expect(document.activeElement?.getAttribute('aria-label')).toBe('b.jpg, please look');
});

it('lets go of Before when the result comes, and keeps the keyboard at a doubt and after its answer', async () => {
  const pressed = (): string | null => screen.getByRole('button', { name: 'Before' }).getAttribute('aria-pressed'), place = { left: 1, top: 1, width: 4, height: 4 };
  useEditorStore.getState().setDocument(createBlankDocument(20, 20));
  render(<AskFace firstWish="Take the cable away" onClose={vi.fn()} road={road} />);
  await act(async () => { await Promise.resolve(); });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  await act(async () => { send({ kind: 'started', who: null }); send({ kind: 'on the way', isWhole: true, picture: () => new Promise(() => undefined) }); await new Promise((done) => { setTimeout(done, 30); }); });
  fireEvent.keyDown(document.body, { key: 'b' });
  expect(pressed()).toBe('true');
  await act(async () => { send({ kind: 'did', lines: ['Done.'], keeps: [null], doubts: [{ why: 'An edge is rough.', box: place }, { why: 'A spot is left.', box: place }] }); send({ kind: 'done', how: 'finished' }); await new Promise((done) => { setTimeout(done, 30); }); });
  expect(pressed()).toBe('false');
  for (const why of ['An edge is rough.', 'A spot is left.']) {
    const fine = screen.getByRole('button', { name: 'Looks Fine' });
    expect([screen.getByRole('region', { name: why }).contains(fine), document.activeElement === fine]).toEqual([true, true]);
    fireEvent.click(fine);
  }
  expect(screen.getByRole('region', { name: 'Ask' })).toBe(document.activeElement);
});

it('at a price, who gets what and for how much never scrolls away; only the words for the picture do', async () => {
  useEditorStore.getState().setDocument(createBlankDocument(20, 20));
  render(<AskFace firstWish="Take the cable away" onClose={vi.fn()} road={road} />);
  await act(async () => { await Promise.resolve(); });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  act(() => { send({ kind: 'started', who: null }); send({ kind: 'plans', plan: { words: 'One picture.', aboutUsd: 0.12, mostUsd: 0.5, gets: `Google gets a.jpg, together with b.jpg, with the words below. It was paid before, and its picture was lost on the way.`, withWords: ['a.jpg', 'c.jpg'].map(name => `${name}: “${'Say “hello” in red. '.repeat(60)}”`) } }); });
  const told = screen.getByText(/About 12 cents/u), words = screen.getByText(/hello/u);
  for (const one of ['50 cents', 'Google gets a.jpg, together with b.jpg', 'paid before']) expect(told.textContent).toContain(one);
  expect([told.closest('[class*="overflow-y"]'), told.textContent!.includes('hello'), words.textContent!.split('hello').length]).toEqual([null, false, 121]);
});

it('says beside the no of a plan what it sends, to whom and what it can cost', async () => {
  useEditorStore.getState().setDocument(createBlankDocument(20, 20));
  render(<AskFace firstWish="Cut out the jug" onClose={vi.fn()} road={road} />);
  await act(async () => { await Promise.resolve(); });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  const offer = { words: 'A finder is needed.', aboutUsd: 0, mostUsd: 0, gets: 'Without it, edges are traced by hand.', offer: { yes: 'Download', no: 'Not Now' } }, says = /your words.* sent to .*Claude again/u;
  act(() => { send({ kind: 'started', who: null }); send({ kind: 'plans', plan: offer }); });
  expect(screen.queryByText(says)).toBeNull();
  Object.assign(run, { sendsAtNo: true, nextPays: 'API key · up to 40 cents more for this wish' });
  try {
    act(() => { send({ kind: 'plans', plan: { ...offer } }); });
    expect(screen.getByText(says).textContent).toMatch(/^API key · up to 40 cents.*Not Now/u);
  } finally { Object.assign(run, { sendsAtNo: false, nextPays: undefined }); }
});

it('says at Discard how many are kept already and how many are not', async () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => `${name}.jpg`), waiting = names.slice(4), doubts = waiting.map(name => ({ name, why: `Look at ${name}.` }));
  render(<AskFace firstWish="White ground" onClose={vi.fn()} road={road} />);
  await act(async () => { fireEvent.change(document.querySelector('[data-ask-face-files]')!, { target: { files: names.map(file) } }); await Promise.resolve(); });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  act(() => { send({ kind: 'started', who: null, files: names }); send({ kind: 'did', lines: ['Done.'], keeps: names, doubts }); send({ kind: 'done', how: 'finished' }); });
  const atDiscard = (): string => { fireEvent.click(screen.getByRole('button', { name: 'Discard' })); const said = screen.getByRole('alert').textContent!; fireEvent.click(screen.getByRole('button', { name: 'Back' })); return said; };
  const keep = async (name: string): Promise<void> => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); await Promise.resolve(); await Promise.resolve(); }); };
  expect(atDiscard()).toMatch(/^Nothing is kept/u);
  run.keep.mockImplementationOnce(() => { send({ kind: 'did anew', lines: ['4 are saved.'], keeps: waiting }); return Promise.resolve({ went: '', waits: 2 }); });
  await keep('Save 4 Files');
  expect(atDiscard()).toMatch(/\b4 are kept.*\b2 are not/u);
  // It broke off on the way: nobody can say how many, and not that there are none.
  fireEvent.click(screen.getByRole('button', { name: 'Looks Fine' }));
  run.keep.mockImplementationOnce(() => Promise.resolve('The disk is full.'));
  await keep('Save 1 File');
  const said = atDiscard();
  expect(said).toContain('The disk is full.');
  expect(said).not.toMatch(/Nothing is kept|\d/u);
});

it('shows a new picture that belongs to none of the files, before it is saved', async () => {
  render(<AskFace firstWish="Both in one" onClose={vi.fn()} road={road} />);
  await act(async () => { fireEvent.change(document.querySelector('[data-ask-face-files]')!, { target: { files: [file('a.png'), file('b.png')] } }); await Promise.resolve(); });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  act(() => { send({ kind: 'started', who: 'Claude', files: ['a.png', 'b.png'] }); send({ kind: 'did', lines: ['Both stand in one picture.'], keeps: ['both.png'], fresh: [{ name: 'both.png' }] }); send({ kind: 'done', how: 'finished' }); });
  // It stands first, and only the two that were given are said to be as they were.
  expect([...document.querySelectorAll('[data-ask-sheet-tile]')].map(one => one.getAttribute('aria-label'))).toEqual(['both.png, done', 'a.png, not changed', 'b.png, not changed']);
});

it('clears the alert from a broken Keep when Undo sends the updated state', async () => {
  render(<AskFace firstWish="White ground" onClose={vi.fn()} road={road} />);
  await act(async () => { fireEvent.change(document.querySelector('[data-ask-face-files]')!, { target: { files: [file('a.png'), file('b.png')] } }); await Promise.resolve(); });
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'What should happen?' }), { key: 'Enter' });
  act(() => { send({ kind: 'started', who: null, files: ['a.png', 'b.png'] }); send({ kind: 'did', lines: ['Done.'], keeps: ['a.png', 'b.png'] }); send({ kind: 'done', how: 'finished' }); });
  run.keep.mockImplementationOnce(() => { send({ kind: 'did anew', lines: ['“a” has a new version.'], keeps: ['b.png'] }); return Promise.resolve('Not kept: it could not be saved.'); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save 2 Files' })); await Promise.resolve(); await Promise.resolve(); });
  expect([screen.getByRole('alert').textContent, screen.getByRole('button', { name: 'Save 1 File' })]).toEqual(['Not kept: it could not be saved.', expect.anything()]);
  act(() => { send({ kind: 'did anew', lines: ['Undone. One is not kept any more, and can be kept again.'], keeps: ['a.png', 'b.png'] }); });
  expect([screen.queryByRole('alert'), screen.getByRole('button', { name: 'Save 2 Files' })]).toEqual([null, expect.anything()]);
});

it('says under an answer that it is sent and what it costs, also where the work began in the panel', async () => {
  let tell: typeof send = () => undefined;
  render(<AskFace begun={{ words: 'Add our number', files: null, run, pays: 'API key · about 2 cents, 20 at most', hears: (to) => { tell = to; } }} firstWish="" onClose={vi.fn()} road={road} />);
  await act(async () => { await Promise.resolve(); });
  act(() => { tell({ kind: 'started', who: 'Claude' }); tell({ kind: 'asks', question: 'Which number?' }); });
  expect(screen.queryByText(/is sent/u)).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'Your answer' }), { target: { value: '12' } });
  expect(screen.getByText(/20 at most\. Your answer is sent/u)).toBeTruthy();
  // Clicking Back steps back via aside(): drops and returns to say when nothing is held, or stops when a result is held.
  run.holds.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(run.stop).toHaveBeenCalledTimes(1);
});
