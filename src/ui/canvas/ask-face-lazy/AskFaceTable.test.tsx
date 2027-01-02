// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';

import { AskFaceTable } from './AskFaceTable';
import { surelyKept } from './surelyKept';

afterEach(cleanup);
const NOTHING: ComponentProps<typeof AskFaceTable> = { names: [], tiles: [], fresh: [], sources: new Map(), doubts: [], left: new Set(), onAnswer: () => undefined, onMend: () => undefined, mendGoes: () => null, onTakeBack: () => undefined, canLeave: () => false, onLeave: () => undefined, isShown: false, phase: 'say', showsBefore: false, top: 0 };

it('reads one photo at a time, the one in doubt before the rest of three hundred, and none that is out of view again', async () => {
  const read: string[] = [], waits: (() => void)[] = [];
  const load = (name: string) => () => new Promise<ImageBitmap>((_, reject) => { read.push(name); waits.push(() => reject(new Error('no picture here'))); });
  const names = Array.from({ length: 300 }, (_, at) => `${String(at)}.jpg`), sources = new Map(names.map(name => [name, load(name)]));
  const next = () => act(async () => { waits.shift()!(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  const { rerender } = render(<AskFaceTable {...NOTHING} names={names} sources={sources} />);
  expect(read).toEqual(['0.jpg']);
  rerender(<AskFaceTable {...NOTHING} names={names.slice(200)} sources={sources} />);
  await next();
  expect(read[1]).toBe('200.jpg');
  rerender(<AskFaceTable {...NOTHING} doubts={[{ name: '290.jpg', why: 'Cut off at the edge.' }]} names={names} phase="done" sources={sources} />);
  await next();
  expect(read[2]).toBe('290.jpg');
});

it('says of every photo what has become of it, and does not call a list untouched that pictures were made by', () => {
  const names = ['a.jpg', 'b.jpg', 'c.jpg', 'colors.csv'], labels = () => screen.getAllByRole('button').map(one => one.getAttribute('aria-label'));
  const { rerender } = render(<AskFaceTable {...NOTHING} names={names} />);
  expect(labels()).toEqual(names);
  rerender(<AskFaceTable {...NOTHING} names={names} phase="works" tiles={[{ name: 'a.jpg', is: 'made' }, { name: 'b.jpg', is: 'read' }, { name: 'c.jpg', is: 'waiting' }, { name: 'colors.csv', is: 'waiting' }]} />);
  expect(labels()).toEqual(['a.jpg, done', 'b.jpg, in hand', 'c.jpg, waiting', 'colors.csv, waiting']);
  rerender(<AskFaceTable {...NOTHING} names={names} phase="done" tiles={[{ name: 'a.jpg', is: 'made' }, { name: 'b.jpg', is: 'read' }, { name: 'c.jpg', is: 'made' }, { name: 'colors.csv', is: 'read' }]} />);
  expect(labels()).toEqual(['a.jpg, done', 'b.jpg, not changed', 'c.jpg, done', 'colors.csv']);
});

it('brings one doubt after the other forward, each with its three answers, and goes by the keyboard: arrows, Enter, Escape', () => {
  const names = ['a.jpg', 'b.jpg', 'c.jpg'], first = { name: 'b.jpg', why: 'Rough at the toe.' }, second = { name: 'c.jpg', why: 'Cut off.' }, onAnswer = vi.fn(), onMend = vi.fn(), outside = vi.fn(), tiles = names.map(name => ({ name, is: 'made' as const }));
  const sheet = (doubts: readonly { name: string; why: string }[]) => <div onKeyDown={outside}><AskFaceTable {...NOTHING} doubts={doubts} mendGoes={doubt => (doubt === first ? 'sends “b.jpg” alone to Claude. Up to 40 cents.' : null)} names={names} onAnswer={onAnswer} onMend={onMend} phase="done" tiles={tiles} /></div>;
  const { rerender } = render(sheet([first, second]));
  expect(screen.getByText('Rough at the toe.')).toBeTruthy();
  expect(screen.getByText(/sends “b.jpg” alone to Claude. Up to 40 cents./)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Fix It' }));
  expect(onMend).toHaveBeenCalledWith(first);
  fireEvent.click(screen.getByRole('button', { name: 'Looks Fine' }));
  expect(onAnswer).toHaveBeenCalledWith(first, true);
  rerender(sheet([second]));
  expect(screen.getByText('Cut off.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Fix It' })).toBeNull();
  // Back to all of them without an answer: it is not asked for again by itself, and Ask hears nothing of it.
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(outside).not.toHaveBeenCalled();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('c.jpg, please look');
  fireEvent.keyDown(document.activeElement!, { key: 'Home' });
  expect(document.activeElement?.getAttribute('aria-label')).toBe('a.jpg, done');
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
  expect(document.activeElement?.getAttribute('aria-label')).toBe('b.jpg, done');
  fireEvent.click(document.activeElement!);
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
  expect(screen.getByText('Cut off.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Leave Out' }));
  expect(onAnswer).toHaveBeenCalledWith(second, false);
});

it('a person leaves out or has made again any one photo, with no doubt about it: what it sends stands over the button, and nothing goes without their words', () => {
  const onLeave = vi.fn(), onMend = vi.fn();
  const sheet = (left: readonly string[]) => <AskFaceTable {...NOTHING} canLeave={() => true} isShown left={new Set(left)} mendGoes={({ name }) => (name === 'a.jpg' ? 'sends “a.jpg” alone to Claude.' : null)} names={['a.jpg', 'b.jpg', 'c.jpg']} onLeave={onLeave} onMend={onMend} phase="done" tiles={[{ name: 'a.jpg', is: 'made' }, { name: 'b.jpg', is: 'made' }, { name: 'c.jpg', is: 'read' }]} />;
  const { rerender } = render(sheet([]));
  // Nothing was made of the third.
  expect(screen.getAllByRole('button', { name: /^Leave Out/u })).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Leave Out: b' }));
  expect(onLeave).toHaveBeenCalledWith('b.jpg');
  rerender(sheet(['b.jpg']));
  expect(screen.getAllByRole('button', { name: /^Leave Out/u })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Fix This One: a' }));
  const field = screen.getByRole('textbox', { name: 'What is wrong with this one?' }), send = screen.getByRole<HTMLButtonElement>('button', { name: 'Fix It' });
  expect(send.closest('[data-ask-sends]')?.textContent).toContain('sends “a.jpg” alone to Claude.');
  fireEvent.keyDown(field, { key: 'Enter' });
  expect([send.disabled, onMend.mock.calls]).toEqual([true, []]);
  fireEvent.change(field, { target: { value: 'The strap is cut off' } });
  // The caret moves, not the photos; Escape takes back the field alone.
  fireEvent.keyDown(field, { key: 'ArrowRight' });
  fireEvent.click(send);
  expect(onMend.mock.calls).toEqual([[{ name: 'a.jpg', why: 'The strap is cut off' }]]);
  fireEvent.keyDown(field, { key: 'Escape' });
  expect([screen.queryByRole('textbox'), screen.getByRole('button', { name: 'Fix This One' })]).toEqual([null, expect.anything()]);
});

it('shows the photo that was made again first, and not the next one in doubt', () => {
  const doubts = [{ name: 'b.jpg', why: 'The shade is cut off.' }], made = ['a.jpg', 'b.jpg'].map(name => ({ name, is: 'made' as const }));
  const sheet = (phase: 'works' | 'done') => <AskFaceTable {...NOTHING} canLeave={() => true} doubts={phase === 'done' ? doubts : []} isShown={phase === 'done'} mendGoes={() => 'sends it.'} names={['a.jpg', 'b.jpg']} phase={phase} tiles={made} />;
  const { rerender } = render(sheet('done'));
  fireEvent.click(screen.getByRole('button', { name: 'All Photos' }));
  fireEvent.click(screen.getByRole('button', { name: 'Fix This One: a' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Too dark' } });
  fireEvent.click(screen.getByRole('button', { name: 'Fix It' }));
  rerender(sheet('works'));
  rerender(sheet('done'));
  expect([screen.queryByText('The shade is cut off.'), screen.getByRole('button', { name: 'Fix This One' })]).toEqual([null, expect.anything()]);
});

it('a doubt that names no photo stands in sight, also while another photo is open, until it is answered', () => {
  const open = { name: 'a.jpg', why: 'Rough.' }, general = { why: 'The prices could not be read.' }, onAnswer = vi.fn();
  render(<AskFaceTable {...NOTHING} doubts={[open, general]} names={['a.jpg', 'b.jpg']} onAnswer={onAnswer} phase="done" tiles={['a.jpg', 'b.jpg'].map(name => ({ name, is: 'made' as const }))} />);
  expect([screen.getByText('Rough.'), screen.getByText('The prices could not be read.')]).toHaveLength(2);
  fireEvent.click(screen.getAllByRole('button', { name: 'Looks Fine' })[0]!);
  expect(onAnswer).toHaveBeenCalledWith(general, true);
});

it('keeps what is sure and what was accepted, and names what nobody has decided about', () => {
  const keeps = ['a.jpg', 'b.jpg', 'c.jpg', null], open = [{ name: 'b.jpg', why: 'Rough.' }];
  expect(surelyKept({ keeps, open, left: new Set(['c.jpg']) })).toEqual({ count: 2, sure: ['a.jpg', null], undecided: ['b.jpg'], waits: 1 });
  expect(surelyKept({ keeps, open: [], left: new Set() })).toEqual({ count: 4, sure: keeps, undecided: [], waits: 0 });
});
