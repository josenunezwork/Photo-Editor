import { describe, expect, it } from 'vitest';

import { nextWheelRun, panWithinReach, queueWheelStep, wheelStep } from './canvasNavigation';

const plain = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, deltaMode: 0, deltaX: 0, deltaY: 0, timeStamp: 0 };
const at = { x: 30, y: 40 };
const page = { width: 900, height: 700 };
const device = (init: Partial<typeof plain>) => nextWheelRun({ ...plain, ...init }, null)?.device;

describe('nextWheelRun', () => {
  it.each([
    ['a Chromium notch', { deltaY: 100 }],
    ['a line-mode notch', { deltaY: 3, deltaMode: 1 }],
    ['a page-mode notch', { deltaY: 1, deltaMode: 2 }],
    ['a slow macOS notch', { deltaY: 4.000244140625 }],
    ['a tilt wheel', { deltaX: 100 }],
  ])('reads %s as a mouse wheel', (_name, init) => {
    expect(device(init)).toBe('wheel');
  });

  it.each([
    ['a swipe starting down', { deltaY: 1 }],
    ['a swipe starting sideways', { deltaX: -2 }],
    ['a diagonal swipe', { deltaX: 1.5, deltaY: 2.25 }],
  ])('reads %s as a trackpad', (_name, init) => {
    expect(device(init)).toBe('trackpad');
  });

  it('keeps the device for the whole run and judges again after a rest', () => {
    const start = nextWheelRun({ ...plain, deltaY: 2, timeStamp: 1000 }, null);
    const flick = nextWheelRun({ ...plain, deltaY: 300, timeStamp: 1100 }, start);
    const glide = nextWheelRun({ ...plain, deltaY: 280, timeStamp: 1300 }, flick);
    expect([flick?.device, glide?.device]).toEqual(['trackpad', 'trackpad']);
    expect(nextWheelRun({ ...plain, deltaY: 100, timeStamp: 2000 }, glide)?.device).toBe('wheel');
  });

  it('asks for the unit before the deltas, so Firefox reports a notch in lines', () => {
    const read: string[] = [];
    const event = new Proxy(plain, { get: (target, key: keyof typeof plain) => { read.push(key); return target[key]; } });
    nextWheelRun(event, null);
    wheelStep(event, null, at, page);
    expect(read[0]).toBe('deltaMode');
  });
});

describe('wheelStep', () => {
  const trackpad = { device: 'trackpad', at: 0 } as const;

  it('pans both axes for two fingers, and zooms when Ctrl, Cmd or Alt is held', () => {
    expect(wheelStep({ ...plain, deltaX: 5, deltaY: -9 }, trackpad, at, page)).toEqual({ kind: 'pan', dx: -5, dy: 9 });
    for (const key of ['altKey', 'ctrlKey', 'metaKey'] as const) {
      expect(wheelStep({ ...plain, deltaY: -9, [key]: true }, trackpad, at, page)).toMatchObject({ kind: 'zoom', ...at });
    }
  });

  it('asks for nothing when nothing moved', () => {
    expect(wheelStep(plain, trackpad, at, page)).toBeNull();
    expect(wheelStep({ ...plain, ctrlKey: true }, null, at, page)).toBeNull();
  });
});

describe('queueWheelStep', () => {
  it('folds a burst into one step per kind and point, in order', () => {
    const zoom = (factor: number, x = 1) => ({ kind: 'zoom', factor, x, y: 1 }) as const;
    const pan = (dx: number) => ({ kind: 'pan', dx, dy: 1 }) as const;
    const steps = [zoom(2), zoom(1.5), pan(1), pan(2), zoom(2), zoom(2, 9)].reduce(queueWheelStep, [] as Parameters<typeof queueWheelStep>[0]);
    expect(steps).toEqual([zoom(3), { kind: 'pan', dx: 3, dy: 2 }, zoom(2), zoom(2, 9)]);
  });
});

describe('panWithinReach', () => {
  const canvas = { width: 900, height: 700, dpr: 1 };
  const photo = { width: 2000, height: 1000 };

  it('leaves a pan alone until only a strip of the photo is left', () => {
    const view = { zoom: 1, panX: 0, panY: 0 };
    expect(panWithinReach(view, { panX: -1500, panY: 500 }, photo, canvas)).toEqual({ panX: -1500, panY: 500 });
    expect(panWithinReach(view, { panX: -9000, panY: 9000 }, photo, canvas)).toEqual({ panX: 64 - 2000, panY: 700 - 64 });
  });

  it('keeps a photo smaller than the strip wholly in view', () => {
    expect(panWithinReach({ zoom: 0.02, panX: 0, panY: 0 }, { panX: -500, panY: 5000 }, photo, canvas)).toEqual({ panX: 0, panY: 680 });
  });

  it('does not yank back a photo a zoom put further out, and lets it come home', () => {
    const view = { zoom: 1, panX: -5000, panY: 0 };
    expect(panWithinReach(view, { panX: -5010, panY: 0 }, photo, canvas).panX).toBe(-5000);
    expect(panWithinReach(view, { panX: -4990, panY: 0 }, photo, canvas).panX).toBe(-4990);
  });
});
