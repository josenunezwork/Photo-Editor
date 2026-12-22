// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createOncePerFrame } from './oncePerFrame';

let frames: FrameRequestCallback[] = [];
const nextFrame = () => { const due = frames; frames = []; due.forEach(callback => callback(0)); };

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
});
afterEach(() => vi.unstubAllGlobals());

it('applies the first call at once and only the newest of the rest, one per frame', () => {
  const applied: number[] = [];
  const view = createOncePerFrame();
  for (let move = 1; move <= 8; move += 1) view.run(() => applied.push(move));
  expect(applied).toEqual([1]);
  nextFrame();
  expect(applied).toEqual([1, 8]);
  view.run(() => applied.push(9));
  expect(applied).toEqual([1, 8]);
  nextFrame();
  expect(applied).toEqual([1, 8, 9]);
  nextFrame();
  expect(frames).toHaveLength(0);
  view.run(() => applied.push(10));
  expect(applied).toEqual([1, 8, 9, 10]);
});

it('applies the waiting call once on flush and never after drop', () => {
  const applied: string[] = [];
  const view = createOncePerFrame();
  view.run(() => applied.push('first'));
  view.run(() => applied.push('released'));
  view.flush();
  nextFrame();
  expect(applied).toEqual(['first', 'released']);
  view.run(() => applied.push('shown'));
  view.run(() => applied.push('dropped'));
  view.drop();
  nextFrame();
  expect(applied).toEqual(['first', 'released', 'shown']);
});
