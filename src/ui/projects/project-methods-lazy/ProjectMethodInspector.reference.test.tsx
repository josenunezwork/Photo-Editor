// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { ProjectMethodInspector } from './ProjectMethodInspector';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { measureResult, rankResultsAgainst, referenceDifferenceLine } from './projectMethodResultDifference';

/** A red product on a white sweep; `top` moves it down the frame. Synthetic pixels only. */
function pixels(width: number, height: number, top = 0.25) {
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const y0 = Math.round(height * top), y1 = y0 + Math.round(height * 0.45);
  const x0 = Math.round(width * 0.3), x1 = Math.round(width * 0.7);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgba.set([200, 40, 40, 255], (y * width + x) * 4);
  return { width, height, rgba };
}
function candidate(width: number, height: number, top = 0.25) {
  const preview = pixels(width, height, top);
  return { width, height, source: preview, preview, transform: { scale: 1, translateX: 0, translateY: 0 } };
}
const inspection = (ordinal: number, value: ReturnType<typeof candidate>): ProjectMethodInspection => ({
  jobId: 'job', ordinal, payloadDigest: `d${ordinal}`, result: { kind: 'full', record: { candidate: value } } as unknown as ProjectMethodInspection['result'],
});

const PANE_CONTAINER = 802, PANE_HEIGHT = 400;
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  // jsdom has no PointerEvent; a MouseEvent carries the pointer's position and id.
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; }
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.getAttribute('role') === 'region' ? PANE_CONTAINER : 0; });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.getAttribute('role') === 'region' ? PANE_HEIGHT : 0; });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function setup(results: ReadonlyMap<number, ReturnType<typeof candidate> | 'needs-check' | null>) {
  const inspect = vi.fn(async (ordinal: number) => {
    const value = results.get(ordinal);
    if (value === 'needs-check') return { jobId: 'job', ordinal, payloadDigest: 'x', result: { kind: 'needs-check', receipt: { failures: ['x'] } } } as unknown as ProjectMethodInspection;
    return value ? inspection(ordinal, value) : undefined;
  });
  const release = vi.fn();
  const rasters = { subscribe: () => () => undefined, snapshot: () => 0, matches: () => true, inspect, release } as unknown as ProjectMethodReviewRasters;
  const props = { jobId: 'job', ordinal: 1, plan: {} as AutomationJobPlan, title: 'B', rasters, refresh: 0, ready: true, onClose: vi.fn(), returnFocus: () => null };
  return { props, inspect, release };
}
const radio = (name: string) => screen.queryByRole('radio', { name });
const disabledReference = () => document.querySelector<HTMLElement>(`button[aria-disabled="true"][aria-label^="${COPY.reference}."]`);
const planes = () => Array.from(document.querySelectorAll<HTMLElement>('[data-inspector-reference-pane] [data-inspector-plane]')).map(plane => {
  const [x, y] = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(plane.style.transform)!.slice(1).map(Number);
  return { x: x!, y: y!, width: Number.parseFloat(plane.style.width) };
});
const pair = () => document.querySelector<HTMLElement>('[data-inspector-reference-pair]')!;
async function openReference() {
  await screen.findByRole('img', { name: COPY.after });
  fireEvent.click(radio(COPY.reference)!);
  await waitFor(() => expect(planes()).toHaveLength(2));
}

it('offers Reference only with a pin on another photo, and leaves the three sides as they were', async () => {
  const { props } = setup(new Map([[0, candidate(1200, 1200)], [1, candidate(1200, 1200)]]));
  const view = render(<ProjectMethodInspector {...props} />);
  await screen.findByRole('img', { name: COPY.after });
  expect(radio(COPY.reference)).toBeNull();
  expect(['before', 'after', 'split'].map(side => radio(COPY[side as 'before'])?.textContent)).toEqual([COPY.before, COPY.after, COPY.split]);
  // R does nothing without the Reference side.
  fireEvent.keyDown(screen.getByRole('region', { name: COPY.viewport }), { key: 'r' });
  expect(radio(COPY.after)!.getAttribute('aria-checked')).toBe('true');
  // The open photo is the pinned one: still no Reference.
  view.rerender(<ProjectMethodInspector {...props} reference={{ ordinal: 1, title: 'B' }} />);
  expect(radio(COPY.reference)).toBeNull();
  view.rerender(<ProjectMethodInspector {...props} reference={{ ordinal: 0, title: 'A' }} />);
  expect(radio(COPY.reference)).toBeTruthy();
  expect(document.querySelector('[data-inspector-reference-pair]')).toBeNull();
});

it('shows the pinned result left and this one right; R swaps them, and never from a text field', async () => {
  const { props, inspect } = setup(new Map([[0, candidate(1200, 1200)], [1, candidate(1200, 1200)]]));
  render(<ProjectMethodInspector {...props} reference={{ ordinal: 0, title: 'A' }} />);
  await screen.findByRole('img', { name: COPY.after });
  // Loaded only once Reference is chosen.
  expect(inspect.mock.calls.map(call => call[0])).toEqual([1]);
  await openReference();
  expect(inspect.mock.calls.map(call => call[0])).toEqual([1, 0]);
  const labels = () => Array.from(document.querySelectorAll('[data-inspector-reference-pane]')).map(pane => pane.querySelector('[role="img"], canvas')?.getAttribute('aria-label'));
  expect(labels()).toEqual([COPY.referenceSide, COPY.thisSide]);
  fireEvent.keyDown(pair(), { key: 'r' });
  expect(labels()).toEqual([COPY.thisSide, COPY.referenceSide]);
  const field = document.createElement('input');
  pair().append(field);
  fireEvent.keyDown(field, { key: 'r' });
  expect(labels()).toEqual([COPY.thisSide, COPY.referenceSide]);
  field.remove();
  fireEvent.keyDown(pair(), { key: 'r', metaKey: true });
  expect(labels()).toEqual([COPY.thisSide, COPY.referenceSide]);
  fireEvent.keyDown(pair(), { key: 'R' });
  expect(labels()).toEqual([COPY.referenceSide, COPY.thisSide]);
  // B and S leave the pair as on main.
  fireEvent.keyDown(pair(), { key: 'b' });
  expect(radio(COPY.before)!.getAttribute('aria-checked')).toBe('true');
  expect(document.querySelector('[data-inspector-reference-pair]')).toBeNull();
});

it('pans both halves by the same result-pixel offset at 100% and at Fit', async () => {
  const { props } = setup(new Map([[0, candidate(1200, 1200)], [1, candidate(1200, 1200)]]));
  render(<ProjectMethodInspector {...props} reference={{ ordinal: 0, title: 'A' }} />);
  await openReference();
  const start = planes();
  // 400 px halves, centred on the middle of each 1200 px result.
  expect(start.map(plane => plane.x)).toEqual([200 - 600, 200 - 600]);
  fireEvent.pointerDown(document.querySelector('[data-inspector-reference-pane="left"]')!, { button: 0, pointerId: 7, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(document.querySelector('[data-inspector-reference-pane="left"]')!, { pointerId: 7, clientX: 190, clientY: 140 });
  fireEvent.pointerUp(document.querySelector('[data-inspector-reference-pane="left"]')!, { pointerId: 7 });
  const dragged = planes();
  expect(dragged.map((plane, index) => [plane.x - start[index]!.x, plane.y - start[index]!.y])).toEqual([[90, 40], [90, 40]]);
  fireEvent.keyDown(pair(), { key: 'ArrowLeft' });
  const keyed = planes();
  expect(keyed.map((plane, index) => plane.x - dragged[index]!.x)).toEqual([80, 80]);
  fireEvent.keyDown(pair(), { key: 'f' });
  const fit = planes();
  fireEvent.keyDown(pair(), { key: 'ArrowDown' });
  expect(planes().map((plane, index) => [plane.x - fit[index]!.x, plane.y - fit[index]!.y])).toEqual([[0, 0], [0, 0]]);
  // At Fit each result is letterboxed in the middle of its half.
  expect(fit[0]!.x).toBeCloseTo((400 - 1200 * (400 / 1200)) / 2);
});

it('links pan in shares of each result when the sizes differ (1200x1200 beside 1600x2000)', async () => {
  const { props } = setup(new Map([[0, candidate(1200, 1200)], [1, candidate(1600, 2000)]]));
  render(<ProjectMethodInspector {...props} reference={{ ordinal: 0, title: 'A' }} />);
  await openReference();
  const start = planes();
  expect(start.map(plane => plane.width)).toEqual([1200, 1600]);
  const right = document.querySelector('[data-inspector-reference-pane="right"]')!;
  fireEvent.pointerDown(right, { button: 0, pointerId: 3, clientX: 0, clientY: 0 });
  fireEvent.pointerMove(right, { pointerId: 3, clientX: 80, clientY: 100 });
  const moved = planes();
  // The dragged 1600x2000 result moves by the pointer; the 1200x1200 one by the same share of itself.
  expect(moved[1]!.x - start[1]!.x).toBeCloseTo(80);
  expect(moved[1]!.y - start[1]!.y).toBeCloseTo(100);
  expect(moved[0]!.x - start[0]!.x).toBeCloseTo(80 * 1200 / 1600);
  expect(moved[0]!.y - start[0]!.y).toBeCloseTo(100 * 1200 / 2000);
});

it('says how this result differs from the reference in the grid’s words', async () => {
  const pinned = candidate(160, 160, 0.25), lower = candidate(160, 160, 0.45);
  const { props } = setup(new Map([[0, pinned], [1, lower]]));
  render(<ProjectMethodInspector {...props} reference={{ ordinal: 0, title: 'A' }} />);
  await openReference();
  const line = document.querySelector('[data-inspector-reference-difference]')?.textContent;
  expect(line).toBe('Sits lower than the reference');
  // The grid ranks the same pixels against the same pin and writes the same line.
  const grid = rankResultsAgainst([
    { key: 0, metrics: measureResult('a', pinned.preview) },
    { key: 1, metrics: measureResult('b', lower.preview) },
    { key: 2, metrics: measureResult('c', candidate(160, 160, 0.25).preview) },
  ], 0);
  expect(grid.reference).toBe(true);
  expect(referenceDifferenceLine(grid.results.get(1)!.reason!)).toBe(line);
  expect(Object.values(REVIEW_COPY.referenceDifferenceReason)).toContain(line);
});

it('releases the pinned result on close and when the pin clears, never the open photo', async () => {
  const { props, release } = setup(new Map([[0, candidate(1200, 1200)], [1, candidate(1200, 1200)]]));
  const view = render(<ProjectMethodInspector {...props} reference={{ ordinal: 0, title: 'A' }} />);
  await openReference();
  expect(release).not.toHaveBeenCalled();
  view.rerender(<ProjectMethodInspector {...props} reference={null} />);
  expect(release).toHaveBeenCalledExactlyOnceWith(0);
  expect(radio(COPY.reference)).toBeNull();
  expect(radio(COPY.after)!.getAttribute('aria-checked')).toBe('true');
  view.rerender(<ProjectMethodInspector {...props} reference={{ ordinal: 0, title: 'A' }} />);
  await openReference();
  view.unmount();
  expect(release.mock.calls).toEqual([[0], [0]]);
});

it('disables Reference with its reason while either side is only a draft', async () => {
  // The pinned photo has no full-size result.
  const { props } = setup(new Map([[0, null], [1, candidate(1200, 1200)]]));
  const view = render(<ProjectMethodInspector {...props} reference={{ ordinal: 0, title: 'A' }} />);
  await screen.findByRole('img', { name: COPY.after });
  fireEvent.click(radio(COPY.reference)!);
  await waitFor(() => expect(disabledReference()?.getAttribute('aria-label')).toBe(`${COPY.reference}. Unavailable: ${COPY.referenceDraft}`));
  expect(radio(COPY.reference)).toBeNull();
  expect(radio(COPY.after)!.getAttribute('aria-checked')).toBe('true');
  view.unmount();
  // The open photo is the draft: no full-size rasters at all.
  const draft = setup(new Map([[0, candidate(1200, 1200)]]));
  const read = vi.fn(async () => ({ ...candidate(640, 640), deferredRaster: true }) as never);
  render(<ProjectMethodInspector {...draft.props} rasters={null} readDraft={read} reference={{ ordinal: 0, title: 'A' }} />);
  await act(async () => undefined);
  await waitFor(() => expect(disabledReference()?.getAttribute('aria-label')).toBe(`${COPY.reference}. Unavailable: ${COPY.referenceDraft}`));
  expect(draft.inspect).not.toHaveBeenCalled();
});
