import { initializeCanvas, writePsdUint8Array, type Psd } from 'ag-psd';
import { beforeEach, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { DeskFile } from '@/lib/deskWire';
import type { PlatformDeskSection } from '@/lib/platform/host/platformHost';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** The store, the pixels of the photo and the way into the graphics card stand in; the draft, the comparing and the reading of files are the app's. */
const app = vi.hoisted(() => ({ document: null as unknown, tabs: [] as unknown[], resourceBridge: {}, hears: new Set<(now: object, was: object) => void>(), pixels: new Uint8Array(0), isUnread: false, /** Of the photo with what lies on it, where that is not the photo. */ laid: null as Uint8Array | null }));
const kept = vi.hoisted(() => ({ commit: vi.fn(), drop: vi.fn(), saved: [] as unknown[], saveError: null as Error | null }));
vi.mock('@/state/editorStore', () => ({ flushPendingRasterCommit: () => undefined, useEditorStore: { getState: () => app, subscribe: (hear: (now: object, was: object) => void) => { app.hears.add(hear); return () => app.hears.delete(hear); } } }));
vi.mock('@/state/documentTabsStore', () => ({ useDocumentTabsStore: { getState: () => ({ tabs: app.tabs, transitioning: false }), subscribe: () => () => undefined } }));
vi.mock('@/lib/image/fullResolution', () => ({ awaitPendingFullResolutionUpgrade: () => Promise.resolve() }));
vi.mock('@/lib/shell/shopReadyState', () => ({ shopReadyPort: () => ({ renderer: () => ({ isContextLost: () => false }) }) }));
vi.mock('@/ui/canvas/hooks/graphicsCaughtUp', () => ({ graphicsCaughtUp: () => Promise.resolve() }));
vi.mock('@/ui/canvas/readCompositeStrips', () => ({ readCompositeStrips: (_: unknown, one: Document) => Promise.resolve(app.isUnread ? null : { width: one.width, height: one.height, data: (one === app.document ? app.pixels : app.laid ?? app.pixels).slice() }) }));
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtOpen: () => Promise.resolve({ pictures: [{ jpeg: new Uint8Array([1]) }] }) }));
vi.mock('@/ui/canvas/program-box-lazy/programBoxResults', () => ({ readForProgram: () => Promise.resolve(null), saveResults: (all: unknown[]) => { if (kept.saveError) return Promise.reject(kept.saveError); kept.saved.push(...all); return Promise.resolve(); } }));
vi.mock('@/ui/canvas/restore-old-photo-lazy/keptPixels', () => ({ commitWithPixels: kept.commit, dropPixels: kept.drop, installPixels: () => Promise.resolve(true), noRoomFor: () => null }));
vi.mock('./deskPictureAside', async () => { const { onPhoto, readTaken } = await import('./deskPicture'); return { pictureAside: async (taken: never, was: never) => onPhoto(await readTaken(taken), was) }; });

import { deskHandOver } from './deskHandOver';
import { NoLongerThere, type DeskHandOver } from './deskRoad';

const ID = 'a'.repeat(32), WIDE = 4, HIGH = 3, signal = (): AbortSignal => new AbortController().signal;
const shown: unknown[] = [], actions = { previewTransientDocument: (one: { kind: string; previewDocument?: Document }) => { if (one.kind === 'show') shown.push(one.previewDocument); return { code: 'shown', leaseToken: 'a' }; } } as unknown as CanvasActions;
const refusals: { ok: false; code: string }[] = [], files = new Map<string, Uint8Array>(), given: { name: string; width: number; height: number; pixels: Uint8Array }[] = [];
const desk = { give: (one: never) => { given.push(one); return Promise.resolve({ ok: true, value: null }); }, take: ({ file }: { file: string }) => Promise.resolve(refusals.shift() ?? (files.has(file) ? { ok: true, value: { bytes: files.get(file)! } } : { ok: false, code: 'not-found' })) } as unknown as PlatformDeskSection;
const PHOTO = Uint8Array.from({ length: WIDE * HIGH * 4 }, (_, n) => (n % 4 === 3 ? 255 : n * 3));
const photo = (more: Partial<Document> = {}): Document => ({ ...createDocument({ name: 'Cup/one', width: WIDE, height: HIGH }), layers: [createRasterLayer({ name: 'cup', width: WIDE, height: HIGH })], ...more });
/** As every change in the app: another document of the same number. */
const open = (document: Document | null): void => { const was = { ...app }; app.document = document; for (const hear of [...app.hears]) hear(app, was); };
const file = (data: Uint8Array, width = WIDE, height = HIGH, name = 'cup.png'): DeskFile => { files.set(name, encodeRgba8Png({ width, height, data })); return { file: name, name, width, height }; };
const painted = (): Uint8Array => { const data = PHOTO.slice(); data.set([1, 2, 3, 255], 20); return data; };
let over: DeskHandOver, onChange: ReturnType<typeof vi.fn<() => void>>;
async function handIn(document = photo()): Promise<Document> {
  open(document);
  const seen = await over.look(null, signal(), null);
  if (typeof seen === 'string') throw new Error(seen);
  expect(await over.give(ID, seen.given, signal())).toBeNull();
  return document;
}
interface Commit { readonly before: Document; readonly after: Document; readonly pixels: readonly { readonly bytes: number; readonly lay: () => Uint8Array }[] }
const commits = (): Commit[] => (kept.commit.mock.calls as unknown as [unknown, Document, Document, Commit['pixels']][]).map(([, before, after, pixels]) => ({ before, after, pixels }));
beforeEach(() => { app.pixels = PHOTO.slice(); app.isUnread = false; app.laid = null; app.tabs = []; kept.commit.mockReset(); kept.commit.mockReturnValue(true); kept.drop.mockClear(); kept.saved = []; kept.saveError = null; shown.length = 0; given.length = 0; files.clear(); onChange = vi.fn<() => void>(); over = deskHandOver(actions, desk); });

it('hands in the numbers of the photo under a name that its program can open', async () => {
  await handIn();
  expect(given).toEqual([{ id: ID, name: 'Cup one.png', width: WIDE, height: HIGH, pixels: PHOTO }]);
});

it('a picture that is the photo itself is said, and there is nothing to keep', async () => {
  await handIn();
  const laid = await over.lay(ID, [file(PHOTO)], signal(), onChange);
  expect([laid.lines, laid.keeps]).toEqual([['Nothing is changed in this picture: it is the same as the one you gave.'], []]);
  expect(shown).toEqual([]);
});

it('only the changed pixel lies on the photo as a new layer, and Keep is one step that leaves every layer below as it is', async () => {
  const before = await handIn(), laid = await over.lay(ID, [file(painted())], signal(), onChange);
  expect([laid.lines, laid.keeps, kept.commit.mock.calls.length]).toEqual([[], [null], 0]);
  laid.show(true);
  expect(await laid.keep([])).toBeNull();
  const [one, ...more] = commits();
  expect([more.length, one!.before === before, one!.after.layers.slice(0, -1)]).toEqual([0, true, before.layers]);
  expect([one!.after.layers.at(-1), [...one!.pixels[0]!.lay()]]).toMatchObject([{ name: 'Ask', offset: { x: 1, y: 1 } }, [1, 2, 3, 255]]);
  laid.drop();
  expect(kept.drop).not.toHaveBeenCalled();
});

it('a picture of another size hides the photo’s own layers and changes none of them', async () => {
  const before = await handIn(), data = new Uint8Array(2 * 5 * 4).fill(130), laid = await over.lay(ID, [file(data, 2, 5)], signal(), onChange);
  expect(await laid.keep([])).toBeNull();
  const { after } = commits()[0]!;
  expect([after.width, after.height, after.layers.map(({ visible }) => visible), { ...after.layers[0]!, visible: true }]).toEqual([2, 5, [false, true], before.layers[0]]);
});

it('a photo with 16 bits keeps its layer, and the card says that what is new has 8', async () => {
  const before = await handIn(photo({ bitDepth: 16 })), laid = await over.lay(ID, [file(painted())], signal(), onChange);
  expect([laid.lines, await laid.keep([])]).toEqual([['Your photo has 16 bits for each color, and what is new has 8.'], null]);
  expect([commits()[0]!.after.bitDepth, commits()[0]!.after.layers[0]]).toEqual([16, before.layers[0]]);
});

it('a stroke made while it ran stays: the result lies on the photo as it is now, and that is said', async () => {
  const before = await handIn(), stroke = createRasterLayer({ name: 'my stroke', width: WIDE, height: HIGH }), now = { ...before, layers: [...before.layers, stroke] };
  open(now);
  const laid = await over.lay(ID, [file(painted())], signal(), onChange);
  expect(laid.lines).toEqual(['You changed your photo meanwhile. This lies on it as a new layer and takes nothing of yours away.']);
  expect(await laid.keep([])).toBeNull();
  expect([commits()[0]!.before === now, commits()[0]!.after.layers.map(({ name }) => name)]).toEqual([true, ['cup', 'my stroke', 'Ask']]);
});

it('with another photo in front it waits, and lies there once the person comes back', async () => {
  const before = await handIn(), other = photo({ name: 'Other' });
  app.tabs = [{ session: { document: before } }, { session: { document: other } }];
  open(other);
  const laid = await over.lay(ID, [file(painted())], signal(), onChange);
  expect([laid.lines, laid.keeps, await laid.keep([])]).toEqual([['It is ready. Turn back to “Cup/one” to see and keep it.'], [null], 'This is for “Cup/one”. Turn back to it first.']);
  laid.show(true);
  open(before);
  await vi.waitFor(() => { expect(shown).toHaveLength(1); });
  // The card hears that it says something else now.
  await vi.waitFor(() => { expect(onChange.mock.calls.length).toBeGreaterThan(0); });
  expect([laid.lines, await laid.keep([])]).toEqual([[], null]);
  expect(commits()[0]!.before).toBe(before);
});

it('thrown away with another photo in front, it does not come once the person turns back', async () => {
  const before = await handIn(), other = photo({ name: 'Other' });
  app.tabs = [{ session: { document: before } }, { session: { document: other } }];
  open(other);
  const laid = await over.lay(ID, [file(painted())], signal(), onChange);
  laid.show(true);
  laid.drop();
  open(before);
  await new Promise((done) => { setTimeout(done, 400); });
  expect([shown.length, app.hears.size]).toEqual([0, 0]);
});

it('a photo that was closed gets nothing: the result is a file', async () => {
  await handIn();
  open(null);
  const laid = await over.lay(ID, [file(painted())], signal(), onChange);
  expect([laid.lines, laid.keeps]).toEqual([['The photo this was for is closed, so the result is a file now.'], ['cup.png']]);
  expect(await laid.keep([])).toBeNull();
  expect([kept.commit.mock.calls.length, kept.saved]).toMatchObject([0, [{ kind: 'file', name: 'cup.png', bytes: files.get('cup.png') }]]);
});

it('what was kept is not offered or saved again, and throwing away the rest leaves it alone', async () => {
  await handIn();
  open(null);
  const laid = await over.lay(ID, [file(painted()), file(painted(), WIDE, HIGH, 'tag.png')], signal(), onChange);
  expect([laid.keeps, await laid.keep(['tag.png']), laid.keeps, laid.keptFiles]).toEqual([['cup.png', 'tag.png'], null, ['tag.png'], ['cup.png']]);
  expect([await laid.keep([]), laid.keeps, laid.keptFiles, kept.saved.map((one) => (one as { readonly name: string }).name)]).toEqual([null, [], ['cup.png', 'tag.png'], ['cup.png', 'tag.png']]);
});

it('keptFiles records the open-photo result once kept, even when an extra file waits or fails to save', async () => {
  await handIn();
  const extra: DeskFile = { file: 'missing.png', name: 'missing.png', width: null, height: null };
  const laid = await over.lay(ID, [file(painted()), extra], signal(), onChange);
  expect([laid.keeps, laid.keptFiles]).toEqual([[null, 'missing.png'], []]);
  expect(await laid.keep(['missing.png'])).toBeNull();
  expect([laid.keeps, laid.keptFiles]).toEqual([['missing.png'], ['cup.png']]);
  // Trying to save the missing extra file fails without erasing the kept photo from keptFiles.
  expect(await laid.keep([])).toBe('Something could not be saved. Press Keep again.');
  expect(laid.keptFiles).toEqual(['cup.png']);
});

it('what is stopped while it is laid, or thrown away, lets its pixels go and keeps nothing', async () => {
  const before = await handIn(), stop = new AbortController(), laying = over.lay(ID, [file(painted())], stop.signal, onChange);
  stop.abort(new Error('Stopped.'));
  await expect(laying).rejects.toThrow();
  expect(app.hears.size).toBe(0);
  await handIn(before);
  const laid = await over.lay(ID, [file(painted())], signal(), onChange);
  laid.drop();
  expect([kept.commit.mock.calls.length, kept.drop.mock.calls.length, shown.length]).toEqual([0, 1, 0]);
});

it('a result that could not be read once is read again, and after many times the photo is still known', async () => {
  await handIn();
  vi.useFakeTimers();
  try {
    const no = { ok: false, code: 'unavailable' } as const, one = file(painted()), lay = (): Promise<unknown> => { const laying = over.lay(ID, [one], signal(), onChange).then((laid) => laid.keeps, (error: unknown) => error); return vi.advanceTimersByTimeAsync(10_000).then(() => laying); };
    refusals.push(no, no, no, no);
    expect(await lay()).toMatchObject({ message: 'The result could not be read.', cause: 'unavailable' });
    refusals.push(no, no, no);
    expect(await lay()).toEqual([null]);
    // What the desk no longer has is asked for once.
    files.clear();
    expect(await lay()).toBeInstanceOf(NoLongerThere);
  } finally { vi.useRealTimers(); }
});

it('a picture of another size on a photo with a mask of the old size is a file, and the photo stays', async () => {
  const plain = photo(), masked = { ...createAdjustmentLayer({ name: 'light', width: WIDE, height: HIGH, effects: [] }), hasMask: true } as Document['layers'][number], before = await handIn({ ...plain, layers: [...plain.layers, masked] });
  const laid = await over.lay(ID, [file(new Uint8Array(40).fill(130), 2, 5)], signal(), onChange);
  expect([laid.lines, laid.keeps, await laid.keep([]), kept.saved.length, kept.commit.mock.calls.length, app.document === before]).toEqual([['It has another size than your photo, and a mask in your photo is made for the old one. So it is a file, and your photo stays as it is.'], ['cup.png'], null, 1, 0, true]);
});

it('a photo that changed between the card and the press is not sent', async () => {
  const before = photo();
  open(before);
  const seen = await over.look(null, signal(), null);
  if (typeof seen === 'string') throw new Error(seen);
  open({ ...before, layers: [] });
  expect([await over.give(ID, seen.given, signal()), given]).toEqual(['The photo has changed. Ask again.', []]);
});

const pixels = (data: Uint8Array, width = WIDE, height = HIGH) => ({ width, height, data: Uint8ClampedArray.from(data) }), dot = pixels(new Uint8Array([9, 9, 9, 255]), 1, 1);
/** Letters: smooth at their edge alone. */
const letters = pixels(Uint8Array.from({ length: WIDE * HIGH * 4 }, (_, n) => (n === WIDE * HIGH * 4 - 1 ? 120 : n % 4 === 3 ? 255 : 9)));
initializeCanvas(() => { throw new Error('No canvas here.'); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData);
/** The ground, a group with a shadow in it, and words. */
const sheet = (ground: Uint8Array, width = WIDE, height = HIGH): DeskFile => {
  const psd: Psd = { width, height, imageData: pixels(ground, width, height), children: [
    { name: 'Ground', left: 0, top: 0, imageData: pixels(ground, width, height) },
    { name: 'Thing', opened: true, children: [{ name: 'Shadow', left: 1, top: 2, blendMode: 'multiply', opacity: 0.5, imageData: dot }] },
    { name: 'Words', left: 0, top: 0, imageData: letters, text: { text: 'SALE', transform: [1, 0, 0, 1, 2, 2], style: { font: { name: 'Georgia' }, fontSize: 2, fillColor: { r: 200, g: 0, b: 0 } } } },
  ] };
  files.set('page.psd', writePsdUint8Array(psd));
  return { file: 'page.psd', name: 'page.psd', width: null, height: null };
};

it('a layered file on the photo itself brings only what is new, in its groups and with words that stay text, as one step', async () => {
  const before = await handIn(), laid = await over.lay(ID, [file(PHOTO, WIDE, HIGH, 'page.png'), sheet(PHOTO)], signal(), onChange);
  expect([laid.lines, laid.keeps, await laid.keep([])]).toEqual([['It lies there as 2 layers, and its words are text that you can change. For the layered file, choose Export Layered File in the File menu once you keep it.'], [null], null]);
  const [one, ...more] = commits(), [photoLayer, ...fresh] = one!.after.layers, group = fresh.find(({ type }) => type === 'group');
  expect([more.length, photoLayer === before.layers[0], fresh.map(({ name }) => name).sort(), kept.saved]).toEqual([0, true, ['Shadow', 'Thing', 'Words'], []]);
  expect(fresh.find(({ name }) => name === 'Shadow')).toMatchObject({ parentId: group!.id, blendMode: 'legacy-multiply', offset: { x: 1, y: 2 } });
  // Its edge too is mixed as the program saw it.
  expect(fresh.find(({ name }) => name === 'Words')).toMatchObject({ blendMode: 'legacy-normal', text: { content: 'SALE' } });
  expect(one!.pixels.map(({ lay }) => [...lay()])).toEqual([[9, 9, 9, 255], [...letters.data]]);
});

it('a page of its own in layers hides the photo', async () => {
  await handIn();
  app.laid = new Uint8Array(2 * 5 * 4).fill(255);
  const page = await over.lay(ID, [sheet(app.laid, 2, 5)], signal(), onChange);
  expect([page.lines, page.keeps]).toEqual([['It lies there as 3 layers, and its words are text that you can change. For the layered file, choose Export Layered File in the File menu once you keep it.'], [null]]);
  expect(await page.keep([])).toBeNull();
  const { after } = commits()[0]!;
  expect([after.width, after.height, after.layers[0]!.visible, after.layers.filter(({ visible }) => visible).length]).toEqual([2, 5, false, 4]);
});

const asPicture = 'Its layers may look different here than they should, so the finished picture lies there. Keep also saves the layered file.', changed = 'You changed your photo meanwhile. This lies on it as a new layer and takes nothing of yours away.';
it.each<[string, readonly string[], () => void]>([
  ['that look otherwise here', [asPicture], () => undefined],
  ['that cannot be held against the finished picture', [asPicture], () => { app.laid = null; app.isUnread = true; }],
  ['for a photo that changed meanwhile', [asPicture, changed], () => { app.laid = null; open({ ...(app.document as Document) }); }],
])('layers %s are a file, the finished picture lies there, and that is said', async (_name, lines, set) => {
  await handIn();
  app.laid = new Uint8Array(PHOTO.length).fill(255);
  set();
  const flat = await over.lay(ID, [file(painted(), WIDE, HIGH, 'page.png'), sheet(PHOTO)], signal(), onChange);
  expect([flat.lines, flat.keeps, await flat.keep([])]).toEqual([lines, [null, 'page.psd'], null]);
  expect([commits()[0]!.after.layers.map(({ name }) => name), kept.saved]).toMatchObject([['cup', 'Ask'], [{ name: 'page.psd' }]]);
});

it('a doubted lone PSD stays out of keptFiles until saved, and reopening offers it as a file without laying it again', async () => {
  await handIn();
  app.laid = new Uint8Array(PHOTO.length).fill(255);
  const psd = sheet(painted());
  const laid = await over.lay(ID, [psd], signal(), onChange);
  expect([laid.keeps, laid.keptFiles]).toEqual([[null, 'page.psd'], []]);
  // Undecided: photo is kept, PSD stays pending and absent from keptFiles.
  expect(await laid.keep(['page.psd'])).toBeNull();
  expect([laid.keeps, kept.saved, laid.keptFiles, commits().length]).toEqual([['page.psd'], [], [], 1]);
  // Reopening offers the unsaved PSD as a file alone, without laying onto the photo again.
  const reopened = await over.lay(ID, [psd], signal(), onChange);
  expect([reopened.keeps, reopened.keptFiles]).toEqual([['page.psd'], []]);

  // Save-failed case: photo is kept, saving PSD fails, PSD stays out of keptFiles until retry succeeds.
  await handIn();
  app.laid = new Uint8Array(PHOTO.length).fill(255);
  const failing = await over.lay(ID, [psd], signal(), onChange);
  kept.saveError = new Error('Disk full');
  expect(await failing.keep([])).toBe('Something could not be saved. Press Keep again.');
  expect([failing.keeps, kept.saved, failing.keptFiles]).toEqual([['page.psd'], [], []]);
  kept.saveError = null;
  expect(await failing.keep([])).toBeNull();
  expect([failing.keeps, failing.keptFiles, kept.saved.length, commits().length]).toEqual([[], ['page.psd'], 1, 2]);
});
