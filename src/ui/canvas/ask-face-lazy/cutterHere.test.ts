import { beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ strong: 'lacking', isBefore: true, brought: null as string | null, offered: [] as unknown[] }));
vi.mock('@/ui/canvas/segmentation-lazy/strongCutterClient', () => ({ isStrongHere: () => Promise.resolve(fake.strong === 'here'), mayOfferStrong: () => Promise.resolve(fake.strong === 'lacking') }));
vi.mock('@/ui/canvas/cutout-finder/subjectObjectFinder', () => ({ isSubjectObjectModelOnDevice: () => Promise.resolve(fake.isBefore) }));
vi.mock('@/lib/automation/generalImage/chainClient', () => ({ chainCan: () => Promise.resolve({ ask: true }) }));

import { setLacksHands } from '@/lib/shell/askLacks';

const go = new AbortController().signal, open = async () => { vi.resetModules(); const one = await import('./cutterHere'), hands = await import('@/lib/shell/askLacks'); hands.setLacksHands(() => Promise.resolve({ offer: (lacks) => { fake.offered.push(lacks); return {} as never; }, bring: () => Promise.resolve(fake.brought) })); return one; };
beforeEach(() => { localStorage.clear(); setLacksHands(null); Object.assign(fake, { strong: 'lacking', isBefore: true, brought: null, offered: [] }); });

it('asks who has the model of before once: Not Now is kept, and the cut goes on with that one', async () => {
  const here = await open(), lacks = { ...await here.lacksModel(), engine: false };
  expect(lacks).toMatchObject({ model: true, isStrong: true, hasSpare: true });
  expect(here.isDeclined(lacks)).toBe(false);
  expect(await here.provide(lacks, () => Promise.resolve(null), () => undefined, go)).toBe(true);
  expect(await here.lacksModel()).toEqual({ model: false });
  expect(await (await open()).lacksModel()).toEqual({ model: false });
});

it('takes Not Now after a download that broke off for this visit only', async () => {
  fake.brought = 'It broke off.';
  const here = await open(), lacks = { ...await here.lacksModel(), engine: false }, presses = [{ type: 'click' }, null];
  expect(await here.provide(lacks, () => Promise.resolve(presses.shift() ?? null), () => undefined, go)).toBe(true);
  expect(await here.lacksModel()).toEqual({ model: false });
  expect(await (await open()).lacksModel()).toMatchObject({ model: true, hasSpare: true });
});

it('offers the stronger one alone where nothing is here, the one of before where the stronger does not run, and never fetches on a yes from before', async () => {
  fake.isBefore = false;
  localStorage.setItem('gimpshop.objectModelAllowed.v1', '1');
  const here = await open(), lacks = { ...await here.lacksModel(), engine: false };
  expect(lacks).toEqual({ model: true, isStrong: true, engine: false });
  expect(await here.provide(lacks, () => Promise.resolve(null), () => undefined, go)).toBe(false);
  expect(fake.offered).toHaveLength(1);
  fake.strong = 'not-for-here';
  expect(await here.lacksModel()).toEqual({ model: true });
  fake.strong = 'here';
  expect(await here.lacksModel()).toEqual({ model: false });
});
