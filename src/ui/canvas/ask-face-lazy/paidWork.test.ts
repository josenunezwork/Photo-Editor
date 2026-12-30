// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';

import { filesLeftBehind, leaveBehind } from '@/ui/canvas/program-box-lazy/finishedFiles';

import type { AskFaceEvent } from '@/lib/automation/askFace/askFace';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { WriterError } from '@/lib/automation/program/writeProgram';

import type { PhotoEnd, PhotoJob } from './photoRoad';

/** The photo road with a picture that is drawn and paid, while whoever looks at it has not answered yet. */
const ends = vi.hoisted(() => ({ with: null as (() => Promise<unknown>) | null, refusal: null as string | null }));
const picture = { kind: 'picture', name: 'new.png', width: 1, height: 1, bytes: new Uint8Array(4) } as const;
vi.mock('./photoPorts', () => ({ photoToolsCan: () => Promise.resolve({ ask: true, paint: true }) }));
vi.mock('./photoRoad', () => ({
  LOOKER: 'Claude', MOST_EDGE: 1, deskTextOf: () => Promise.resolve(() => null), photoWay: () => Promise.resolve({ canPaint: true, flat: null, look: { words: 'A photo.', pictures: [] } }), photoDesk: () => ({ memory: { paid: { usd: 0.07, refusal: ends.refusal } }, photo: () => Promise.resolve(null) }),
  takePhotoRoad: ({ onStands, signal }: PhotoJob): Promise<PhotoEnd> => ends.with?.() as Promise<PhotoEnd> | undefined ?? new Promise((_, fail) => {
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

beforeEach(() => { leaveBehind([]); ends.with = null; ends.refusal = null; });

it('names the refusal of the image model once, however the work ends, and never asks for other words', async () => {
  ends.refusal = 'Google draws no more pictures for now: the monthly spending limit is reached.';
  const answered = (did: string, results: readonly object[]) => () => Promise.resolve({ program: 'draw();', outcome: { answer: { did, say: 'Google would not do it, so try other words.', value: null }, printed: '', results }, frame: null, hidesPhoto: false, isSame: false, picture: null, notes: [], doubts: [] });
  const said = async (end: () => Promise<unknown>): Promise<string> => {
    ends.with = end;
    const all: AskFaceEvent[] = [], road = programRoad({} as never), files = [new File(['a'], 'a.jpg')];
    await road.sends(files, new AbortController().signal);
    road.begin({ words: 'Add a sleeping dog', files, pictures: true }, (event) => { all.push(event); });
    await vi.waitFor(() => { expect(all.some(({ kind }) => kind === 'done')).toBe(true); });
    return JSON.stringify(all);
  };
  for (const end of [answered('refuse', []), () => Promise.reject(new ProgramBoxError('program', 'no picture')), () => Promise.reject(new WriterError('not-kept'))]) {
    const words = await said(end);
    expect(words.split('monthly spending limit')).toHaveLength(2); expect(words).not.toContain('other words');
  }
  expect((await said(answered('done', [picture]))).split('monthly spending limit')).toHaveLength(2);
});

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
