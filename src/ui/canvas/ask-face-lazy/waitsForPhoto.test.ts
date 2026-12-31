// @vitest-environment jsdom
/** A finished result is never lost because another photo is in front, a later try came to nothing, or an answer was only words; and what the bar says of it is true. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceEvent, AskRoadRun } from '@/lib/automation/askFace/askFace';
import { resetCutoutFinderPromptForTests } from '@/lib/segmentation/objectModelChoice';
import { createBlankDocument, type Document } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { PROGRAM_BOX_COPY } from '@/ui/canvas/program-box-lazy/programBoxCopy';

import type { PhotoEnd, PhotoJob } from './photoRoad';

const fake = vi.hoisted(() => ({ /** While a result is being laid. */ slow: (): Promise<void> => Promise.resolve(), ends: [] as ((job: PhotoJob) => Promise<unknown>)[], jobs: [] as { wish: string }[], shown: [] as string[], can: { ask: true } as object, usd: 0, isMarked: false, beside: null as object | null }));
vi.mock('./photoPorts', () => ({ photoToolsCan: () => Promise.resolve({ paint: true, ...fake.can }) }));
vi.mock('./cutterHere', () => ({ declineLacks: () => undefined, isEngineOff: () => Promise.resolve(false), lacksModel: () => Promise.resolve({ model: true }), provide: async (_lacks: unknown, press: (plan: object) => Promise<unknown>) => await press({ words: 'offer', aboutUsd: 0, mostUsd: 0, gets: '' }) !== null }));
vi.mock('./photoRoad', () => ({
  LOOKER: 'Claude', MOST_EDGE: 1, deskTextOf: () => Promise.resolve(() => null), photoSends: () => 'Claude looks at it close up.', photoPage: (page: string) => page, photoWay: () => Promise.resolve(fake.beside), photoDesk: () => ({ memory: { paid: { usd: fake.usd, refusal: null } }, photo: () => Promise.resolve(null) }),
  takePhotoRoad: (job: PhotoJob) => { fake.jobs.push(job); return fake.ends.shift()!(job); },
}));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/lib/automation/program/writeProgram', async original => ({ ...await original<object>(), programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]), consentToWrite: () => ({}), askConnected: () => () => Promise.resolve('') }));
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtOpen: () => Promise.resolve({ words: 'A photo.', pictures: [], open: null, isMarked: fake.isMarked }) }));
/** As the canvas does: only the very photo it was made for shows it. */
vi.mock('@/ui/canvas/program-box-lazy/programBoxDraft', async original => ({ ...await original<object>(), openProgramBoxDraft: (_actions: unknown, document: Document, [{ name }]: readonly { readonly name: string }[], _signal: AbortSignal, onTrouble: (words: string) => void) => {
  let over = false;
  const isHere = (): boolean => useEditorStore.getState().document === document, clear = (): void => { fake.shown = fake.shown.filter(one => one !== name); };
  const stop = useEditorStore.subscribe(() => { if (!over && !isHere() && fake.shown.includes(name)) { clear(); onTrouble(PROGRAM_BOX_COPY.changed); } });
  return fake.slow().then(() => useEditorStore.getState().document !== document ? PROGRAM_BOX_COPY.failed : { document, after: document, show: (shows: boolean) => { clear(); if (over || !shows) return; if (isHere()) fake.shown.push(name); else onTrouble(PROGRAM_BOX_COPY.changed); }, keep: () => (over || !isHere() ? PROGRAM_BOX_COPY.changed : null), drop: () => { over = true; clear(); stop(); } });
} }));

import { programRoad } from './programRoad';

const says = (say: string, layer: string | null, more: object = {}) => () => Promise.resolve({ program: `make(${say});`, outcome: { answer: { did: 'done', say, value: null }, printed: '', results: layer ? [{ kind: 'layer', name: layer, left: 0, top: 0, width: 1, height: 1, opacity: 1, blendMode: 'normal', bytes: new Uint8Array(4) }] : [] }, frame: null, hidesPhoto: false, isSame: false, picture: null, notes: [], doubts: [], ...more } as unknown as PhotoEnd);
const never = ({ signal }: { signal: AbortSignal }): Promise<unknown> => new Promise((_, fail) => { signal.addEventListener('abort', () => { fail(new Error('stopped')); }); });
const events: AskFaceEvent[] = [], dones = (): number => events.filter(({ kind }) => kind === 'done').length, lines = (): string => { const did = events.filter((one) => one.kind === 'did').at(-1); return did?.kind === 'did' ? did.lines.join(' ') : ''; };
const until = (what: () => boolean): Promise<void> => vi.waitFor(() => { expect(what()).toBe(true); }, { timeout: 3000 }), keep = (): ReturnType<AskRoadRun['keep']> => work!.keep([], () => undefined);
let work: AskRoadRun | null = null;
async function begun(...ends: typeof fake.ends): Promise<void> {
  fake.ends = [...ends];
  const road = programRoad({} as never);
  await road.sends(null, new AbortController().signal);
  work = road.begin({ words: 'Warmer light', files: null, pictures: true }, (event) => { events.push(event); });
}
/** Another photo in front, this one as it was in its tab; the way back to it. */
const aside = (): (() => void) => {
  const { captureDocumentSession, document } = useEditorStore.getState();
  useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab('mine'), session: captureDocumentSession() }, createEmptyDocumentTab('other')], activeTabId: 'other' });
  useEditorStore.getState().setDocument({ ...createBlankDocument(8, 6), name: 'other.jpg' });
  return () => { useEditorStore.setState({ document }); };
};
beforeEach(() => {
  Object.assign(fake, { slow: () => Promise.resolve(), ends: [], jobs: [], shown: [], can: { ask: true }, usd: 0, isMarked: false, beside: { canPaint: true, flat: 'a.png', look: { words: 'A photo.', pictures: [] } } });
  events.length = 0; resetCutoutFinderPromptForTests();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useEditorStore.getState().setDocument({ ...createBlankDocument(8, 6), name: 'a.jpg' });
});
afterEach(() => { work?.drop(); work = null; });

const READY = 'It is ready. Turn back to “a.jpg” to see and keep it.';
it('stands and waits while another photo is in front, says so at Keep, and lies on its own photo again', async () => {
  await begun(says('Warm.', 'one'));
  await until(() => dones() === 1);
  const back = aside();
  await until(() => dones() === 2);
  expect([lines(), fake.shown, work!.holds(), await keep()]).toEqual([`${READY} Warm.`, [], true, READY]);
  // Stop, wherever it comes from, takes nothing away.
  work!.stop();
  await until(() => dones() === 3);
  back();
  await until(() => fake.shown.length === 1);
  expect([lines(), await keep()]).toEqual(['Warm.', null]);
});

it('gives the first result back when a second try is stopped or fails while another photo is in front', async () => {
  for (const second of [never, () => Promise.reject(new Error('broken'))]) {
    events.length = 0;
    await begun(says('Warm.', 'one'), async (job) => { back = aside(); return second(job); });
    let back = (): void => undefined;
    await until(() => dones() === 1);
    work!.still('A bit darker', 0);
    await until(() => fake.jobs.length % 2 === 0);
    if (second === never) work!.stop();
    await until(() => lines().includes(READY));
    back();
    await until(() => fake.shown.includes('one'));
    expect([lines().includes('Warm.'), await keep()]).toEqual([true, null]);
    work!.drop();
  }
});

it('says that the photo is closed only when it is', async () => {
  await begun(says('Warm.', 'one'));
  await until(() => dones() === 1);
  aside();
  await until(() => lines().includes(READY));
  useDocumentTabsStore.setState({ tabs: [createEmptyDocumentTab('other')] });
  await until(() => events.some((one) => one.kind === 'done' && one.how === 'gave up' && one.words === 'The photo this was for is closed, so nothing was laid on it.'));
});

it('says an answer in words beside the result that waits for Keep', async () => {
  await begun(says('Warm.', 'one'), says('The lamp stands on the left.', null));
  await until(() => dones() === 1);
  work!.still('Why is the shadow so dark?', 0);
  await until(() => dones() === 2);
  expect([lines(), fake.shown, await keep()]).toEqual(['The lamp stands on the left. Warm.', ['one'], null]);
});

/** The person's own sentences: what the app adds, that a later one was said about a result, is left out. */
const saidIn = (wish: string): string => wish.replace(/^Then they saw a result.*?\): /gmu, '');

it('forgets a sentence that was taken back with Stop, and none that failed', async () => {
  await begun(says('Warm.', 'one'), never, () => Promise.reject(new Error('broken')), says('Large.', 'two'));
  await until(() => dones() === 1);
  work!.still('Make the wall red', 0);
  await until(() => fake.jobs.length === 2);
  work!.stop();
  await until(() => dones() === 2);
  work!.still('Make the lamp larger', 0);
  await until(() => dones() === 3);
  work!.still('Once more', 0);
  await until(() => dones() === 4);
  expect(saidIn(fake.jobs.at(-1)!.wish)).toBe('Warmer light\nMake the lamp larger\nOnce more');
});

it('goes on with a paid drawing after Not Now to the cut-out model, and offers that model once', async () => {
  fake.usd = 0.07;
  const cuts = async ({ ready }: Parameters<(typeof fake.ends)[number]>[0]): Promise<unknown> => says(`Cut: ${String(await ready('cut'))}.`, 'drawn')();
  await begun(says('Drawn.', 'one'), cuts, cuts);
  await until(() => dones() === 1);
  work!.still('Cut it out', 0);
  await until(() => events.at(-1)?.kind === 'plans');
  work!.goWithout();
  await until(() => dones() === 2);
  work!.still('And the lamp', 0);
  await until(() => dones() === 3);
  expect([lines(), fake.jobs.length, events.filter(({ kind }) => kind === 'plans').length]).toEqual(['Cut: false.', 3, 1]);
});

it('says that a state is not finished only when the desk broke off', async () => {
  const isUnfinished = (): unknown => { const did = events.filter((one) => one.kind === 'did').at(-1); return did?.kind === 'did' ? did.isUnfinished : null; };
  await begun(says('Not finished yet.', 'one', { isUnfinished: true }), says('Done.', 'two'));
  await until(() => dones() === 1);
  expect(isUnfinished()).toBe(true);
  work!.still('Go on', 0);
  await until(() => dones() === 2);
  expect(isUnfinished()).toBeUndefined();
});

it('says of a mark only what is true, and why an added image cannot be used', async () => {
  fake.isMarked = true;
  await begun(says('Cropped.', 'one', { frame: { width: 1, height: 1 }, hidesPhoto: true }));
  await until(() => dones() === 1);
  expect(lines()).toBe('Cropped. The whole photo has a new size, so the part you marked did not limit this.');
  const why = async (): Promise<unknown> => programRoad({} as never).sends(null, new AbortController().signal, new File(['x'], 'logo.png'));
  expect(await why()).toEqual({ cannot: 'This image cannot be used here right now. Leave it out to go on.' });
  fake.can = { ask: false };
  expect(await why()).toEqual({ cannot: 'With an added image this needs the image engine on this Mac, and that is off. Leave the image out to go on.' });
  fake.can = { ask: false, isCutDeclined: true };
  expect(await why()).toEqual({ cannot: 'With an added image this needs the cut-out model, and you said Not Now to it. Leave the image out to go on, or open the app again and get the model.' });
});

it('takes nothing for lost when they turn away while it is being laid', async () => {
  let back = (): void => undefined;
  fake.slow = () => { fake.slow = () => Promise.resolve(); back = aside(); return Promise.resolve(); };
  await begun(says('Warm.', 'one'));
  await until(() => lines().includes(READY));
  // And once more in the moment in which it is laid again.
  const first = back;
  fake.slow = () => { fake.slow = () => Promise.resolve(); back = aside(); return Promise.resolve(); };
  first();
  await until(() => back !== first && lines().includes(READY));
  back();
  await until(() => fake.shown.length === 1);
  expect([lines(), await keep()]).toEqual(['Warm.', null]);
});

const PICTURE = { kind: 'picture', name: 'a-new.png', width: 1, height: 1, bytes: new Uint8Array(4) }, drawn = says('Dog drawn.', 'dog', { picture: PICTURE, doubts: [{ why: 'Five legs.', box: { left: 0, top: 0, width: 1, height: 1 } }] });
it('hands over a picture that was paid for when the work is stopped after an answer in words, or its photo is changed or closed', async () => {
  const stands = async ({ agree, onStands, signal }: Parameters<(typeof fake.ends)[number]>[0]): Promise<unknown> => { fake.usd = 0.07; onStands(drawn); await agree({ words: 'A mend', aboutUsd: 1, mostUsd: 1, gets: '' }); return never({ signal }); }, plans = (): number => events.filter(({ kind }) => kind === 'plans').length, told = (): unknown => { const did = events.filter((one) => one.kind === 'did').at(-1); return did?.kind === 'did' && [did.keeps, did.doubts]; };
  await begun(says('The lamp is brass.', null), stands);
  await until(() => dones() === 1);
  work!.still('Add a dog', 0);
  await until(() => plans() === 1);
  work!.stop();
  await until(() => fake.shown.includes('dog'));
  // Another state of the same photo while the next price stands there.
  work!.drop(); events.length = 0;
  await begun(stands);
  await until(() => plans() === 1);
  useEditorStore.setState({ document: { ...useEditorStore.getState().document!, revision: 99 } });
  work!.agree(1);
  await until(() => dones() > 0);
  expect(told()).toEqual([['a-new.png'], [{ why: 'Five legs.' }]]);
});

it('goes on with a sentence that failed when the one after it is stopped', async () => {
  await begun(says('Warm.', 'one'), () => Promise.reject(new Error('broken')), never, says('Large.', 'two'));
  for (const [n, words] of ['Make the lamp larger', 'Try again', 'Now try again'].entries()) {
    await until(() => dones() === n + 1);
    work!.still(words, 0);
    await until(() => fake.jobs.length === n + 2);
    if (n === 1) work!.stop();
  }
  expect(saidIn(fake.jobs.at(-1)!.wish)).toBe('Warmer light\nMake the lamp larger\nNow try again');
});
