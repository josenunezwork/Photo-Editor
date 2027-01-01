// @vitest-environment jsdom
/** What the answer says of a layer that came out empty: its writer hears of it once, and then the person does. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceEvent } from '@/lib/automation/askFace/askFace';

import type { PhotoEnd, PhotoJob } from './photoRoad';

const fake = vi.hoisted(() => ({ told: [] as string[][] }));
vi.mock('./photoPorts', () => ({ photoToolsCan: () => Promise.resolve({ ask: true, paint: false }) }));
vi.mock('./photoRoad', () => ({
  LOOKER: 'Claude', MOST_EDGE: 1, deskTextOf: () => Promise.resolve(() => null), photoSends: () => '', photoWay: () => Promise.resolve({ canPaint: false, flat: null, look: { words: 'A photo.', pictures: [] } }), photoDesk: () => ({ memory: { paid: { usd: 0, pictures: 0, refusal: null } }, photo: () => Promise.resolve(null) }),
  takePhotoRoad: async ({ run }: PhotoJob): Promise<PhotoEnd> => {
    for (const program of ['first', 'first', 'second']) { try { const outcome = await run(program, {} as never); return { program, outcome, frame: null, hidesPhoto: false, isSame: false, pictures: 0, doubts: [], notes: [], lines: [] } as never; } catch (error) { fake.told.push([program, (error as { detail: string }).detail]); } }
    throw new Error('never');
  },
}));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/platform/host/platformHost', async (original) => {
  const own = await original<{ getPlatformHost: () => object }>(), ok = (value: unknown) => Promise.resolve({ ok: true, value });
  return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: null, accounts: null, askWay: {
    state: () => ok({ chosen: 'key', hasKey: true, hint: '0000' }), onWrote: () => () => undefined, cancel: () => ok(null),
    ask: () => ok({ text: 'An answer.', usd: 0 }),
  } }) };
});
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtFiles: () => Promise.resolve({ words: 'A photo.', pictures: [], open: null }) }));

vi.mock('@/ui/canvas/program-box-lazy/programOver', async original => ({ ...await original<object>(), runProgramOver: () => Promise.resolve({ printed: '', answer: { did: 'done', say: 'The ground is sand now. The mug has a soft shadow.', value: null, missing: ['Soft shadow'] }, results: [{ kind: 'picture', name: 'new.png', width: 1, height: 1, quality: null, bytes: new Uint8Array(4) }] }) }));

import { programRoad } from './programRoad';

beforeEach(() => { fake.told = []; vi.stubGlobal('navigator', { onLine: true, userActivation: { isActive: true } }); });
afterEach(() => { vi.unstubAllGlobals(); });

it('goes back to its writer once, also when the same program runs in two steps, and then stands on the card as not there', async () => {
  const all: AskFaceEvent[] = [], road = programRoad({} as never), files = [new File(['a'], 'a.jpg')];
  await road.sends(files, new AbortController().signal);
  road.begin({ words: 'Sand and a soft shadow', files, pictures: true }, (event) => { all.push(event); });
  await vi.waitFor(() => { expect(all.some(({ kind }) => kind === 'did')).toBe(true); });
  expect(fake.told).toEqual([['first', expect.stringContaining('“Soft shadow”')], ['first', expect.stringContaining('“Soft shadow”')]]);
  const card = JSON.stringify(all.find(({ kind }) => kind === 'did'));
  expect([card.includes('The ground is sand now.'), card.includes('has a soft shadow'), card.includes('Nothing was painted for “Soft shadow”')]).toEqual([true, false, true]);
});
