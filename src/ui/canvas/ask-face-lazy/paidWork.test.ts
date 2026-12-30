// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';

import { filesLeftBehind, leaveBehind } from '@/ui/canvas/program-box-lazy/finishedFiles';

import type { PhotoEnd, PhotoJob } from './photoRoad';

/** The photo road with a picture that is drawn and paid, while whoever looks at it has not answered yet. */
const picture = { kind: 'picture', name: 'new.png', width: 1, height: 1, bytes: new Uint8Array(4) } as const;
vi.mock('./photoPorts', () => ({ photoToolsCan: () => Promise.resolve({ ask: true, paint: true }) }));
vi.mock('./photoRoad', () => ({
  LOOKER: 'Claude', MOST_EDGE: 1, photoWay: () => Promise.resolve({ canPaint: true, flat: null, look: { words: 'A photo.', pictures: [] } }), photoDesk: () => ({ memory: { paid: { usd: 0.07 } }, photo: () => Promise.resolve(null) }),
  takePhotoRoad: ({ onStands, signal }: PhotoJob): Promise<PhotoEnd> => new Promise((_, fail) => {
    onStands(() => Promise.resolve({ program: 'draw();', outcome: { answer: { did: 'done', say: 'Drawn.', value: null }, printed: '', results: [picture] }, frame: null, hidesPhoto: false, isSame: false, picture: null, notes: [], doubts: [] } as unknown as PhotoEnd));
    signal.addEventListener('abort', () => { fail(new Error('stopped')); });
  }),
}));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]), consentToWrite: () => ({}), askConnected: () => () => Promise.resolve(''),
}));
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtFiles: () => Promise.resolve({ words: 'A photo.', pictures: [], open: null }) }));

import { programRoad } from './programRoad';

beforeEach(() => { leaveBehind([]); });

it('a paid picture outlives its photo, closed while the picture is looked at; thrown away is thrown away', async () => {
  const begun = async (): Promise<ReturnType<ReturnType<typeof programRoad>['begin']>> => {
    const road = programRoad({} as never), files = [new File(['a'], 'a.jpg')];
    await road.sends(files, new AbortController().signal);
    const work = road.begin({ words: 'Take the hand away', files, pictures: true }, () => undefined);
    await vi.waitFor(() => { expect(work.holds()).toBe(true); });
    await new Promise((done) => { setTimeout(done, 20); });
    return work;
  };
  (await begun()).leave();
  await vi.waitFor(() => { expect(filesLeftBehind().map(({ result }) => result.name)).toEqual(['new.png']); });
  leaveBehind([]);
  (await begun()).drop();
  await new Promise((done) => { setTimeout(done, 20); });
  expect(filesLeftBehind()).toEqual([]);
});
