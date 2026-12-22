// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECT } from './projectMethodInspectorCopy';
import { PROJECT_METHOD_LIVE_PREVIEW_DEBOUNCE_MS as DEBOUNCE, ProjectMethodLiveStage } from './ProjectMethodLiveStage';
import { PROJECT_METHOD_STUDIO_COPY as COPY } from './projectMethodStudioCopy';

const settings: HandBuiltMethodSettings = { ...HAND_BUILT_DEFAULTS, name: '', request: '' };
const documents = new Map([['a', { id: 'a', title: 'Shoe' }], ['b', { id: 'b', title: 'Bag' }]] as [string, LibraryDocumentRef][]);

let passing: ProjectSampleTrial;
beforeEach(async () => {
  const { trials } = await sampleTestProof(await sampleTestVersion());
  const trial = trials[0]!;
  if (trial.result.status !== 'checks-passed') throw new Error('Missing candidate');
  const width = 64, height = 48;
  const candidate = { ...trial.result.candidate, width, height, preview: { width, height, rgba: new Uint8Array(width * height * 4).fill(255) } };
  passing = { refId: 'a', witness: trial.sample, trial: { ...trial, result: { ...trial.result, candidate } }, reason: null };
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); reportObjectModelDownload(null); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const flush = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

it('renders the active sample once the settings hold still, with the latest settings only', async () => {
  const preview = vi.fn(async (_s: HandBuiltMethodSettings, refId: string) => ({ ...passing, refId }));
  const view = render(<ProjectMethodLiveStage documents={documents} preview={preview} samples={['a', 'b']} settings={settings} />);
  await flush(DEBOUNCE - 50);
  view.rerender(<ProjectMethodLiveStage documents={documents} preview={preview} samples={['a', 'b']} settings={{ ...settings, margin: 0.1 }} />);
  await flush(DEBOUNCE - 50);
  view.rerender(<ProjectMethodLiveStage documents={documents} preview={preview} samples={['a', 'b']} settings={{ ...settings, margin: 0.12 }} />);
  expect(preview).not.toHaveBeenCalled();
  await flush(DEBOUNCE);
  expect(preview).toHaveBeenCalledTimes(1);
  expect(preview.mock.calls[0]![0].margin).toBe(0.12);
  expect(preview.mock.calls[0]![1]).toBe('a');
  // The dialog passes a new but equal settings object on every render; that alone never renders again.
  view.rerender(<ProjectMethodLiveStage documents={documents} preview={preview} samples={['a', 'b']} settings={{ ...settings, margin: 0.12 }} />);
  await flush(DEBOUNCE * 2);
  expect(preview).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('img', { name: COPY.imageLabel('Shoe', COPY.after) })).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: COPY.before }));
  expect(screen.getByRole('img', { name: COPY.imageLabel('Shoe', COPY.before) })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Bag' }));
  await flush(DEBOUNCE);
  expect(preview).toHaveBeenCalledTimes(2);
  expect(preview.mock.calls[1]![1]).toBe('b');
});

it('runs one render at a time: a newer request aborts the one in flight and starts after it returns', async () => {
  const pending: { signal: AbortSignal; resolve: (trial: ProjectSampleTrial) => void }[] = [];
  const preview = vi.fn((_s: HandBuiltMethodSettings, _refId: string, signal: AbortSignal) =>
    new Promise<ProjectSampleTrial | null>(resolve => { pending.push({ signal, resolve }); }));
  const view = render(<ProjectMethodLiveStage documents={documents} preview={preview} samples={['a']} settings={settings} />);
  await flush(DEBOUNCE);
  expect(preview).toHaveBeenCalledTimes(1);
  view.rerender(<ProjectMethodLiveStage documents={documents} preview={preview} samples={['a']} settings={{ ...settings, shadow: 'add' }} />);
  await flush(DEBOUNCE);
  expect(pending[0]!.signal.aborted).toBe(true);
  expect(preview).toHaveBeenCalledTimes(1);
  await act(async () => { pending[0]!.resolve(passing); await Promise.resolve(); });
  await flush(0);
  expect(preview).toHaveBeenCalledTimes(2);
  expect(preview.mock.calls[1]![0].shadow).toBe('add');
  // The aborted render's result is never shown.
  expect(screen.queryByRole('img', { name: COPY.imageLabel('Shoe', COPY.after) })).toBeNull();
  await act(async () => { pending[1]!.resolve(passing); await Promise.resolve(); });
  expect(screen.getByRole('img', { name: COPY.imageLabel('Shoe', COPY.after) })).toBeTruthy();
});

it('opens a passing preview at 100% from Inspect without rendering again, and Escape closes only the inspector', async () => {
  const preview = vi.fn(async () => passing);
  render(<div role="dialog" aria-label="Looks"><ProjectMethodLiveStage documents={documents} preview={preview} samples={['a']} settings={settings} /></div>);
  await flush(DEBOUNCE);
  const opener = screen.getByRole('button', { name: INSPECT.inspect });
  fireEvent.click(opener);
  const after = screen.getByRole<HTMLCanvasElement>('img', { name: INSPECT.after });
  expect([after.style.width, after.style.height]).toEqual(['64px', '48px']);
  fireEvent.keyDown(screen.getByRole('dialog', { name: /Shoe/ }), { key: 'Escape' });
  expect(screen.queryByRole('button', { name: /Back to sample/ })).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Looks' })).toBeTruthy();
  await flush(DEBOUNCE * 4);
  expect(preview).toHaveBeenCalledTimes(1);
});

it('lights the stage edge while a re-render runs and keeps the old pixels, with the busy mark on the active thumbnail', async () => {
  const pending: ((trial: ProjectSampleTrial) => void)[] = [];
  let first = true;
  const preview = vi.fn((_s: HandBuiltMethodSettings, refId: string) => first ? (first = false, Promise.resolve({ ...passing, refId }))
    : new Promise<ProjectSampleTrial>(resolve => { pending.push(resolve); }));
  const view = render(<ProjectMethodLiveStage documents={documents} preview={preview} samples={['a', 'b']} settings={settings} />);
  await flush(DEBOUNCE);
  expect(document.querySelector('[data-energy-live]')).toBeNull();
  expect(document.querySelector('[data-project-method-live-sample-state]')).toBeNull();
  view.rerender(<ProjectMethodLiveStage documents={documents} preview={preview} samples={['a', 'b']} settings={{ ...settings, margin: 0.2 }} />);
  await flush(DEBOUNCE);
  expect(document.querySelector('[data-energy-live]')).toBeTruthy();
  expect(screen.getByRole('img', { name: COPY.imageLabel('Shoe', COPY.after) })).toBeTruthy();
  const mark = screen.getByRole('button', { name: 'Shoe' }).querySelector('[data-project-method-live-sample-state="busy"]');
  expect(mark?.querySelector('[data-busy-mark]')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Bag' }).querySelector('[data-project-method-live-sample-state]')).toBeNull();
  await act(async () => { pending[0]!(passing); await Promise.resolve(); });
  expect(document.querySelector('[data-energy-live]')).toBeNull();
  expect(document.querySelector('[data-project-method-live-sample-state]')).toBeNull();
});

it('asks for the model under a preview that needed it, and draws that preview again only once the question is over', async () => {
  const preview = vi.fn(async () => null);
  const need = { photos: 1, skipped: false, round: 0, watch: vi.fn(), start: vi.fn(), finish: vi.fn(), clear: vi.fn(), setSkipped: vi.fn() };
  localStorage.clear();
  vi.stubGlobal('caches', { match: async () => undefined });
  const view = render(<ProjectMethodLiveStage documents={documents} modelNeed={need as never} preview={preview} samples={['a']} settings={settings} />);
  await flush(DEBOUNCE);
  await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy());
  await flush(DEBOUNCE * 2);
  expect(preview).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Not Now' }));
  expect(need.setSkipped).toHaveBeenCalledWith(true);
  view.rerender(<ProjectMethodLiveStage documents={documents} modelNeed={{ ...need, photos: 0, round: 1 } as never} preview={preview} samples={['a']} settings={settings} />);
  await flush(DEBOUNCE);
  expect(preview).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
});
