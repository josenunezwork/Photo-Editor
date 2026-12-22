// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import type { ObjectModelAsk as ObjectModelAskModel } from './objectModelAsk';
import { ObjectModelAsk, objectModelAskView } from './ObjectModelAskLine';
import { OBJECT_MODEL_ASK_COPY as COPY } from './objectModelAskCopy';
import { PRIMARY, SECONDARY } from '@/ui/projects/projectButtonStyles';

const client = vi.hoisted(() => ({ fetchEarly: vi.fn(), page: vi.fn(), warm: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  fetchPageObjectModelEarly: () => { client.fetchEarly(); return () => undefined; },
  pageObjectSegmentation: client.page,
  warmPageObjectSegmentation: client.warm,
}));

const fetchSpy = vi.fn(() => { throw new Error('no network in this test'); });
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('caches', { match: async () => undefined });
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  cleanup();
  reportObjectModelDownload(null);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const NEVER_ON_SCREEN = /\b(kind|rule|taught|learned|proof|proven|held|brief|delivery|step|tool|computed|generated|free|confidence|shelf|stale)\b/i;
const model = (change: Partial<ObjectModelAskModel>): ObjectModelAskModel =>
  ({ state: 'ask', offline: false, megabytes: 176, progress: null, failures: 0, ready: false, cancellable: false, goesOn: false, download: vi.fn(), withdraw: vi.fn(), ...change });

it('asks once with the size and one Download button, and the click downloads once', () => {
  const ask = model({});
  render(<ObjectModelAsk ask={ask} />);
  expect(screen.getByRole('status').textContent).toBe('To find the product in each photo, this look needs a one-time 176 MB download. It runs on this device.');
  const button = screen.getByRole('button', { name: 'Download' });
  expect(button.getAttribute('type')).toBe('button');
  fireEvent.click(button);
  expect(ask.download).toHaveBeenCalledTimes(1);
});

it('asks for another model in that model’s own words and size', () => {
  render(<ObjectModelAsk ask={model({ megabytes: 97 })} question={megabytes => `Ask needs ${megabytes} MB.`} />);
  expect(screen.getByRole('status').textContent).toBe('Ask needs 97 MB.');
});

it('says how many new photos wait when they came by themselves', () => {
  render(<ObjectModelAsk ask={model({})} waiting={3} />);
  expect(screen.getByRole('status').textContent).toBe('3 new photos are waiting. The look needs a one-time 176 MB download first.');
  cleanup();
  render(<ObjectModelAsk ask={model({})} waiting={1} />);
  expect(screen.getByRole('status').textContent).toBe('1 new photo is waiting. The look needs a one-time 176 MB download first.');
});

it('renders nothing while unknown, once on the device, or with the yes on record', () => {
  for (const state of ['unknown', 'on-device', 'allowed'] as const) {
    const { container } = render(<ObjectModelAsk ask={model({ state })} />);
    expect(container.innerHTML, state).toBe('');
    cleanup();
  }
});

it('shows today’s download line, then a retry that names a missing connection', () => {
  render(<ObjectModelAsk ask={model({ state: 'downloading', progress: { loaded: 70_489_380, total: 176_223_448 } })} />);
  expect(screen.getByRole('status').textContent).toBe('Downloading the look model (176 MB, once)… 40%');
  expect(screen.queryByRole('button')).toBeNull();
  cleanup();
  const failed = model({ state: 'failed' });
  render(<ObjectModelAsk ask={failed} />);
  expect(screen.getByRole('status').textContent).toBe('The download didn’t finish. Make sure you’re online, then try again.');
  fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
  expect(failed.download).toHaveBeenCalledTimes(1);
  cleanup();
  render(<ObjectModelAsk ask={model({ state: 'failed', offline: true })} />);
  expect(screen.getByRole('status').textContent).toBe('You’re offline. Connect to the internet, then try again.');
});

it('draws one ring before the download sentence: filling with the bytes reported, turning before the first', () => {
  const line = (change: Partial<ObjectModelAskModel>) => render(<ObjectModelAsk ask={model(change)} />).container;
  const filling = line({ state: 'downloading', progress: { loaded: 44_055_862, total: 176_223_448 } });
  const marks = filling.querySelectorAll('[data-busy-mark]');
  expect(marks).toHaveLength(1);
  expect(marks[0]!.getAttribute('data-busy-mark')).toBe('known');
  expect(marks[0]!.querySelector('[data-busy-mark-arc]')!.getAttribute('stroke-dasharray')).toBe('25 100');
  const drawn = marks[0]!.nextElementSibling!;
  expect(drawn.textContent).toBe(screen.getByRole('status').textContent);
  expect(drawn.className.split(/\s+/u)).toContain('tabular-nums');
  expect(filling.querySelector('[role="progressbar"]')).toBeNull();
  // The button has left; the line keeps a button's height so nothing under it moves.
  expect(filling.querySelector('[data-object-model-ask]')!.className.split(/\s+/u)).toContain('min-h-7');
  cleanup();
  expect(line({ state: 'downloading', progress: null }).querySelector('[data-busy-mark]')!.getAttribute('data-busy-mark')).toBe('unknown');
  cleanup();
  for (const state of ['ask', 'failed'] as const) {
    expect(line({ state }).querySelector('[data-busy-mark]'), state).toBeNull();
    cleanup();
  }
});

it('puts no never-on-screen word in any sentence it can show', () => {
  const texts = [COPY.download, COPY.notNow, COPY.cancel, COPY.goesOn, COPY.failed, COPY.offline, COPY.tryAgain, COPY.ask(176), COPY.waiting(1, 176), COPY.waiting(3, 176)];
  for (const state of ['ask', 'downloading', 'failed'] as const) {
    for (const offline of [false, true]) {
      const view = objectModelAskView(model({ state, offline }), 3);
      texts.push(view!.text, view!.action ?? '');
    }
  }
  for (const text of texts) expect(text).not.toMatch(NEVER_ON_SCREEN);
  for (const text of texts) expect(text.replace(/Spot check/g, '')).not.toMatch(/\bcheck/i);
});

it('reads its own state when the page gives none, and mounting it downloads nothing', async () => {
  render(<ObjectModelAsk />);
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('To find the product in each photo, this look needs a one-time 176 MB download. It runs on this device.'));
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(client.fetchEarly).not.toHaveBeenCalled();
  expect(client.page).not.toHaveBeenCalled();
  expect(client.warm).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(client.fetchEarly).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('status').textContent).toBe('Downloading the look model (176 MB, once)… 0%');
});

it('fills Download while it asks and Try Again after a failure: each is the one next step', () => {
  render(<ObjectModelAsk ask={model({})} />);
  const download = screen.getByRole('button', { name: 'Download' }).className;
  cleanup();
  render(<ObjectModelAsk ask={model({ state: 'failed' })} />);
  const retry = screen.getByRole('button', { name: 'Try Again' }).className;
  expect(download).toContain(PRIMARY);
  expect(retry).toContain(PRIMARY);
});

it('offers Not Now where the question stopped the person: it takes back any yes and downloads nothing', () => {
  for (const state of ['ask', 'failed'] as const) {
    const ask = model({ state });
    const onNotNow = vi.fn();
    render(<ObjectModelAsk ask={ask} onNotNow={onNotNow} />);
    fireEvent.click(screen.getByRole('button', { name: 'Not Now' }));
    expect(ask.withdraw, state).toHaveBeenCalledTimes(1);
    expect(onNotNow, state).toHaveBeenCalledTimes(1);
    expect(ask.download, state).not.toHaveBeenCalled();
    cleanup();
  }
});

it('cancels only a download the person started', () => {
  const ask = model({ state: 'downloading', cancellable: true });
  render(<ObjectModelAsk ask={ask} />);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(ask.withdraw).toHaveBeenCalledTimes(1);
  cleanup();
  render(<ObjectModelAsk ask={model({ state: 'downloading' })} />);
  expect(screen.queryByRole('button')).toBeNull();
});

it('takes no answer from the second press of a double click that began on Apply, Download or Cancel', () => {
  const ask = model({});
  const onNotNow = vi.fn();
  render(<ObjectModelAsk ask={ask} onNotNow={onNotNow} />);
  fireEvent.click(screen.getByRole('button', { name: 'Download' }), { detail: 2 });
  fireEvent.click(screen.getByRole('button', { name: 'Not Now' }), { detail: 2 });
  expect(ask.download).not.toHaveBeenCalled();
  expect(onNotNow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Download' }), { detail: 1 });
  expect(ask.download).toHaveBeenCalledTimes(1);
  cleanup();
  const running = model({ state: 'downloading', cancellable: true });
  render(<ObjectModelAsk ask={running} />);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }), { detail: 2 });
  expect(running.withdraw).not.toHaveBeenCalled();
});

it('says why a cancelled download is still running', () => {
  render(<ObjectModelAsk ask={model({ state: 'downloading', goesOn: true, progress: { loaded: 40, total: 100 } })} />);
  expect(screen.getByRole('status').textContent).toBe('The download continues because other work needs it.');
  expect(screen.queryByRole('button')).toBeNull();
});

it('takes the quiet fill beside another filled button, and still downloads on the press', () => {
  const ask = model({});
  render(<ObjectModelAsk ask={ask} quiet />);
  const button = screen.getByRole('button', { name: 'Download' });
  expect(button.className).toContain(SECONDARY);
  expect(button.className).not.toContain(PRIMARY);
  fireEvent.click(button);
  expect(ask.download).toHaveBeenCalledTimes(1);
});
