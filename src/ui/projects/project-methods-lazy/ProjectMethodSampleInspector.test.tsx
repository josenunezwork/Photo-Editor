// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import * as Dialog from '@radix-ui/react-dialog';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { ProjectMethodSampleCard } from './ProjectMethodProof';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { hasNativeSamplePixels, ProjectMethodSampleInspector } from './ProjectMethodSampleInspector';
import { DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';
import { visibleOutputWindow } from './projectMethodInspectorPixels';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { PROJECT_METHOD_SAMPLE_INSPECTOR_COPY as SAMPLE_COPY } from './projectMethodSampleInspectorCopy';

type Passed = Extract<Awaited<ReturnType<typeof sampleTestProof>>['trials'][number]['result'], { status: 'checks-passed' }>;
type Trial = Awaited<ReturnType<typeof sampleTestProof>>['trials'][number];
let base: { trial: Trial; result: Passed };
beforeAll(async () => {
  const { trials } = await sampleTestProof(await sampleTestVersion());
  const trial = trials[0]!;
  if (trial.result.status !== 'checks-passed') throw new Error('Missing candidate');
  base = { trial, result: trial.result };
});

// Output 64×48; the view is 40×30, so 100% shows a part of the frame and every corner needs a pan.
const W = 64, H = 48, VIEW = { width: 40, height: 30 };
const MARKS = { tl: [0, 0], tr: [W - 1, 0], bl: [0, H - 1], br: [W - 1, H - 1] } as const;
// Source 100×80 placed at half scale, offset (4, 2): source (50, 40) lands on output (29, 22).
const TRANSFORM = { scale: 0.5, translateX: 4, translateY: 2 };
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function candidate(overrides: Partial<LocalMethodCandidate> = {}): LocalMethodCandidate {
  const rgba = new Uint8Array(W * H * 4).fill(255);
  // A grey product block touches each corner marker; it is unchanged by the method.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < 6 || x >= W - 6) rgba.set([128, 128, 128, 255], (y * W + x) * 4);
  for (const [x, y] of Object.values(MARKS)) rgba.set([19, 231, 77, 255], (y * W + x) * 4);
  rgba.set([200, 10, 10, 255], (22 * W + 29) * 4);
  const source = new Uint8Array(100 * 80 * 4).fill(128);
  source.set([200, 10, 10, 255], (40 * 100 + 50) * 4);
  return { ...base.result.candidate, width: W, height: H, transform: { ...base.result.candidate.transform, ...TRANSFORM },
    source: { ...base.result.candidate.source, width: 100, height: 80, rgba: source }, preview: { width: W, height: H, rgba },
    deferredRaster: undefined, ...overrides };
}

const put = vi.fn();
beforeEach(() => {
  put.mockClear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: put } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  for (const [name, value] of [['clientWidth', VIEW.width], ['clientHeight', VIEW.height]] as const) {
    vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(function (this: HTMLElement) { return this.getAttribute('role') === 'region' ? value : 0; });
  }
  HTMLElement.prototype.setPointerCapture ??= () => undefined;
  // jsdom has no PointerEvent; without one, pointer ids and coordinates are dropped.
  if (typeof window.PointerEvent === 'undefined') {
    vi.stubGlobal('PointerEvent', class extends MouseEvent {
      readonly pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; }
    });
  }
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function plane() {
  const element = document.querySelector<HTMLElement>('[data-inspector-plane]')!;
  const match = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(element.style.transform)!;
  return { pan: { x: Number(match[1]), y: Number(match[2]) }, zoom: Number(match[3]), element };
}
const visible = () => { const { pan, zoom } = plane(); return visibleOutputWindow(pan, { width: W, height: H }, VIEW, zoom); };
const shows = ([x, y]: readonly [number, number]) => {
  const w = visible();
  return x >= Math.floor(w.x) && x < w.x + w.width && y >= Math.floor(w.y) && y < w.y + w.height;
};
const pressed = (name: string) => screen.getByRole('radio', { name }).getAttribute('aria-checked');
const region = () => screen.getByRole('region', { name: COPY.viewport });

function card(value: LocalMethodCandidate, onAccept = vi.fn(), parentOpen = vi.fn(), status: 'checks-passed' | 'needs-check' = 'checks-passed') {
  const result = status === 'checks-passed' ? { ...base.result, candidate: value }
    : { ...base.result, status: 'needs-check' as const, draft: value, receipt: { ...base.result.receipt, failures: ['subject-size'] } };
  const trial = { refId: 'Shoe', witness: base.trial.sample, trial: { ...base.trial, result }, reason: null } as unknown as ProjectSampleTrial;
  const element = (t: ProjectSampleTrial) => <Dialog.Root open onOpenChange={parentOpen}><Dialog.Portal><Dialog.Content aria-describedby={undefined}>
    <Dialog.Title>Method</Dialog.Title>
    <ul><ProjectMethodSampleCard accepted={false} busy={false} onAccept={onAccept} onReject={vi.fn()} photo={undefined} rejected={false} trial={t} /></ul>
  </Dialog.Content></Dialog.Portal></Dialog.Root>;
  const view = render(element(trial));
  return { view, trial, rerender: (t: ProjectSampleTrial) => view.rerender(element(t)), onAccept, parentOpen };
}

it('reaches all four corners at native scale by keyboard and by pointer without touching the candidate buffers', () => {
  const value = candidate();
  const hashes = () => [hash(value.source.rgba), hash(value.preview.rgba)];
  const before = hashes();
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const { onAccept } = card(value);
  fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
  expect(pressed(COPY.actual)).toBe('true');
  expect(plane().zoom).toBe(1);
  const painted = put.mock.calls.at(-1)![0] as { data: Uint8ClampedArray; width: number; height: number };
  expect([painted.width, painted.height]).toEqual([W, H]);
  expect(hash(new Uint8Array(painted.data.buffer))).toBe(hash(value.preview.rgba));
  // Starts at the top-left; Shift+arrow moves a whole view.
  expect(shows(MARKS.tl)).toBe(true);
  expect(shows(MARKS.br)).toBe(false);
  fireEvent.keyDown(region(), { key: 'ArrowRight', shiftKey: true });
  expect(shows(MARKS.tr)).toBe(true);
  fireEvent.keyDown(region(), { key: 'ArrowDown', shiftKey: true });
  expect(shows(MARKS.br)).toBe(true);
  fireEvent.keyDown(region(), { key: 'ArrowLeft', shiftKey: true });
  expect(shows(MARKS.bl)).toBe(true);
  fireEvent.keyDown(region(), { key: 'ArrowUp', shiftKey: true });
  expect(shows(MARKS.tl)).toBe(true);
  // Dragging the photo left and up brings the bottom-right corner in.
  fireEvent.pointerDown(region(), { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(region(), { pointerId: 1, clientX: 0, clientY: 0 });
  fireEvent.pointerUp(region(), { pointerId: 1 });
  expect(shows(MARKS.br)).toBe(true);
  expect(shows(MARKS.tl)).toBe(false);
  fireEvent.click(screen.getByRole('radio', { name: COPY.before }));
  fireEvent.click(screen.getByRole('radio', { name: COPY.after }));
  expect(hashes()).toEqual(before);
  expect(fetch).not.toHaveBeenCalled();
  expect(onAccept).not.toHaveBeenCalled();
});

it('fits the whole frame and returns to 100%, by button and by F', () => {
  card(candidate());
  fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
  fireEvent.click(screen.getByRole('radio', { name: COPY.fit }));
  expect(plane().zoom).toBeCloseTo(Math.min(VIEW.width / W, VIEW.height / H));
  for (const mark of Object.values(MARKS)) expect(shows(mark)).toBe(true);
  fireEvent.keyDown(region(), { key: 'f' });
  expect([pressed(COPY.fit), pressed(COPY.actual)]).toEqual(['false', 'true']);
  expect(plane().zoom).toBe(1);
  fireEvent.keyDown(region(), { key: 'b' });
  expect(pressed(COPY.before)).toBe('true');
  expect(screen.getByRole('img', { name: COPY.before })).toBeTruthy();
});

it('registers Before on the After grid within one display pixel', () => {
  card(candidate());
  fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
  fireEvent.click(screen.getByRole('radio', { name: COPY.before }));
  const before = screen.getByRole<HTMLCanvasElement>('img', { name: COPY.before });
  const matrix = /matrix\(([^)]+)\)/.exec(before.parentElement!.style.transform)![1]!.split(',').map(Number);
  const [a, , , d, e, f] = matrix as [number, number, number, number, number, number];
  // The source marker's pixel centre, mapped through the shown matrix, falls in the After marker's pixel.
  const at = { x: (50 + 0.5) * a + e, y: (40 + 0.5) * d + f };
  expect(Math.abs(at.x - (29 + 0.5))).toBeLessThanOrEqual(1);
  expect(Math.abs(at.y - (22 + 0.5))).toBeLessThanOrEqual(1);
  expect(before.style.width).toBe('100px');
  // Both sides share the same plane, so pan and zoom cannot separate them.
  fireEvent.click(screen.getByRole('radio', { name: COPY.after }));
  expect(screen.getByRole<HTMLCanvasElement>('img', { name: COPY.after }).parentElement!.parentElement).toBe(plane().element);
});

it('closes only the inspector on Escape and hands focus back to Inspect', async () => {
  const { parentOpen, onAccept } = card(candidate());
  const opener = screen.getByRole('button', { name: COPY.inspect });
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getAllByRole('dialog').at(-1)!;
  expect(dialog.getAttribute('data-gimpshop-focus-layer')).toBe('true');
  expect(dialog.textContent).toContain(COPY.title('Shoe'));
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.queryByRole('region', { name: COPY.viewport })).toBeNull();
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(parentOpen).not.toHaveBeenCalled();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.inspect })));
  fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
  fireEvent.click(screen.getByRole('button', { name: SAMPLE_COPY.close }));
  expect(screen.queryByRole('region', { name: COPY.viewport })).toBeNull();
  expect(onAccept).not.toHaveBeenCalled();
});

it('clears an open inspector before paint when the sample is retried or replaced', () => {
  const { trial, rerender } = card(candidate());
  fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
  expect(screen.getByRole('region', { name: COPY.viewport })).toBeTruthy();
  const retried = candidate();
  const result = { ...(trial.trial!.result as Passed), candidate: retried };
  put.mockClear();
  rerender({ ...trial, trial: { ...trial.trial!, result } } as ProjectSampleTrial);
  expect(screen.queryByRole('region', { name: COPY.viewport })).toBeNull();
  expect(screen.queryByText(COPY.title('Shoe'))).toBeNull();
  // The card's own canvases are named after the photo; the inspector's bare After/Before canvases are gone.
  expect(screen.queryByRole('img', { name: COPY.after })).toBeNull();
  // Opening again shows the new candidate.
  fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
  expect(hash(new Uint8Array((put.mock.calls.at(-1)![0] as { data: Uint8ClampedArray }).data.buffer))).toBe(hash(retried.preview.rgba));
});

it('never offers or labels a deferred, undersized or refused result as 100%', () => {
  const deferred = candidate({ deferredRaster: { margin: 0.1, requiresSubject: true, maxMainPieces: 1 } });
  const undersized = candidate({ width: W * 2, height: H * 2 });
  for (const value of [deferred, undersized]) {
    expect(hasNativeSamplePixels(value)).toBe(false);
    card(value);
    expect(screen.queryByRole('button', { name: COPY.inspect })).toBeNull();
    cleanup();
  }
  card(candidate(), vi.fn(), vi.fn(), 'needs-check');
  expect(screen.queryByRole('button', { name: COPY.inspect })).toBeNull();
  cleanup();
  // The wrapper refuses on its own too, even if something opened it with a draft.
  for (const value of [deferred, undersized]) {
    render(<ProjectMethodSampleInspector candidate={value} onClose={vi.fn()} returnFocus={() => null} title="Shoe" />);
    expect(screen.getByRole('status').textContent).toBe(SAMPLE_COPY.draftOnly);
    expect(screen.queryByRole('radio', { name: COPY.actual })).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
    cleanup();
  }
  expect(hasNativeSamplePixels(candidate())).toBe(true);
});

it('fades in like a scrim and sheet without the centring slide, on the shared dialog scrim', () => {
  card(candidate());
  fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
  const sheet = document.querySelector<HTMLElement>('#method-sample-inspector-help')!.closest<HTMLElement>('[role="dialog"]')!;
  expect(sheet.className).toContain('animate-fade-in');
  expect(sheet.className).not.toContain('animate-dialog-in');
  const scrim = sheet.previousElementSibling as HTMLElement;
  expect(scrim.className).toBe(DIALOG_OVERLAY_CLASS);
});
