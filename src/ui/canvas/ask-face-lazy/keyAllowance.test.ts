// @vitest-environment jsdom
/** With the person's own key one wish has one sum, whatever they say after it, and no other begins without its own price. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceEvent } from '@/lib/automation/askFace/askFace';

import type { PhotoEnd, PhotoJob } from './photoRoad';

const fake = vi.hoisted(() => ({ asked: [] as { wish: string; mostUsd: number }[], usd: 0 }));
vi.mock('./photoPorts', () => ({ photoToolsCan: () => Promise.resolve({ ask: true, paint: false }) }));
vi.mock('./photoRoad', () => ({
  LOOKER: 'Claude', MOST_EDGE: 1, deskTextOf: () => Promise.resolve(() => null), photoSends: () => '', photoWay: () => Promise.resolve({ canPaint: false, flat: null, look: { words: 'A photo.', pictures: [] } }), photoDesk: () => ({ memory: { paid: { usd: 0, pictures: 0, refusal: null } }, photo: () => Promise.resolve(null) }),
  takePhotoRoad: async ({ ask, signal }: PhotoJob): Promise<PhotoEnd> => {
    await ask('Write.', [], signal);
    return { program: 'draw();', outcome: { answer: { did: 'done', say: 'Done.', value: null }, printed: '', results: [{ kind: 'picture', name: 'new.png', width: 1, height: 1, bytes: new Uint8Array(4) }] }, frame: null, hidesPhoto: false, isSame: false, picture: null, notes: [], doubts: [] } as unknown as PhotoEnd;
  },
}));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/platform/host/platformHost', async (original) => {
  const own = await original<{ getPlatformHost: () => object }>(), ok = (value: unknown) => Promise.resolve({ ok: true, value });
  return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: null, accounts: null, askWay: {
    state: () => ok({ chosen: 'key', hasKey: true, hint: '0000' }), onWrote: () => () => undefined, cancel: () => ok(null),
    ask: ({ mostUsd, wish }: { wish: string; mostUsd: number }) => { fake.asked.push({ wish, mostUsd }); return ok({ text: 'An answer.', usd: fake.usd }); },
  } }) };
});
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtFiles: () => Promise.resolve({ words: 'A photo.', pictures: [], open: null }) }));

import { programRoad } from './programRoad';

beforeEach(() => { fake.asked = []; vi.stubGlobal('navigator', { onLine: true, userActivation: { isActive: true } }); });
afterEach(() => { vi.unstubAllGlobals(); });

it('draws on the first sum with every sentence that follows, says how much is left, and asks at a new price once it is used', async () => {
  const all: AskFaceEvent[] = [], road = programRoad({} as never), files = [new File(['a'], 'a.jpg')], ends = (count: number) => vi.waitFor(() => { expect(all.filter(({ kind }) => kind === 'done')).toHaveLength(count); });
  const sends = await road.sends(files, new AbortController().signal);
  fake.usd = 0.104;
  const run = road.begin({ words: 'Take the cable away', files, pictures: true }, (event) => { all.push(event); });
  await ends(1);
  const [{ mostUsd, wish }] = fake.asked as [{ wish: string; mostUsd: number }], cents = Math.round(mostUsd * 100);
  expect((sends as { pays: string }).pays).toContain(`up to ${String(cents)} cents`);
  expect(run.nextPays).toBe(`API key · up to ${String(cents - 11)} cents more for this wish`);
  fake.usd = mostUsd - 0.124;
  run.still('Fix This: an edge is rough', 0);
  await ends(2);
  expect(fake.asked[1]).toEqual({ wish, mostUsd });
  // Two cents are left: too little for an answer.
  expect(run.nextPays).toBe('API key · you see a new price before anything is sent');
  run.still('Go on', 0);
  await vi.waitFor(() => { expect(all.at(-1)).toMatchObject({ kind: 'plans', plan: { mostUsd } }); });
  expect(fake.asked).toHaveLength(2);
  // No: what was made is still there, and nothing was sent.
  run.stop();
  await ends(3);
  expect(run.holds()).toBe(true);
  run.still('Go on', 0);
  await vi.waitFor(() => { expect(all.at(-1)).toMatchObject({ kind: 'plans' }); });
  fake.usd = 0.05;
  run.agree(mostUsd);
  await ends(4);
  expect(fake.asked).toHaveLength(3);
  expect(fake.asked[2]!.mostUsd).toBe(mostUsd);
  expect(fake.asked[2]!.wish).not.toBe(wish);
});
