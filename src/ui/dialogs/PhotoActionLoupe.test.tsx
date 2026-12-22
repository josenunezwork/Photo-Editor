// @vitest-environment jsdom
import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Rect = { x: number; y: number; w: number; h: number };
const actions = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => actions.current }));

import type { WholeLayerFilterWorkerHost, WholeLayerFilterWorkerRunInput } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { useEditorStore } from '@/state/editorStore';

import { LOUPE_HEIGHT, LOUPE_WIDTH, loupeRegion } from './photoActionLoupePlan';
import { PhotoActionPreviewHost } from './PhotoActionPreviewHost';

const PHOTO = { width: 1200, height: 900 };
const painted = new WeakMap<HTMLCanvasElement, Uint8ClampedArray>();

/** Every pixel says where it is, so a painted crop can be traced to its place in the photo. */
function pixelsOf(rect: Rect) {
  const data = new Uint8Array(rect.w * rect.h * 4);
  for (let y = 0; y < rect.h; y += 1) {
    for (let x = 0; x < rect.w; x += 1) data.set([(rect.x + x) & 255, (rect.y + y) & 255, ((rect.x + x) >> 8) + ((rect.y + y) >> 8) * 16, 255], (y * rect.w + x) * 4);
  }
  return { width: rect.w, height: rect.h, data };
}

const FILTERED = 77;
function fakeHosts() {
  const runs: WholeLayerFilterWorkerRunInput[] = [];
  const measured: { width: number; height: number }[] = [];
  let disposed = 0, created = 0;
  const create = () => {
    created += 1;
    return Promise.resolve({
      cancel: vi.fn(),
      dispose: () => { disposed += 1; },
      measureNoise: (input: { width: number; height: number }) => { measured.push(input); return Promise.resolve('whole-photo-noise'); },
      nextIdentity: (documentId: string) => ({ documentId, generation: 0, layerId: 'l', requestId: 1, revision: 0 }),
      run: (input: WholeLayerFilterWorkerRunInput) => {
        runs.push(input);
        const data = input.pixels.slice();
        for (let at = 2; at < data.length; at += 4) data[at] = FILTERED;
        return Promise.resolve({ kind: 'ok', width: input.width, height: input.height, data });
      },
    } as unknown as WholeLayerFilterWorkerHost);
  };
  return {
    create, measured,
    counts: () => ({ created, disposed }),
    loupeRuns: () => runs.filter((run) => run.identity.documentId === 'photo-action-loupe'),
  };
}

/** jsdom has no PointerEvent, and its stand-in drops the coordinates. */
function pointer(type: 'pointerdown' | 'pointermove' | 'pointerup', clientX = 0, clientY = 0) {
  fireEvent(picker(), Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY }), { pointerId: 1 }));
}

const loupe = () => document.querySelector<HTMLElement>('[data-photo-action-loupe]');
const picker = () => document.querySelector<HTMLElement>('[data-photo-action-loupe-picker]')!;
const loupePixels = () => painted.get(loupe()!.querySelector('canvas')!)!;
/** Top-left corner of the crop on screen, read back from its own pixels. */
const shownCorner = () => { const p = loupePixels(); return [p[0], p[1]]; };
const corner = (x: number, y: number) => { const region = loupeRegion({ x, y }, PHOTO); return [region.x & 255, region.y & 255]; };

describe('the 1:1 view in a filter dialog', () => {
  let reads: (Rect | null)[] = [];
  beforeEach(() => {
    reads = [];
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function context(this: HTMLCanvasElement) {
      return { putImageData: (image: ImageData) => { painted.set(this, image.data.slice()); } } as unknown as never;
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ bottom: 150, height: 150, left: 0, right: 200, top: 0, width: 200, x: 0, y: 0, toJSON: () => ({}) });
    actions.current = {
      readActiveLayerPixels: (rect: Rect | null) => { reads.push(rect); return Promise.resolve(pixelsOf(rect ?? { x: 0, y: 0, w: PHOTO.width, h: PHOTO.height })); },
      sampleActiveLayerPixels: () => ({
        pixels: { width: 640, height: 480, data: new Uint8Array(640 * 480 * 4).fill(255) }, sourceHeight: PHOTO.height, sourceWidth: PHOTO.width,
      }),
    };
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); actions.current = null; });

  it('shows real pixels filtered at the real radius, read with a margin, and writes no History', async () => {
    const hosts = fakeHosts(), undo = useEditorStore.getState().history.undoStack.length;
    const { unmount } = render(<StrictMode><PhotoActionPreviewHost createWorkerHost={hosts.create} label="Remove Specks" method="medianDenoise" values={{ radius: 2 }} /></StrictMode>);
    await waitFor(() => expect(loupe()!.dataset.photoActionLoupeShows).toBe('filtered'));
    const region = loupeRegion({ x: PHOTO.width / 2, y: PHOTO.height / 2 }, PHOTO);
    expect(reads.at(-1)).toEqual({ x: region.x - 2, y: region.y - 2, w: LOUPE_WIDTH + 4, h: LOUPE_HEIGHT + 4 });
    // The small preview scales the radius down; this one never does.
    expect(hosts.loupeRuns().at(-1)).toMatchObject({ params: { radius: 2 }, width: LOUPE_WIDTH + 4, height: LOUPE_HEIGHT + 4 });
    expect(shownCorner()).toEqual(corner(PHOTO.width / 2, PHOTO.height / 2));
    expect(loupePixels()[2]).toBe(FILTERED);
    expect(screen.getByLabelText('Remove Specks at 100%')).toBeTruthy();
    expect(useEditorStore.getState().history.undoStack.length).toBe(undo);
    unmount();
    expect(hosts.counts().disposed).toBe(hosts.counts().created);
  });

  it('moves by click, drag and arrow keys on the small preview', async () => {
    const hosts = fakeHosts();
    render(<PhotoActionPreviewHost createWorkerHost={hosts.create} label="Remove Specks" method="medianDenoise" values={{ radius: 1 }} />);
    await waitFor(() => expect(loupe()!.dataset.photoActionLoupeShows).toBe('filtered'));
    // The picture is 200 × 150 on screen, so one screen pixel is six photo pixels.
    pointer('pointerdown', 50, 40);
    await waitFor(() => expect(shownCorner()).toEqual(corner(300, 240)));
    pointer('pointermove', 120, 90);
    await waitFor(() => expect(shownCorner()).toEqual(corner(720, 540)));
    pointer('pointerup');
    pointer('pointermove', 10, 10);
    fireEvent.keyDown(picker(), { key: 'ArrowRight', shiftKey: true });
    await waitFor(() => expect(shownCorner()).toEqual(corner(720 + LOUPE_WIDTH, 540)));
  });

  it('shows the untouched pixels while Before is held, in both views', async () => {
    const hosts = fakeHosts();
    render(<PhotoActionPreviewHost createWorkerHost={hosts.create} label="Remove Specks" method="medianDenoise" values={{ radius: 1 }} />);
    await waitFor(() => expect(loupe()!.dataset.photoActionLoupeShows).toBe('filtered'));
    const before = await screen.findByRole('button', { name: 'Before' });
    fireEvent.pointerDown(before, { button: 0, pointerId: 1 });
    expect(loupe()!.dataset.photoActionLoupeShows).toBe('original');
    expect(loupePixels()[2]).not.toBe(FILTERED);
    fireEvent.pointerCancel(before, { pointerId: 1 });
    expect(loupe()!.dataset.photoActionLoupeShows).toBe('filtered');
    expect(loupePixels()[2]).toBe(FILTERED);
  });

  it('waits for a pause in a slider drag, then filters once with the last value', async () => {
    const hosts = fakeHosts();
    const view = (values: { sigma: number }) => <PhotoActionPreviewHost createWorkerHost={hosts.create} label="Ink Sketch" method="inkSketch" values={values} />;
    const { rerender } = render(view({ sigma: 1 }));
    await waitFor(() => expect(loupe()!.dataset.photoActionLoupeShows).toBe('filtered'));
    const already = hosts.loupeRuns().length;
    for (const sigma of [1.5, 2, 2.5]) rerender(view({ sigma }));
    expect(loupe()!.getAttribute('aria-busy')).toBe('true');
    await waitFor(() => expect(loupe()!.getAttribute('aria-busy')).toBeNull());
    expect(hosts.loupeRuns().slice(already).map((run) => run.params.sigma)).toEqual([2.5]);
  });

  it('gives Denoise the noise of the whole photo, measured once', async () => {
    const hosts = fakeHosts();
    const view = (values: { h: number }) => <PhotoActionPreviewHost createWorkerHost={hosts.create} label="Denoise" method="denoiseImage" values={values} />;
    const { rerender } = render(view({ h: 32 }));
    await waitFor(() => expect(loupe()!.dataset.photoActionLoupeShows).toBe('filtered'));
    rerender(view({ h: 48 }));
    await waitFor(() => expect(hosts.loupeRuns().at(-1)!.params.h).toBe(48));
    expect(hosts.measured).toMatchObject([PHOTO]);
    expect(reads.filter((rect) => rect === null)).toHaveLength(1);
    expect(hosts.loupeRuns().every((run) => run.params.noise === 'whole-photo-noise')).toBe(true);
  });

  it('says so when an area cannot be read, and leaves Apply alone', async () => {
    actions.current = { ...actions.current, readActiveLayerPixels: () => Promise.resolve(null) };
    render(<PhotoActionPreviewHost createWorkerHost={fakeHosts().create} label="Remove Specks" method="medianDenoise" values={{ radius: 1 }} />);
    expect(await screen.findByText('Can’t show this area at 100%. Applying the filter still works.')).toBeTruthy();
    expect(loupe()!.getAttribute('aria-busy')).toBeNull();
  });

  it('is absent for a filter a crop cannot match', () => {
    render(<PhotoActionPreviewHost createWorkerHost={fakeHosts().create} label="CMYK Halftone" method="halftoneImage" values={{ cellSize: 6 }} />);
    expect(screen.getByLabelText('CMYK Halftone live preview')).toBeTruthy();
    expect(loupe()).toBeNull();
    expect(picker()).toBeNull();
  });
});
