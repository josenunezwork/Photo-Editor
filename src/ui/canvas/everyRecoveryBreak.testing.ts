/**
 * For tests: one photo in a made world (a clock, a disk, locks, a graphics card) in which things break, one after the other,
 * on the real copy writer, schedule, store, erase and restore. After every step it holds the app to one promise:
 *  1. Whenever leaving would not ask, closing the window at that moment brings back exactly the photo on screen.
 *  2. The newest state ever stored is on a working screen, in the copy on the device or in the saved file. The person's own
 *     erase counts from there anew, and a window that asked before it closed has warned.
 *  3. The copy on the device never becomes older, and never goes, unless a save holds as much or the person erased.
 * Made by hand, so not tested here: the timer that starts the autosave, and the question on leaving.
 */
import './nodeWindow.testing';

import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { vi } from 'vitest';

import { resetAutosaveProtection } from '@/lib/platform/autosaveStatus';
import * as recovery from '@/lib/platform/sessionRecovery';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { mountCanvasViewAutosave } from './canvasViewAutosave.testing';
import { contextCheckpointDelayMs } from './contextRestorePlan';
import { useRecoveryCopies } from './hooks/useRecoveryCopies';

type TiledSession = Parameters<typeof recovery.loadTiledRecoverySnapshot>[0];
type EraseMemory = typeof import('@/lib/platform/recoveryErase');
/** Loads a module anew, as another window or a reload does: these remember an erase for good. */
const loadAnew = <Module>(path: string): Promise<Module> => { loads += 1; return import(/* @vite-ignore */ `${path}?load=${loads}`) as Promise<Module>; };
let loads = 0;
const eraseMemory = vi.hoisted(() => ({ now: null as unknown as EraseMemory, isUsed: false }));
vi.mock('@/lib/platform/recoveryErase', async (importOriginal) => {
  eraseMemory.now = await importOriginal<EraseMemory>();
  return { erasedElsewhere: () => eraseMemory.now.erasedElsewhere(), watchForErase: () => eraseMemory.now.watchForErase() } satisfies EraseMemory;
});
vi.mock('./hooks/documentTabPaging', () => ({ acquireDocumentResourceVisit: async () => () => {}, hydrateDocumentResources: async () => {} }));
vi.mock('./snapshot/recoveryPicture', () => ({ takeRecoveryPicture: async () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const store = () => useEditorStore.getState();
const world = { isFull: false, isPrivate: false, cutsNextWrite: false, refusesRecords: false };

// ── The clock goes from timer to timer, and waits at each until the app is at rest. ──
const realTurn = globalThis.setImmediate;
/** After all promises that wait, but without a turn of the real event loop, which costs 0.4 ms on a busy Mac. */
const soon = (go: () => void) => { queueMicrotask(() => process.nextTick(go)); };
/** What only the real event loop brings: a blob's bytes, and Vitest's answers when a module is imported. */
let outside = 0;
const fromOutside = <Result>(work: Promise<Result>): Promise<Result> => { outside += 1; return work.finally(() => { outside -= 1; }); };
/** Every call to the store counts: the app is at rest only once there are no more. */
let storeCalls = 0;
let autosavesRunning = 0;
async function rest(): Promise<void> {
  for (let quiet = 0, seen = storeCalls; quiet < (autosavesRunning ? 60 : 25); quiet += 1) {
    await new Promise<void>(soon);
    if (outside) await new Promise<void>((go) => { realTurn(go); });
    if (outside || storeCalls !== seen) { seen = storeCalls; quiet = 0; }
  }
}
async function pass(ms: number): Promise<void> {
  let isOver = false;
  setTimeout(() => { isOver = true; }, ms);
  for (let steps = 0; !isOver; steps += 1) {
    if (steps > 2000) throw new Error('The app never comes to rest.');
    vi.advanceTimersToNextTimer();
    await rest();
  }
}

// ── The browser ──
const heldLocks = new Set<string>();
const locks = {
  async request(name: string, options: { ifAvailable?: boolean }, work: (lock: { name: string } | null) => unknown) {
    if (heldLocks.has(name)) return options.ifAvailable ? work(null) : new Promise(() => {});
    heldLocks.add(name);
    try { return await work({ name }); } finally { heldLocks.delete(name); }
  },
};
let isHidden = false;
const { setItem } = Storage.prototype;
/** Once for a test file, before its first run. */
export function makeWorld(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.stubGlobal('setImmediate', soon);
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
  Object.defineProperty(navigator, 'storage', { configurable: true, value: {
    persisted: async () => !world.isPrivate, estimate: async () => (world.isFull ? { quota: 1e9, usage: 1e9 } : { quota: 1e12, usage: 0 }) } });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (isHidden ? 'hidden' : 'visible') });
  const { arrayBuffer } = Blob.prototype;
  Blob.prototype.arrayBuffer = function () { return fromOutside(arrayBuffer.call(this)); };
  // An `import()` asks Vitest's other process each time. Not waited for, the clock runs ahead of the app; asked once is enough.
  const worker = (globalThis as unknown as { __vitest_worker__: { rpc: Record<string, (...given: unknown[]) => Promise<unknown>> } }).__vitest_worker__;
  const answers = new Map<string, Promise<unknown>>(), { rpc } = worker;
  worker.rpc = new Proxy(rpc, { get: (_, name: string) => {
    if (name !== 'resolveId' && name !== 'fetch') return rpc[name];
    return async (...given: unknown[]) => {
      // A module loaded anew differs from the last time only in its number.
      const load = /\?load=\d+/.exec(given.join())?.[0], first = given.map((part) => (load && typeof part === 'string' ? part.replaceAll(load, '?load=0') : part));
      const question = JSON.stringify([name, ...first]), answer = answers.get(question) ?? fromOutside(rpc[name]!(...first));
      answers.set(question, answer);
      return load ? JSON.parse(JSON.stringify(await answer).replaceAll('?load=0', load)) as unknown : answer;
    };
  } });
  const methods = IDBObjectStore.prototype as unknown as Record<string, (this: IDBObjectStore, ...given: unknown[]) => unknown>;
  for (const name of ['put', 'get', 'getAll', 'delete', 'openCursor', 'count', 'getAllKeys', 'getKey']) {
    const real = methods[name]!;
    methods[name] = function (...given) {
      storeCalls += 1;
      if (name === 'put' && world.cutsNextWrite) { world.cutsNextWrite = false; this.transaction.abort(); throw new DOMException('Cut short.', 'AbortError'); }
      // The last write of a copy is its record.
      if (name === 'put' && world.refusesRecords && this.name === 'documents') throw new DOMException('No room.', 'QuotaExceededError');
      return real.apply(this, given);
    };
  }
}

const smallLayer = (id: string) => createRasterLayer({ id, name: id, width: 2, height: 2 });
const smallPhoto = (ids: string[]) => createDocument({ name: 'Photo', width: 2, height: 2, layers: ids.map(smallLayer), activeLayerId: ids[0]! });
const newCompositor = () => ({
  readLayerPixelsSrgbAsync: async () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(200) }), readMaskPixelsSrgbAsync: async () => null,
  getLayerPixelRevisionToken: () => 'pixels-1', getMaskPixelRevisionToken: () => null, getLayerDirtyRectSince: () => null,
  maskIsGone: () => false, reinstallMask: () => {}, maskGeometryToken: () => '0', isContextLost: () => false,
  resources: { pagedResourceSignature: () => '', isLayerResourcePaged: () => false },
  captureResidentResourceSnapshotAsync: async (_bytes: number, _signal: AbortSignal, onRewrite: () => void) => { onRewrite(); return {}; },
});

let windows = 0;
type Window = ReturnType<typeof mountCanvasViewAutosave> & { tabId: string; isStored: ReturnType<typeof useRecoveryCopies>['comesBack']; close: () => void };
/** A window with this photo in it: the hook runs as in the app, the autosave starts as CanvasView starts it. */
function openWindow(ids: string[], isDirty: boolean): Window {
  const tabId = `photo-${windows += 1}`;
  store().setDocument(smallPhoto(ids), { dirty: isDirty });
  const canvas = mountCanvasViewAutosave({ tabId, newCompositor });
  canvas.syncTab();
  let copies = null as unknown as ReturnType<typeof useRecoveryCopies>;
  const root = createRoot(document.createElement('div'));
  act(() => { root.render(createElement(() => { copies = useRecoveryCopies(canvas.ports); return null; })); });
  const autosave = canvas.autosaveWith(copies.writeCopies);
  let timer: ReturnType<typeof setTimeout>;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { autosavesRunning += 1; void autosave().finally(() => { autosavesRunning -= 1; }); }, contextCheckpointDelayMs(canvas.heldSession.current?.tabs, store().document!.id));
  };
  const stop = useEditorStore.subscribe((now, before) => {
    if (now.document !== before.document || now.dirty !== before.dirty || now.history !== before.history) { canvas.syncTab(); arm(); }
  });
  arm();
  const close = () => {
    stop();
    clearTimeout(timer);
    act(() => { root.unmount(); });
    resetAutosaveProtection();
    for (const name of heldLocks) if (name.includes(tabId)) heldLocks.delete(name);
  };
  return { ...canvas, tabId, isStored: copies.comesBack, close };
}

/** The person, their photo, and what they were promised. States of the photo are numbered; a later one is newer. */
function openPhoto() {
  let open = openWindow(['photo'], false);
  let clock = 1, copy = -1, card = -1, newest = -1, savedAs = 'photo';
  const states = new Map([['photo', 1]]), alarms = new Set<string>(), trail: string[] = [];
  const nameOf = (photo: Pick<Document, 'layers'>) => photo.layers.map(({ id }) => id).join();
  const stateOf = (photo: Pick<Document, 'layers'> | null | undefined) => (photo ? states.get(nameOf(photo)) ?? -1 : -1);
  const saved = () => states.get(savedAs)!;
  const isBehind = () => open.activeTabRef.current !== open.tabId;
  const photo = () => {
    const session = isBehind() ? open.tabsRef.current.find((tab) => tab.id === open.tabId)!.session! : store();
    return { document: session.document!, dirty: session.dirty };
  };
  const leavingAsks = () => photo().dirty && !open.isStored(open.tabId, photo().document);
  /** The newest state that is whole on the device, as a reload would find it. */
  const onDevice = async () => {
    let best: { state: number; session: TiledSession | null } = { state: -1, session: null };
    if (!(await indexedDB.databases()).length) return best;
    for (const session of await recovery.loadRecoverySessions({ lockManager: null })) {
      if (!recovery.isTiledRecoverySession(session)) continue;
      const state = stateOf(session.document);
      if (state > best.state && await recovery.loadTiledRecoverySnapshot(session)) best = { state, session };
    }
    return best;
  };

  const check = async (when: string) => {
    const held = open.heldSession.current, screen = open.haltedRef.current ? -1 : stateOf(photo().document), asks = leavingAsks(), before = copy;
    copy = (await onDevice()).state;
    trail.push(`${when}: screen ${screen}, copy ${copy}, card ${held ? 'yes' : 'no'}, saved ${saved()}${asks ? ', leaving asks' : ''}`);
    if (!asks && Math.max(world.isPrivate ? -1 : copy, saved()) < stateOf(photo().document)) alarms.add('Leaving does not ask, but the photo would not come back.');
    if (copy < before && saved() < before) alarms.add('The stored copy became older, or went.');
    card = Math.max(card, stateOf(held?.tabs.find((tab) => tab.id === open.tabId)?.session?.document));
    newest = Math.max(newest, copy, card, saved());
    if (Math.max(screen, copy, saved()) < newest) alarms.add('The newest stored state is nowhere.');
  };
  /** The window goes and comes back. Closed for good, a private one takes its storage with it. */
  const leave = async ({ isClosed }: { isClosed: boolean }) => {
    const hasAsked = leavingAsks(), before = Math.max(copy, saved());
    open.close();
    await rest();
    if (isClosed && world.isPrivate) { vi.stubGlobal('indexedDB', new IDBFactory()); world.isPrivate = false; }
    const { state, session } = await onDevice();
    if (Math.max(state, saved()) < before && !hasAsked) alarms.add('The newest stored state is nowhere.');
    copy = state; card = -1; newest = Math.max(state, saved());
    // What a reload forgets.
    if (eraseMemory.isUsed) { eraseMemory.now = await loadAnew<EraseMemory>('/src/lib/platform/recoveryErase.ts'); eraseMemory.isUsed = false; }
    Reflect.deleteProperty(indexedDB, 'open');
    Storage.prototype.setItem = setItem;
    open = openWindow(session && state >= saved() ? session.document.layers.map(({ id }) => id) : savedAs.split(','), state > saved());
    const witness = session && recovery.recoveryCheckpointWitnessFromOffer(session);
    if (witness) open.cleanup.enqueue(open.tabId, { tabId: session.tabId, witness });
    await pass(700);
  };
  /** What the person just did is the newest state, also when it looks like an earlier one. */
  const mark = () => { states.set(nameOf(store().document!), clock += 1); };
  return {
    alarms, check, leave, trail,
    edit: async (ms: number) => {
      if (open.haltedRef.current) await leave({ isClosed: false });
      if (isBehind()) {
        const { session } = open.tabsRef.current.find((tab) => tab.id === open.tabId)!;
        open.activeTabRef.current = open.tabId;
        store().restoreDocumentSession(session!);
        open.syncTab();
      }
      store().addLayer();
      mark();
      await pass(ms);
    },
    save: () => { store().markDocumentSaved(); savedAs = nameOf(store().document!); },
    undo: () => { store().undo(); mark(); },
    goToAnotherPhoto: () => { open.syncTab(); open.activeTabRef.current = `beside-${open.tabId}`; store().setDocument(smallPhoto(['beside'])); },
    loseCard: () => { if (!open.haltedRef.current) open.loseDisplay(); },
    forgetErased: () => { copy = card = newest = -1; },
    close: () => { open.close(); },
  };
}
type Photo = ReturnType<typeof openPhoto>;

/** What the person was doing. The app waits 0.6, 1, 2.5 and 3 s: one pace lies between two of them, one under all, for longer than all. */
const DOING: Record<string, (photo: Photo) => Promise<void>> = {
  'edited': async ({ edit }) => { for (let i = 0; i < 3; i += 1) await edit(1200); },
  'edited steadily': async ({ edit }) => { for (let i = 0; i < 12; i += 1) await edit(350); },
  'copied': async () => {},
  'saved': async ({ save }) => { save(); await pass(1200); },
  'gone back': async ({ undo }) => { undo(); await pass(1200); },
  'left for another photo': async ({ edit, goToAnotherPhoto }) => { await edit(350); goToAnotherPhoto(); await pass(1200); },
};

/** Whoever works in another window has this one hidden behind it. */
async function inAnotherWindow(work: () => Promise<void>): Promise<void> {
  const show = (hidden: boolean) => { isHidden = hidden; document.dispatchEvent(new Event('visibilitychange')); };
  show(true);
  await pass(1000);
  await work();
  show(false);
}
const otherRecovery = await loadAnew<typeof recovery>('/src/lib/platform/sessionRecovery.ts');
let otherPhotos = 0;
const BREAKS: Record<string, (photo: Photo) => Promise<void>> = {
  'window closed': ({ leave }) => leave({ isClosed: true }),
  'disk full': async () => { world.isFull = true; },
  'card lost': async ({ loseCard }) => { loseCard(); },
  'erased elsewhere': (photo) => inAnotherWindow(async () => {
    eraseMemory.isUsed = true;
    (await loadAnew<typeof import('@/lib/platform/workspaceErasedElsewhere')>('/src/lib/platform/workspaceErasedElsewhere.ts')).stopStoringWork();
    await pass(300);
    for (const { name } of await indexedDB.databases()) await new Promise((done) => { const request = indexedDB.deleteDatabase(name!); request.onsuccess = request.onerror = done; });
    photo.forgetErased();
  }),
  'second window': () => inAnotherWindow(async () => {
    const tabId = `other-${otherPhotos += 1}`;
    await otherRecovery.loadRecoverySessions();
    await otherRecovery.saveTiledRecoverySession({ document: smallPhoto([tabId]), tabId, viewport: { zoom: 1, panX: 0, panY: 0 }, isCurrent: () => true,
      readLayerPixels: async () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(7) }), readMaskPixels: async () => null });
    await otherRecovery.clearRecoverySession(tabId);
  }),
  'copy cut short': async ({ edit }) => { world.cutsNextWrite = true; await edit(1100); world.cutsNextWrite = false; },
  // The second edit comes just after the app kept a session for the card with the first (2.5 s), and just before it tries the
  // refused copy again (3 s): at the end that session alone holds the first edit, and it was set aside for the refused copy.
  'copy refused at its end': async ({ edit }) => { world.refusesRecords = true; await edit(2600); await edit(600); },
};
/** A window is private from its first moment on, so this one only comes first. */
const PRIVATE = 'private window';

interface Plan { readonly first: string; readonly doing: string; readonly then: readonly string[]; readonly isSameSecond?: boolean }
const nameOfPlan = ({ first, doing, then, isSameSecond }: Plan) =>
  [first, ...(isSameSecond ? [doing, then.join(' and at once ')] : then.flatMap((name) => [doing, name]))].join(' > ');

async function run({ first, doing, then, isSameSecond }: Plan): Promise<Photo> {
  vi.stubGlobal('indexedDB', new IDBFactory());
  heldLocks.clear();
  Object.assign(world, { isFull: false, isPrivate: first === PRIVATE, cutsNextWrite: false, refusesRecords: false });
  const photo = openPhoto(), { check, edit } = photo;
  await pass(1000);
  await check('opened');
  const work = async () => { await edit(6000); await check('an edit and a pause'); await DOING[doing]!(photo); await check(doing); };
  const hit = async (name: string, ms: number) => { await BREAKS[name]?.(photo); await check(name); await pass(ms); await check(`${ms / 1000} s after ${name}`); };
  if (first !== 'none') await hit(first, 3000);
  if (isSameSecond) await work();
  for (const [at, name] of then.entries()) {
    if (!isSameSecond) await work();
    await hit(name, isSameSecond && at < then.length - 1 ? 300 : 3000);
  }
  await photo.leave({ isClosed: false });
  await check('reloaded');
  photo.close();
  vi.clearAllTimers();
  await rest();
  return photo;
}

const breaks = Object.keys(BREAKS), doings = Object.keys(DOING);
/** What can come first: no break, a private window, or any break. */
export const FIRST_BREAKS: readonly string[] = ['none', PRIVATE, ...breaks];
const plansFrom = (firsts: readonly string[], times: 1 | 2): Plan[] => firsts.flatMap((first) => doings.flatMap((doing) =>
  breaks.flatMap((name) => (times === 1 ? [{ first, doing, then: [name] }] : breaks.map((last) => ({ first, doing, then: [name, last] }))))));
/** A break or none, then work and a break, `times` times over. */
export const breaksWithWorkBetween = (times: 1 | 2, firsts = FIRST_BREAKS): Plan[] => plansFrom(firsts, times);
/** The pairs whose first break stays: after the others the app is as if none had been. */
export const breaksInALastingState = (): Plan[] => plansFrom(['none', PRIVATE, 'disk full', 'copy refused at its end'], 1);
export const breaksInTheSameSecond = (): Plan[] => doings.flatMap((doing) => breaks.flatMap((name) => breaks.map((next) => ({ first: 'none', doing, then: [name, next], isSameSecond: true }))));

/** Every broken promise with the runs that broke it, and the shortest of them step by step. Empty when all held. */
export async function brokenPromises(plans: readonly Plan[]): Promise<string[]> {
  const found = new Map<string, { runs: string[]; trail: string[] }>();
  for (const plan of plans) {
    // Vitest counts a file that never lets its worker answer as failed.
    await new Promise<void>((go) => { realTurn(go); });
    const name = nameOfPlan(plan);
    const photo = await run(plan).catch((error: unknown) => { throw new Error(name, { cause: error }); });
    for (const alarm of photo.alarms) {
      const known = found.get(alarm);
      if (!known) found.set(alarm, { runs: [name], trail: photo.trail });
      else { if (name.length < Math.min(...known.runs.map(({ length }) => length))) known.trail = photo.trail; known.runs.push(name); }
    }
  }
  return [...found].map(([alarm, { runs, trail }]) => {
    const shortest = runs.sort((a, b) => a.length - b.length).slice(0, 8);
    return `${alarm} ${runs.length} of ${plans.length} runs: ${shortest.join('; ')}\n  ${shortest[0]}\n    ${trail.join('\n    ')}`;
  });
}
