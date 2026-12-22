// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { noteAnsweredWithoutModel, noteObjectModelRefusal, OBJECT_MODEL_ALLOWED_KEY, objectModelChoiceChanged } from '@/lib/segmentation/objectModelChoice';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { withdrawObjectModelDownload } from './objectModelAsk';
import { ObjectModelNeedLine } from './ObjectModelNeedLine';
import { useObjectModelNeed, type ObjectModelNeed } from './objectModelNeed';

const ports = vi.hoisted(() => ({ fetchEarly: vi.fn(), stop: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  fetchPageObjectModelEarly: () => { ports.fetchEarly(); return ports.stop; },
}));

const SENTENCE = 'To find the product in each photo, this look needs a one-time 176 MB download. It runs on this device.';
let held = false;
beforeEach(() => {
  held = false;
  localStorage.clear();
  vi.stubGlobal('caches', { match: async () => held ? new Response('model') : undefined });
});
afterEach(() => {
  cleanup();
  reportObjectModelDownload(null);
  withdrawObjectModelDownload();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

type Evidence = Parameters<ObjectModelNeed['watch']>[0];
const refused = (async () => { noteObjectModelRefusal(); return { refusalReason: 'not-separated; local-object-model-unavailable' }; }) as unknown as Evidence;
const plain = (async () => ({ refusalReason: 'not-separated' })) as unknown as Evidence;
const loadFailed = (async () => ({ refusalReason: 'local-object-model-unavailable' })) as unknown as Evidence;

let need: ObjectModelNeed;
function Host({ onAgain }: { readonly onAgain?: () => void }) {
  need = useObjectModelNeed();
  return <ObjectModelNeedLine need={need} onAgain={onAgain} />;
}
const tryPhotos = (...photos: Evidence[]) => act(async () => {
  const token = need.start();
  await Promise.all(photos.map(photo => need.watch(photo)!({} as never, {} as never)));
  need.finish(token);
});
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

it('says nothing for photos that never asked for the model, or whose model failed to load', async () => {
  render(<Host />);
  await tryPhotos(plain, loadFailed);
  await settle();
  expect(document.body.textContent).toBe('');
});

it('asks after the try and starts nothing; Not Now says what is missing and leads back to the question', async () => {
  render(<Host />);
  await tryPhotos(refused, plain, refused);
  await screen.findByRole('button', { name: 'Download' });
  expect(document.body.textContent).toContain(SENTENCE);
  await settle();
  expect(ports.fetchEarly).not.toHaveBeenCalled();

  fireEvent.click(button('Not Now'));
  expect(screen.getByRole('status').textContent).toBe('2 photos can’t get this look without the download.');
  expect(document.activeElement?.getAttribute('data-object-model-need')).toBe('skipped');
  expect(localStorage.getItem(OBJECT_MODEL_ALLOWED_KEY)).toBeNull();

  // The way back shows the question; it is not the yes.
  fireEvent.click(button('Download…'));
  expect(document.body.textContent).toContain(SENTENCE);
  await settle();
  expect(ports.fetchEarly).not.toHaveBeenCalled();
});

it('Cancel goes back to the question', async () => {
  render(<Host />);
  await tryPhotos(refused);
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(1));
  act(() => reportObjectModelDownload({ loaded: 10, total: 100 }));
  fireEvent.click(button('Cancel'));
  expect(ports.stop).toHaveBeenCalledTimes(1);
  act(() => reportObjectModelDownload(null, 'failed'));
  await screen.findByRole('button', { name: 'Download' });
  expect(document.body.textContent).toContain(SENTENCE);
  expect(localStorage.getItem(OBJECT_MODEL_ALLOWED_KEY)).toBeNull();
});

it.each([true, false])('after the download, waits for the person (with a Try Again: %s)', async withAgain => {
  const onAgain = vi.fn();
  render(<Host onAgain={withAgain ? onAgain : undefined} />);
  await tryPhotos(refused);
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  await vi.waitFor(() => expect(ports.fetchEarly).toHaveBeenCalledTimes(1));
  act(() => reportObjectModelDownload({ loaded: 100, total: 100 }));
  held = true;
  act(() => reportObjectModelDownload(null, 'ready'));
  if (!withAgain) {
    await waitFor(() => expect(document.body.textContent).toBe(''));
    expect(need.photos).toBe(0);
    return;
  }
  await screen.findByText('The download is finished.');
  await settle();
  expect(onAgain).not.toHaveBeenCalled();
  fireEvent.click(button('Try Again'));
  expect(onAgain).toHaveBeenCalledTimes(1);
});

it('keeps the latest try’s answer when an older one ends after it', async () => {
  render(<Host />);
  const old = need.start();
  await tryPhotos(refused);
  act(() => need.finish(old));
  await screen.findByRole('button', { name: 'Download' });
});

it('counts a photo in the try it belongs to, not in a newer one', async () => {
  render(<Host />);
  let answer = undefined as (() => void) | undefined;
  const slow = (async () => { await new Promise<void>(resolve => { answer = resolve; }); return refused!({} as never, {} as never); }) as unknown as Evidence;
  need.start();
  const old = need.watch(slow)!({} as never, {} as never);
  const token = need.start();
  answer!();
  await old;
  act(() => need.finish(token));
  await settle();
  expect(need.photos).toBe(0);
});

it('asks for a photo whose last answer on this device names its own reason, not the model', async () => {
  render(<Host />);
  await tryPhotos((async () => {
    noteObjectModelRefusal();
    const answer = { refusalReason: 'low-contrast' };
    noteAnsweredWithoutModel(answer, [{ reason: 'local-object-model-unavailable' }, { reason: 'not-separated' }]);
    return answer;
  }) as unknown as Evidence);
  await screen.findByRole('button', { name: 'Download' });
  expect(need.photos).toBe(1);
});

it('does not say the download is finished when another tab only said yes to it', async () => {
  const onAgain = vi.fn();
  reportObjectModelDownload(null, 'failed');
  render(<Host onAgain={onAgain} />);
  await tryPhotos(refused);
  await screen.findByRole('button', { name: 'Download' });
  localStorage.setItem(OBJECT_MODEL_ALLOWED_KEY, '1');
  act(() => objectModelChoiceChanged());
  await screen.findByRole('button', { name: 'Try Again' });
  expect(screen.getByRole('status').textContent).toBe('1 photo can’t get this look without the download.');
  expect(ports.fetchEarly).not.toHaveBeenCalled();
  expect(onAgain).not.toHaveBeenCalled();
});

it.each([true, false])('leaving ends a try only while it waits for the download (download running: %s)', async downloading => {
  const view = render(<Host />);
  need.start();
  const signal = need.signal();
  void need.watch((() => new Promise(() => undefined)) as unknown as Evidence)!({} as never, {} as never);
  if (downloading) act(() => reportObjectModelDownload({ loaded: 1, total: 100 }));
  view.unmount();
  expect(signal.aborted).toBe(downloading);
});
