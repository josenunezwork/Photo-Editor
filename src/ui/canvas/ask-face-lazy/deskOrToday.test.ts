import { beforeEach, expect, it, vi } from 'vitest';

import type { AskCannot, AskRoad, AskSends } from '@/lib/automation/askFace/askFace';

const mac = vi.hoisted(() => ({ gb: 16 as number | null }));
vi.mock('@/lib/platform/deviceMemoryBudget', () => ({ primeDeviceMemoryFromHost: () => Promise.resolve(mac.gb === null ? null : mac.gb * 1024 ** 3) }));

import { deskOrToday } from './deskOrToday';
import type { DeskRoad } from './deskRoad';

const ofDesk = { pays: 'desk' } as unknown as AskSends, ofToday = { pays: 'today' } as unknown as AskSends, signal = (): AbortSignal => new AbortController().signal;
let left: AskCannot | null, desk: AskSends | AskCannot, began: string[];
const today = (): AskRoad => ({ sends: () => Promise.resolve(ofToday), begin: () => { began.push('today'); return {} as never; } });
const atDesk = (): Promise<DeskRoad> => Promise.resolve({ left: (): Promise<AskCannot | null> => Promise.resolve(left), sends: () => Promise.resolve(desk), begin: () => { began.push('desk'); return {} as never; } });
beforeEach(() => { mac.gb = 16; left = null; desk = ofDesk; began = []; });

it.each([
  ['a desk that is ready, on a Mac with memory enough', (): void => undefined, ofDesk, 'desk'],
  ['a Mac with less than 16 GB', () => { mac.gb = 8; }, ofToday, 'today'],
  ['a Mac that does not say how much it has', () => { mac.gb = null; }, ofToday, 'today'],
  ['a desk that lacks something, or cannot do this wish', () => { desk = { cannot: 'No Python.' }; }, ofToday, 'today'],
] as const)('%s', async (_name, set, sends, goesTo) => {
  set();
  const road = deskOrToday(atDesk, today);
  expect(await road.sends(null, signal())).toBe(sends);
  road.begin({ words: 'x', files: null, pictures: true }, () => undefined);
  expect(began).toEqual([goesTo]);
});

it('a desk that cannot even be loaded leaves today’s road', async () => {
  expect(await deskOrToday(() => Promise.reject(new Error('No.')), today).sends(null, signal())).toBe(ofToday);
});

it('an earlier wish that the desk still has comes first, also where the next one goes today’s way', async () => {
  left = { cannot: 'Still at work.' }; mac.gb = 8;
  expect(await deskOrToday(atDesk, today).sends(null, signal())).toBe(left);
});

it('a look that was given up changes nothing about where the press goes', async () => {
  const gone = new AbortController(), road = deskOrToday(atDesk, () => ({ ...today(), sends: () => { gone.abort(); return Promise.resolve(ofToday); } }));
  await road.sends(null, signal());
  desk = { cannot: 'No Python.' };
  await road.sends(null, gone.signal);
  expect(gone.signal.aborted).toBe(true);
  road.begin({ words: 'x', files: null, pictures: true }, () => undefined);
  expect(began).toEqual(['desk']);
});
