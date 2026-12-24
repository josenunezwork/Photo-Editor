import { beforeEach, expect, it } from 'vitest';

import { beginOverlayFrame, overlayMotionStep, overlayPulse, overlayPulseLevel, overlayRepaint } from './overlayMotion';

beforeEach(() => {
  beginOverlayFrame(0, true);
  beginOverlayFrame(0, false);
});

it('fades in a straight line, moves the step every frame, then rests at 0', () => {
  beginOverlayFrame(1000, false);
  expect(overlayMotionStep()).toBe(0);
  overlayPulse('snap', 100);
  expect(overlayPulseLevel('snap')).toBe(1);

  // Slow work after the start does not eat the light: the time runs from the first frame that sees the pulse.
  beginOverlayFrame(5000, false);
  expect(overlayPulseLevel('snap')).toBe(1);
  const first = overlayMotionStep();
  beginOverlayFrame(5025, false);
  expect(overlayPulseLevel('snap')).toBe(0.75);
  expect(overlayMotionStep()).not.toBe(first);
  expect(overlayMotionStep()).not.toBe(0);

  beginOverlayFrame(5100, false);
  expect(overlayPulseLevel('snap')).toBe(0);
  expect(overlayMotionStep()).toBe(0);
});

it('restarts a key and leaves the others alone', () => {
  overlayPulse('a', 100);
  overlayPulse('b', 100);
  beginOverlayFrame(1000, false);
  beginOverlayFrame(1050, false);
  overlayPulse('a', 100);
  beginOverlayFrame(1060, false);
  expect(overlayPulseLevel('a')).toBe(1);
  expect(overlayPulseLevel('b')).toBeCloseTo(0.4);
  beginOverlayFrame(1100, false);
  expect(overlayPulseLevel('b')).toBe(0);
  expect(overlayMotionStep()).not.toBe(0);
});

it('is over the moment it starts under reduced motion, also when that is switched on midway', () => {
  overlayPulse('running', 100);
  beginOverlayFrame(1000, true);
  overlayPulse('late', 100);
  expect([overlayPulseLevel('running'), overlayPulseLevel('late'), overlayMotionStep()]).toEqual([0, 0, 0]);
});

it('repaints once for a mark that changed, also under reduce motion', () => {
  beginOverlayFrame(1000, true);
  const before = overlayMotionStep();
  overlayRepaint();
  const after = overlayMotionStep();
  expect(after).not.toBe(before);
  beginOverlayFrame(1016, true);
  expect(overlayMotionStep()).toBe(after);
});
