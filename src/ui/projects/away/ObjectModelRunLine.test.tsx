// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { withdrawObjectModelDownload } from './objectModelAsk';
import { endObjectModelVisit, noteLookApplied, noteRunWithoutObjectModel, setObjectModelNotNow } from './objectModelNotNow';
import { ObjectModelRunLine } from './ObjectModelRunLine';

const ports = vi.hoisted(() => ({ fetchEarly: vi.fn(), stop: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  fetchPageObjectModelEarly: () => { ports.fetchEarly(); return ports.stop; },
}));

const DONE = 'Download finished. Apply the look again to do the photos that were waiting.';
const WAITING = '2 photos can’t get this look without the download.';
let cached = false;
beforeEach(() => {
  cached = false;
  localStorage.clear();
  vi.stubGlobal('caches', { match: async () => cached ? new Response('model') : undefined });
  setObjectModelNotNow('shop', true);
  noteRunWithoutObjectModel('shop', 'run');
});
afterEach(() => {
  cleanup();
  reportObjectModelDownload(null);
  withdrawObjectModelDownload();
  endObjectModelVisit('shop');
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const waits = { failure: { failures: ['not-separated; local-object-model-unavailable'] } } as never;
const other = { failure: { failures: ['source-enlargement-required'] } } as never;
const line = (held: never[], jobId = 'run') => <ObjectModelRunLine projectId="shop" jobId={jobId} held={held} />;
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
const button = (name: string) => screen.findByRole('button', { name });
async function finishDownload() {
  act(() => reportObjectModelDownload({ loaded: 100, total: 100 }));
  cached = true;
  act(() => reportObjectModelDownload(null, 'ready'));
  await settle();
}
async function downloadFromTheLine() {
  expect(screen.getByRole('status').textContent).toBe(WAITING);
  fireEvent.click(await button('Download…'));
  fireEvent.click(await button('Download'));
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(1));
  expect(document.body.textContent).not.toContain(DONE);
}

it('says, once the download asked for here is in, to apply the look again; the next Apply takes the line away', async () => {
  const view = render(line([waits, waits, other]));
  await downloadFromTheLine();
  await finishDownload();
  expect(document.body.textContent).toBe(DONE);
  expect(screen.queryByRole('button')).toBeNull();
  // Drawn again (the results were closed and opened), it still says so.
  view.unmount();
  render(line([waits, waits, other]));
  expect((await screen.findByText(DONE)).getAttribute('role')).toBe('status');
  act(() => noteLookApplied('shop'));
  expect(document.body.textContent).toBe('');
});

it('says so only while photos of that run still wait', async () => {
  const view = render(line([waits, waits]));
  await downloadFromTheLine();
  await finishDownload();
  expect(document.body.textContent).toBe(DONE);
  view.rerender(line([other]));
  expect(document.body.textContent).toBe('');
  view.rerender(line([waits], 'another-run'));
  expect(document.body.textContent).toBe('');
});

it('says nothing after an Apply pressed while the download ran, a failed download, or a download asked for elsewhere', async () => {
  const view = render(line([waits, waits]));
  await downloadFromTheLine();
  act(() => reportObjectModelDownload(null, 'failed'));
  await settle();
  expect(document.body.textContent).not.toContain(DONE);
  act(() => noteLookApplied('shop'));
  await finishDownload();
  expect(document.body.textContent).toBe('');
  view.unmount();

  endObjectModelVisit('shop');
  setObjectModelNotNow('shop', true);
  noteRunWithoutObjectModel('shop', 'run');
  render(line([waits, waits]));
  await settle();
  expect(document.body.textContent).toBe('');
});

it('asks under a run nobody was asked about when a photo was held for the model after all, and starts nothing itself', async () => {
  endObjectModelVisit('shop');
  noteRunWithoutObjectModel('shop', 'run', true);
  const view = render(line([other]));
  await settle();
  expect(document.body.textContent).toBe('');
  view.rerender(line([waits, other]));
  const download = await button('Download');
  expect(screen.getByRole('button', { name: 'Not Now' })).toBeTruthy();
  expect(ports.fetchEarly).not.toHaveBeenCalled();
  fireEvent.click(download);
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(1));
  await finishDownload();
  expect(document.body.textContent).toBe(DONE);
});
