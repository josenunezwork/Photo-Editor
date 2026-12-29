// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceEvent, AskRoad } from '@/lib/automation/askFace/askFace';

import { AskFace } from './AskFace';
import { lensPlace } from './AskFaceOnPhoto';

let send: (event: AskFaceEvent) => void = () => undefined;
const run = { agree: vi.fn(), stop: vi.fn(), still: vi.fn(), before: vi.fn(), keep: vi.fn(() => Promise.resolve(null)), drop: vi.fn() };
const begin = vi.fn((_wish: unknown, to: typeof send) => { send = to; return run; });
const road: AskRoad = { sends: () => Promise.resolve({ short: 'Claude gets your words.', full: () => 'All of it.', pictures: [], text: () => 'the text' }), begin };
const file = (name: string) => new File([new Uint8Array(4)], name, { type: 'text/csv' });

beforeEach(() => { const host = document.createElement('div'); host.id = 'canvas-workspace'; document.body.append(host); });
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.clearAllMocks(); });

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
  expect(screen.getByText('About 12 cents, never more than 50 cents. Google gets both.')).toBeTruthy();
  // The keyboard stands on the bar: a held Enter buys nothing.
  expect(document.activeElement?.getAttribute('data-ask-face')).toBe('plans');
  expect(run.agree).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(run.agree).toHaveBeenCalledWith(0.5);
  act(() => { for (const name of ['a.csv', 'b.csv']) send({ kind: 'made', name, from: name }); send({ kind: 'did', lines: ['Both are sorted.'], doubts: [{ name: 'b.csv', why: 'One row is empty.' }] }); send({ kind: 'done', how: 'finished' }); });
  fireEvent.click(screen.getByRole('button', { name: 'Leave Out' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save 1 File' })); await Promise.resolve(); });
  expect(run.keep.mock.calls[0]).toEqual([['b.csv'], expect.any(Function)]);
  expect(onClose).toHaveBeenCalledWith(true);
  expect(container).toBeTruthy();
});

it('puts the close look beside the photo, and over it only where there is no room', () => {
  const canvas = { width: 1300, height: 700 }, box = { left: 100, top: 300, width: 200, height: 100 };
  expect(lensPlace(box, { width: 1600 }, { panX: 250, panY: 40, zoom: 0.5 }, canvas, 340)).toMatchObject({ left: 26, line: { left: 234, width: 63 } });
  expect(lensPlace(box, { width: 2500 }, { panX: 20, panY: 40, zoom: 0.5 }, canvas, 340)).toMatchObject({ left: 1080, line: null });
});
