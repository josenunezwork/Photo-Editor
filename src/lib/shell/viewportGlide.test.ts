// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { finishViewportGlide, glideViewportChange, viewportBetween, VIEWPORT_GLIDE_MS } from './viewportGlide';
import { stepViewportZoomAtCenter } from './viewportZoomNavigation';

const store = useEditorStore.getState;
const view = () => store().viewport;
let frames: FrameRequestCallback[] = [];
let now = 0;
let reduced = false;

function runFrame(ms: number) {
  now += ms;
  const due = frames;
  frames = [];
  due.forEach((callback) => callback(now));
}
const step = (direction: 'in' | 'out') => glideViewportChange(store, () => stepViewportZoomAtCenter(store, direction));

beforeEach(() => {
  frames = [];
  now = 0;
  reduced = false;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  store().setDocument(createBlankDocument(1000, 1000));
  store().setCanvasSize({ width: 800, height: 600, dpr: 2 });
  store().setViewport({ zoom: 1, panX: -100, panY: -200 });
});

afterEach(() => {
  finishViewportGlide();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  store().setDocument(null);
});

describe('viewportBetween', () => {
  it('holds the anchored point still and passes the ratio midpoint half way', () => {
    const from = { zoom: 1, panX: -100, panY: -200 };
    // Zoomed 4× about canvas point (300, 200).
    const to = { zoom: 4, panX: 300 - 400 * 4, panY: 200 - 400 * 4 };
    const middle = viewportBetween(from, to, 0.5);
    expect(middle.zoom).toBeCloseTo(2, 9);
    expect((300 - middle.panX) / middle.zoom).toBeCloseTo(400, 9);
    expect((200 - middle.panY) / middle.zoom).toBeCloseTo(400, 9);
  });
});

describe('glideViewportChange', () => {
  it('eases from the old view to the exact new one', () => {
    step('in');
    expect(view()).toEqual({ zoom: 1, panX: -100, panY: -200 });
    runFrame(VIEWPORT_GLIDE_MS / 2);
    expect(view().zoom).toBeGreaterThan(1);
    expect(view().zoom).toBeLessThan(1.5);
    runFrame(VIEWPORT_GLIDE_MS);
    expect(view()).toEqual({ zoom: 1.5, panX: 400 - 500 * 1.5, panY: 300 - 500 * 1.5 });
    expect(frames).toHaveLength(0);
  });

  it('counts every quick press: the second step starts from where the first was heading', () => {
    step('in');
    runFrame(20);
    step('in');
    runFrame(VIEWPORT_GLIDE_MS);
    expect(view().zoom).toBe(2);
  });

  it('changes at once with reduced motion', () => {
    reduced = true;
    step('in');
    expect(view().zoom).toBe(1.5);
    expect(frames).toHaveLength(0);
  });

  it('gives way to another view change', () => {
    step('in');
    runFrame(20);
    store().setViewport({ zoom: 0.3 });
    runFrame(20);
    runFrame(VIEWPORT_GLIDE_MS);
    expect(view().zoom).toBe(0.3);
  });

  it('is at rest before a press reaches the canvas', () => {
    step('in');
    runFrame(20);
    window.dispatchEvent(new Event('pointerdown'));
    expect(view().zoom).toBe(1.5);
    runFrame(20);
    expect(view().zoom).toBe(1.5);
  });

  it('leaves a glided Fit following the window, even when a panel opens on the way', () => {
    glideViewportChange(store, store().fitToWindow);
    runFrame(20);
    expect(store().viewportFollowsCanvas).toBe(false);
    store().setCanvasSize({ width: 500, height: 600, dpr: 2 });
    runFrame(20);
    expect(store().viewportFollowsCanvas).toBe(true);
    expect(view().zoom).toBeCloseTo((500 - 112) / 1000, 9);
  });
});
