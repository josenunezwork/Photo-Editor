import { expect, it, vi } from 'vitest';

import type { Front } from '@/lib/automation/programBox/programBox';

import { files, photos, thing } from './kitRun.harness';
import { takeRoad, type RoadJob } from './road';

const js = (program: string): string => `\`\`\`js\n${program}\n\`\`\``;
/** A road whose box is `run`; nobody looks, for these tests end before a look or hand in what they need. */
const road = (run: RoadJob['run'], more: Partial<RoadJob> = {}): RoadJob => ({
  wish: 'Make it lighter', files, lists: '', page: 'THE PAGE', task: { words: 'Make it lighter', about: 'a.jpg: photo', pictures: 1 }, pictures: [{ jpeg: new Uint8Array(1), width: 80, height: 60 }],
  run, photo: (name: string) => Promise.resolve(photos[name] ?? null), ports: { ask: vi.fn(), cutout: vi.fn(), paint: vi.fn() } as never, cutOut: vi.fn(thing), imagine: vi.fn(), signal: new AbortController().signal,
  write: () => Promise.resolve(js("answer({say: 'Done.'});")), glance: () => Promise.resolve({ words: 'It answered.', pictures: [] }), look: 'never', jpeg: () => Promise.resolve(new Uint8Array(2)), onStage: () => undefined, agree: () => Promise.resolve(false), ...more,
});

it('hands the front of its guide on with every program, and none where nobody said one', async () => {
  const said: (Front | undefined)[] = [], stops: RoadJob['run'] = (_program, _tools, _kept, front) => { said.push(front); return Promise.reject(new Error('far enough')); };
  await expect(takeRoad(road(stops, { front: 4 }))).rejects.toThrow('far enough');
  await expect(takeRoad(road(stops))).rejects.toThrow('far enough');
  expect(said).toEqual([4, undefined]);
});
