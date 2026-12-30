import { expect, it } from 'vitest';

import { nextAskLive, NOTHING_LIVE, type AskLiveNow } from '@/lib/automation/askLive/askLiveEvents';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { boxOfLayer } from '@/ui/canvas/ask-live-lazy/AskLivePlaces';

import { programLive } from './programLive';

function watch(files: readonly string[]) {
  let now: AskLiveNow = NOTHING_LIVE;
  const live = programLive((event) => { now = nextAskLive(now, event); }, { who: 'Codex', files, allFiles: null });
  return { live, tiles: () => now.tiles.map(({ is }) => is), beside: () => now.beside };
}
const picture = (name: string): ProgramBoxResult => ({ kind: 'picture', name, width: 1, height: 1, quality: null, bytes: new Uint8Array(4) });
const made = (files: readonly string[], ...names: string[]) => { const { live, tiles } = watch(files); live.made({ results: names.map(picture), answer: null, printed: '' }); return tiles(); };

it('begins the count anew when a program is run after a look, also for a writer whose answer comes in one piece', () => {
  const { beside, live, tiles } = watch(['a.jpg']);
  live.step('writing'); live.step('running'); live.reads({ file: 'a.jpg' });
  live.step('looking'); live.step('running');
  expect(tiles()).toEqual(['waiting']);
  live.reads({ file: 'a.jpg' });
  expect(beside()).toBe('1 of 1');
});

it('takes the files up again when one is left out that cannot be read', () => {
  const { live, tiles } = watch(['a.jpg', 'bad.jpg']);
  live.step('running'); live.reads({ file: 'a.jpg' }); live.leavesOut(['bad.jpg']);
  expect(tiles()).toEqual(['waiting', 'waiting']);
});

it('ticks the file a picture was made of, and none that only shares a number with it', () => {
  expect(made(['1.jpg', '2.jpg', '10.jpg'], 'page-1.jpg')).toEqual(['waiting', 'waiting', 'waiting']);
  expect(made(['1.jpg', '2.jpg', '10.jpg'], '10-new.jpg')).toEqual(['waiting', 'waiting', 'made']);
  expect(made(['1.jpg', '2.jpg'], 'new-1.jpg', 'new-2.jpg')).toEqual(['made', 'made']);
  expect(made(['mug.psd', 'mug red.jpg'], 'web/mug-red.png', 'mug.png')).toEqual(['made', 'made']);
  expect(made(['art.jpg', 'cart.jpg'], 'cart-new.jpg')).toEqual(['waiting', 'made']);
  expect(made(['photo.jpg', 'photo (2).jpg'], 'photo (2)-small.jpg')).toEqual(['waiting', 'made']);
  expect(made(['photo.jpg', 'photo (2).jpg'], 'photo-small.jpg')).toEqual(['made', 'waiting']);
});

it('lights no layer in a hidden group', () => {
  const logo = { ...createRasterLayer({ id: 'logo', name: 'Logo', width: 4, height: 4 }), parentId: 'drafts' }, drafts = { ...createRasterLayer({ id: 'drafts', name: 'Drafts', width: 4, height: 4 }), type: 'group' } as unknown as Layer;
  const box = (visible: boolean) => boxOfLayer({ ...createDocument({ name: 'a', width: 4, height: 4 }), layers: [logo, { ...drafts, visible }] }, 'Logo');
  expect(box(true)).not.toBeNull();
  expect(box(false)).toBeNull();
});
