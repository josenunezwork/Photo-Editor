import { beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ calls: [] as string[], came: 'here' }));
vi.mock('@/ui/canvas/segmentation-lazy/strongCutterClient', () => ({ fetchStrong: () => { fake.calls.push('strong'); return Promise.resolve(fake.came); } }));
vi.mock('@/ui/projects/away/objectModelAsk', () => ({ OBJECT_MODEL_NO_PROGRESS_MS: 30_000, allowObjectModelDownload: () => { fake.calls.push('download'); return () => { fake.calls.push('stop'); }; }, withdrawObjectModelDownload: () => { fake.calls.push('withdraw'); } }));
vi.mock('@/ui/canvas/cutout-finder/subjectObjectFinder', () => ({ isSubjectObjectModelOnDevice: () => Promise.resolve(false) }));
vi.mock('@/ui/automation/agentRun/generalImage/desktopEngineStart', () => ({ DESKTOP_ENGINE_COPY: {}, desktopEngineStart: { start: () => { fake.calls.push('engine'); return Promise.resolve(); }, get: () => ({ pending: false, pairingFailed: false, state: 'failed' }) } }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: { discover: () => Promise.resolve() } }));
vi.mock('@/lib/automation/generalImage/chainClient', () => ({ chainCan: () => Promise.resolve({ ask: false, paint: false, say: '' }) }));

import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';

import { LACKS_HANDS, setNeeds } from './fetchLacks';

const click = { type: 'click' }, model = { model: true, engine: false };
beforeEach(() => { fake.calls = []; });

it('goes on with a model that came whole but could not be stored, and says when it did not come', async () => {
  const good = LACKS_HANDS.bring(model, click, () => undefined, new AbortController().signal);
  reportObjectModelDownload(null, 'ready');
  expect(await good).toBeNull();
  const bad = LACKS_HANDS.bring(model, click, () => undefined, new AbortController().signal);
  reportObjectModelDownload(null, 'failed');
  expect(await bad).toMatch(/download|offline/iu);
});

it('takes the yes back when the wish it was given for is stopped, and leaves an earlier yes alone', async () => {
  for (const [given, calls] of [[click, ['download', 'withdraw']], [null, ['download', 'stop']]] as const) {
    fake.calls = [];
    const stop = new AbortController(), one = LACKS_HANDS.bring(model, given, () => undefined, stop.signal);
    stop.abort();
    await expect(one).rejects.toBeDefined();
    expect(fake.calls).toEqual(calls);
  }
});

it('fetches nothing when the engine did not start', async () => {
  expect(await LACKS_HANDS.bring({ model: true, engine: true }, click, () => undefined, new AbortController().signal)).toMatch(/engine/u);
  expect(fake.calls).toEqual(['engine']);
});

it('brings the stronger model along with the one of before to a new person, alone to who has that one, and says the size of what it brings', async () => {
  const strong = { model: true, isStrong: true, engine: false }, bring = (lacks: Parameters<typeof LACKS_HANDS.bring>[0]) => LACKS_HANDS.bring(lacks, click, () => undefined, new AbortController().signal);
  expect(LACKS_HANDS.offer(strong, null).words).toMatch(/338 MB/u);
  expect(LACKS_HANDS.offer({ ...strong, hasSpare: true }, null)).toMatchObject({ words: expect.stringMatching(/162 MB/u), gets: expect.stringMatching(/finder you have/u) });
  expect([setNeeds(strong)?.without, setNeeds({ ...strong, hasSpare: true })?.without]).toEqual([undefined, 'Send Without It']);
  expect(await bring({ ...strong, hasSpare: true })).toBeNull();
  expect(fake.calls).toEqual(['strong']);
  // The better one is here: that the other did not come stops nobody.
  const both = bring(strong);
  await vi.waitFor(() => { expect(fake.calls).toEqual(['strong', 'strong', 'download']); });
  reportObjectModelDownload(null, 'failed');
  expect(await both).toBeNull();
  fake.came = 'no-room';
  expect(await bring(strong)).toMatch(/free space/u);
  expect(fake.calls).toEqual(['strong', 'strong', 'download', 'strong']);
});
