// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { ProjectMethodInspector } from './ProjectMethodInspector';
import { ProjectMethodInspectorReferencePair } from './ProjectMethodInspectorViewport';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';

/** Plain white results of a given size; the guides do not read the pixels. Synthetic only. */
function candidate(width: number, height: number) {
  const preview = { width, height, rgba: new Uint8Array(width * height * 4).fill(255) };
  return { width, height, source: preview, preview, transform: { scale: 1, translateX: 0, translateY: 0 } };
}
const inspection = (ordinal: number, value: ReturnType<typeof candidate>): ProjectMethodInspection => ({
  jobId: 'job', ordinal, payloadDigest: `d${ordinal}`, result: { kind: 'full', record: { candidate: value } } as unknown as ProjectMethodInspection['result'],
});

// Two 400x400 halves with a 2 px seam.
const PANE_CONTAINER = 802, PANE_HEIGHT = 400;
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; }
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.getAttribute('role') === 'region' ? PANE_CONTAINER : 0; });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.getAttribute('role') === 'region' ? PANE_HEIGHT : 0; });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function setup(pinned: ReturnType<typeof candidate>, current: ReturnType<typeof candidate>) {
  const results = new Map([[0, pinned], [1, current]]);
  const inspect = vi.fn(async (ordinal: number) => { const value = results.get(ordinal); return value ? inspection(ordinal, value) : undefined; });
  const rasters = { subscribe: () => () => undefined, snapshot: () => 0, matches: () => true, inspect, release: vi.fn() } as unknown as ProjectMethodReviewRasters;
  return { jobId: 'job', ordinal: 1, plan: {} as AutomationJobPlan, title: 'B', rasters, refresh: 0, ready: true, onClose: vi.fn(), returnFocus: () => null,
    reference: { ordinal: 0, title: 'A' } };
}
const pair = () => document.querySelector<HTMLElement>('[data-inspector-reference-pair]')!;
const panes = () => Array.from(document.querySelectorAll<HTMLElement>('[data-inspector-reference-pane]'));
const pct = (value: string) => Number.parseFloat(value) / 100;
/** Each half's plane on screen and its margin box in result pixels and in screen pixels inside the half. */
function measured() {
  return panes().map(pane => {
    const plane = pane.querySelector<HTMLElement>(':scope > [data-inspector-plane]')!;
    const [x, y, zoom] = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(plane.style.transform)!.slice(1).map(Number) as [number, number, number];
    const width = Number.parseFloat(plane.style.width), height = Number.parseFloat(plane.style.height);
    const overlays = pane.querySelectorAll('[data-method-guides]');
    const own = plane.querySelectorAll(':scope > [data-method-guides]');
    const box = plane.querySelector<HTMLElement>('[data-method-guide="margin"]');
    const base = plane.querySelector<HTMLElement>('[data-method-guide="baseline"]');
    const left = box ? pct(box.style.left) * width : NaN, top = box ? pct(box.style.top) * height : NaN;
    const right = box ? width - pct(box.style.right) * width : NaN, ground = base ? pct(base.style.top) * height : NaN;
    return { x, y, zoom, width, height, overlays: overlays.length, own: own.length, left, top, right, ground,
      screenLeft: x + left * zoom, screenGround: y + ground * zoom };
  });
}
async function openReferenceWithGuides(props: ReturnType<typeof setup>) {
  render(<ProjectMethodInspector {...props} guides={{ margin: 0.1 }} />);
  await screen.findByRole('img', { name: COPY.after });
  fireEvent.click(screen.getByRole('radio', { name: COPY.reference }));
  await waitFor(() => expect(panes()).toHaveLength(2));
}

it('draws one guide overlay inside each half’s plane at the Look margin, at 100% and at Fit; G hides both', async () => {
  await openReferenceWithGuides(setup(candidate(1200, 1200), candidate(1200, 1200)));
  // Off until asked, as everywhere else.
  expect(pair().querySelectorAll('[data-method-guides]')).toHaveLength(0);
  fireEvent.keyDown(pair(), { key: 'g' });
  const actual = measured();
  expect(actual.map(half => [half.overlays, half.own])).toEqual([[1, 1], [1, 1]]);
  // 10% of a 1200 px result is 120 result pixels; the ground line sits 10% up from the bottom.
  for (const half of actual) {
    expect(half.zoom).toBe(1);
    expect([half.left, half.top, half.right, half.ground].map(Math.round)).toEqual([120, 120, 1080, 1080]);
    expect(half.screenLeft).toBeCloseTo(-400 + 120);
  }
  fireEvent.keyDown(pair(), { key: 'f' });
  const fit = measured();
  for (const half of fit) {
    expect(half.zoom).toBeCloseTo(400 / 1200);
    expect(half.overlays).toBe(1);
    // At Fit the 1200 px result fills its 400 px half: the margin lands 40 screen pixels in.
    expect(half.screenLeft).toBeCloseTo(40);
    expect(half.screenGround).toBeCloseTo(360);
  }
  fireEvent.keyDown(pair(), { key: 'g' });
  expect(pair().querySelectorAll('[data-method-guides]')).toHaveLength(0);
  expect(screen.getByRole('button', { name: COPY.guides }).getAttribute('aria-pressed')).toBe('false');
  // The Guides button still toggles them in Reference view.
  fireEvent.click(screen.getByRole('button', { name: COPY.guides }));
  expect(pair().querySelectorAll('[data-method-guides]')).toHaveLength(2);
});

it('moves both planes with their guides by the same result-pixel offset when panned', async () => {
  await openReferenceWithGuides(setup(candidate(1200, 1200), candidate(1200, 1200)));
  fireEvent.keyDown(pair(), { key: 'g' });
  const start = measured();
  const left = document.querySelector('[data-inspector-reference-pane="left"]')!;
  fireEvent.pointerDown(left, { button: 0, pointerId: 5, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(left, { pointerId: 5, clientX: 160, clientY: 130 });
  fireEvent.pointerUp(left, { pointerId: 5 });
  const moved = measured();
  expect(moved.map((half, index) => [half.screenLeft - start[index]!.screenLeft, half.screenGround - start[index]!.screenGround])).toEqual([[60, 30], [60, 30]]);
  expect(moved.map(half => half.own)).toEqual([1, 1]);
});

it('draws each half’s guides from its own size when the pinned result differs (1200x1200 beside 1600x2000)', async () => {
  await openReferenceWithGuides(setup(candidate(1200, 1200), candidate(1600, 2000)));
  fireEvent.keyDown(pair(), { key: 'g' });
  const [pinned, current] = measured();
  expect([pinned!.width, current!.width]).toEqual([1200, 1600]);
  expect([pinned!.left, pinned!.top, pinned!.ground].map(Math.round)).toEqual([120, 120, 1080]);
  expect([current!.left, current!.top, current!.ground].map(Math.round)).toEqual([160, 200, 1800]);
});

it('renders the pair exactly as before without guides', () => {
  const props = { left: candidate(40, 40), right: candidate(60, 30), leftLabel: 'L', rightLabel: 'R', mode: 'actual' as const };
  const markup = (extra: object) => {
    const view = render(<ProjectMethodInspectorReferencePair {...props} {...extra} />);
    const html = view.container.innerHTML;
    view.unmount();
    return html;
  };
  const none = markup({});
  expect(none).not.toContain('data-method-guides');
  expect(markup({ guides: null })).toBe(none);
  expect(markup({ guides: { margin: 0.1 } })).not.toBe(none);
});
